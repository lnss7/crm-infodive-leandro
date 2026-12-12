import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLeadsApi } from '../../src/api/leads';
import { createActorDatabase, type Actor, type ActorIdentity } from '../../src/db/actor';
import { createLeadsService } from '../../src/services/LeadService';
import { createTeamService } from '../../src/services/TeamService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('leads strict contract, own-scope RLS, audit and portfolio transfer (Story 5.4)', () => {
    const database = useFoundationDatabase();
    let ops: Pool;
    let fixtures: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let leadsService: ReturnType<typeof createLeadsService>;
    let teamService: ReturnType<typeof createTeamService>;
    let org: string;
    let otherOrg: string;
    let admin: Actor;
    let sellerA: Actor;
    let sellerB: Actor;
    let operations: Actor;
    let foreignAdmin: Actor;

    async function seedOrganization() {
        const id = randomUUID();
        await ops.query(`INSERT INTO public.organizations (id, name, slug) VALUES ($1, 'Synthetic leads org', $2)`, [id, id]);
        return id;
    }

    async function seedActor(organizationId: string, role: Actor['role'], name: string) {
        const id = randomUUID();
        const email = `${id}@example.invalid`;
        await ops.query(
            `INSERT INTO public.profiles (id, organization_id, name, email, role) VALUES ($1, $2, $3, $4, $5)`,
            [id, organizationId, name, email, role],
        );
        const identity: ActorIdentity = { authUserId: randomUUID(), msOid: randomUUID(), email };
        return await app.resolveActor(identity);
    }

    async function auditEventsFor(entityId: string, action: string) {
        return (await fixtures.query(
            `SELECT * FROM public.audit_events WHERE entity_id = $1 AND action = $2 ORDER BY occurred_at`,
            [entityId, action],
        )).rows;
    }

    const request = (op: string, args: unknown[], key?: string) => new Request('http://localhost/api/crm/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', ...(key ? { 'Idempotency-Key': key } : {}) },
        body: JSON.stringify({ op, args }),
    });

    beforeAll(async () => {
        ops = database.rolePool('crm_ops');
        fixtures = database.rolePool();
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());

        org = await seedOrganization();
        otherOrg = await seedOrganization();
        admin = await seedActor(org, 'admin', 'Admin Sintético');
        sellerA = await seedActor(org, 'vendedor', 'Vendedor Alfa');
        sellerB = await seedActor(org, 'vendedor', 'Vendedor Beta');
        operations = await seedActor(org, 'operacoes', 'Operações Sintético');
        foreignAdmin = await seedActor(otherOrg, 'admin', 'Admin Externo');

        leadsService = createLeadsService({ runWithActor: app.withActor });
        teamService = createTeamService({ runWithActor: app.withActor });
    });

    it('rejects out-of-contract fields with CRM_VALIDATION via API and persists nothing', async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        try {
            const api = createLeadsApi({ requestActor: async () => sellerA, service: leadsService });
            const email = `rejected-${randomUUID()}@example.invalid`;
            const response = await api(request('createLead', [{
                company: 'Empresa Injeção',
                contact_name: 'Contato Injeção',
                email,
                organization_id: otherOrg,
                owner_id: sellerB.userId,
            }]));
            expect(response.status).toBe(400);
            expect(await response.json()).toMatchObject({ ok: false, error: { code: 'CRM_VALIDATION' } });

            const persisted = await ops.query(`SELECT id FROM public.leads WHERE email = $1`, [email]);
            expect(persisted.rows).toHaveLength(0);
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('creates normalized leads with audit in the same transaction and isolates vendedor own-scope and tenants', async () => {
        const leadA = await leadsService.create(sellerA, {
            company: 'empresa alfa da silva',
            contact_name: 'joao da silva',
            email: `alfa-${randomUUID()}@example.invalid`,
            phone: '11999990001',
            interest: 'servidores ibm power',
        });
        const leadB = await leadsService.create(sellerB, {
            company: 'empresa beta',
            contact_name: 'maria souza',
            email: `beta-${randomUUID()}@example.invalid`,
        });
        const foreignLead = await leadsService.create(foreignAdmin, {
            company: 'empresa externa',
            contact_name: 'contato externo',
            email: `foreign-${randomUUID()}@example.invalid`,
        });

        expect(leadA.owner_id).toBe(sellerA.userId);
        expect(leadA.owner).toBe('Vendedor Alfa');
        expect(leadA.company).toBe('Empresa Alfa da Silva');
        expect(leadA.phone).toBe('(11) 99999-0001');
        expect(leadA.status).toBe('Novo');
        expect(leadB.phone).toBe('');
        expect(await auditEventsFor(leadA.id, 'lead.created')).toHaveLength(1);

        // Vendedor sees only own leads
        const sellerAList = await leadsService.list(sellerA);
        expect(sellerAList.map((item) => item.id)).toContain(leadA.id);
        expect(sellerAList.map((item) => item.id)).not.toContain(leadB.id);
        expect(sellerAList.map((item) => item.id)).not.toContain(foreignLead.id);

        // Direct SQL under Vendedor RLS also hides sellerB's lead
        const rawSellerRows = await app.withActor(sellerA, (tx) => tx.execute(sql`SELECT id FROM public.leads`));
        expect(rawSellerRows.rows.map((row) => row.id)).not.toContain(leadB.id);

        // Vendedor A cannot update Vendedor B's lead
        await expect(leadsService.update(sellerA, leadB.id, { status: 'Qualificado' }))
            .rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });

        // Admin sees all leads of the same Organization, never foreign Organization
        const adminList = await leadsService.list(admin);
        expect(adminList.map((item) => item.id)).toEqual(expect.arrayContaining([leadA.id, leadB.id]));
        expect(adminList.map((item) => item.id)).not.toContain(foreignLead.id);

        // Operacoes gets CRM_FORBIDDEN in service and 0 rows under RLS
        await expect(leadsService.list(operations)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        const rawOpsRows = await app.withActor(operations, (tx) => tx.execute(sql`SELECT id FROM public.leads`));
        expect(rawOpsRows.rows).toHaveLength(0);
    });

    describe('lead conversion', () => {
        function convert(actor: Actor, id: string, details: object, key = randomUUID()) {
            const api = createLeadsApi({ requestActor: async () => actor, service: leadsService, runWithActor: app.withActor });
            return api(request('convertLead', [id, details], key));
        }

        function createLead() {
            return leadsService.create(sellerA, {
                company: 'Empresa Sintética',
                contact_name: 'Contato Sintético',
                email: randomUUID() + '@example.invalid',
            });
        }

        beforeEach(() => {
            vi.stubEnv('SITE_URL', 'http://localhost');
            vi.stubEnv('CRM_REQUEST_HASH_SECRET', 'synthetic-test-value'.repeat(3));
        });
        afterEach(() => vi.unstubAllEnvs());

        it('authorizes owner or Admin and replays concurrent requests and new keys without duplicating', async () => {
            const lead = await createLead();
            const details = { cnpj: '04252011000110' };

            expect((await convert(sellerB, lead.id, details)).status).toBe(404);
            expect((await convert(foreignAdmin, lead.id, details)).status).toBe(404);
            expect((await convert(operations, lead.id, details)).status).toBe(403);
            expect((await convert(sellerA, lead.id, { ...details, owner_id: sellerB.userId })).status).toBe(400);

            const key = randomUUID();
            const responses = await Promise.all([
                convert(admin, lead.id, details, key),
                convert(admin, lead.id, details, key),
                convert(sellerA, lead.id, details),
            ]);
            const receipts = await Promise.all(responses.map(response => response.json()));
            expect(responses.map(response => response.status)).toEqual([200, 200, 200]);
            expect(receipts[0]).toMatchObject({ ok: true, data: {
                account_id: expect.any(String), contact_id: expect.any(String), deal_id: expect.any(String),
            } });
            expect(receipts[1]).toEqual(receipts[0]);
            expect(receipts[2]).toEqual(receipts[0]);
            expect((await convert(admin, lead.id, { ...details, city: 'Outra cidade' }, key)).status).toBe(409);

            const receipt = receipts[0].data;
            expect((await ops.query(
                'SELECT account_id, owner_id, stage FROM public.deals WHERE id = $1', [receipt.deal_id],
            )).rows).toEqual([{ account_id: receipt.account_id, owner_id: sellerA.userId, stage: 'qualification' }]);
            expect((await ops.query(
                'SELECT id, is_primary FROM public.contacts WHERE account_id = $1', [receipt.account_id],
            )).rows).toEqual([{ id: receipt.contact_id, is_primary: true }]);
            expect((await leadsService.list(sellerA)).find(row => row.id === lead.id)?.status).toBe('Convertido');
            expect(await auditEventsFor(lead.id, 'lead.converted')).toHaveLength(1);

            const duplicate = await createLead();
            const conflict = await convert(sellerA, duplicate.id, { cnpj: '04.252.011/0001-10' });
            expect(conflict.status).toBe(409);
            expect(await conflict.json()).toMatchObject({ ok: false, error: { code: 'CRM_CONFLICT' } });
            expect((await leadsService.list(sellerA)).find(row => row.id === duplicate.id)?.status).toBe('Novo');
            expect(await auditEventsFor(duplicate.id, 'lead.converted')).toHaveLength(0);
        });

        it('rolls back account, contact, opportunity and lead update when the last audit fails', async () => {
            const lead = await createLead();
            const details = { cnpj: '11444777000161' };
            const key = randomUUID();
            const counts = async () => (await ops.query(
                'SELECT (SELECT count(*) FROM public.accounts WHERE organization_id = $1) AS accounts, '
                + '(SELECT count(*) FROM public.contacts WHERE organization_id = $1) AS contacts, '
                + '(SELECT count(*) FROM public.deals WHERE organization_id = $1) AS deals', [org],
            )).rows[0];
            const before = await counts();

            await fixtures.query("ALTER TABLE public.audit_events ADD CONSTRAINT synthetic_conversion_fail CHECK (action <> 'lead.converted') NOT VALID");
            try {
                expect((await convert(sellerA, lead.id, details, key)).status).toBe(500);
                expect(await counts()).toEqual(before);
                expect((await leadsService.list(sellerA)).find(row => row.id === lead.id)?.status).toBe('Novo');
                expect(await auditEventsFor(lead.id, 'lead.converted')).toHaveLength(0);
            } finally {
                await fixtures.query('ALTER TABLE public.audit_events DROP CONSTRAINT synthetic_conversion_fail');
            }
            expect((await convert(sellerA, lead.id, details, key)).status).toBe(200);
        });
    });

    it('updates leads with transactional audit and rolls back both when audit insert fails', async () => {
        const lead = await leadsService.create(sellerA, {
            company: 'Empresa Update',
            contact_name: 'Contato Update',
            email: `update-${randomUUID()}@example.invalid`,
        });

        const updated = await leadsService.update(sellerA, lead.id, { status: 'Qualificado', phone: '1133334444' });
        expect(updated.status).toBe('Qualificado');
        expect(updated.phone).toBe('(11) 3333-4444');
        const updateAudit = await auditEventsFor(lead.id, 'lead.updated');
        expect(updateAudit).toHaveLength(1);
        expect(updateAudit[0].before.status).toBe('Novo');
        expect(updateAudit[0].after.status).toBe('Qualificado');

        await fixtures.query(`ALTER TABLE public.audit_events ADD CONSTRAINT synthetic_lead_audit_fail CHECK (action <> 'lead.updated') NOT VALID`);
        try {
            await expect(leadsService.update(sellerA, lead.id, { status: 'Perdido' }))
                .rejects.toMatchObject({ cause: { code: '23514' } });
            const persisted = (await ops.query(`SELECT status FROM public.leads WHERE id = $1`, [lead.id])).rows[0];
            expect(persisted.status).toBe('Qualificado');
        } finally {
            await fixtures.query(`ALTER TABLE public.audit_events DROP CONSTRAINT synthetic_lead_audit_fail`);
        }
    });

    it('allows Admin to delete only unlinked leads and blocks deleting Converted leads in service and RLS', async () => {
        const openLead = await leadsService.create(sellerA, {
            company: 'Empresa Excluir',
            contact_name: 'Contato Excluir',
            email: `del-open-${randomUUID()}@example.invalid`,
        });
        const convertedLead = await leadsService.create(sellerA, {
            company: 'Empresa Convertida',
            contact_name: 'Contato Convertido',
            email: `del-conv-${randomUUID()}@example.invalid`,
        });
        await ops.query(`UPDATE public.leads SET status = 'Convertido' WHERE id = $1`, [convertedLead.id]);

        // Vendedor and Operacoes cannot delete
        await expect(leadsService.delete(sellerA, openLead.id)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(leadsService.delete(operations, openLead.id)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });

        // Admin cannot edit or delete a Converted lead (FR-3: unlinked only)
        await expect(leadsService.update(admin, convertedLead.id, { company: 'Tentativa' }))
            .rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        await expect(leadsService.delete(admin, convertedLead.id))
            .rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        expect(await auditEventsFor(convertedLead.id, 'lead.deleted')).toHaveLength(0);

        // Even direct SQL DELETE as Admin via crm_app is blocked by RLS policy for Convertido
        const directDelete = await app.withActor(admin, (tx) => tx.execute(sql`
            DELETE FROM public.leads WHERE id = ${convertedLead.id}::uuid RETURNING id
        `));
        expect(directDelete.rows).toHaveLength(0);
        expect((await ops.query(`SELECT id FROM public.leads WHERE id = $1`, [convertedLead.id])).rows).toHaveLength(1);

        // Admin can delete unlinked lead and logs lead.deleted in the same transaction
        await expect(leadsService.delete(admin, openLead.id)).resolves.toEqual({ id: openLead.id });
        expect((await ops.query(`SELECT id FROM public.leads WHERE id = $1`, [openLead.id])).rows).toHaveLength(0);
        expect(await auditEventsFor(openLead.id, 'lead.deleted')).toHaveLength(1);
    });

    it('transfers only open Leads (Novo, Qualificado) on user archive and keeps Convertido/Perdido with the archived owner', async () => {
        const leavingSeller = await seedActor(org, 'vendedor', 'Vendedor Saindo');
        const heirSeller = await seedActor(org, 'vendedor', 'Vendedor Herdeiro');

        const novo = await leadsService.create(leavingSeller, {
            company: 'Lead Novo', contact_name: 'Contato 1', email: `novo-${randomUUID()}@example.invalid`, status: 'Novo',
        });
        const qualificado = await leadsService.create(leavingSeller, {
            company: 'Lead Qualificado', contact_name: 'Contato 2', email: `qual-${randomUUID()}@example.invalid`, status: 'Qualificado',
        });
        const perdido = await leadsService.create(leavingSeller, {
            company: 'Lead Perdido', contact_name: 'Contato 3', email: `perd-${randomUUID()}@example.invalid`, status: 'Perdido',
        });
        const convertido = await leadsService.create(leavingSeller, {
            company: 'Lead Convertido', contact_name: 'Contato 4', email: `conv-${randomUUID()}@example.invalid`,
        });
        await ops.query(`UPDATE public.leads SET status = 'Convertido' WHERE id = $1`, [convertido.id]);

        const archiveResult = await teamService.archive(admin, { id: leavingSeller.userId, heirId: heirSeller.userId });
        expect(archiveResult.member.status).toBe('archived');
        expect(archiveResult.transfers).toEqual([{ domain: 'leads', count: 2 }, { domain: 'accounts', count: 0 }, { domain: 'opportunities', count: 0 }]);

        const rows = (await ops.query(
            `SELECT id, status, owner_id FROM public.leads WHERE id = ANY($1::uuid[])`,
            [[novo.id, qualificado.id, perdido.id, convertido.id]],
        )).rows as Array<{ id: string; status: string; owner_id: string }>;
        const byId = new Map(rows.map((row) => [row.id, row]));

        expect(byId.get(novo.id)?.owner_id).toBe(heirSeller.userId);
        expect(byId.get(qualificado.id)?.owner_id).toBe(heirSeller.userId);
        expect(byId.get(perdido.id)?.owner_id).toBe(leavingSeller.userId);
        expect(byId.get(convertido.id)?.owner_id).toBe(leavingSeller.userId);

        // Heir now sees the transferred open leads in their own scope
        const heirLeads = await leadsService.list(heirSeller);
        expect(heirLeads.map((item) => item.id)).toEqual(expect.arrayContaining([novo.id, qualificado.id]));
        expect(heirLeads.map((item) => item.id)).not.toContain(perdido.id);
        expect(heirLeads.map((item) => item.id)).not.toContain(convertido.id);

        const archiveAudit = await auditEventsFor(leavingSeller.userId, 'profile.archived');
        expect(archiveAudit).toHaveLength(1);
        expect(archiveAudit[0].after.details.transfers).toEqual([{ domain: 'leads', count: 2 }, { domain: 'accounts', count: 0 }, { domain: 'opportunities', count: 0 }]);
    });

    it('rejects writes without actor context (AD-17) via RLS/trigger', async () => {
        const rawApp = database.rolePool('crm_app');
        await expect(rawApp.query(
            `INSERT INTO public.leads (organization_id, owner_id, company, contact_name, email)
             VALUES ($1, $2, 'Sem Ator', 'Sem Ator', $3)`,
            [org, sellerA.userId, `noactor-${randomUUID()}@example.invalid`],
        )).rejects.toMatchObject({ code: '42501' });
    });
});
