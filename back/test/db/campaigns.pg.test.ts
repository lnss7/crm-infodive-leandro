import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CampaignCreate } from '../../src/contracts/campaign';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { createCampaignService } from '../../src/services/CampaignService';
import { pgDsn, useFoundationDatabase } from './pg-harness';
import { assertDatabaseSchemaCompliance } from './schema-guards';

describe.skipIf(!pgDsn)('campaigns, RLS, progress and transactional audit (Story 9.6)', () => {
    const database = useFoundationDatabase();
    const orgA = randomUUID();
    const orgB = randomUUID();
    let ops: Pool;
    let root: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let service: ReturnType<typeof createCampaignService>;
    let admin: Actor;
    let foreignAdmin: Actor;
    let sellerA: Actor;
    let sellerB: Actor;
    let operations: Actor;

    async function seedActor(organizationId: string, role: Actor['role'], name: string) {
        const email = `${randomUUID()}@example.invalid`;
        await ops.query(`INSERT INTO public.profiles (organization_id, name, email, role) VALUES ($1, $2, $3, $4)`,
            [organizationId, name, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }

    const fields: CampaignCreate = {
        name: 'Campanha sintética', description: 'Dados sintéticos', start_date: '2027-03-01', end_date: '2027-03-31',
        target_cents: 100_000, currency: 'BRL', active: true,
    };

    /** Winning is Story 6.5 and crm_app cannot set won_at yet, so won rows are seeded by crm_ops. */
    async function seedWon(owner: Actor, value: string, wonAt: string, currency = 'BRL') {
        await ops.query(`INSERT INTO public.deals
            (organization_id, owner_id, title, company, value, currency, stage, won_at)
            VALUES ($1, $2, 'Oportunidade sintética', 'Empresa sintética', $3, $4, 'won', $5)`,
        [owner.organizationId, owner.userId, value, currency, wonAt]);
    }

    const progressOf = async (actor: Actor, id: string) =>
        (await service.list(actor)).campaigns.find((campaign) => campaign.id === id)?.progress;

    beforeAll(async () => {
        ops = database.rolePool('crm_ops');
        root = database.rolePool();
        await ops.query(`INSERT INTO public.organizations (id, name, slug)
            VALUES ($1, 'Synthetic campaigns A', $2), ($3, 'Synthetic campaigns B', $4)`, [orgA, orgA, orgB, orgB]);
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        admin = await seedActor(orgA, 'admin', 'Admin Sintético');
        sellerA = await seedActor(orgA, 'vendedor', 'Vendedor Alfa');
        sellerB = await seedActor(orgA, 'vendedor', 'Vendedor Beta');
        operations = await seedActor(orgA, 'operacoes', 'Operações Sintético');
        foreignAdmin = await seedActor(orgB, 'admin', 'Admin Externo');
        service = createCampaignService({ runWithActor: app.withActor });
    });

    it('passes the catalog guards with FORCE RLS and refuses writes without an actor', async () => {
        await expect(assertDatabaseSchemaCompliance(root)).resolves.toBeUndefined();
        const table = await root.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class
            WHERE oid = 'public.campaigns'::regclass`);
        expect(table.rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
        const raw = database.rolePool('crm_app');
        await expect(raw.query(`INSERT INTO public.campaigns (name, start_date, end_date, target, currency)
            VALUES ('Sem ator', '2027-01-01', '2027-01-02', 1, 'BRL')`)).rejects.toMatchObject({ code: '42501' });
    });

    it('stores numeric(14,2) and calendar dates, and audits create, update and delete', async () => {
        const created = await service.create(admin, { ...fields, target_cents: 123_456 });
        expect(created).toMatchObject({ start_date: '2027-03-01', end_date: '2027-03-31', target_cents: 123_456, revision: 0 });
        const stored = await ops.query(`SELECT organization_id, target FROM public.campaigns WHERE id = $1`, [created.id]);
        expect(stored.rows).toEqual([{ organization_id: orgA, target: '1234.56' }]);

        const updated = await service.update(admin, created.id, { ...fields, name: 'Renomeada', revision: 0 });
        expect(updated).toMatchObject({ name: 'Renomeada', target_cents: 100_000, revision: 1 });
        await expect(service.update(admin, created.id, { ...fields, revision: 0 })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        await expect(service.delete(admin, created.id, 0)).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        await expect(service.delete(admin, created.id, 1)).resolves.toEqual({ id: created.id });

        const audit = (await root.query(`SELECT action, actor_id, "before", "after" FROM public.audit_events
            WHERE entity_id = $1 ORDER BY occurred_at`, [created.id])).rows;
        expect(audit.map((event) => event.action)).toEqual(['campaign.created', 'campaign.updated', 'campaign.deleted']);
        expect(audit.every((event) => event.actor_id === admin.userId)).toBe(true);
        expect(audit[1].before.name).toBe(fields.name);
        expect(audit[1].after.name).toBe('Renomeada');
    });

    it('stores coherent rules only for local products and restricts their writes to Admin', async () => {
        const productId = randomUUID();
        const foreignProductId = randomUUID();
        await ops.query(`INSERT INTO products (id, organization_id, name, sku, brand)
            VALUES ($1, $2, 'Produto sintético', 'SYN', 'Marca'), ($3, $4, 'Produto externo', 'SYN', 'Marca')`,
        [productId, orgA, foreignProductId, orgB]);
        const extra = { ...fields, rule_type: 'extra_percent', product_id: productId, extra_rate_bps: 250 };
        await expect(service.create(admin, { ...extra, product_id: foreignProductId })).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        const campaign = await service.create(admin, extra);
        expect(campaign).toMatchObject({ rule_type: 'extra_percent', product_id: productId, extra_rate_bps: 250, bonus_cents: null });
        await expect(app.withActor(admin, (tx) => tx.execute(sql`
            UPDATE campaigns SET extra_rate_bps = NULL WHERE id = ${campaign.id}`)))
            .rejects.toMatchObject({ cause: { code: '23514' } });
        await expect(app.withActor(admin, (tx) => tx.execute(sql`
            UPDATE campaigns SET product_id = ${foreignProductId} WHERE id = ${campaign.id}`)))
            .rejects.toMatchObject({ cause: { code: '23503' } });
        for (const actor of [sellerA, foreignAdmin]) {
            const result = await app.withActor(actor, (tx) => tx.execute(sql`
                UPDATE campaigns SET extra_rate_bps = 300 WHERE id = ${campaign.id}`));
            expect(result.rowCount).toBe(0);
        }
        const updated = await service.update(admin, campaign.id, { ...fields, revision: campaign.revision,
            rule_type: 'goal_bonus', bonus_cents: 50_000 });
        expect(updated).toMatchObject({ rule_type: 'goal_bonus', bonus_cents: 50_000, product_id: null, extra_rate_bps: null });
        const audit = await root.query(`SELECT "before", "after" FROM audit_events
            WHERE entity_id = $1 AND action = 'campaign.updated'`, [campaign.id]);
        expect(audit.rows).toMatchObject([{ before: { rule_type: 'extra_percent' }, after: { rule_type: 'goal_bonus', bonus_cents: 50_000 } }]);
    });

    it('gives the Admin the team total and each Seller only their own contribution', async () => {
        const campaign = await service.create(admin, fields);
        await seedWon(sellerA, '100.00', '2027-03-10T12:00:00Z');
        await seedWon(sellerB, '250.00', '2027-04-01T02:00:00Z'); // still 31/03 in São Paulo
        await seedWon(sellerA, '999.00', '2027-04-02T12:00:00Z'); // after the period
        await seedWon(sellerA, '999.00', '2027-03-10T12:00:00Z', 'USD');

        expect((await service.list(admin)).scope).toBe('team');
        expect(await progressOf(admin, campaign.id)).toEqual({ achieved_cents: 35_000, percent_bps: 3500, opportunity_count: 2 });
        expect((await service.list(sellerA)).scope).toBe('own');
        expect(await progressOf(sellerA, campaign.id)).toEqual({ achieved_cents: 10_000, percent_bps: 1000, opportunity_count: 1 });
        expect(await progressOf(sellerB, campaign.id)).toMatchObject({ achieved_cents: 25_000 });
        // 13.9: a cancelled sale leaves the Campaign progress.
        await ops.query(`UPDATE deals SET cancelled_at = now(), cancelled_by = $2, cancel_reason = 'Motivo sintético'
            WHERE owner_id = $1 AND value = 100`, [sellerA.userId, admin.userId]);
        expect(await progressOf(sellerA, campaign.id)).toEqual({ achieved_cents: 0, percent_bps: 0, opportunity_count: 0 });
        expect((await service.list(foreignAdmin)).campaigns).toEqual([]);
        await expect(service.list(operations)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
    });

    it('hides inactive campaigns from Sellers and everything from Operations, in the database too', async () => {
        const active = await service.create(admin, fields);
        const inactive = await service.create(admin, { ...fields, active: false });
        const visibleTo = async (actor: Actor) => (await app.withActor(actor, (tx) => tx.execute(sql`
            SELECT id FROM public.campaigns WHERE id IN (${active.id}::uuid, ${inactive.id}::uuid)`))).rows.map((row) => row.id);

        expect(await visibleTo(admin)).toHaveLength(2);
        expect(await visibleTo(sellerA)).toEqual([active.id]);
        expect(await visibleTo(operations)).toEqual([]);
        expect(await visibleTo(foreignAdmin)).toEqual([]);
        expect((await service.list(sellerA)).campaigns.map((campaign) => campaign.id)).not.toContain(inactive.id);
        await expect(service.update(foreignAdmin, active.id, { ...fields, revision: 0 }))
            .rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });

        for (const actor of [sellerA, operations]) {
            await expect(app.withActor(actor, (tx) => tx.execute(sql`INSERT INTO public.campaigns
                (name, start_date, end_date, target, currency) VALUES ('Forjada', '2027-01-01', '2027-01-02', 1, 'BRL')`)))
                .rejects.toMatchObject({ cause: { code: '42501' } });
            const changed = await app.withActor(actor, (tx) => tx.execute(sql`
                UPDATE public.campaigns SET target = 1 WHERE id = ${active.id}::uuid RETURNING id`));
            const removed = await app.withActor(actor, (tx) => tx.execute(sql`
                DELETE FROM public.campaigns WHERE id = ${active.id}::uuid RETURNING id`));
            expect([...changed.rows, ...removed.rows]).toEqual([]);
        }
    });
});
