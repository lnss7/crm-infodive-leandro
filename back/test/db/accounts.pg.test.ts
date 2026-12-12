import { randomUUID } from 'node:crypto';
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createCustomersApi } from '../../src/api/customers';
import type { AccountRecord } from '../../src/contracts/account';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { listAuditEvents } from '../../src/repositories/audit-events-repository';
import { findStoredFileById } from '../../src/repositories/stored-files-repository';
import {
    createS3StorageBucketRepository,
    type BucketObjectHead,
    type StorageBucketPort,
} from '../../src/repositories/storage-bucket-repository';
import { createAccountsService } from '../../src/services/AccountService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

const origin = 'https://accounts.synthetic.invalid';
const minioEndpoint = process.env.CRM_STORAGE_MINIO_ENDPOINT?.trim();

function request(op: string, args: unknown[] = [], requestOrigin = origin) {
    return new Request(`${origin}/api/crm/customers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: requestOrigin },
        body: JSON.stringify({ op, args }),
    });
}

function toUpdatePayload(account: AccountRecord) {
    return {
        id: account.id,
        revision: account.revision,
        name: account.name,
        cnpj: account.cnpj,
        ie: account.ie,
        segment: account.segment,
        relationship_type: account.relationship_type,
        status: account.status,
        phone: account.phone,
        zip: account.zip,
        street: account.street,
        number: account.number,
        complement: account.complement,
        neighborhood: account.neighborhood,
        city: account.city,
        state: account.state,
        payment_terms: account.payment_terms,
        tags: account.tags,
        description: account.description,
        branches: account.branches.map((branch) => ({
            id: branch.id,
            name: branch.name,
            cnpj: branch.cnpj,
            ie: branch.ie,
            phone: branch.phone,
            zip: branch.zip,
            street: branch.street,
            number: branch.number,
            complement: branch.complement,
            neighborhood: branch.neighborhood,
            city: branch.city,
            state: branch.state,
            payment_terms: branch.payment_terms,
        })),
    };
}

describe.skipIf(!pgDsn)('accounts, branches, documents, revision and RBAC (PostgreSQL 18.7, Story 5.1)', () => {
    const database = useFoundationDatabase();
    let actorDb: ReturnType<typeof createActorDatabase>;
    let admin: Actor;
    let seller: Actor;
    let buyerSeller: Actor;
    let operations: Actor;
    let otherAdmin: Actor;
    const org = randomUUID();
    const otherOrg = randomUUID();
    const objects = new Map<string, BucketObjectHead>();
    const bucket: StorageBucketPort = {
        createPresignedUploadUrl: vi.fn<StorageBucketPort['createPresignedUploadUrl']>(async (params) => ({
            url: `http://127.0.0.1:9000/synthetic/${params.objectKey}`,
            method: 'PUT',
            expiresInSeconds: 300,
            requiredHeaders: {
                'content-type': params.contentType,
                'content-length': String(params.sizeBytes),
            },
        })),
        createPresignedDownloadUrl: vi.fn<StorageBucketPort['createPresignedDownloadUrl']>(async (params) => ({
            url: `http://127.0.0.1:9000/synthetic/${params.objectKey}`,
            method: 'GET',
            expiresInSeconds: 300,
        })),
        headObject: async ({ objectKey }) => objects.get(objectKey) ?? null,
    };
    let service: ReturnType<typeof createAccountsService>;

    beforeAll(async () => {
        vi.stubEnv('SITE_URL', origin);
        actorDb = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(async () => {
            await actorDb.close();
            vi.unstubAllEnvs();
        });

        const ops = database.rolePool('crm_ops');
        try {
            await ops.query(
                `INSERT INTO public.organizations (id, name, slug)
                 VALUES ($1, 'Synthetic Org A', $2), ($3, 'Synthetic Org B', $4)`,
                [org, `accounts-${org}`, otherOrg, `accounts-${otherOrg}`],
            );
            await ops.query(
                `INSERT INTO public.profiles (organization_id, name, email, role)
                 VALUES ($1, 'Admin A', 'accounts-admin@synthetic.invalid', 'admin'),
                        ($1, 'Seller A', 'accounts-seller@synthetic.invalid', 'vendedor'),
                        ($1, 'Seller B', 'accounts-seller-b@synthetic.invalid', 'vendedor'),
                        ($1, 'Operations A', 'accounts-ops@synthetic.invalid', 'operacoes'),
                        ($2, 'Admin B', 'accounts-other@synthetic.invalid', 'admin')`,
                [org, otherOrg],
            );
        } finally {
            await ops.end();
        }

        async function actor(email: string) {
            return actorDb.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
        }
        admin = await actor('accounts-admin@synthetic.invalid');
        seller = await actor('accounts-seller@synthetic.invalid');
        buyerSeller = await actor('accounts-seller-b@synthetic.invalid');
        operations = await actor('accounts-ops@synthetic.invalid');
        otherAdmin = await actor('accounts-other@synthetic.invalid');
        service = createAccountsService({ runWithActor: actorDb.withActor, bucket });
    });

    it('creates, normalizes, lists across org, enforces revision CRM_CONFLICT, isolates tenants and audits atomically', async () => {
        const created = await service.create(seller, {
            name: 'Cliente Alfa Sintético',
            cnpj: '11222333000181',
            ie: '12345',
            segment: 'Tecnologia',
            relationship_type: 'Cliente',
            status: 'Ativo',
            phone: '+55 (11) 98765-4321',
            zip: '01310100',
            street: 'Av. Paulista',
            number: '1000',
            neighborhood: 'Bela Vista',
            city: 'São Paulo',
            state: 'sp',
            payment_terms: '30 dias',
            tags: ['VIP', 'vip'],
            branches: [
                {
                    name: 'Filial Sul',
                    cnpj: '11444777000161',
                    phone: '4133334444',
                    zip: '80010000',
                    city: 'Curitiba',
                    state: 'pr',
                },
            ],
        });

        expect(created).toMatchObject({
            organization_id: org,
            name: 'Cliente Alfa Sintético',
            cnpj: '11.222.333/0001-81',
            phone: '(11) 98765-4321',
            zip: '01310-100',
            state: 'SP',
            tags: ['VIP'],
            revision: 0,
        });
        expect(created.branches).toHaveLength(1);
        expect(created.branches[0]).toMatchObject({
            name: 'Filial Sul',
            cnpj: '11.444.777/0001-61',
            phone: '(41) 3333-4444',
            zip: '80010-000',
            state: 'PR',
        });

        // Duplicate CNPJ in same org fails with CRM_CONFLICT, while another org can use the same CNPJ.
        await expect(service.create(seller, { name: 'Duplicada', cnpj: '11.222.333/0001-81' }))
            .rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        const foreignAccount = await service.create(otherAdmin, { name: 'Conta Org B', cnpj: '11222333000181' });
        expect(foreignAccount.organization_id).toBe(otherOrg);

        // Tenant isolation: Org B admin sees only Org B accounts and cannot read/update Org A's account.
        const orgBList = await service.list(otherAdmin);
        expect(orgBList.map((item) => item.id)).toEqual([foreignAccount.id]);
        await expect(service.get(otherAdmin, { id: created.id })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });

        // Concurrent edit protection via revision.
        const updated = await service.update(seller, {
            ...toUpdatePayload(created),
            name: 'Cliente Alfa Atualizado',
        });
        expect(updated.revision).toBe(1);

        // Second editor with stale revision 0 receives CRM_CONFLICT without overwriting.
        await expect(service.update(admin, {
            ...toUpdatePayload(created),
            name: 'Sobrescrita Indevida',
        })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        expect((await service.get(admin, { id: created.id })).name).toBe('Cliente Alfa Atualizado');

        // Audit events recorded atomically in the same transaction.
        const events = await actorDb.withActor(admin, listAuditEvents);
        expect(events.some((event) => event.action === 'account.created' && event.entity_id === created.id)).toBe(true);
        expect(events.some((event) => event.action === 'account.updated' && event.entity_id === created.id)).toBe(true);

        // Rollback proof when audit insertion fails.
        const migrator = database.rolePool('crm_migrator');
        try {
            await migrator.query(`CREATE FUNCTION public.synthetic_reject_account_audit() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN IF NEW.action = 'account.updated' THEN RAISE EXCEPTION 'SYNTHETIC_ACCOUNT_AUDIT_FAILURE'; END IF; RETURN NEW; END $$`);
            await migrator.query(`CREATE TRIGGER synthetic_reject_account_audit BEFORE INSERT ON public.audit_events
                FOR EACH ROW EXECUTE FUNCTION public.synthetic_reject_account_audit()`);
            await expect(service.update(admin, {
                ...toUpdatePayload(updated),
                name: 'Deve sofrer rollback',
            })).rejects.toThrow();
            expect((await service.get(admin, { id: created.id })).name).toBe('Cliente Alfa Atualizado');
        } finally {
            await migrator.query('DROP TRIGGER IF EXISTS synthetic_reject_account_audit ON public.audit_events');
            await migrator.query('DROP FUNCTION IF EXISTS public.synthetic_reject_account_audit()');
            await migrator.end();
        }
    });

    it('restricts Operations to billing fields only on existing accounts/branches and rejects everything else with CRM_FORBIDDEN', async () => {
        const created = await service.create(admin, {
            name: 'Conta Faturamento Sintética',
            cnpj: '19131243000197',
            ie: '100',
            segment: 'Varejo',
            relationship_type: 'Distribuidor',
            status: 'Ativo',
            phone: '(11) 91234-5678',
            zip: '04538132',
            street: 'Av. Faria Lima',
            number: '200',
            city: 'São Paulo',
            state: 'SP',
            payment_terms: '30 dias',
            branches: [
                {
                    name: 'Filial Faturamento',
                    cnpj: '04252011000110',
                    ie: '200',
                    phone: '(21) 3333-2222',
                    zip: '20040002',
                    city: 'Rio de Janeiro',
                    state: 'RJ',
                    payment_terms: '30 dias',
                },
            ],
        });

        const opsHandler = createCustomersApi({ requireActor: async () => operations, accountService: service });

        // Operations reads all accounts.
        const listRes = await opsHandler(request('getAccounts'));
        expect(listRes.status).toBe(200);

        // Operations cannot create accounts or upload/delete documents.
        const createRes = await opsHandler(request('createAccount', [{ name: 'Bloqueada' }]));
        expect(createRes.status).toBe(403);
        expect(await createRes.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN' } });

        const uploadRes = await opsHandler(request('requestAccountDocumentUpload', [{
            account_id: created.id, file_name: 'contrato.pdf', content_type: 'application/pdf', size_bytes: 12,
        }]));
        expect(uploadRes.status).toBe(403);
        expect(await uploadRes.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN' } });

        // Operations cannot change non-billing fields, add branches, remove branches, or rename branches.
        const forbiddenAttempts = [
            { ...toUpdatePayload(created), name: 'Nome Alterado por Operações' },
            { ...toUpdatePayload(created), segment: 'Financeiro' },
            { ...toUpdatePayload(created), status: 'Inativo' },
            { ...toUpdatePayload(created), phone: '(11) 99999-8888' },
            { ...toUpdatePayload(created), branches: [] },
            {
                ...toUpdatePayload(created),
                branches: [...toUpdatePayload(created).branches, { name: 'Nova Filial Indevida' }],
            },
            {
                ...toUpdatePayload(created),
                branches: [{ ...toUpdatePayload(created).branches[0], name: 'Filial Renomeada' }],
            },
        ];

        for (const payload of forbiddenAttempts) {
            const res = await opsHandler(request('updateAccount', [payload]));
            expect(res.status).toBe(403);
            expect(await res.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN' } });
        }

        // Operations CAN edit billing fields on the account and existing branches, respecting revision and auditing.
        const billingRes = await opsHandler(request('updateAccountBilling', [{
            id: created.id,
            revision: created.revision,
            cnpj: '19131243000197',
            ie: 'ISENTO',
            zip: '04538133',
            street: 'Av. Brig. Faria Lima',
            number: '250',
            complement: 'Sala 12',
            neighborhood: 'Itaim Bibi',
            city: 'São Paulo',
            state: 'SP',
            payment_terms: '60/90 dias boleto',
            branches: [{
                id: created.branches[0].id,
                cnpj: '04252011000110',
                ie: '999',
                zip: '20040003',
                street: 'Av. Rio Branco',
                number: '10',
                complement: '',
                neighborhood: 'Centro',
                city: 'Rio de Janeiro',
                state: 'RJ',
                payment_terms: '45 dias filial',
            }],
        }]));
        expect(billingRes.status).toBe(200);
        const billingBody = await billingRes.json() as { ok: true; data: AccountRecord };
        expect(billingBody.data).toMatchObject({
            name: 'Conta Faturamento Sintética',
            ie: 'ISENTO',
            zip: '04538-133',
            payment_terms: '60/90 dias boleto',
            revision: 1,
        });
        expect(billingBody.data.branches[0]).toMatchObject({
            name: 'Filial Faturamento',
            ie: '999',
            payment_terms: '45 dias filial',
        });

        // Stale revision on billing update responds CRM_CONFLICT.
        const staleRes = await opsHandler(request('updateAccountBilling', [{
            id: created.id,
            revision: 0,
            payment_terms: 'Sobrescrita',
        }]));
        expect(staleRes.status).toBe(409);
        expect(await staleRes.json()).toMatchObject({ ok: false, error: { code: 'CRM_CONFLICT' } });

        // Direct SQL INSERT/DELETE by Operations is blocked by PostgreSQL RLS too.
        await expect(actorDb.withActor(operations, (tx) => tx.execute(sql`
            INSERT INTO public.accounts (name) VALUES ('SQL Direct Ops')`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
        await expect(actorDb.withActor(operations, (tx) => tx.execute(sql`
            INSERT INTO public.account_branches (account_id, name) VALUES (${created.id}::uuid, 'SQL Direct Branch')`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
        const deletedByOps = await actorDb.withActor(operations, (tx) => tx.execute(sql`
            DELETE FROM public.account_branches WHERE id = ${created.branches[0].id}::uuid RETURNING id`));
        expect(deletedByOps.rows).toEqual([]);
    });

    it('enforces billing field restrictions in PostgreSQL even without the service', async () => {
        const account = await service.create(seller, {
            name: 'Conta Permissões SQL',
            branches: [{ name: 'Filial Permissões SQL' }],
        });
        await expect(actorDb.withActor(operations, (tx) => tx.execute(sql`
            UPDATE public.accounts SET name = 'Renomeada por SQL' WHERE id = ${account.id}::uuid`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
        await expect(actorDb.withActor(operations, (tx) => tx.execute(sql`
            UPDATE public.account_branches SET phone = '(11) 3333-4444'
            WHERE id = ${account.branches[0].id}::uuid`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
        expect((await service.get(admin, { id: account.id })).name).toBe(account.name);
    });

    it('rolls back file activation and both audit events when document attachment fails', async () => {
        const account = await service.create(seller, { name: 'Conta Confirmação Atômica' });
        const upload = await service.requestDocumentUpload(seller, {
            account_id: account.id, file_name: 'documento.pdf', content_type: 'application/pdf', size_bytes: 12,
        });
        objects.set(upload.file.object_key, { contentType: 'application/pdf', sizeBytes: 12 });
        const migrator = database.rolePool('crm_migrator');
        try {
            await migrator.query(`CREATE FUNCTION public.synthetic_reject_document_audit() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN IF NEW.action = 'account_document.created' THEN RAISE EXCEPTION 'SYNTHETIC_DOCUMENT_AUDIT_FAILURE'; END IF; RETURN NEW; END $$`);
            await migrator.query(`CREATE TRIGGER synthetic_reject_document_audit BEFORE INSERT ON public.audit_events
                FOR EACH ROW EXECUTE FUNCTION public.synthetic_reject_document_audit()`);
            await expect(service.confirmDocumentUpload(seller, { account_id: account.id, file_id: upload.file.id }))
                .rejects.toThrow();
            const file = await actorDb.withActor(admin, (tx) => findStoredFileById(tx, upload.file.id));
            expect(file?.status).toBe('pending');
            const events = await actorDb.withActor(admin, listAuditEvents);
            expect(events.some((event) => event.entity_id === upload.file.id && event.action === 'file.confirmed')).toBe(false);
            expect(await service.listDocuments(admin, { account_id: account.id })).toEqual([]);
        } finally {
            await migrator.query('DROP TRIGGER IF EXISTS synthetic_reject_document_audit ON public.audit_events');
            await migrator.query('DROP FUNCTION IF EXISTS public.synthetic_reject_document_audit()');
            await migrator.end();
        }
        // The same pending upload can be confirmed after the transaction failure.
        await expect(service.confirmDocumentUpload(seller, { account_id: account.id, file_id: upload.file.id }))
            .resolves.toMatchObject({ stored_file_id: upload.file.id });
    });

    it('allows exactly one of two simultaneous edits with the same revision', async () => {
        const account = await service.create(seller, { name: 'Conta Concorrente' });
        const results = await Promise.allSettled([
            service.update(seller, { ...toUpdatePayload(account), name: 'Edição A' }),
            service.update(admin, { ...toUpdatePayload(account), name: 'Edição B' }),
        ]);
        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'CRM_CONFLICT' } });
        expect((await service.get(admin, { id: account.id })).revision).toBe(1);
        // A stale full snapshot from Operations must report conflict even if another editor renamed the account.
        await expect(service.update(operations, { ...toUpdatePayload(account), payment_terms: '30 dias' }))
            .rejects.toMatchObject({ code: 'CRM_CONFLICT' });
    });

    it('authorizes writes against the responsible seller while keeping reads shared', async () => {
        const account = await service.create(seller, { name: 'Conta da carteira', branches: [{ name: 'Filial' }] });
        expect(account.responsible_seller_id).toBe(seller.userId);
        expect(await service.get(buyerSeller, { id: account.id })).toMatchObject({ id: account.id });
        const unassigned = await service.create(admin, { name: 'Conta sem vendedor' });
        expect(unassigned.responsible_seller_id).toBeNull();
        await expect(service.update(seller, toUpdatePayload(unassigned))).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });

        const handler = createCustomersApi({ requireActor: async () => buyerSeller, accountService: service });
        const edit = await handler(request('updateAccount', [{ ...toUpdatePayload(account), name: 'Recusada' }]));
        expect(edit.status).toBe(403);
        for (const actor of [buyerSeller, operations]) {
            await expect(service.transfer(actor, { id: account.id, revision: account.revision, seller_id: buyerSeller.userId }))
                .rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
            await expect(service.requestDocumentUpload(actor, { account_id: account.id, file_name: 'teste.pdf',
                content_type: 'application/pdf', size_bytes: 10, category: 'outro' }))
                .rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        }
        await expect(service.transfer(seller, { id: account.id, revision: account.revision, seller_id: otherAdmin.userId }))
            .rejects.toMatchObject({ code: 'CRM_VALIDATION' });

        const blocked = await actorDb.withActor(buyerSeller, async tx => {
            const changed = await tx.execute(sql`UPDATE public.accounts SET name = 'Recusada' WHERE id = ${account.id} RETURNING id`);
            const branches = await tx.execute(sql`UPDATE public.account_branches SET name = 'Recusada' WHERE account_id = ${account.id} RETURNING id`);
            return [changed.rowCount, branches.rowCount];
        });
        expect(blocked).toEqual([0, 0]);

        const proof = await service.requestDocumentUpload(seller, {
            account_id: account.id, file_name: 'prova.pdf', content_type: 'application/pdf', size_bytes: 10, category: 'outro',
        });
        objects.set(proof.file.object_key, { contentType: 'application/pdf', sizeBytes: 10 });
        const doc = await service.confirmDocumentUpload(seller, { account_id: account.id, file_id: proof.file.id });
        await expect(service.deleteDocument(buyerSeller, { document_id: doc.id }))
            .rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        const blockedDocument = await actorDb.withActor(buyerSeller, tx => tx.execute(sql`
            UPDATE public.account_documents SET deleted_at = now(), deleted_by = ${buyerSeller.userId}
            WHERE id = ${doc.id} RETURNING id
        `));
        expect(blockedDocument.rowCount).toBe(0);
        await expect(service.deleteDocument(seller, { document_id: doc.id })).resolves.toMatchObject({ deleted: true });

        const assigned = await service.transfer(admin, { id: unassigned.id, revision: unassigned.revision, seller_id: buyerSeller.userId });
        expect(assigned).toMatchObject({ responsible_seller_id: buyerSeller.userId, revision: unassigned.revision + 1 });
        await expect(service.update(buyerSeller, { ...toUpdatePayload(assigned), name: 'Atribuída' }))
            .resolves.toMatchObject({ name: 'Atribuída' });
    });

    it('blocks non-admin deletion, prevents deleting accounts with linked contacts/FKs, and explicitly removes branches and documents on clean admin delete', async () => {
        const account = await service.create(admin, {
            name: 'Conta Exclusão Sintética',
            branches: [{ name: 'Filial Temporária' }],
        });

        // Upload and attach an active document to the account.
        const uploadGrant = await service.requestDocumentUpload(admin, {
            account_id: account.id,
            file_name: 'contrato-social.pdf',
            content_type: 'application/pdf',
            size_bytes: 20,
            category: 'contrato_social',
            description: 'Contrato social vigente',
        });
        objects.set(uploadGrant.file.object_key, { contentType: 'application/pdf', sizeBytes: 20 });
        const attachedDoc = await service.confirmDocumentUpload(admin, {
            account_id: account.id,
            file_id: uploadGrant.file.id,
            category: 'contrato_social',
            description: 'Contrato social vigente',
        });

        await expect(service.listDocuments(otherAdmin, { account_id: account.id }))
            .rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(service.getDocumentDownload(otherAdmin, { document_id: attachedDoc.id }))
            .rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(service.deleteDocument(otherAdmin, { document_id: attachedDoc.id }))
            .rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });

        // Seller and Operations receive CRM_FORBIDDEN when trying to delete account or document.
        for (const nonAdmin of [seller, operations]) {
            const handler = createCustomersApi({ requireActor: async () => nonAdmin, accountService: service });
            const accDel = await handler(request('deleteAccount', [{ id: account.id }]));
            expect(accDel.status).toBe(403);
            expect(await accDel.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN' } });

            const docDel = await handler(request('deleteAccountDocument', [{ document_id: attachedDoc.id }]));
            expect(docDel.status).toBe(403);
            expect(await docDel.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN' } });
        }

        // Registered link checker (e.g. Story 5.2 contacts) prevents Admin deletion with CRM_CONFLICT.
        const serviceWithContactLink = createAccountsService({
            runWithActor: actorDb.withActor,
            bucket,
            linkCheckers: [
                async (_tx, id) => ({
                    linked: id === account.id,
                    reason: 'Não é possível excluir a Conta porque há Contatos vinculados.',
                }),
            ],
        });
        await expect(serviceWithContactLink.remove(admin, { id: account.id }))
            .rejects.toMatchObject({ code: 'CRM_CONFLICT' });

        // Real PostgreSQL ON DELETE RESTRICT foreign key (simulating future contacts table) also rolls back cleanly.
        const migrator = database.rolePool('crm_migrator');
        const ops = database.rolePool('crm_ops');
        try {
            await migrator.query(`
                CREATE TABLE public.synthetic_account_contacts_ref (
                    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                    account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE RESTRICT
                )
            `);
            await ops.query(`INSERT INTO public.synthetic_account_contacts_ref (account_id) VALUES ($1)`, [account.id]);

            await expect(service.remove(admin, { id: account.id }))
                .rejects.toMatchObject({ code: 'CRM_CONFLICT' });

            // Branches, document and stored_file must all survive the rolled-back deletion!
            const survived = await service.get(admin, { id: account.id });
            expect(survived.branches).toHaveLength(1);
            expect(await service.listDocuments(admin, { account_id: account.id })).toHaveLength(1);
        } finally {
            await migrator.query('DROP TABLE IF EXISTS public.synthetic_account_contacts_ref');
            await migrator.end();
            await ops.end();
        }

        // Without external links, Admin deletes the account: branches removed, account_documents removed, stored_files soft-deleted, all audited.
        const deleted = await service.remove(admin, { id: account.id });
        expect(deleted).toEqual({ id: account.id, deleted: true });
        await expect(service.get(admin, { id: account.id })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });

        const verifyOps = database.rolePool('crm_ops');
        try {
            const branchesLeft = await verifyOps.query('SELECT id FROM public.account_branches WHERE account_id = $1', [account.id]);
            expect(branchesLeft.rows).toEqual([]);
            const docsLeft = await verifyOps.query('SELECT id FROM public.account_documents WHERE account_id = $1', [account.id]);
            expect(docsLeft.rows).toEqual([]);
            const storedFile = await verifyOps.query<{ status: string; deleted_by: string | null }>(
                'SELECT status, deleted_by FROM public.stored_files WHERE id = $1',
                [uploadGrant.file.id],
            );
            expect(storedFile.rows).toEqual([{ status: 'deleted', deleted_by: admin.userId }]);
        } finally {
            await verifyOps.end();
        }

        const events = await actorDb.withActor(admin, listAuditEvents);
        expect(events.some((event) => event.action === 'account.deleted' && event.entity_id === account.id)).toBe(true);
        expect(events.some((event) => event.action === 'file.deleted' && event.entity_id === uploadGrant.file.id)).toBe(true);
    });

    it('rejects strict-schema extra fields, invalid origins and unauthenticated requests', async () => {
        const handler = createCustomersApi({ requireActor: async () => admin, accountService: service });
        const injected = await handler(request('createAccount', [{ name: 'Extra', organization_id: otherOrg }]));
        expect(injected.status).toBe(400);

        const wrongOrigin = await handler(request('createAccount', [{ name: 'Origem Inválida' }], 'https://other.synthetic.invalid'));
        expect(wrongOrigin.status).toBe(403);
        expect(await wrongOrigin.json()).toMatchObject({ error: { code: 'CRM_FORBIDDEN_ORIGIN' } });

        const unauthenticated = await createCustomersApi()(request('getAccounts'));
        expect(unauthenticated.status).toBe(401);
        expect(await unauthenticated.json()).toMatchObject({ error: { code: 'CRM_UNAUTHENTICATED' } });
    });

    it.skipIf(!minioEndpoint)('uploads, confirms, lists, downloads and soft-deletes an account document on local MinIO', async () => {
        if (
            !minioEndpoint
            || !['http:', 'https:'].includes(new URL(minioEndpoint).protocol)
            || !['127.0.0.1', 'localhost'].includes(new URL(minioEndpoint).hostname)
        ) {
            throw new Error('CRM_STORAGE_MINIO_UNSAFE_TARGET: only local MinIO is allowed');
        }
        const accessKeyId = process.env.CRM_STORAGE_MINIO_ACCESS_KEY;
        const secretAccessKey = process.env.CRM_STORAGE_MINIO_SECRET_KEY;
        if (!accessKeyId || !secretAccessKey) {
            throw new Error('CRM_STORAGE_MINIO_REQUIRED: missing synthetic credentials');
        }

        const bucketName = `crm-acc-${randomUUID()}`;
        const region = 'us-east-1';
        const client = new S3Client({
            endpoint: minioEndpoint,
            region,
            forcePathStyle: true,
            credentials: { accessKeyId, secretAccessKey },
            requestChecksumCalculation: 'WHEN_REQUIRED',
        });
        const repository = createS3StorageBucketRepository({
            env: {
                S3_ENDPOINT: minioEndpoint,
                S3_BUCKET: bucketName,
                S3_REGION: region,
                S3_ACCESS_KEY_ID: accessKeyId,
                S3_SECRET_ACCESS_KEY: secretAccessKey,
                S3_FORCE_PATH_STYLE: 'true',
            },
        });

        let objectKey: string | undefined;
        let createdBucket = false;
        try {
            await client.send(new CreateBucketCommand({ Bucket: bucketName }));
            createdBucket = true;
            const realService = createAccountsService({ runWithActor: actorDb.withActor, bucket: repository });
            const account = await realService.create(seller, { name: 'Conta MinIO Sintética' });
            const payload = Buffer.from('%PDF-1.4\nsynthetic-account-doc\n', 'utf8');

            const grant = await realService.requestDocumentUpload(seller, {
                account_id: account.id,
                file_name: 'cartao-cnpj.pdf',
                content_type: 'application/pdf',
                size_bytes: payload.length,
                category: 'fiscal',
                description: 'Documento fiscal sintético',
            });
            objectKey = grant.file.object_key;
            expect(objectKey.startsWith(`${org}/account/${account.id}/`)).toBe(true);

            const putRes = await fetch(grant.upload_url, {
                method: grant.method,
                headers: grant.required_headers,
                body: payload,
            });
            expect(putRes.ok).toBe(true);

            const doc = await realService.confirmDocumentUpload(seller, {
                account_id: account.id,
                file_id: grant.file.id,
                category: 'fiscal',
                description: 'Documento fiscal sintético',
            });
            expect(doc.file_name).toBe('cartao-cnpj.pdf');

            // Operations can list and download the confirmed document.
            const listed = await realService.listDocuments(operations, { account_id: account.id });
            expect(listed.map((item) => item.id)).toEqual([doc.id]);

            const download = await realService.getDocumentDownload(operations, { document_id: doc.id });
            const getRes = await fetch(download.download_url);
            expect(getRes.ok).toBe(true);
            expect(Buffer.from(await getRes.arrayBuffer())).toEqual(payload);

            // Admin soft-deletes the document; it disappears from active listings.
            await realService.deleteDocument(admin, { document_id: doc.id });
            expect(await realService.listDocuments(admin, { account_id: account.id })).toEqual([]);
        } finally {
            try {
                if (objectKey) await client.send(new DeleteObjectCommand({ Bucket: bucketName, Key: objectKey }));
                if (createdBucket) await client.send(new DeleteBucketCommand({ Bucket: bucketName }));
            } finally {
                repository.close();
                client.destroy();
            }
        }
    }, 30_000);
});
