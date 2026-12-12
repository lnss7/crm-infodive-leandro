import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { createCommissionRulesService } from '../../src/services/CommissionRulesService';
import { createCommissionStatementService } from '../../src/services/CommissionStatementService';
import { createOpportunitiesService } from '../../src/services/OpportunitiesService';
import { createOrdersService } from '../../src/services/OrderService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('commission statement scoped by role (Story 9.4)', () => {
    const database = useFoundationDatabase();
    let ops: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let statement: ReturnType<typeof createCommissionStatementService>;
    let admin: Actor; let operations: Actor; let seller: Actor; let otherSeller: Actor; let outsider: Actor;
    const ids = { open: '', otherOpen: '', pending: '', otherPending: '', eligible: '', paid: '' };

    async function seedActor(organization: string, role: Actor['role']) {
        const id = randomUUID();
        const email = `${id}@example.invalid`;
        await ops.query(`INSERT INTO profiles (id, organization_id, name, email, role) VALUES ($1,$2,'Synthetic actor',$3,$4)`, [id, organization, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }
    async function seedOrganization() {
        const id = randomUUID();
        await ops.query(`INSERT INTO organizations(id,name,slug) VALUES ($1,'Synthetic statement',$2)`, [id, id]);
        return id;
    }
    async function seedOpenOpportunity(owner: Actor) {
        const opportunities = createOpportunitiesService({ runWithActor: app.withActor });
        const deal = await opportunities.create(owner, { title: 'Synthetic open', company: 'Synthetic company' });
        await opportunities.mutateItems(owner, deal.id, { action: 'add', revision: deal.revision, item: {
            name: 'Synthetic hardware', quantity: 2, pricing_model: 'one_time', is_optional: false, category: 'hardware', parent_id: null,
            distributor_id: null, is_bid: false, is_usd: false, present_in_usd: false, cost_cents: 700_000,
            usd_cost_cents: null, exchange_rate: null, margin_bps: null, explicit_price_cents: 1_000_000,
        } });
        return deal.id;
    }
    async function seedOrder(owner: Actor) {
        const orders = createOrdersService({ runWithActor: app.withActor });
        const deal = randomUUID();
        await ops.query(`INSERT INTO deals (id, organization_id, owner_id, title, company, stage, won_at)
            VALUES ($1,$2,$3,'Synthetic won','Synthetic company','won',now())`, [deal, owner.organizationId, owner.userId]);
        return app.withActor(admin, tx => orders.createManual(admin, tx, { deal_id: deal, distributor_id: null,
            billing_entity: 'infodive', items: [{ name: 'Synthetic hardware', sku: null, quantity: 2, unit_price_cents: 1_000_000, unit_cost_cents: 700_000 }] }));
    }
    /** Two Installments of the Order; the first one is paid when `firstPaid`. */
    const seedInstallments = (order: { id: string; }, owner: Actor, firstPaid: boolean) => ops.query(
        `INSERT INTO sales_order_installments (organization_id, sales_order_id, amount, due_date, received_amount, status)
         VALUES ($1,$2,100,'2026-12-01',$3,$4), ($1,$2,100,'2027-01-01',0,'pending')`,
        [owner.organizationId, order.id, firstPaid ? 100 : 0, firstPaid ? 'paid' : 'pending']);
    const lines = async (actor: Actor) => (await statement.get(actor)).entries
        .map(entry => `${entry.status} ${entry.id} ${entry.amount_cents}`).sort();

    beforeAll(async () => {
        ops = database.rolePool('crm_ops');
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        const org = await seedOrganization();
        admin = await seedActor(org, 'admin');
        operations = await seedActor(org, 'operacoes');
        seller = await seedActor(org, 'vendedor');
        otherSeller = await seedActor(org, 'vendedor');
        outsider = await seedActor(await seedOrganization(), 'admin');
        statement = createCommissionStatementService({ runWithActor: app.withActor });
        const rules = createCommissionRulesService({ runWithActor: app.withActor });
        await rules.create(admin, { seller_id: seller.userId, category: 'hardware', account_classification: 'base', rate_bps: 800 });
        await rules.create(admin, { seller_id: otherSeller.userId, category: 'hardware', account_classification: 'base', rate_bps: 5000 });
        ids.open = await seedOpenOpportunity(seller);
        ids.otherOpen = await seedOpenOpportunity(otherSeller);
        ids.pending = (await seedOrder(seller)).id;
        ids.otherPending = (await seedOrder(otherSeller)).id;
        ids.eligible = (await seedOrder(seller)).id;
        await seedInstallments({ id: ids.eligible }, seller, true);
        await seedInstallments({ id: ids.pending }, seller, false);
        const toPay = await seedOrder(seller);
        ids.paid = toPay.id;
        await seedInstallments(toPay, seller, true);
        await app.withActor(operations, tx => tx.execute(sql`UPDATE sales_orders SET status = 'cliente_pagou' WHERE id = ${toPay.id}`));
        const orders = createOrdersService({ runWithActor: app.withActor });
        await app.withActor(operations, tx => orders.payCommission(operations, tx, toPay.id, { revision: toPay.revision }));
    });

    it('shows the Admin the three kinds of everyone', async () => {
        expect(await lines(admin)).toEqual([
            `paid ${ids.paid} 37920`,
            `pending ${ids.otherPending} 237000`, `pending ${ids.pending} 37920`, `eligible ${ids.eligible} 37920`,
            `predicted ${ids.open} 37920`, `predicted ${ids.otherOpen} 237000`,
        ].sort());
    });

    it('shows each Seller only their own', async () => {
        expect(await lines(seller)).toEqual(
            [`paid ${ids.paid} 37920`, `pending ${ids.pending} 37920`, `eligible ${ids.eligible} 37920`, `predicted ${ids.open} 37920`].sort());
        expect(await lines(otherSeller)).toEqual(
            [`pending ${ids.otherPending} 237000`, `predicted ${ids.otherOpen} 237000`].sort());
    });

    it('shows Operations the pending and paid of everyone, and nothing about open Opportunities', async () => {
        const result = await statement.get(operations);
        expect(result.statuses).toEqual(['pending', 'eligible', 'paid']);
        expect(await lines(operations)).toEqual(
            [`paid ${ids.paid} 37920`, `pending ${ids.otherPending} 237000`, `pending ${ids.pending} 37920`, `eligible ${ids.eligible} 37920`].sort());
        expect(JSON.stringify(result)).not.toContain(ids.open);
        expect(JSON.stringify(result)).not.toContain('Synthetic open');
    });

    it('shows another organization nothing', async () => {
        expect(await lines(outsider)).toEqual([]);
    });
});
