import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPipelineApi } from '../../src/api/pipeline';
import type { OpportunityItemInput } from '../../src/contracts/opportunity-item';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import type { StorageBucketPort } from '../../src/repositories/storage-bucket-repository';
import { createCampaignService } from '../../src/services/CampaignService';
import { createClosingEvidenceService } from '../../src/services/ClosingEvidenceService';
import { createOrdersService } from '../../src/services/OrderService';
import { createOpportunitiesService } from '../../src/services/OpportunitiesService';
import fixture from '../../../test/fixtures/characterization/closing/deal-closing-cases.json';
import { pgDsn, useFoundationDatabase } from './pg-harness';

const item: OpportunityItemInput = {
    name: 'Synthetic item', quantity: 1, pricing_model: 'one_time', is_optional: false, category: 'hardware', parent_id: null,
    distributor_id: null, is_bid: false, is_usd: false, present_in_usd: false, cost_cents: 5_000,
    usd_cost_cents: null, exchange_rate: null, margin_bps: null, explicit_price_cents: 10_000,
};

describe.skipIf(!pgDsn)('winning an opportunity: evidence, orders per distributor, idempotency and RLS (Story 6.5)', () => {
    const database = useFoundationDatabase();
    let ops: Pool;
    let fixtures: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let service: ReturnType<typeof createOpportunitiesService>;
    let org: string;
    let admin: Actor;
    let seller: Actor;
    let otherSeller: Actor;
    let operations: Actor;
    const distributors = new Map<string, string>();
    const clock = new Date('2026-12-10T12:00:00Z');

    async function seedActor(role: Actor['role']) {
        const id = randomUUID();
        const email = `${id}@example.invalid`;
        await ops.query(`INSERT INTO profiles (id, organization_id, name, email, role) VALUES ($1,$2,'Synthetic actor',$3,$4)`, [id, org, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }
    const create = (actor: Actor) => service.create(actor, { title: 'Synthetic project', company: 'Synthetic company' });
    async function withItem(actor: Actor = seller) {
        const deal = await create(actor);
        const { revision } = await service.mutateItems(actor, deal.id, { action: 'add', revision: 1, item });
        return { id: deal.id, revision };
    }
    async function addEvidence(dealId: string, change: { category?: string; status?: string } = {}) {
        const id = randomUUID();
        await ops.query(`INSERT INTO stored_files (id, organization_id, uploaded_by, entity_type, entity_id, category,
            file_name, object_key, content_type, size_bytes, status)
            VALUES ($1,$2,$3,'deal',$4,$5,'synthetic-po.pdf',$6,'application/pdf',10,$7)`,
            [id, org, seller.userId, dealId, change.category ?? 'ordem_compra', `${org}/deal/${dealId}/${id}-synthetic-po.pdf`, change.status ?? 'active']);
        return id;
    }
    async function win(actor: Actor, id: string, input: object, key: string = randomUUID(), closingService = service) {
        const api = createPipelineApi({ requestActor: async () => actor, service: closingService, runWithActor: app.withActor });
        const response = await api(new Request('http://localhost/api/crm/pipeline', { method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', 'Idempotency-Key': key },
            body: JSON.stringify({ op: 'winOpportunity', args: [id, input] }) }));
        return { status: response.status, body: await response.json() };
    }
    const stored = async (id: string) => (await ops.query(
        'SELECT stage, won_at, owner_id, billing_type, closing_evidence_file_id, revision, value FROM deals WHERE id=$1', [id])).rows[0];
    const orderCount = async (id: string) => (await ops.query('SELECT count(*)::int AS total FROM sales_orders WHERE deal_id=$1', [id])).rows[0].total;

    beforeAll(async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        vi.stubEnv('CRM_REQUEST_HASH_SECRET', 'synthetic-win-request-hash-secret-for-tests');
        ops = database.rolePool('crm_ops');
        fixtures = database.rolePool();
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        org = randomUUID();
        await ops.query(`INSERT INTO organizations(id,name,slug) VALUES ($1,'Synthetic wins',$2)`, [org, org]);
        admin = await seedActor('admin');
        seller = await seedActor('vendedor');
        otherSeller = await seedActor('vendedor');
        operations = await seedActor('operacoes');
        for (const distributor of fixture.distributors) {
            const id = randomUUID();
            distributors.set(distributor.key, id);
            await ops.query(`INSERT INTO accounts (id, organization_id, name, relationship_type) VALUES ($1,$2,$3,'Distribuidor')`, [id, org, distributor.name]);
        }
        service = createOpportunitiesService({ runWithActor: app.withActor, now: () => clock });
    });
    afterAll(() => vi.unstubAllEnvs());

    // The expectations are the ones Story 1.2 froze for crm_close_deal_atomic, except in the four P2 divergence cases:
    // Story 6.8 counts a monthly Item for 12 months and an optional Item only when bought. Before -> after:
    //   optional-items-included: alpha 7000 -> 2000 (optional not bought)
    //   monthly-recurrence: alpha 2000 -> 13000
    //   combined: alpha 2300 -> 5600, beta 800 -> 9600 (optional package marked as bought)
    //   all-optional-roots: 3000 + 2000 -> same, with both optional Items marked as bought (none bought is refused)
    const valueRule: Record<string, { purchased: string[]; totals: Record<string, { totalValue: number; itemCount: number }> }> = {
        'p2-divergence-optional-items-included-in-order-total': { purchased: [], totals: { 'dist-alpha': { totalValue: 2000, itemCount: 1 } } },
        'p2-divergence-monthly-recurrence-not-multiplied-by-12-in-order': { purchased: [], totals: { 'dist-alpha': { totalValue: 13000, itemCount: 2 } } },
        'p2-divergence-combined-distributors-optional-monthly-hierarchy': { purchased: ['beta-optional-monthly'],
            totals: { 'dist-alpha': { totalValue: 5600, itemCount: 2 }, 'dist-beta': { totalValue: 9600, itemCount: 1 } } },
        'p2-divergence-all-optional-roots-max-scenario-vs-all-orders': { purchased: ['opt-alpha', 'opt-beta'], totals: {} },
    };
    it.each(fixture.cases)('creates the characterized orders for $id', async testCase => {
        const deal = await create(seller);
        let revision = deal.revision;
        const created = new Map<string, string>();
        for (const product of testCase.products) {
            const snapshot = await service.mutateItems(seller, deal.id, { action: 'add', revision, item: {
                ...item, name: product.name, quantity: product.quantity, is_optional: product.is_optional,
                pricing_model: product.pricing_model as OpportunityItemInput['pricing_model'],
                cost_cents: Math.round(product.cost * 100), explicit_price_cents: Math.round(product.unit_price * 100),
                parent_id: product.parent_key ? created.get(product.parent_key)! : null,
                distributor_id: product.distributor_key ? distributors.get(product.distributor_key)! : null,
            } });
            revision = snapshot.revision;
            created.set(product.key, snapshot.items.find(row => row.name === product.name)!.id);
        }
        const rule = valueRule[testCase.id];
        const result = await win(seller, deal.id, { revision, billing_type: testCase.billingType, evidence_file_id: await addEvidence(deal.id),
            ...(rule ? { purchased_optional_item_ids: rule.purchased.map(key => created.get(key)!) } : {}) });
        expect(result).toMatchObject({ status: 200, body: { data: { opportunity: { stage: 'won', probability: 100 } } } });

        const rows = (await ops.query(`SELECT o.distributor_id, o.billing_entity, o.status, o.total::float8 AS total,
            (SELECT count(*)::int FROM sales_order_items i WHERE i.sales_order_id = o.id) AS items,
            (SELECT sum(i.quantity * i.unit_price * CASE WHEN i.pricing_model = 'monthly' THEN 12 ELSE 1 END)::float8 FROM sales_order_items i WHERE i.sales_order_id = o.id) AS items_total
            FROM sales_orders o WHERE o.deal_id = $1`, [deal.id])).rows;
        const actual = rows.map(row => ({
            distributorKey: [...distributors].find(([, id]) => id === row.distributor_id)?.[0] ?? null,
            billingEntity: row.billing_entity, status: row.status, totalValue: row.total, itemCount: row.items,
        }));
        const byDistributor = (a: { distributorKey: string | null }, b: { distributorKey: string | null }) =>
            (a.distributorKey ?? '').localeCompare(b.distributorKey ?? '');
        const expectedOrders = testCase.expectedOrders.map(order => ({ ...order, ...(rule?.totals[order.distributorKey ?? ''] ?? {}) }));
        expect(actual.sort(byDistributor)).toEqual(expectedOrders.sort(byDistributor));
        for (const row of rows) expect(row.items_total).toBe(row.total);
        // Story 13.5: every Order keeps the commission rules of the day it was won.
        const kept = (await ops.query('SELECT commission_snapshot FROM sales_orders WHERE deal_id = $1', [deal.id])).rows;
        expect(kept).toHaveLength(rows.length);
        for (const row of kept) expect(row.commission_snapshot).toMatchObject({ version: 2, owner_id: seller.userId, deduction_bps: 2100 });
        // Winning stores the single sale value: the same sum as the Orders (equal to the funnel value in the unchanged cases).
        expect(Number((await stored(deal.id)).value)).toBe(rule
            ? expectedOrders.reduce((sum, order) => sum + order.totalValue, 0) : testCase.expectedFunnelValue);
    });

    it('refuses to win an Opportunity whose only Items are optional and none was marked as bought (Story 6.8)', async () => {
        const deal = await create(seller);
        const added = await service.mutateItems(seller, deal.id, { action: 'add', revision: deal.revision, item: { ...item, is_optional: true } });
        const result = await win(seller, deal.id, { revision: added.revision, billing_type: 'direct', evidence_file_id: await addEvidence(deal.id) });
        expect(result).toMatchObject({ status: 400, body: { error: { code: 'CRM_VALIDATION' } } });
        expect(await orderCount(deal.id)).toBe(0);
    });

    it('says everything that is missing and writes nothing', async () => {
        const deal = await create(seller);
        const result = await win(seller, deal.id, { revision: 1, billing_type: 'direct' });
        expect(result).toMatchObject({ status: 400, body: { error: { code: 'CRM_VALIDATION' } } });
        expect(result.body.error.message).toContain('Evidência de fechamento');
        expect(result.body.error.message).toContain('ao menos um Item');
        expect(await stored(deal.id)).toMatchObject({ stage: 'qualification', won_at: null, revision: 1 });
        expect(await orderCount(deal.id)).toBe(0);
    });

    it('refuses evidence that is pending, of another category or of another opportunity', async () => {
        const deal = await withItem();
        const other = await create(seller);
        for (const evidence of [
            await addEvidence(deal.id, { status: 'pending' }),
            await addEvidence(deal.id, { category: 'outro' }),
            await addEvidence(other.id),
            randomUUID(),
        ]) {
            const result = await win(seller, deal.id, { revision: deal.revision, billing_type: 'direct', evidence_file_id: evidence });
            expect(result.status).toBe(400);
            expect(result.body.error.message).toContain('Evidência de fechamento');
        }
        expect(await orderCount(deal.id)).toBe(0);
    });

    it('replays the same key without new orders, audits once and never returns to the funnel', async () => {
        const deal = await withItem();
        const input = { revision: deal.revision, billing_type: 'indirect', evidence_file_id: await addEvidence(deal.id) };
        const key = randomUUID();
        const first = await win(seller, deal.id, input, key);
        expect(first.status).toBe(200);
        expect(await win(seller, deal.id, input, key)).toEqual(first);
        expect(await orderCount(deal.id)).toBe(1);
        expect((await ops.query(`SELECT count(*)::int AS total FROM sales_order_items i
            JOIN sales_orders o ON o.id = i.sales_order_id WHERE o.deal_id = $1`, [deal.id])).rows[0].total).toBe(1);
        expect(await stored(deal.id)).toMatchObject({ stage: 'won', won_at: clock, owner_id: seller.userId,
            billing_type: 'indirect', closing_evidence_file_id: input.evidence_file_id });
        const next = deal.revision + 1;
        expect(await win(seller, deal.id, { ...input, revision: next })).toMatchObject({ status: 409 });
        await expect(service.update(seller, deal.id, { revision: next, stage: 'negotiation' })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        const audit = (await fixtures.query(`SELECT action FROM audit_events WHERE entity_id = $1 AND action = 'opportunity.won'
            UNION ALL SELECT action FROM audit_events WHERE action = 'order.created' AND "after"->>'deal_id' = $1::text`, [deal.id])).rows;
        expect(audit.map(row => row.action).sort()).toEqual(['opportunity.won', 'order.created']);
    });

    it('lets only the owner or the Admin win, keeping the owner', async () => {
        const deal = await withItem();
        const input = { revision: deal.revision, billing_type: 'direct', evidence_file_id: await addEvidence(deal.id) };
        expect(await win(otherSeller, deal.id, input)).toMatchObject({ status: 404 });
        expect(await win(operations, deal.id, input)).toMatchObject({ status: 403 });
        expect(await win(admin, deal.id, input)).toMatchObject({ status: 200 });
        expect(await stored(deal.id)).toMatchObject({ owner_id: seller.userId });
    });

    it('shows orders to the owner, Admin and Operations only, and keeps their total and existence fixed', async () => {
        const deal = await withItem();
        await win(seller, deal.id, { revision: deal.revision, billing_type: 'direct', evidence_file_id: await addEvidence(deal.id) });
        const visible = async (actor: Actor) => (await app.withActor(actor, tx => tx.execute(sql`
            SELECT i.id FROM sales_orders o JOIN sales_order_items i ON i.sales_order_id = o.id WHERE o.deal_id = ${deal.id}`))).rows.length;
        expect(await visible(seller)).toBe(1);
        expect(await visible(admin)).toBe(1);
        expect(await visible(operations)).toBe(1);
        expect(await visible(otherSeller)).toBe(0);
        await expect(app.withActor(admin, tx => tx.execute(sql`UPDATE sales_orders SET total = 0 WHERE deal_id = ${deal.id}`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
        // Story 8.1 grants DELETE, but the policy only reaches manual drafts: a closing Order stays.
        expect((await app.withActor(admin, tx => tx.execute(sql`DELETE FROM sales_orders WHERE deal_id = ${deal.id}`))).rowCount).toBe(0);
        expect(await orderCount(deal.id)).toBe(1);
    });

    it('adds one full bonus per seller and omits cancelled sales from the individual threshold', async () => {
        const firstSeller = await seedActor('vendedor');
        const secondSeller = await seedActor('vendedor');
        const campaignService = createCampaignService({ runWithActor: app.withActor });
        const campaign = await campaignService.create(admin, {
            name: 'Bônus sintético', description: '', active: true, currency: 'BRL',
            start_date: '2026-12-01', end_date: '2026-12-31',
            target_cents: 20_000, rule_type: 'goal_bonus', bonus_cents: 5_000,
        });
        let time = clock.getTime();
        const closingService = createOpportunitiesService({ runWithActor: app.withActor,
            now: () => new Date(time += 1000) });
        const close = async (actor: Actor, split = false) => {
            const deal = await withItem(actor);
            const revision = split ? (await service.mutateItems(actor, deal.id, {
                action: 'add', revision: deal.revision,
                item: { ...item, distributor_id: distributors.values().next().value! },
            })).revision : deal.revision;
            const result = await win(actor, deal.id, { revision, billing_type: 'direct',
                evidence_file_id: await addEvidence(deal.id) }, randomUUID(), closingService);
            expect(result.status, JSON.stringify(result.body)).toBe(200);
            return deal.id;
        };
        const orderService = createOrdersService({ runWithActor: app.withActor });
        const commissions = async (dealId: string) => (await orderService.list(operations))
            .filter((order) => order.deal_id === dealId).map((order) => order.commission_cents).sort();
        const cancelled = await close(firstSeller);
        async function cancel(dealId: string) {
            await ops.query(`UPDATE deals SET cancelled_at = now(), cancelled_by = $2, cancel_reason = 'Motivo sintético'
                WHERE id = $1`, [dealId, admin.userId]);
            await ops.query(`UPDATE sales_orders SET cancelled_at = now() WHERE deal_id = $1`, [dealId]);
        }
        await cancel(cancelled);
        const [first, second] = await Promise.all([close(firstSeller), close(secondSeller)]);
        expect(await commissions(first)).toEqual([395]);
        expect(await commissions(second)).toEqual([395]);
        const split = await close(firstSeller, true);
        expect(await commissions(split)).toEqual([395, 5395]);
        expect(await commissions(await close(firstSeller))).toEqual([395]);
        const secondAward = await close(secondSeller);
        expect(await commissions(secondAward)).toEqual([5395]);
        await cancel(second);
        expect(await commissions(secondAward)).toEqual([395]);
        const reassigned = await close(secondSeller);
        expect(await commissions(reassigned)).toEqual([5395]);

        const { rows: [payable] } = await ops.query(`UPDATE sales_orders SET status = 'cliente_pagou' WHERE deal_id = $1
            RETURNING id, revision`, [reassigned]);
        await ops.query(`INSERT INTO sales_order_installments (organization_id, sales_order_id, amount, due_date, received_amount, status)
            VALUES ($1, $2, 100, '2026-12-12', 100, 'paid')`, [org, payable.id]);
        await app.withActor(operations, (tx) => orderService.payCommission(operations, tx, payable.id, { revision: payable.revision }));
        await cancel(secondAward);
        expect(await commissions(reassigned)).toEqual([5395]);
        expect(await commissions(await close(secondSeller))).toEqual([395]);
        await campaignService.delete(admin, campaign.id, campaign.revision);
    });

    it('does not let the app mark an opportunity as won without the closing data', async () => {
        const deal = await withItem();
        await expect(app.withActor(seller, tx => tx.execute(sql`UPDATE deals SET stage = 'won', won_at = now() WHERE id = ${deal.id}`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
    });

    it('rolls the whole closing back if an order cannot be audited', async () => {
        const deal = await withItem();
        const input = { revision: deal.revision, billing_type: 'direct', evidence_file_id: await addEvidence(deal.id) };
        await fixtures.query(`ALTER TABLE audit_events ADD CONSTRAINT synthetic_order_audit_fail CHECK(action <> 'order.created') NOT VALID`);
        try {
            expect((await win(seller, deal.id, input)).status).toBe(500);
        } finally {
            await fixtures.query('ALTER TABLE audit_events DROP CONSTRAINT synthetic_order_audit_fail');
        }
        expect(await stored(deal.id)).toMatchObject({ stage: 'qualification', revision: deal.revision });
        expect(await orderCount(deal.id)).toBe(0);
    });

    it('uploads the evidence only for an open opportunity the actor may edit, and accepts it on winning', async () => {
        const bucket = {
            createPresignedUploadUrl: async () => ({ url: 'http://localhost/synthetic-upload', method: 'PUT' as const,
                expiresInSeconds: 300 as const, requiredHeaders: { 'content-type': 'application/pdf' as const, 'content-length': '10' } }),
            headObject: async () => ({ contentType: 'application/pdf', sizeBytes: 10 }),
        } as unknown as StorageBucketPort;
        const evidence = createClosingEvidenceService({ runWithActor: app.withActor, bucket });
        const file = { category: 'proposta_assinada', file_name: 'synthetic.pdf', content_type: 'application/pdf', size_bytes: 10 };
        const deal = await withItem();
        await expect(evidence.requestUpload(otherSeller, deal.id, file)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(evidence.requestUpload(operations, deal.id, file)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        const grant = await evidence.requestUpload(seller, deal.id, file);
        const other = await create(seller);
        await expect(evidence.confirmUpload(seller, other.id, grant.file.id)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        expect(await evidence.confirmUpload(seller, deal.id, grant.file.id)).toEqual({ id: grant.file.id });
        expect(await win(seller, deal.id, { revision: deal.revision, billing_type: 'direct', evidence_file_id: grant.file.id }))
            .toMatchObject({ status: 200 });
        await expect(evidence.requestUpload(seller, deal.id, file)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
    });
});
