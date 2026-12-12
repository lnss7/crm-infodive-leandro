import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { createAccountsService } from '../../src/services/AccountService';
import { createCommissionRulesService } from '../../src/services/CommissionRulesService';
import { createOpportunitiesService } from '../../src/services/OpportunitiesService';
import { createOrdersService } from '../../src/services/OrderService';
import { createProductService } from '../../src/services/ProductService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('commission per Opportunity and per Order, with the rules of the owner (Story 9.2)', () => {
    const database = useFoundationDatabase();
    const org = randomUUID();
    let ops: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let opportunities: ReturnType<typeof createOpportunitiesService>;
    let orders: ReturnType<typeof createOrdersService>;
    let admin: Actor; let seller: Actor; let otherSeller: Actor; let operations: Actor;
    let dealId: string;
    let accounts: ReturnType<typeof createAccountsService>;

    async function seedActor(role: Actor['role']) {
        const id = randomUUID(); const email = `${id}@example.invalid`;
        await ops.query(`INSERT INTO public.profiles (id, organization_id, name, email, role)
            VALUES ($1, $2, 'Synthetic Commission Actor', $3, $4)`, [id, org, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }
    /** Fixture writes the application cannot make; the actor trigger still needs a context. */
    async function asOps(query: string, values: unknown[]) {
        const client = await ops.connect();
        try {
            await client.query('BEGIN');
            await client.query(`SELECT set_config('app.organization_id', $1, true), set_config('app.user_id', $2, true)`,
                [org, admin.userId]);
            await client.query(query, values);
            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK'); throw error;
        } finally { client.release(); }
    }
    const visibleRuleSellers = async (actor: Actor) => {
        const result = await app.withActor(actor, (tx) => tx.execute<{ seller_id: string }>(sql`SELECT seller_id FROM public.commission_rules`));
        return new Set(result.rows.map((row) => row.seller_id));
    };

    beforeAll(async () => {
        ops = database.rolePool('crm_ops');
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(app.close);
        await ops.query(`INSERT INTO public.organizations (id, name, slug) VALUES ($1, 'Synthetic forecast', $2)`, [org, org]);
        admin = await seedActor('admin'); seller = await seedActor('vendedor');
        otherSeller = await seedActor('vendedor'); operations = await seedActor('operacoes');
        opportunities = createOpportunitiesService({ runWithActor: app.withActor });
        accounts = createAccountsService({ runWithActor: app.withActor });
        orders = createOrdersService({ runWithActor: app.withActor });
        const rules = createCommissionRulesService({ runWithActor: app.withActor });
        for (const [seller_id, account_classification, rate_bps] of [
            [seller.userId, 'base', 800], [seller.userId, 'new', 1200], [otherSeller.userId, 'base', 5000],
        ] as const) {
            await rules.create(admin, { seller_id, category: 'hardware', account_classification, rate_bps });
        }

        const account = await accounts.create(admin, { name: 'Synthetic company', cnpj: '11222333000181', relationship_type: 'Parceiro' });
        const deal = await opportunities.create(seller, { title: 'Synthetic forecast', company: 'Synthetic company', account_id: account.id });
        dealId = deal.id;
        // 10.000 sale price over a 7.000 cost, twice: the pipeline case frozen by Story 1.3.
        await opportunities.mutateItems(seller, deal.id, { action: 'add', revision: deal.revision, item: {
            name: 'Synthetic hardware', quantity: 2, pricing_model: 'one_time', is_optional: false, category: 'hardware', parent_id: null,
            distributor_id: null, is_bid: false, is_usd: false, present_in_usd: false, cost_cents: 700_000,
            usd_cost_cents: null, exchange_rate: null, margin_bps: null, explicit_price_cents: 1_000_000,
        } });
    });

    // Story 13.3: an Account with no earlier purchase is new, so the first Opportunity is forecast at the new-Account rate.
    it('forecasts with the owner rules for the Admin and for the owner, weighted by the stage', async () => {
        for (const actor of [admin, seller]) {
            const snapshot = await opportunities.list(actor);
            expect(snapshot.commission).toEqual({ by_opportunity: { [dealId]: 56_880 }, projected_cents: 17_064, won_cents: 0 });
        }
        expect((await opportunities.list(otherSeller)).commission).toEqual({ by_opportunity: {}, projected_cents: 0, won_cents: 0 });
    });

    it('does not accept the new-customer mark from the client (Story 13.3)', async () => {
        const [deal] = (await opportunities.list(seller)).deals;
        await expect(opportunities.update(seller, dealId, { revision: deal.revision, is_new_client: false }))
            .rejects.toMatchObject({ code: 'CRM_VALIDATION' });
    });

    it('classifies an Account as base once it has a won Opportunity, and a new one as new (Story 13.3)', async () => {
        const account = await accounts.create(admin, { name: 'Synthetic repeat customer', cnpj: '11444777000161', relationship_type: 'Parceiro' });
        const repeat = await opportunities.create(seller, { title: 'Synthetic repeat', company: account.name, account_id: account.id });
        await opportunities.mutateItems(seller, repeat.id, { action: 'add', revision: repeat.revision, item: {
            name: 'Synthetic hardware', quantity: 2, pricing_model: 'one_time', is_optional: false, category: 'hardware', parent_id: null,
            distributor_id: null, is_bid: false, is_usd: false, present_in_usd: false, cost_cents: 700_000,
            usd_cost_cents: null, exchange_rate: null, margin_bps: null, explicit_price_cents: 1_000_000,
        } });
        expect((await opportunities.list(admin)).deals.find((row) => row.id === repeat.id)?.is_new_client).toBe(true);
        const priorWin = randomUUID();
        await asOps(`INSERT INTO public.deals (id, title, company, account_id, stage, won_at, owner_id)
            VALUES ($1, 'Synthetic earlier win', $2, $3, 'won', now(), $4)`, [priorWin, account.name, account.id, seller.userId]);
        try {
            const snapshot = await opportunities.list(admin);
            expect(snapshot.deals.find((row) => row.id === repeat.id)?.is_new_client).toBe(false);
            expect(snapshot.commission.by_opportunity[repeat.id]).toBe(37_920);
        } finally {
            await asOps('DELETE FROM public.opportunity_items WHERE deal_id = $1', [repeat.id]);
            // The follow-up Activity of the Opportunity keeps the row from being deleted.
            await asOps('DELETE FROM public.activities WHERE deal_id = ANY($1::uuid[])', [[repeat.id, priorWin]]);
            await asOps('DELETE FROM public.deals WHERE id = ANY($1::uuid[])', [[repeat.id, priorWin]]);
        }
    });

    it('takes the category from the catalog Product of the Item', async () => {
        const rules = createCommissionRulesService({ runWithActor: app.withActor });
        await rules.create(admin, { seller_id: seller.userId, category: 'software', account_classification: 'new', rate_bps: 2000 });
        const created = await createProductService({ runWithActor: app.withActor }).create(admin,
            { name: 'Synthetic license', sku: `SYN-${org.slice(0, 8)}`, brand: 'Synthetic', category: 'Software' });
        if (!created.success) throw new Error('Synthetic Product was not created');
        await asOps('UPDATE public.opportunity_items SET product_id = $1 WHERE deal_id = $2', [created.data.id, dealId]);
        expect((await opportunities.list(admin)).commission.by_opportunity[dealId]).toBe(94_800);
    });

    it('calculates the Order with the same rules, for every role that reads it', async () => {
        const order = await app.withActor(admin, (tx) => orders.createManual(admin, tx, {
            deal_id: dealId, distributor_id: null, billing_entity: 'infodive',
            items: [{ name: 'Synthetic hardware', sku: null, quantity: 2, unit_price_cents: 1_000_000, unit_cost_cents: 700_000 }],
        }));
        expect(order.commission_cents).toBe(56_880);
        expect((await orders.get(seller, order.id)).commission_cents).toBe(56_880);
        await expect(orders.get(otherSeller, order.id)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
    });

    it('lets Operations calculate a won Opportunity', async () => {
        await asOps(`UPDATE public.deals SET stage = 'won', won_at = now() WHERE id = $1`, [dealId]);
        expect((await opportunities.list(operations)).commission).toMatchObject({ by_opportunity: { [dealId]: 94_800 }, won_cents: 94_800 });
        expect((await orders.list(operations, dealId)).map((order) => order.commission_cents)).toEqual([56_880]);
    });

    it('shows each rate only to its Seller, and all of them to Operations and the Admin', async () => {
        expect(await visibleRuleSellers(seller)).toEqual(new Set([seller.userId]));
        expect(await visibleRuleSellers(otherSeller)).toEqual(new Set([otherSeller.userId]));
        for (const actor of [admin, operations]) {
            expect(await visibleRuleSellers(actor)).toEqual(new Set([seller.userId, otherSeller.userId]));
        }
    });
});
