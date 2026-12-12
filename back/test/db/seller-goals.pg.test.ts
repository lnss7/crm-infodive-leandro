import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SellerGoalCreate } from '../../src/contracts/seller-goals';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { canAccessPermission } from '../../src/domain/permission-matrix';
import { createSellerGoal } from '../../src/repositories/seller-goals-repository';
import { createSellerGoalsService } from '../../src/services/SellerGoalsService';
import { pgDsn, useFoundationDatabase } from './pg-harness';
import { assertDatabaseSchemaCompliance } from './schema-guards';

describe.skipIf(!pgDsn)('seller goals, RLS and transactional audit (Story 9.5)', () => {
    const database = useFoundationDatabase();
    const orgA = randomUUID();
    const orgB = randomUUID();
    let ops: Pool;
    let root: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let service: ReturnType<typeof createSellerGoalsService>;
    let admin: Actor;
    let foreignAdmin: Actor;
    let foreignSeller: Actor;
    let sellerA: Actor;
    let sellerB: Actor;
    let operations: Actor;

    async function seedActor(organizationId: string, role: Actor['role'], name: string) {
        const email = `${randomUUID()}@example.invalid`;
        await ops.query(`INSERT INTO public.profiles (organization_id, name, email, role) VALUES ($1, $2, $3, $4)`,
            [organizationId, name, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }

    let nextYear = 2030;
    /** Each call uses its own year, so tests never collide on the unique period. */
    const goalFor = (seller: Actor, overrides: Partial<SellerGoalCreate> = {}): SellerGoalCreate => ({
        seller_id: seller.userId, year: nextYear++, period: 'year', period_number: 1, currency: 'BRL',
        target_cents: 123_456, ...overrides,
    });

    const auditFor = async (id: string) => (await root.query(
        `SELECT action, actor_id, "before", "after" FROM public.audit_events WHERE entity_id = $1 ORDER BY occurred_at`, [id],
    )).rows;

    beforeAll(async () => {
        ops = database.rolePool('crm_ops');
        root = database.rolePool();
        await ops.query(`INSERT INTO public.organizations (id, name, slug)
            VALUES ($1, 'Synthetic goals A', $2), ($3, 'Synthetic goals B', $4)`, [orgA, orgA, orgB, orgB]);
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        admin = await seedActor(orgA, 'admin', 'Admin Sintético');
        sellerA = await seedActor(orgA, 'vendedor', 'Vendedor Alfa');
        sellerB = await seedActor(orgA, 'vendedor', 'Vendedor Beta');
        operations = await seedActor(orgA, 'operacoes', 'Operações Sintético');
        foreignAdmin = await seedActor(orgB, 'admin', 'Admin Externo');
        foreignSeller = await seedActor(orgB, 'vendedor', 'Vendedor Externo');
        service = createSellerGoalsService({ runWithActor: app.withActor });
    });

    it('passes the catalog guards with FORCE RLS and refuses writes without an actor', async () => {
        await expect(assertDatabaseSchemaCompliance(root)).resolves.toBeUndefined();
        const table = await root.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class
            WHERE oid = 'public.seller_goals'::regclass`);
        expect(table.rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
        const raw = database.rolePool('crm_app');
        await expect(raw.query(`INSERT INTO public.seller_goals (seller_id, year, period, period_number, currency, target)
            VALUES ($1, 2027, 'year', 1, 'BRL', 1)`, [sellerA.userId])).rejects.toMatchObject({ code: '42501' });
    });

    it('stores numeric(14,2), returns cents and audits create, update and delete', async () => {
        const created = await service.create(admin, goalFor(sellerA));
        expect(created).toMatchObject({ seller_name: 'Vendedor Alfa', target_cents: 123_456, revision: 0 });
        const stored = await ops.query(`SELECT organization_id, target FROM public.seller_goals WHERE id = $1`, [created.id]);
        expect(stored.rows).toEqual([{ organization_id: orgA, target: '1234.56' }]);

        const updated = await service.update(admin, created.id, { target_cents: 5, revision: 0 });
        expect(updated).toMatchObject({ target_cents: 5, revision: 1 });
        await expect(service.update(admin, created.id, { target_cents: 9, revision: 0 }))
            .rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        await expect(service.delete(admin, created.id, 0)).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        await expect(service.delete(admin, created.id, 1)).resolves.toEqual({ id: created.id });

        const audit = await auditFor(created.id);
        expect(audit.map((event) => event.action))
            .toEqual(['seller_goal.created', 'seller_goal.updated', 'seller_goal.deleted']);
        expect(audit.every((event) => event.actor_id === admin.userId)).toBe(true);
        expect(audit[1].before.target_cents).toBe(123_456);
        expect(audit[1].after.target_cents).toBe(5);
    });

    it('allows one goal per Seller, period and currency', async () => {
        const goal = goalFor(sellerA, { period: 'month', period_number: 3 });
        await service.create(admin, goal);
        await expect(service.create(admin, goal)).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        await expect(service.create(admin, { ...goal, currency: 'USD' })).resolves.toMatchObject({ currency: 'USD' });
        await expect(service.create(admin, { ...goal, period_number: 4 })).resolves.toMatchObject({ period_number: 4 });
    });

    it('accepts goals only for an active Seller of the same Organization', async () => {
        await expect(service.create(admin, goalFor(operations))).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        await expect(service.create(admin, goalFor(admin))).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        await expect(service.create(foreignAdmin, goalFor(sellerA))).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        expect((await service.sellers(admin)).map((seller) => seller.name)).toEqual(['Vendedor Alfa', 'Vendedor Beta']);
    });

    it('matches the permission matrix in the database for every role', async () => {
        const own = await service.create(admin, goalFor(sellerA));
        const other = await service.create(admin, goalFor(sellerB));

        expect((await service.list(sellerA, {})).map((goal) => goal.id)).toContain(own.id);
        expect((await service.list(sellerA, {})).every((goal) => goal.seller_id === sellerA.userId)).toBe(true);
        await expect(service.list(operations, {})).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        expect(await service.list(foreignAdmin, {})).toEqual([]);
        await expect(service.update(foreignAdmin, own.id, { target_cents: 1, revision: 0 }))
            .rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });

        for (const actor of [admin, sellerA, operations, foreignAdmin]) {
            const visible = await app.withActor(actor, (tx) => tx.execute(sql`
                SELECT id FROM public.seller_goals WHERE id IN (${own.id}::uuid, ${other.id}::uuid)`));
            const ids = visible.rows.map((row) => row.id);
            for (const goal of [own, other]) {
                expect(ids.includes(goal.id)).toBe(actor !== foreignAdmin
                    && canAccessPermission(actor, 'goals:read', { organizationId: orgA, ownerId: goal.seller_id }));
            }
        }

        for (const actor of [sellerA, operations]) {
            await expect(app.withActor(actor, (tx) => tx.execute(sql`INSERT INTO public.seller_goals
                (seller_id, year, period, period_number, currency, target)
                VALUES (${sellerA.userId}::uuid, 2099, 'year', 1, 'BRL', 1)`)))
                .rejects.toMatchObject({ cause: { code: '42501' } });
            const changed = await app.withActor(actor, (tx) => tx.execute(sql`
                UPDATE public.seller_goals SET target = 0 WHERE id = ${own.id}::uuid RETURNING id`));
            const removed = await app.withActor(actor, (tx) => tx.execute(sql`
                DELETE FROM public.seller_goals WHERE id = ${own.id}::uuid RETURNING id`));
            expect([...changed.rows, ...removed.rows]).toEqual([]);
        }
    });

    it('does not let the app move a goal to another Seller or period', async () => {
        const goal = await service.create(admin, goalFor(sellerA));
        await expect(app.withActor(admin, (tx) => tx.execute(sql`
            UPDATE public.seller_goals SET seller_id = ${sellerB.userId}::uuid WHERE id = ${goal.id}::uuid`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
    });

    it('summarizes totals and annual x quarterly differences within what each role can read', async () => {
        const annual = goalFor(sellerA, { target_cents: 1_000 });
        await service.create(admin, annual);
        await service.create(admin, { ...annual, period: 'quarter', target_cents: 400 });
        await service.create(admin, { ...annual, seller_id: sellerB.userId, target_cents: 500 });
        const filters = { year: annual.year, currency: 'BRL' as const };

        const team = await service.summary(admin, filters);
        expect(team.totals).toContainEqual({ period: 'year', period_number: 1, target_cents: 1_500, seller_count: 2 });
        expect(team.annual_mismatches).toEqual(expect.arrayContaining([
            { seller_id: sellerA.userId, difference_cents: 600 },
            { seller_id: sellerB.userId, difference_cents: 500 },
        ]));

        const own = await service.summary(sellerA, filters);
        expect(own.totals).toContainEqual({ period: 'year', period_number: 1, target_cents: 1_000, seller_count: 1 });
        expect(own.annual_mismatches).toEqual([{ seller_id: sellerA.userId, difference_cents: 600 }]);
    });

    it('counts only won sales for the same seller, local period and currency using the value of sold items', async () => {
        const annual = goalFor(sellerA, { year: 2026, target_cents: 200_000 });
        const firstQuarter = await service.create(admin, { ...annual, period: 'quarter' });
        const march = await service.create(admin, { ...annual, period: 'month', period_number: 3 });
        const april = await service.create(admin, { ...annual, period: 'month', period_number: 4, target_cents: 0 });
        const own = await service.create(admin, annual);
        const other = await service.create(admin, { ...annual, seller_id: sellerB.userId, target_cents: 20_000 });
        await service.create(foreignAdmin, { ...annual, seller_id: foreignSeller.userId });

        async function seedSale(owner: Actor, at: string | null, currency: SellerGoalCreate['currency'] = 'BRL') {
            const id = randomUUID();
            await ops.query(`INSERT INTO deals (id, organization_id, owner_id, title, company, value, currency)
                VALUES ($1,$2,$3,'Venda sintética','Conta sintética',1,$4)`, [id, owner.organizationId, owner.userId, currency]);
            await ops.query(`INSERT INTO opportunity_items
                (organization_id, deal_id, name, quantity, pricing_model, is_optional, purchased, category, is_bid,
                 cost_currency, present_in_usd, explicit_price, effective_cost, unit_price, exchange_rate)
                VALUES
                ($1,$2,'Equipamento',1,'one_time',false,false,'hardware',false,'BRL',false,500,0,500,5),
                ($1,$2,'Suporte anualizado',1,'monthly',false,false,'hardware',false,'BRL',false,100,0,100,5),
                ($1,$2,'Opcional comprado',1,'one_time',true,true,'hardware',false,'BRL',false,300,0,300,5),
                ($1,$2,'Opcional recusado',1,'one_time',true,false,'hardware',false,'BRL',false,900,0,900,5)`, [owner.organizationId, id]);
            if (at) await ops.query(`UPDATE deals SET stage='won', won_at=$2 WHERE id=$1`, [id, at]);
            return id;
        }

        await seedSale(sellerA, '2026-04-01T02:59:59Z');
        await seedSale(sellerA, '2026-04-01T03:00:00Z');
        await seedSale(sellerA, '2026-01-01T02:59:59Z'); // local date still belongs to 2025
        await seedSale(sellerA, '2026-04-01T02:59:59Z', 'USD');
        await seedSale(sellerA, null);
        await seedSale(sellerB, '2026-04-01T03:00:00Z');
        await seedSale(foreignSeller, '2026-04-01T03:00:00Z');

        const filters = { year: 2026, currency: 'BRL' as const };
        const all = await service.list(admin, filters);
        expect(all.map(({ id, achieved_cents, progress_bps }) => ({ id, achieved_cents, progress_bps }))).toEqual(expect.arrayContaining([
            { id: own.id, achieved_cents: 400_000, progress_bps: 20000 },
            { id: firstQuarter.id, achieved_cents: 200_000, progress_bps: 10000 },
            { id: march.id, achieved_cents: 200_000, progress_bps: 10000 },
            { id: april.id, achieved_cents: 200_000, progress_bps: null },
            { id: other.id, achieved_cents: 200_000, progress_bps: 100000 },
        ]));
        expect(all).toHaveLength(5);
        expect(await service.list(sellerA, filters)).toEqual(all.filter(goal => goal.seller_id === sellerA.userId));
        await expect(service.list(operations, filters)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        expect(await service.list(foreignAdmin, filters)).toMatchObject([{ seller_id: foreignSeller.userId, achieved_cents: 200_000 }]);

        // 13.9: a cancelled sale leaves the Goal; before the cancellation it counted.
        const cancelled = await seedSale(sellerB, '2026-05-10T12:00:00Z');
        const achieved = async () => (await service.list(admin, filters)).find(goal => goal.id === other.id)?.achieved_cents;
        expect(await achieved()).toBe(400_000);
        await ops.query(`UPDATE deals SET cancelled_at = now(), cancelled_by = $2, cancel_reason = 'Motivo sintético' WHERE id = $1`,
            [cancelled, admin.userId]);
        expect(await achieved()).toBe(200_000);
    });

    it('writes several goals in one transaction or none, as applying a scenario will need (Story 9.7)', async () => {
        const first = goalFor(sellerA);
        await expect(app.withActor(admin, async (tx) => {
            await createSellerGoal(tx, first);
            await createSellerGoal(tx, first);
        })).rejects.toMatchObject({ cause: { code: '23505' } });
        expect(await service.list(admin, { year: first.year })).toEqual([]);

        await app.withActor(admin, async (tx) => {
            await createSellerGoal(tx, first);
            await createSellerGoal(tx, { ...first, seller_id: sellerB.userId });
        });
        expect(await service.list(admin, { year: first.year })).toHaveLength(2);
    });
});
