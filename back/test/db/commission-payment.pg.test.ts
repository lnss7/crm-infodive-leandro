import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createSalesApi } from '../../src/api/sales';
import type { OrderStatus } from '../../src/contracts/order';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { createCommissionRulesService } from '../../src/services/CommissionRulesService';
import { createOrdersService } from '../../src/services/OrderService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('commission payment: frozen, once, by Admin or Operations once eligible (Stories 9.3, 13.7)', () => {
    const database = useFoundationDatabase();
    let ops: Pool;
    let fixtures: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let service: ReturnType<typeof createOrdersService>;
    let rules: ReturnType<typeof createCommissionRulesService>;
    let admin: Actor; let operations: Actor; let seller: Actor; let otherSeller: Actor; let outsider: Actor;
    let rule: { id: string; revision: number };

    async function seedActor(organization: string, role: Actor['role']) {
        const id = randomUUID();
        const email = `${id}@example.invalid`;
        await ops.query(`INSERT INTO profiles (id, organization_id, name, email, role) VALUES ($1,$2,'Synthetic actor',$3,$4)`, [id, organization, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }
    async function seedOrganization() {
        const id = randomUUID();
        await ops.query(`INSERT INTO organizations(id,name,slug) VALUES ($1,'Synthetic commissions',$2)`, [id, id]);
        return id;
    }
    /** An Order of the seller worth R$ 379,20 of commission at the 8% rule. */
    async function seedOrder(status: OrderStatus = 'cliente_pagou', options: { billing?: 'infodive' | 'distributor'; firstPaid?: boolean } = {}) {
        const { billing = 'infodive', firstPaid = true } = options;
        const deal = randomUUID();
        // Operations only reads won Opportunities, which is where Orders come from.
        await ops.query(`INSERT INTO deals (id, organization_id, owner_id, title, company, stage, won_at)
            VALUES ($1,$2,$3,'Synthetic project','Synthetic company','won',now())`, [deal, seller.organizationId, seller.userId]);
        const distributor = billing === 'distributor' ? randomUUID() : null;
        if (distributor) await ops.query(`INSERT INTO accounts (id, organization_id, name, relationship_type) VALUES ($1,$2,'Synthetic distributor','Distribuidor')`, [distributor, seller.organizationId]);
        const order = await app.withActor(admin, tx => service.createManual(admin, tx, { deal_id: deal, distributor_id: distributor,
            billing_entity: billing, items: [{ name: 'Synthetic hardware', sku: null, quantity: 2, unit_price_cents: 1_000_000, unit_cost_cents: 700_000 }] }));
        await ops.query(`INSERT INTO sales_order_installments (organization_id, sales_order_id, amount, due_date, received_amount, status)
            VALUES ($1,$2,10000,'2026-12-01',$3,$4), ($1,$2,10000,'2027-01-01',0,'pending')`,
            [seller.organizationId, order.id, firstPaid ? 10000 : 0, firstPaid ? 'paid' : 'pending']);
        if (status === 'pedido_gerado') return service.get(admin, order.id);
        await app.withActor(operations, tx => tx.execute(sql`UPDATE sales_orders SET status = ${status} WHERE id = ${order.id}`));
        return service.get(admin, order.id);
    }
    async function pay(actor: Actor, order: { id: string; revision: number }, key: string = randomUUID()) {
        const api = createSalesApi({ requestActor: async () => actor, service, runWithActor: app.withActor });
        const response = await api(new Request('http://localhost/api/crm/sales', { method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', 'Idempotency-Key': key },
            body: JSON.stringify({ op: 'payCommission', args: [order.id, { revision: order.revision }] }) }));
        return { status: response.status, body: await response.json() };
    }
    const records = async (orderId: string) => (await fixtures.query(
        'SELECT seller_id, amount, currency, paid_by FROM commission_payments WHERE sales_order_id=$1', [orderId])).rows;
    const visibleTo = async (actor: Actor, orderId: string) => (await app.withActor(actor, tx => tx.execute(
        sql`SELECT amount FROM commission_payments WHERE sales_order_id = ${orderId}`))).rows;

    beforeAll(async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        vi.stubEnv('CRM_REQUEST_HASH_SECRET', 'synthetic-commission-request-hash-secret-for-tests');
        ops = database.rolePool('crm_ops');
        fixtures = database.rolePool();
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        const org = await seedOrganization();
        admin = await seedActor(org, 'admin');
        operations = await seedActor(org, 'operacoes');
        seller = await seedActor(org, 'vendedor');
        otherSeller = await seedActor(org, 'vendedor');
        outsider = await seedActor(await seedOrganization(), 'operacoes');
        service = createOrdersService({ runWithActor: app.withActor });
        rules = createCommissionRulesService({ runWithActor: app.withActor });
        rule = await rules.create(admin, { seller_id: seller.userId, category: 'hardware', account_classification: 'base', rate_bps: 800 });
    });
    afterAll(() => vi.unstubAllEnvs());

    it('records one frozen amount, closes the Order and audits both in the same payment', async () => {
        const order = await seedOrder();
        const paid = await pay(operations, order);
        expect(paid.status).toBe(200);
        expect(paid.body.data).toMatchObject({ status: 'comissao_paga', commission_cents: 37_920 });
        expect(await records(order.id)).toEqual([
            { seller_id: seller.userId, amount: '379.20', currency: 'BRL', paid_by: operations.userId },
        ]);
        const audit = await fixtures.query(`SELECT actor_id, "after"->>'amount_cents' AS amount FROM audit_events
            WHERE action='commission.paid' AND "after"->>'sales_order_id' = $1`, [order.id]);
        expect(audit.rows).toEqual([{ actor_id: operations.userId, amount: '37920' }]);
    });

    it('answers a repeated request with the first result and refuses a second payment', async () => {
        const order = await seedOrder();
        const key = randomUUID();
        const first = await pay(operations, order, key);
        const replay = await pay(operations, order, key);
        expect(replay.body.data).toEqual(first.body.data);
        const again = await pay(operations, { id: order.id, revision: first.body.data.revision });
        expect(again).toMatchObject({ status: 409, body: { error: { code: 'CRM_INVALID_STATE' } } });
        expect(await records(order.id)).toHaveLength(1);
    });

    it('pays once when two requests race', async () => {
        const order = await seedOrder();
        const results = await Promise.all([pay(operations, order), pay(operations, order)]);
        expect(results.map(result => result.status).sort()).toEqual([200, 409]);
        expect(await records(order.id)).toHaveLength(1);
    });

    it('pays an Order the distributor already paid, through the same database policy', async () => {
        const order = await seedOrder('distribuidor_pagou');
        expect(await pay(operations, order)).toMatchObject({ status: 200, body: { data: { status: 'comissao_paga' } } });
        expect(await records(order.id)).toHaveLength(1);
    });

    it.each(['pedido_gerado', 'entregue'] as const)('refuses an Order in %s', async (status) => {
        const order = await seedOrder(status);
        expect(await pay(operations, order)).toMatchObject({ status: 409, body: { error: { code: 'CRM_INVALID_STATE' } } });
        expect(await records(order.id)).toEqual([]);
    });

    it('lets the Admin pay too, while the Seller and other organizations are refused in the API and the database', async () => {
        const order = await seedOrder();
        expect(await pay(admin, order)).toMatchObject({ status: 200, body: { data: { status: 'comissao_paga' } } });
        const refused = await seedOrder();
        expect(await pay(seller, refused)).toMatchObject({ status: 403, body: { error: { code: 'CRM_FORBIDDEN' } } });
        await expect(app.withActor(seller, tx => tx.execute(sql`INSERT INTO commission_payments (sales_order_id, seller_id, amount)
            VALUES (${refused.id}, ${seller.userId}, 1)`))).rejects.toMatchObject({ cause: { code: '42501' } });
        expect(await pay(outsider, refused)).toMatchObject({ status: 404 });
        expect(await records(refused.id)).toEqual([]);
    });

    it('refuses an Order whose first Installment is not paid, in the API and in the database', async () => {
        const order = await seedOrder('cliente_pagou', { firstPaid: false });
        expect(await pay(operations, order)).toMatchObject({ status: 409, body: { error: { code: 'CRM_INVALID_STATE' } } });
        await expect(app.withActor(operations, tx => tx.execute(sql`INSERT INTO commission_payments (sales_order_id, seller_id, amount)
            VALUES (${order.id}, ${seller.userId}, 1)`))).rejects.toMatchObject({ cause: { code: '42501' } });
        expect(await records(order.id)).toEqual([]);
    });

    it('takes the first Installment by due date, whatever order they were created in', async () => {
        const order = await seedOrder('cliente_pagou', { firstPaid: false });
        // The later-due Installment is paid and was created first; the earlier-due one is still open.
        await ops.query('DELETE FROM sales_order_installments WHERE sales_order_id = $1', [order.id]);
        await ops.query(`INSERT INTO sales_order_installments (organization_id, sales_order_id, amount, due_date, received_amount, status)
            VALUES ($1,$2,100,'2027-02-01',100,'paid'), ($1,$2,100,'2026-12-01',0,'pending')`, [seller.organizationId, order.id]);
        const unsorted = await service.get(admin, order.id);
        expect(unsorted.installments.map(item => item.due_date)).toEqual(['2026-12-01', '2027-02-01']);
        expect(unsorted).toMatchObject({ commission_eligible: false, commission_payable: false });
        expect(await pay(operations, unsorted)).toMatchObject({ status: 409, body: { error: { code: 'CRM_INVALID_STATE' } } });
        await ops.query("UPDATE sales_order_installments SET received_amount = 100, status = 'paid' WHERE sales_order_id = $1 AND due_date = '2026-12-01'", [order.id]);
        expect(await pay(operations, await service.get(admin, order.id))).toMatchObject({ status: 200 });
    });

    it('refuses a cancelled Order, in the API and in the database', async () => {
        const order = await seedOrder();
        await ops.query('UPDATE sales_orders SET cancelled_at = now() WHERE id = $1', [order.id]);
        expect(await pay(operations, order)).toMatchObject({ status: 409, body: { error: { code: 'CRM_INVALID_STATE' } } });
        await expect(app.withActor(operations, tx => tx.execute(sql`INSERT INTO commission_payments (sales_order_id, seller_id, amount)
            VALUES (${order.id}, ${seller.userId}, 1)`))).rejects.toMatchObject({ cause: { code: '42501' } });
        expect(await records(order.id)).toEqual([]);
    });

    it('pays in full while other Installments stay open', async () => {
        const order = await seedOrder();
        expect((await service.get(admin, order.id)).installments.map(item => item.status)).toEqual(['paid', 'pending']);
        expect(await pay(operations, order)).toMatchObject({ status: 200, body: { data: { commission_cents: 37_920 } } });
    });

    it('makes a Distributor-billed Order wait for the Distributor to pay Infodive', async () => {
        const waiting = await seedOrder('cliente_pagou', { billing: 'distributor' });
        expect(await pay(admin, waiting)).toMatchObject({ status: 409, body: { error: { code: 'CRM_INVALID_STATE' } } });
        await expect(app.withActor(admin, tx => tx.execute(sql`INSERT INTO commission_payments (sales_order_id, seller_id, amount)
            VALUES (${waiting.id}, ${seller.userId}, 1)`))).rejects.toMatchObject({ cause: { code: '42501' } });
        const ready = await seedOrder('distribuidor_pagou', { billing: 'distributor' });
        expect(await pay(admin, ready)).toMatchObject({ status: 200 });
    });

    it('lets Infodive-billed Orders be paid once the customer paid', async () => {
        const order = await seedOrder('cliente_pagou', { billing: 'infodive' });
        expect((await service.get(operations, order.id)).commission_payable).toBe(true);
        expect(await pay(operations, order)).toMatchObject({ status: 200 });
    });

    it('never changes a commission that was already paid or its frozen amount', async () => {
        const order = await seedOrder();
        await pay(operations, order);
        await ops.query('UPDATE sales_order_installments SET status = $2, received_amount = 0 WHERE sales_order_id = $1', [order.id, 'pending']).catch(() => undefined);
        const paid = await service.get(admin, order.id);
        expect(paid).toMatchObject({ status: 'comissao_paga', commission_payable: false, commission_cents: 37_920 });
        expect(await records(order.id)).toEqual([{ seller_id: seller.userId, amount: '379.20', currency: 'BRL', paid_by: operations.userId }]);
    });

    it('keeps the paid amount when the rule changes, while unpaid Orders follow it', async () => {
        const paidOrder = await seedOrder();
        const openOrder = await seedOrder();
        await pay(operations, paidOrder);
        rule = await rules.update(admin, rule.id, { revision: rule.revision, rate_bps: 1600 });
        for (const actor of [admin, operations, seller]) {
            expect((await service.get(actor, paidOrder.id)).commission_cents).toBe(37_920);
        }
        expect((await service.get(operations, openOrder.id)).commission_cents).toBe(75_840);
        rule = await rules.update(admin, rule.id, { revision: rule.revision, rate_bps: 800 });
    });

    it('shows a payment only to its Seller, Operations and the Admin, and nobody in the app can change it', async () => {
        const order = await seedOrder();
        await pay(operations, order);
        for (const actor of [admin, operations, seller]) expect(await visibleTo(actor, order.id)).toHaveLength(1);
        for (const actor of [otherSeller, outsider]) expect(await visibleTo(actor, order.id)).toEqual([]);
        await expect(app.withActor(operations, tx => tx.execute(sql`UPDATE commission_payments SET amount = 0 WHERE sales_order_id = ${order.id}`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
        await expect(app.withActor(operations, tx => tx.execute(sql`DELETE FROM commission_payments WHERE sales_order_id = ${order.id}`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
    });
});
