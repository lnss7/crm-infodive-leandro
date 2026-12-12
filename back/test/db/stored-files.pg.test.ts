import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CrmApiError } from '../../src/contracts/api-rpc';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { listAuditEvents } from '../../src/repositories/audit-events-repository';
import type {
    BucketObjectHead,
    StorageBucketPort,
} from '../../src/repositories/storage-bucket-repository';
import { createDatabaseStoredFilesStore } from '../../src/repositories/stored-files-repository';
import { createFileStorageService } from '../../src/services/FileStorageService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

function createControlledBucket() {
    const objects = new Map<string, BucketObjectHead>();
    const bucket: StorageBucketPort = {
        createPresignedUploadUrl: vi.fn(async (params) => ({
            url: `http://127.0.0.1:9000/synthetic-bucket/${params.objectKey}?X-Amz-Expires=300`,
            method: 'PUT' as const,
            expiresInSeconds: 300 as const,
            requiredHeaders: {
                'content-type': params.contentType,
                'content-length': String(params.sizeBytes),
            },
        })),
        createPresignedDownloadUrl: vi.fn(async (params) => ({
            url: `http://127.0.0.1:9000/synthetic-bucket/${params.objectKey}?X-Amz-Expires=300&get=1`,
            method: 'GET' as const,
            expiresInSeconds: 300 as const,
        })),
        headObject: vi.fn(async ({ objectKey }) => objects.get(objectKey) ?? null),
    };
    return { bucket, objects };
}

describe.skipIf(!pgDsn)('stored_files RLS, actor trigger, audit and lifecycle (PostgreSQL 18.7, Story 3.7)', () => {
    const database = useFoundationDatabase();
    let actorDb: ReturnType<typeof createActorDatabase>;
    let orgA: string;
    let orgB: string;
    let adminA: Actor;
    let sellerA1: Actor;
    let sellerA2: Actor;
    let adminB: Actor;

    beforeAll(async () => {
        actorDb = createActorDatabase({
            env: { DATABASE_URL: database.roleDsn('crm_app') },
            maxConnections: 4,
        });
        database.onCleanup(() => actorDb.close());

        orgA = randomUUID();
        orgB = randomUUID();
        const opsPool = database.rolePool('crm_ops', 2);
        try {
            await opsPool.query(
                `INSERT INTO public.organizations (id, name, slug)
                 VALUES ($1, 'Synthetic Files Org A', $2), ($3, 'Synthetic Files Org B', $4)`,
                [orgA, `files-org-a-${orgA.slice(0, 8)}`, orgB, `files-org-b-${orgB.slice(0, 8)}`],
            );

            await opsPool.query(
                `INSERT INTO public.profiles (organization_id, name, email, role, status)
                 VALUES
                    ($1, 'Admin A', 'admin-a@synthetic.invalid', 'admin', 'active'),
                    ($1, 'Seller A1', 'seller-a1@synthetic.invalid', 'vendedor', 'active'),
                    ($1, 'Seller A2', 'seller-a2@synthetic.invalid', 'vendedor', 'active'),
                    ($2, 'Admin B', 'admin-b@synthetic.invalid', 'admin', 'active')`,
                [orgA, orgB],
            );
        } finally {
            await opsPool.end();
        }

        adminA = await actorDb.resolveActor({
            authUserId: `auth-admin-a-${randomUUID()}`,
            msOid: randomUUID(),
            email: 'admin-a@synthetic.invalid',
        });
        sellerA1 = await actorDb.resolveActor({
            authUserId: `auth-seller-a1-${randomUUID()}`,
            msOid: randomUUID(),
            email: 'seller-a1@synthetic.invalid',
        });
        sellerA2 = await actorDb.resolveActor({
            authUserId: `auth-seller-a2-${randomUUID()}`,
            msOid: randomUUID(),
            email: 'seller-a2@synthetic.invalid',
        });
        adminB = await actorDb.resolveActor({
            authUserId: `auth-admin-b-${randomUUID()}`,
            msOid: randomUUID(),
            email: 'admin-b@synthetic.invalid',
        });
    });

    it('enforces pending -> HEAD confirmation -> active -> logical delete with transactional audit and cross-org RLS isolation', async () => {
        const { bucket, objects } = createControlledBucket();
        const store = createDatabaseStoredFilesStore(actorDb.withActor);
        const service = createFileStorageService({ bucket, store, resolveParent: async () => ({ organizationId: orgA, ownerId: sellerA1.userId, opportunityStatus: 'won' }) });
        const entityId = randomUUID();

        // 1. Authorize upload as sellerA1
        const uploadGrant = await service.authorizeUpload(sellerA1, {
            entity_type: 'deal',
            entity_id: entityId,
            category: 'contrato',
            file_name: 'contrato-cliente.pdf',
            content_type: 'application/pdf',
            size_bytes: 1500,
        });

        expect(uploadGrant.file.status).toBe('pending');
        expect(uploadGrant.file.organization_id).toBe(orgA);
        expect(uploadGrant.file.uploaded_by).toBe(sellerA1.userId);
        expect(uploadGrant.file.object_key.startsWith(`${orgA}/deal/${entityId}/`)).toBe(true);
        expect(uploadGrant.expires_in_seconds).toBe(300);

        // 2. Pending file cannot generate download URL
        await expect(
            service.authorizeDownload(sellerA1, { file_id: uploadGrant.file.id }),
        ).rejects.toMatchObject({ name: CrmApiError.name, code: 'CRM_CONFLICT' });
        expect(bucket.createPresignedDownloadUrl).not.toHaveBeenCalled();

        // 3. Divergent size on HEAD is rejected; file remains pending
        objects.set(uploadGrant.file.object_key, { contentType: 'application/pdf', sizeBytes: 4096 });
        await expect(
            service.confirmUpload(sellerA1, { file_id: uploadGrant.file.id }),
        ).rejects.toMatchObject({ name: CrmApiError.name, code: 'CRM_VALIDATION' });

        // 4. Matching HEAD activates file and enables 5-minute download URL
        objects.set(uploadGrant.file.object_key, { contentType: 'application/pdf', sizeBytes: 1500 });
        const activated = await service.confirmUpload(sellerA1, { file_id: uploadGrant.file.id });
        expect(activated.status).toBe('active');

        const downloadGrant = await service.authorizeDownload(sellerA1, { file_id: activated.id });
        expect(downloadGrant.expires_in_seconds).toBe(300);
        expect(downloadGrant.method).toBe('GET');
        expect(bucket.createPresignedDownloadUrl).toHaveBeenCalledTimes(1);

        // 5. Another organization (adminB) cannot read, download or delete orgA's file
        await expect(
            service.authorizeDownload(adminB, { file_id: activated.id }),
        ).rejects.toMatchObject({ name: CrmApiError.name, code: 'CRM_NOT_FOUND' });
        await expect(
            service.deleteFile(adminB, { file_id: activated.id }),
        ).rejects.toMatchObject({ name: CrmApiError.name, code: 'CRM_NOT_FOUND' });
        expect(bucket.createPresignedDownloadUrl).toHaveBeenCalledTimes(1);

        // 6. Non-author non-admin in same org cannot delete
        await expect(
            service.deleteFile(sellerA2, { file_id: activated.id }),
        ).rejects.toMatchObject({ name: CrmApiError.name, code: 'CRM_FORBIDDEN' });

        // 7. Admin logically deletes the file; row stays in DB and no longer generates URL
        const deleted = await service.deleteFile(adminA, { file_id: activated.id });
        expect(deleted.status).toBe('deleted');
        expect(deleted.deleted_by).toBe(adminA.userId);
        expect(deleted.deleted_at).not.toBeNull();

        await expect(
            service.authorizeDownload(adminA, { file_id: activated.id }),
        ).rejects.toMatchObject({ name: CrmApiError.name, code: 'CRM_NOT_FOUND' });
        expect(bucket.createPresignedDownloadUrl).toHaveBeenCalledTimes(1);

        // 8. Verify row still exists physically (logical delete) and all 3 audit events were recorded
        const events = await actorDb.withActor(adminA, (tx) => listAuditEvents(tx));
        const fileEvents = events
            .filter((ev) => ev.entity === 'stored_files' && ev.entity_id === activated.id)
            .map((ev) => ev.action)
            .reverse();
        expect(fileEvents).toEqual([
            'file.upload_authorized',
            'file.confirmed',
            'file.deleted',
        ]);
    });

    it('denies author deletion and allows admin logical deletion and blocks denied custom authorization without writing DB or signing URL', async () => {
        const { bucket } = createControlledBucket();
        const store = createDatabaseStoredFilesStore(actorDb.withActor);
        const service = createFileStorageService({ bucket, store, resolveParent: async () => ({ organizationId: orgA, ownerId: sellerA1.userId, opportunityStatus: 'won' }) });
        const entityId = randomUUID();

        await expect(
            service.authorizeUpload(
                sellerA1,
                {
                    entity_type: 'deal',
                    entity_id: entityId,
                    file_name: 'bloqueado.pdf',
                    content_type: 'application/pdf',
                    size_bytes: 512,
                },
                { authorize: () => false },
            ),
        ).rejects.toMatchObject({ name: CrmApiError.name, code: 'CRM_FORBIDDEN' });
        expect(bucket.createPresignedUploadUrl).not.toHaveBeenCalled();

        const created = await service.authorizeUpload(sellerA1, {
            entity_type: 'deal',
            entity_id: entityId,
            file_name: 'autor.pdf',
            content_type: 'application/pdf',
            size_bytes: 512,
        });

        await expect(service.deleteFile(sellerA1, { file_id: created.file.id })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        const deleted = await service.deleteFile(adminA, { file_id: created.file.id });
        expect(deleted.status).toBe('deleted');
        expect(deleted.deleted_by).toBe(adminA.userId);
    });

    it('enforces database-level grants, actor trigger, object_key org prefix check, and AD-5 role boundaries', async () => {
        const appPool = database.rolePool('crm_app', 2);
        const publicPool = database.rolePool('crm_public', 1);
        const backupPool = database.rolePool('crm_backup', 1);
        const entityId = randomUUID();
        const fileId = randomUUID();

        try {
            // 1. crm_app without actor context is rejected by require_actor_context trigger
            await expect(
                appPool.query(
                    `INSERT INTO public.stored_files
                        (id, entity_type, entity_id, category, file_name, object_key, content_type, size_bytes, status)
                     VALUES ($1, 'deal', $2, 'outro', 'a.pdf', $3, 'application/pdf', 100, 'pending')`,
                    [fileId, entityId, `${orgA}/deal/${entityId}/${fileId}-a.pdf`],
                ),
            ).rejects.toMatchObject({ code: '42501' });

            // 2. crm_app with actor context cannot insert an object_key prefixed with another org
            const client = await appPool.connect();
            try {
                await client.query('BEGIN');
                await client.query(
                    `SELECT set_config('app.organization_id', $1, true), set_config('app.user_id', $2, true)`,
                    [orgA, sellerA1.userId],
                );
                await expect(
                    client.query(
                        `INSERT INTO public.stored_files
                            (id, entity_type, entity_id, category, file_name, object_key, content_type, size_bytes, status)
                         VALUES ($1, 'deal', $2, 'outro', 'forjado.pdf', $3, 'application/pdf', 100, 'pending')`,
                        [fileId, entityId, `${orgB}/deal/${entityId}/${fileId}-forjado.pdf`],
                    ),
                ).rejects.toMatchObject({ code: '23514' });
                await client.query('ROLLBACK');
            } finally {
                client.release();
            }

            // 3. crm_app cannot physically DELETE from stored_files
            await expect(appPool.query('DELETE FROM public.stored_files')).rejects.toMatchObject({
                code: '42501',
            });

            // 4. crm_public has zero access
            await expect(publicPool.query('SELECT id FROM public.stored_files')).rejects.toMatchObject({
                code: '42501',
            });

            // 5. crm_backup can read all rows and cannot mutate
            const backupRows = await backupPool.query('SELECT id FROM public.stored_files');
            expect(backupRows.rows.length).toBeGreaterThanOrEqual(2);
            await expect(backupPool.query('DELETE FROM public.stored_files')).rejects.toMatchObject({
                code: '42501',
            });
        } finally {
            await Promise.all([appPool.end(), publicPool.end(), backupPool.end()]);
        }
    });
});
