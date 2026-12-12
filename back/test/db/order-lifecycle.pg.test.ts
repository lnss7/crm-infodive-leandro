import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createSalesApi } from '../../src/api/sales';
import type { ManualOrderInput, OrderRecord } from '../../src/contracts/order';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { createOrdersService } from '../../src/services/OrderService';
import { createDistributorOrderService } from '../../src/services/DistributorOrderService';
import fixture from '../../../test/fixtures/characterization/closing/manual-order-cases.json';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('order lifecycle: transitions, manual orders, drafts and RLS (Story 8.1)', () => {
    const database = useFoundationDatabase();
    let ops: Pool;
    let fixtures: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let service: ReturnType<typeof createOrdersService>;
    let org: string;
    let admin: Actor;
    let seller: Actor;
    let otherSeller: Actor;
    let operations: Actor;
    let outsider: Actor;
    let distributor: string;
    const clock = new Date('2026-12-10T12:00:00Z');

    async function seedActor(organization: string, role: Actor['role']) {
        const id = randomUUID();
        const email = `${id}@example.invalid`;
        await ops.query(`INSERT INTO profiles (id, organization_id, name, email, role) VALUES ($1,$2,'Synthetic actor',$3,$4)`, [id, organization, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }
    async function seedOrganization() {
        const id = randomUUID();
        await ops.query(`INSERT INTO organizations(id,name,slug) VALUES ($1,'Synthetic orders',$2)`, [id, id]);
        return id;
    }
    async function seedDeal(owner: Actor) {
        const id = randomUUID();
        await ops.query(`INSERT INTO deals (id, organization_id, owner_id, title, company) VALUES ($1,$2,$3,'Synthetic project','Synthetic company')`,
            [id, owner.organizationId, owner.userId]);
        return id;
    }
    async function call(actor: Actor, op: string, args: unknown[], key: string = randomUUID()) {
        const api = createSalesApi({ requestActor: async () => actor, service, runWithActor: app.withActor });
        const response = await api(new Request('http://localhost/api/crm/sales', { method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', 'Idempotency-Key': key },
            body: JSON.stringify({ op, args }) }));
        return { status: response.status, body: await response.json() };
    }
    const input = (change: Partial<ManualOrderInput> = {}): ManualOrderInput => ({
        deal_id: null, distributor_id: null, billing_entity: 'infodive',
        items: [{ name: 'Synthetic item', sku: 'SYN-1', quantity: 3, unit_price_cents: 3_333, unit_cost_cents: 1_000 }], ...change,
    });
    async function createOrder(change: Partial<ManualOrderInput> = {}): Promise<OrderRecord> {
        const result = await call(admin, 'createSalesOrder', [input(change)]);
        expect(result.status).toBe(200);
        return result.body.data;
    }
    const advance = (actor: Actor, order: { id: string; revision: number }, status: string) =>
        call(actor, 'updateSalesOrderStatus', [order.id, { revision: order.revision, status }]);
    const stored = async (id: string) => (await ops.query(
        'SELECT status, revision, billed_at, delivered_at, total, is_manual FROM sales_orders WHERE id=$1', [id])).rows[0];
    const listed = async (actor: Actor) => (await service.list(actor)).map(order => order.id);

    beforeAll(async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        vi.stubEnv('CRM_REQUEST_HASH_SECRET', 'synthetic-order-request-hash-secret-for-tests');
        ops = database.rolePool('crm_ops');
        fixtures = database.rolePool();
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        org = await seedOrganization();
        admin = await seedActor(org, 'admin');
        seller = await seedActor(org, 'vendedor');
        otherSeller = await seedActor(org, 'vendedor');
        operations = await seedActor(org, 'operacoes');
        outsider = await seedActor(await seedOrganization(), 'admin');
        distributor = randomUUID();
        await ops.query(`INSERT INTO accounts (id, organization_id, name, relationship_type) VALUES ($1,$2,'Synthetic distributor','Distribuidor')`, [distributor, org]);
        service = createOrdersService({ runWithActor: app.withActor, now: () => clock });
    });
    afterAll(() => vi.unstubAllEnvs());

    it('creates a manual order once per Idempotency-Key, with the total calculated by the back', async () => {
        const deal = await seedDeal(seller);
        const key = randomUUID();
        const first = await call(admin, 'createSalesOrder', [input({ deal_id: deal, distributor_id: distributor })], key);
        expect(first).toMatchObject({ status: 200, body: { data: { total_cents: 9_999, is_manual: true, status: 'pedido_gerado',
            revision: 1, deal: { title: 'Synthetic project', customer: { name: 'Synthetic company' } },
            items: [{ sku: 'SYN-1', quantity: 3, unit_price_cents: 3_333 }] } } });
        expect(await call(admin, 'createSalesOrder', [input({ deal_id: deal, distributor_id: distributor })], key)).toEqual(first);
        expect((await ops.query('SELECT count(*)::int AS total FROM sales_orders WHERE deal_id=$1', [deal])).rows[0].total).toBe(1);
        // The one-per-Distributor rule belongs to closings only.
        expect((await call(admin, 'createSalesOrder', [input({ deal_id: deal, distributor_id: distributor })])).status).toBe(200);
        const audit = await fixtures.query(`SELECT action, actor_id FROM audit_events WHERE entity_id=$1`, [first.body.data.id]);
        expect(audit.rows).toEqual([{ action: 'order.created_manually', actor_id: admin.userId }]);
    });

    // Cases Story 1.2 froze for crm_create_order_atomic. The back now calculates the total from whole cents, so a
    // declared total and a fraction of a cent are refused at the contract instead of being compared or stored.
    const characterizedItems = (items: (typeof fixture.validCases)[number]['items']) => items.map(item => ({
        name: item.product_name, sku: item.product_sku, quantity: item.quantity,
        unit_price_cents: item.unit_price * 100, unit_cost_cents: item.cost * 100,
    }));
    const [exactCase, subCentCase] = fixture.validCases;

    it(`keeps the characterized multi-item total and refuses the same key with other data: ${exactCase.id}`, async () => {
        const key = randomUUID();
        const order = input({ items: characterizedItems(exactCase.items).map(item => ({ ...item,
            unit_price_cents: Math.round(item.unit_price_cents), unit_cost_cents: Math.round(item.unit_cost_cents) })) });
        const created = await call(admin, 'createSalesOrder', [order], key);
        expect(created).toMatchObject({ status: 200, body: { data: { status: exactCase.expectedStatus,
            billing_entity: exactCase.billingEntity, total_cents: Math.round(exactCase.expectedPersistedTotalValue * 100) } } });
        expect(created.body.data.items).toHaveLength(exactCase.expectedItemCount);
        expect(Number((await stored(created.body.data.id)).total)).toBe(exactCase.expectedPersistedTotalValue);
        expect(await call(admin, 'createSalesOrder', [{ ...order, billing_entity: 'distributor' }], key))
            .toMatchObject({ status: 409, body: { error: { code: 'CRM_CONFLICT' } } });
    });

    it('refuses a fraction of a cent and a total declared by the client', async () => {
        const [mismatch] = fixture.rejectedCases;
        for (const refused of [
            input({ items: characterizedItems(subCentCase.items) }),
            { ...input({ items: characterizedItems(mismatch.items) }), total_value: mismatch.declaredTotalValue },
        ]) {
            expect(await call(admin, 'createSalesOrder', [refused]))
                .toMatchObject({ status: 400, body: { error: { code: 'CRM_VALIDATION' } } });
        }
    });

    it('lets only the Admin create outside a closing', async () => {
        for (const actor of [seller, operations]) {
            expect(await call(actor, 'createSalesOrder', [input()])).toMatchObject({ status: 403, body: { error: { code: 'CRM_FORBIDDEN' } } });
        }
        await expect(app.withActor(operations, tx => tx.execute(sql`INSERT INTO sales_orders (billing_entity, total, is_manual)
            VALUES ('infodive', 1, true)`))).rejects.toMatchObject({ cause: { code: '42501' } });
    });

    it('exports the stored order for Operations and hides it across organizations', async () => {
        const deal = await seedDeal(seller);
        await ops.query("UPDATE deals SET stage = 'won', won_at = $2 WHERE id = $1", [deal, clock]);
        const order = await createOrder({ deal_id: deal });
        const ingram = createDistributorOrderService({ runWithActor: app.withActor });
        const { buffer } = await ingram.generate(operations, order.id, 'revenda');
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
        const sheet = workbook.getWorksheet('Pedido HW')!;
        expect(sheet.getCell('C9').value).toBe('Synthetic orders');
        expect(sheet.getCell('C14').value).toBe('Synthetic company');
        expect(sheet.getCell('B39').value).toBe('SYN-1');
        expect(sheet.getCell('D39').value).toBe(33.33);
        await expect(ingram.generate(outsider, order.id, 'revenda')).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(ingram.generate(seller, order.id, 'revenda')).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
    });

    it('moves forward, stamping the dates and auditing each change', async () => {
        const order = await createOrder();
        const billed = await advance(operations, order, 'nf_emitida');
        expect(billed).toMatchObject({ status: 200, body: { data: { status: 'nf_emitida', revision: 2, billed_at: clock.toISOString() } } });
        expect(await advance(admin, billed.body.data, 'entregue')).toMatchObject({ status: 200 });
        expect(await stored(order.id)).toMatchObject({ status: 'entregue', revision: 3, billed_at: clock, delivered_at: clock });
        expect(await advance(operations, { id: order.id, revision: 3 }, 'nf_emitida')).toMatchObject({ status: 409 });
        expect(await advance(seller, { id: order.id, revision: 3 }, 'cliente_pagou')).toMatchObject({ status: 403 });
        const audit = await fixtures.query(`SELECT "after"->>'status' AS status FROM audit_events
            WHERE entity_id=$1 AND action='order.status_changed' ORDER BY "after"->>'revision'`, [order.id]);
        expect(audit.rows.map(row => row.status)).toEqual(['nf_emitida', 'entregue']);
    });

    it('lets only one of two concurrent changes win', async () => {
        const order = await createOrder();
        const results = await Promise.all([advance(operations, order, 'nf_emitida'), advance(admin, order, 'entregue')]);
        expect(results.map(result => result.status).sort()).toEqual([200, 409]);
        expect(results.find(result => result.status === 409)!.body.error.code).toBe('CRM_CONFLICT');
        expect((await stored(order.id)).revision).toBe(2);
    });

    it('deletes only a draft, with its items', async () => {
        const draft = await createOrder();
        expect(await call(operations, 'deleteSalesOrder', [draft.id, 1])).toMatchObject({ status: 403 });
        expect(await call(admin, 'deleteSalesOrder', [draft.id, 1])).toMatchObject({ status: 200 });
        expect(await stored(draft.id)).toBeUndefined();

        const moved = await createOrder();
        await advance(operations, moved, 'nf_emitida');
        expect(await call(admin, 'deleteSalesOrder', [moved.id, 2])).toMatchObject({ status: 409 });
        // The database refuses it too, items included.
        expect((await app.withActor(admin, tx => tx.execute(sql`DELETE FROM sales_order_items WHERE sales_order_id=${moved.id}`))).rowCount).toBe(0);
        expect((await app.withActor(admin, tx => tx.execute(sql`DELETE FROM sales_orders WHERE id=${moved.id}`))).rowCount).toBe(0);
    });

    it('shows a seller only the orders of their own opportunities and hides other organizations', async () => {
        const own = await createOrder({ deal_id: await seedDeal(seller) });
        const others = await createOrder({ deal_id: await seedDeal(otherSeller) });
        const withoutDeal = await createOrder();
        const visible = await listed(seller);
        expect(visible).toContain(own.id);
        expect(visible).not.toContain(others.id);
        expect(visible).not.toContain(withoutDeal.id);
        expect(await listed(operations)).toEqual(expect.arrayContaining([own.id, others.id, withoutDeal.id]));
        expect(await listed(outsider)).toEqual([]);
        expect(await advance(outsider, own, 'entregue')).toMatchObject({ status: 404 });
        expect((await app.withActor(seller, tx => tx.execute(sql`UPDATE sales_orders SET status='entregue' WHERE id=${own.id}`))).rowCount).toBe(0);
    });

    it('never lets the app rewrite the total', async () => {
        const order = await createOrder();
        await expect(app.withActor(admin, tx => tx.execute(sql`UPDATE sales_orders SET total=0 WHERE id=${order.id}`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
    });
});
