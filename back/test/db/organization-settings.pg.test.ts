import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createSettingsApi } from '../../src/api/settings';
import { DEFAULT_ALERT_THRESHOLDS } from '../../src/contracts/alert-thresholds';
import { organizationSettingsInputSchema, type Organization } from '../../src/contracts/organization';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { listAuditEvents } from '../../src/repositories/audit-events-repository';
import { createS3StorageBucketRepository, type BucketObjectHead, type StorageBucketPort } from '../../src/repositories/storage-bucket-repository';
import { createOrganizationSettingsService } from '../../src/services/SettingsService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

const origin = 'https://settings.synthetic.invalid';
const minioEndpoint = process.env.CRM_STORAGE_MINIO_ENDPOINT?.trim();

function editable(organization: Organization) {
    // allow_sale_cancellation is read-only here: only setSaleCancellation changes it (FR-43).
    const { id, updated_at, allow_sale_cancellation, ...fields } = organization;
    void id;
    void updated_at;
    void allow_sale_cancellation;
    return fields;
}

function request(op: string, args: unknown[] = [], requestOrigin = origin) {
    return new Request(`${origin}/api/crm/settings`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: requestOrigin },
        body: JSON.stringify({ op, args }),
    });
}

describe.skipIf(!pgDsn)('organization settings, authorization and transactional audit (Story 4.5)', () => {
    const database = useFoundationDatabase();
    let actorDb: ReturnType<typeof createActorDatabase>;
    let admin: Actor;
    let seller: Actor;
    let operations: Actor;
    let otherAdmin: Actor;
    const org = randomUUID();
    const otherOrg = randomUUID();
    const objects = new Map<string, BucketObjectHead>();
    const bucket: StorageBucketPort = {
        createPresignedUploadUrl: vi.fn<StorageBucketPort['createPresignedUploadUrl']>(async (params) => ({
            url: `http://127.0.0.1:9000/synthetic/${params.objectKey}`, method: 'PUT', expiresInSeconds: 300,
            requiredHeaders: { 'content-type': params.contentType, 'content-length': String(params.sizeBytes) },
        })),
        createPresignedDownloadUrl: vi.fn<StorageBucketPort['createPresignedDownloadUrl']>(async (params) => ({
            url: `http://127.0.0.1:9000/synthetic/${params.objectKey}`, method: 'GET', expiresInSeconds: 300,
        })),
        headObject: async ({ objectKey }) => objects.get(objectKey) ?? null,
    };
    let service: ReturnType<typeof createOrganizationSettingsService>;

    beforeAll(async () => {
        vi.stubEnv('SITE_URL', origin);
        actorDb = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(async () => { await actorDb.close(); vi.unstubAllEnvs(); });
        const ops = database.rolePool('crm_ops');
        try {
            await ops.query(`INSERT INTO public.organizations (id, name, slug)
                VALUES ($1, 'Synthetic Organization', $2), ($3, 'Other Synthetic Organization', $4)`,
            [org, `settings-${org}`, otherOrg, `settings-${otherOrg}`]);
            await ops.query(`INSERT INTO public.profiles (organization_id, name, email, role)
                VALUES ($1, 'Admin', 'settings-admin@synthetic.invalid', 'admin'),
                    ($1, 'Seller', 'settings-seller@synthetic.invalid', 'vendedor'),
                    ($1, 'Operations', 'settings-operations@synthetic.invalid', 'operacoes'),
                    ($2, 'Other Admin', 'settings-other@synthetic.invalid', 'admin')`, [org, otherOrg]);
        } finally { await ops.end(); }
        async function actor(email: string) {
            return actorDb.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
        }
        admin = await actor('settings-admin@synthetic.invalid');
        seller = await actor('settings-seller@synthetic.invalid');
        operations = await actor('settings-operations@synthetic.invalid');
        otherAdmin = await actor('settings-other@synthetic.invalid');
        service = createOrganizationSettingsService({ runWithActor: actorDb.withActor, bucket });
    });

    it('saves identity once, with one withActor transaction and one event containing before/after', async () => {
        let transactions = 0;
        const savingService = createOrganizationSettingsService({
            runWithActor: (actor, work) => { transactions += 1; return actorDb.withActor(actor, work); },
        });
        const input = organizationSettingsInputSchema.parse({
            name: 'Updated Synthetic Organization', revision: 0, support_email: 'brand@synthetic.invalid',
            primary_color: '#123456', secondary_color: '#654321', city: 'Cidade Sintética',
        });
        const result = await savingService.saveOrganization(admin, input);
        expect(transactions).toBe(1);
        expect(result).toMatchObject({ ...input, id: org, revision: 1 });
        const events = await actorDb.withActor(admin, listAuditEvents);
        const updates = events.filter((event) => event.action === 'organization.updated');
        expect(updates).toHaveLength(1);
        expect(updates[0]).toMatchObject({
            actor_id: admin.userId, organization_id: org, entity_id: org,
            before: { name: 'Synthetic Organization', revision: 0 }, after: { name: input.name, revision: 1 },
        });
        expect(await service.getOrganization(otherAdmin)).toMatchObject({ id: otherOrg, name: 'Other Synthetic Organization', revision: 0 });
        await expect(savingService.saveOrganization(admin, input)).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
    });

    it("validates, persists and audits the alert thresholds only for the current organization", async () => {
        const current = await service.getOrganization(admin);
        expect(current).toMatchObject(DEFAULT_ALERT_THRESHOLDS);
        const thresholds = {
            order_invoice_alert_days: 5,
            order_invoice_high_alert_days: 9,
            order_delivery_alert_days: 7,
            order_inactivity_alert_days: 20,
            opportunity_stagnation_days: 30,
        };
        for (const invalid of [
            { order_invoice_high_alert_days: 4 },
            { order_delivery_alert_days: 0 },
            { opportunity_stagnation_days: 366 },
        ]) {
            await expect(service.saveOrganization(admin, { ...editable(current), ...thresholds, ...invalid }))
                .rejects.toMatchObject({ code: "CRM_VALIDATION" });
        }
        const saved = await service.saveOrganization(admin, { ...editable(current), ...thresholds });
        expect(saved).toMatchObject(thresholds);
        expect(await service.getOrganization(otherAdmin)).toMatchObject(DEFAULT_ALERT_THRESHOLDS);
        const events = await actorDb.withActor(admin, listAuditEvents);
        expect(events).toEqual(expect.arrayContaining([expect.objectContaining({
            action: "organization.updated", before: expect.objectContaining(DEFAULT_ALERT_THRESHOLDS),
            after: expect.objectContaining(thresholds),
        })]));
        expect(await service.saveOrganization(admin, { name: saved.name, revision: saved.revision }))
            .toMatchObject(thresholds);
    });

    it('returns CRM_FORBIDDEN for both non-admin roles before updating or issuing upload URLs', async () => {
        const snapshot = await service.getOrganization(admin);
        const signedBefore = vi.mocked(bucket.createPresignedUploadUrl).mock.calls.length;
        for (const actor of [seller, operations]) {
            const handler = createSettingsApi({ requireActor: async () => actor, organizationService: service });
            for (const [op, args] of [
                ['saveOrgSettings', [editable(snapshot)]],
                ['requestLogoUpload', [{ file_name: 'logo.png', content_type: 'image/png', size_bytes: 4 }]],
            ] as const) {
                const response = await handler(request(op, [...args]));
                expect(response.status).toBe(403);
                expect(await response.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN' } });
            }
            await expect(service.getOrganization(actor)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
            const changed = await actorDb.withActor(actor, (tx) => tx.execute(sql`
                UPDATE public.organizations SET name = 'Forbidden' WHERE id = ${org}::uuid RETURNING id`));
            expect(changed.rows).toEqual([]);
        }
        expect(bucket.createPresignedUploadUrl).toHaveBeenCalledTimes(signedBefore);
        expect(await service.getOrganization(admin)).toEqual(snapshot);
    });

    it('uploads through FileStorageService, rejects pending/foreign logos and applies a confirmed logo with the identity', async () => {
        const current = await service.getOrganization(admin);
        const upload = await service.requestLogoUpload(admin, { file_name: 'logo.png', content_type: 'image/png', size_bytes: 4 });
        expect(upload).toMatchObject({ method: 'PUT', expires_in_seconds: 300, file: {
            organization_id: org, entity_type: 'organization', entity_id: org, category: 'logo', status: 'pending',
        } });
        expect(upload.file.object_key.startsWith(`${org}/organization/${org}/`)).toBe(true);
        const input = { ...editable(current), name: 'Organization with logo', logo_file_id: upload.file.id };
        await expect(service.saveOrganization(admin, input)).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        await expect(service.confirmLogoUpload(admin, { file_id: upload.file.id })).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        expect(await service.getOrganization(admin)).toEqual(current);
        objects.set(upload.file.object_key, { contentType: 'image/png', sizeBytes: 4 });
        await service.confirmLogoUpload(admin, { file_id: upload.file.id });
        const saved = await service.saveOrganization(admin, input);
        expect(saved).toMatchObject({ name: input.name, logo_file_id: upload.file.id, revision: current.revision + 1 });
        expect(await service.getOrganizationLogo(admin)).toMatchObject({ file_id: upload.file.id, method: 'GET', expires_in_seconds: 300 });
        const foreign = await service.requestLogoUpload(otherAdmin, { file_name: 'other.png', content_type: 'image/png', size_bytes: 4 });
        await expect(service.saveOrganization(admin, { ...editable(saved), logo_file_id: foreign.file.id }))
            .rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        await expect(service.requestLogoUpload(admin, { file_name: 'script.svg', content_type: 'image/svg+xml', size_bytes: 4 }))
            .rejects.toMatchObject({ code: 'CRM_VALIDATION' });
    });

    it('rolls the organization update back if writing its audit event fails', async () => {
        const snapshot = await service.getOrganization(admin);
        const migrator = database.rolePool('crm_migrator');
        try {
            await migrator.query(`CREATE FUNCTION public.synthetic_reject_org_audit() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN IF NEW.action = 'organization.updated' THEN RAISE EXCEPTION 'SYNTHETIC_AUDIT_FAILURE'; END IF; RETURN NEW; END $$`);
            await migrator.query(`CREATE TRIGGER synthetic_reject_org_audit BEFORE INSERT ON public.audit_events
                FOR EACH ROW EXECUTE FUNCTION public.synthetic_reject_org_audit()`);
            await expect(service.saveOrganization(admin, { ...editable(snapshot), name: 'Must roll back' })).rejects.toThrow();
            expect(await service.getOrganization(admin)).toEqual(snapshot);
        } finally {
            await migrator.query('DROP TRIGGER IF EXISTS synthetic_reject_org_audit ON public.audit_events');
            await migrator.query('DROP FUNCTION IF EXISTS public.synthetic_reject_org_audit()');
            await migrator.end();
        }
    });

    it('rejects untrusted actor fields and origins and fails closed without a new-DB session', async () => {
        const handler = createSettingsApi({ requireActor: async () => admin, organizationService: service });
        const current = await service.getOrganization(admin);
        const injected = await handler(request('saveOrgSettings', [{ ...editable(current), organization_id: otherOrg }]));
        expect(injected.status).toBe(400);
        const wrongOrigin = await handler(request('saveOrgSettings', [editable(current)], 'https://other.synthetic.invalid'));
        expect(wrongOrigin.status).toBe(403);
        expect(await wrongOrigin.json()).toMatchObject({ error: { code: 'CRM_FORBIDDEN_ORIGIN' } });
        const unauthenticated = await createSettingsApi()(request('getOrganization'));
        expect(unauthenticated.status).toBe(401);
        expect(await unauthenticated.json()).toMatchObject({ error: { code: 'CRM_UNAUTHENTICATED' } });
    });

    it('updates identity over RPC without changing the independently saved cancellation setting', async () => {
        const handler = createSettingsApi({ requireActor: async () => admin, organizationService: service });
        const current = await service.getOrganization(admin);
        const enabled = await handler(request('setSaleCancellation', [{ enabled: true }]));
        expect(enabled.status).toBe(200);
        const input = {
            ...editable(current), name: 'Marca Sintética', support_email: 'marca@example.invalid',
            primary_color: '#123456', secondary_color: '#654321',
        };

        const rejected = await handler(request('saveOrgSettings', [{ ...input, allow_sale_cancellation: false }]));
        expect(rejected.status).toBe(400);
        expect(await rejected.json()).toMatchObject({ ok: false, error: { code: 'CRM_VALIDATION' } });
        expect(await service.getOrganization(admin)).toMatchObject({
            name: current.name, revision: current.revision, allow_sale_cancellation: true,
        });

        const saved = await handler(request('saveOrgSettings', [input]));
        expect(saved.status).toBe(200);
        expect(await service.getOrganization(admin)).toMatchObject({
            ...input, revision: current.revision + 1, allow_sale_cancellation: true,
        });
    });

    it.skipIf(!minioEndpoint)('persists a logo through real presigned PUT, HEAD confirmation and GET on local MinIO', async () => {
        if (!minioEndpoint || !['http:', 'https:'].includes(new URL(minioEndpoint).protocol)
            || !['127.0.0.1', 'localhost'].includes(new URL(minioEndpoint).hostname)) {
            throw new Error('CRM_STORAGE_MINIO_UNSAFE_TARGET: only local MinIO is allowed');
        }
        const accessKeyId = process.env.CRM_STORAGE_MINIO_ACCESS_KEY;
        const secretAccessKey = process.env.CRM_STORAGE_MINIO_SECRET_KEY;
        if (!accessKeyId || !secretAccessKey) throw new Error('CRM_STORAGE_MINIO_REQUIRED: missing synthetic credentials');
        const bucketName = `crm-org-${randomUUID()}`;
        const region = 'us-east-1';
        const client = new S3Client({ endpoint: minioEndpoint, region, forcePathStyle: true,
            credentials: { accessKeyId, secretAccessKey }, requestChecksumCalculation: 'WHEN_REQUIRED' });
        const repository = createS3StorageBucketRepository({ env: {
            S3_ENDPOINT: minioEndpoint, S3_BUCKET: bucketName, S3_REGION: region,
            S3_ACCESS_KEY_ID: accessKeyId, S3_SECRET_ACCESS_KEY: secretAccessKey, S3_FORCE_PATH_STYLE: 'true',
        } });
        let objectKey: string | undefined;
        let created = false;
        try {
            await client.send(new CreateBucketCommand({ Bucket: bucketName }));
            created = true;
            const realService = createOrganizationSettingsService({ runWithActor: actorDb.withActor, bucket: repository });
            const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jFioAAAAASUVORK5CYII=', 'base64');
            const grant = await realService.requestLogoUpload(admin, { file_name: 'synthetic-logo.png', content_type: 'image/png', size_bytes: image.length });
            objectKey = grant.file.object_key;
            const uploaded = await fetch(grant.upload_url, { method: grant.method, headers: grant.required_headers, body: image });
            expect(uploaded.ok).toBe(true);
            await realService.confirmLogoUpload(admin, { file_id: grant.file.id });
            const current = await realService.getOrganization(admin);
            const saved = await realService.saveOrganization(admin, { ...editable(current), logo_file_id: grant.file.id });
            const download = await realService.getOrganizationLogo(admin);
            expect(download?.file_id).toBe(saved.logo_file_id);
            if (!download) throw new Error('Confirmed logo download missing');
            const result = await fetch(download.download_url);
            expect(result.ok).toBe(true);
            expect(Buffer.from(await result.arrayBuffer())).toEqual(image);
            await realService.saveOrganization(admin, { ...editable(saved), logo_file_id: null });
        } finally {
            try {
                if (objectKey) await client.send(new DeleteObjectCommand({ Bucket: bucketName, Key: objectKey }));
                if (created) await client.send(new DeleteBucketCommand({ Bucket: bucketName }));
            } finally { repository.close(); client.destroy(); }
        }
    }, 30_000);
});
