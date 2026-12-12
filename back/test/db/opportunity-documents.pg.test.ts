import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import type { StorageBucketPort } from '../../src/repositories/storage-bucket-repository';
import { createOpportunitiesService } from '../../src/services/OpportunitiesService';
import { createOpportunityDocumentsService } from '../../src/services/OpportunityDocumentsService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

/** Bucket de mentira: o teste não fala com storage real. */
const bucket: StorageBucketPort = {
    createPresignedUploadUrl: async ({ objectKey }) => ({
        url: `https://storage.invalid/${objectKey}`,
        method: 'PUT',
        expiresInSeconds: 300,
        requiredHeaders: { 'content-type': 'application/pdf', 'content-length': '1234' },
    }),
    createPresignedDownloadUrl: async () => ({ url: 'https://storage.invalid/download', method: 'GET', expiresInSeconds: 300 }),
    headObject: async () => ({ contentType: 'application/pdf', sizeBytes: 1234 }),
};

describe.skipIf(!pgDsn)('opportunity documents on stored files (Story 11.1, PR 5)', () => {
    const database = useFoundationDatabase();
    let ops: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let deals: ReturnType<typeof createOpportunitiesService>;
    let documents: ReturnType<typeof createOpportunityDocumentsService>;
    let owner: Actor;
    let otherSeller: Actor;
    let admin: Actor;
    let foreignAdmin: Actor;

    async function seedActor(organizationId: string, role: Actor['role']) {
        const id = randomUUID();
        const email = `${id}@example.invalid`;
        await ops.query('INSERT INTO profiles (id, organization_id, name, email, role) VALUES ($1,$2,$3,$4,$5)',
            [id, organizationId, 'Synthetic document actor', email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }

    beforeAll(async () => {
        ops = database.rolePool('crm_ops');
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        const org = randomUUID();
        const foreignOrg = randomUUID();
        await ops.query('INSERT INTO organizations(id,name,slug) VALUES ($1,$2,$3),($4,$5,$6)',
            [org, 'Synthetic documents', org, foreignOrg, 'Synthetic foreign documents', foreignOrg]);
        owner = await seedActor(org, 'vendedor');
        otherSeller = await seedActor(org, 'vendedor');
        admin = await seedActor(org, 'admin');
        foreignAdmin = await seedActor(foreignOrg, 'admin');
        deals = createOpportunitiesService({ runWithActor: app.withActor });
        documents = createOpportunityDocumentsService({ runWithActor: app.withActor, bucket });
    });

    async function uploadAndConfirm(dealId: string, actor: Actor, fileName: string) {
        const grant = await documents.requestUpload(actor, dealId, {
            file_name: fileName, content_type: 'application/pdf', size_bytes: 1234, category: 'contrato',
        });
        return documents.confirmUpload(actor, dealId, grant.file.id);
    }

    it('lets the owner upload, list and download a document, and hides it from other sellers and tenants', async () => {
        const deal = await deals.create(owner, { title: 'Synthetic documented deal', company: 'Synthetic company', estimated_value: '100.00' });
        const file = await uploadAndConfirm(deal.id, owner, 'contrato-sintetico.pdf');

        expect(file).toMatchObject({ status: 'active', entity_type: 'deal', entity_id: deal.id, category: 'contrato' });
        await expect(documents.list(owner, deal.id)).resolves.toEqual([expect.objectContaining({ id: file.id, file_name: 'contrato-sintetico.pdf' })]);
        await expect(documents.downloadUrl(owner, file.id)).resolves.toMatchObject({ file_id: file.id, method: 'GET' });

        await expect(documents.list(otherSeller, deal.id)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(documents.requestUpload(otherSeller, deal.id, {
            file_name: 'intruso.pdf', content_type: 'application/pdf', size_bytes: 1234, category: 'outro',
        })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(documents.list(foreignAdmin, deal.id)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
    });

    it('keeps the file for the owning seller, who lacks files:delete, and lets the Admin remove it', async () => {
        const deal = await deals.create(owner, { title: 'Synthetic deletion deal', company: 'Synthetic company', estimated_value: '50.00' });
        const file = await uploadAndConfirm(deal.id, owner, 'remover-sintetico.pdf');

        await expect(documents.remove(owner, file.id)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(documents.list(owner, deal.id)).resolves.toEqual([expect.objectContaining({ id: file.id })]);

        await expect(documents.remove(admin, file.id)).resolves.toMatchObject({ id: file.id, status: 'deleted' });
        await expect(documents.list(admin, deal.id)).resolves.toEqual([]);
    });
});
