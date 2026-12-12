import { DEFAULT_ALERT_THRESHOLDS } from '../src/contracts/alert-thresholds';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from '../../test/fixtures/characterization/commission/commission-calculation.cases.json';
import type { Actor, ActorTransaction } from '../src/db/actor';
import type { StoredOrder } from '../src/repositories/sales-orders-repository';

const orders = vi.hoisted(() => ({ listOrders: vi.fn(), lockOrder: vi.fn(), updateOrderStatus: vi.fn() }));
vi.mock('../src/repositories/organizations-repository', () => ({ findAlertThresholds: async () => DEFAULT_ALERT_THRESHOLDS }));
vi.mock('../src/repositories/sales-orders-repository', () => orders);
const payments = vi.hoisted(() => ({ insertCommissionPayment: vi.fn(), listCommissionPayments: vi.fn() }));
vi.mock('../src/repositories/commission-payments-repository', () => payments);
const calculation = vi.hoisted(() => ({ listOrderCommissionItems: vi.fn(), listCommissionRules: vi.fn() }));
vi.mock('../src/repositories/commission-items-repository', () => ({ listOrderCommissionItems: calculation.listOrderCommissionItems }));
vi.mock('../src/repositories/commission-rules-repository', () => ({ listCommissionRules: calculation.listCommissionRules }));

import { createSalesApi } from '../src/api/sales';
import { buildCommissionSnapshot } from '../src/domain/commission';
import { createOrdersService } from '../src/services/OrderService';

const organizationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const orderId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ownerId = '22222222-2222-4222-8222-222222222222';
const actor = (role: Actor['role']) => ({ userId: '11111111-1111-4111-8111-111111111111', organizationId, role }) as Actor;
const tx = {} as ActorTransaction;
const runWithActor = <T,>(_actor: Actor, work: (tx: ActorTransaction) => Promise<T>) => work(tx);
const now = new Date('2026-12-11T12:00:00Z');
const service = createOrdersService({ runWithActor, now: () => now });

const installment = (status: 'paid' | 'pending', due: string) => ({ id: `inst-${due}`, due_date: due, amount_cents: 10_000,
    received_cents: status === 'paid' ? 10_000 : 0, balance_cents: status === 'paid' ? 0 : 10_000, status });
const paidInstallment = installment('paid', '2026-12-01');
const openInstallment = installment('pending', '2027-01-01');

function stored(change: Partial<StoredOrder> = {}): StoredOrder {
    return {
        id: orderId, organization_id: organizationId, deal_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', distributor_id: null,
        status: 'cliente_pagou', billing_entity: 'infodive', total: '20000.00', is_manual: false, revision: 3,
        billed_at: null, delivered_at: null, cancelled_at: null, created_by: ownerId, created_at: now, updated_at: now, invoice_file_id: null,
        invoice_number: null, commission_snapshot: null, owner_id: ownerId, is_new_client: false, deal_title: 'Pedido sintético',
        customer_name: 'Conta sintética', seller_name: 'Vendedor sintético', items: [], installments: [paidInstallment, openInstallment], ...change,
    };
}
const pay = (role: Actor['role'] = 'operacoes', revision = 3) => service.payCommission(actor(role), tx, orderId, { revision });

beforeEach(() => {
    vi.resetAllMocks();
    orders.lockOrder.mockResolvedValue(stored());
    orders.listOrders.mockResolvedValue([stored()]);
    orders.updateOrderStatus.mockResolvedValue(true);
    payments.listCommissionPayments.mockResolvedValue(new Map());
    calculation.listOrderCommissionItems.mockResolvedValue([{ recordId: orderId, unitPriceCents: 1_000_000,
        costCents: 700_000, quantity: 2, pricingModel: 'one_time', productCategory: null }]);
    calculation.listCommissionRules.mockResolvedValue([
        { seller_id: ownerId, category: 'hardware', account_classification: 'base', rate_bps: 800 },
    ]);
});

describe('mark a commission as paid (Story 9.3)', () => {
    it('freezes the amount recalculated with the owner rules and closes the Order', async () => {
        await pay();
        expect(payments.insertCommissionPayment).toHaveBeenCalledExactlyOnceWith(tx,
            { orderId, sellerId: ownerId, amountCents: 37_920 });
        expect(orders.updateOrderStatus).toHaveBeenCalledWith(tx, stored(), 'comissao_paga', now);
    });

    it('pays with the rules kept when the Order was won, not with today\'s (Story 13.5)', async () => {
        const kept = buildCommissionSnapshot({ ownerId, isNewAccount: false, campaigns: [], rules: [
            { id: 'r1', revision: 0, seller_id: ownerId, category: 'hardware', account_classification: 'base', rate_bps: 500 },
        ] });
        orders.lockOrder.mockResolvedValue(stored({ commission_snapshot: kept }));
        orders.listOrders.mockResolvedValue([stored({ commission_snapshot: kept })]);
        await pay();
        // Today's rule is 8% (37.920); the kept one is 5%.
        expect(payments.insertCommissionPayment).toHaveBeenCalledExactlyOnceWith(tx,
            { orderId, sellerId: ownerId, amountCents: 23_700 });
    });

    it('also pays once the distributor paid, which comes after the customer paid', async () => {
        orders.lockOrder.mockResolvedValue(stored({ status: 'distribuidor_pagou' }));
        orders.listOrders.mockResolvedValue([stored({ status: 'distribuidor_pagou' })]);
        await pay();
        expect(payments.insertCommissionPayment).toHaveBeenCalledOnce();
        expect(orders.updateOrderStatus).toHaveBeenCalledWith(tx, stored({ status: 'distribuidor_pagou' }), 'comissao_paga', now);
    });

    it('lets the Admin pay as well', async () => {
        await pay('admin');
        expect(payments.insertCommissionPayment).toHaveBeenCalledOnce();
    });

    it('refuses the Seller with CRM_FORBIDDEN before reading the Order', async () => {
        await expect(pay('vendedor')).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        expect(orders.lockOrder).not.toHaveBeenCalled();
        expect(payments.insertCommissionPayment).not.toHaveBeenCalled();
    });

    it.each(['pedido_gerado', 'nf_emitida', 'entregue', 'comissao_paga'] as const)(
        'answers CRM_INVALID_STATE for an Order in %s', async (status) => {
            orders.lockOrder.mockResolvedValue(stored({ status }));
            await expect(pay()).rejects.toMatchObject({ code: 'CRM_INVALID_STATE', status: 409 });
            expect(payments.insertCommissionPayment).not.toHaveBeenCalled();
            expect(orders.updateOrderStatus).not.toHaveBeenCalled();
        });

    it('refuses until the first Installment is paid, even with the customer paid', async () => {
        orders.listOrders.mockResolvedValue([stored({ installments: [openInstallment, paidInstallment] })]);
        await expect(pay()).rejects.toMatchObject({ code: 'CRM_INVALID_STATE', status: 409 });
        expect(payments.insertCommissionPayment).not.toHaveBeenCalled();
    });

    it('waits for the Distributor when the Distributor bills, and not when Infodive does', async () => {
        const billed = stored({ billing_entity: 'distributor', status: 'cliente_pagou' });
        orders.lockOrder.mockResolvedValue(billed);
        orders.listOrders.mockResolvedValue([billed]);
        await expect(pay()).rejects.toMatchObject({ code: 'CRM_INVALID_STATE', status: 409 });
        const transferred = stored({ billing_entity: 'distributor', status: 'distribuidor_pagou' });
        orders.lockOrder.mockResolvedValue(transferred);
        orders.listOrders.mockResolvedValue([transferred]);
        await pay();
        expect(payments.insertCommissionPayment).toHaveBeenCalledOnce();
    });

    it('refuses a cancelled Order (13.9), even with a paid Installment', async () => {
        const cancelled = stored({ cancelled_at: now });
        orders.lockOrder.mockResolvedValue(cancelled);
        orders.listOrders.mockResolvedValue([cancelled]);
        await expect(pay()).rejects.toMatchObject({ code: 'CRM_INVALID_STATE', status: 409 });
        expect(payments.insertCommissionPayment).not.toHaveBeenCalled();
    });

    it('answers CRM_CONFLICT to a stale revision', async () => {
        await expect(pay('operacoes', 2)).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        expect(payments.insertCommissionPayment).not.toHaveBeenCalled();
    });

    it('has nothing to pay on an Order without an Opportunity', async () => {
        orders.listOrders.mockResolvedValue([stored({ owner_id: null, deal_id: null })]);
        await expect(pay()).rejects.toMatchObject({ code: 'CRM_INVALID_STATE' });
        expect(payments.insertCommissionPayment).not.toHaveBeenCalled();
    });

    it('requires an Idempotency-Key', async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        try {
            const api = createSalesApi({ requestActor: async () => actor('operacoes'), service, runWithActor });
            const response = await api(new Request('http://localhost/api/crm/sales', { method: 'POST',
                headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
                body: JSON.stringify({ op: 'payCommission', args: [orderId, { revision: 3 }] }) }));
            expect(await response.json()).toMatchObject({ error: { message: 'Informe uma Idempotency-Key válida.' } });
            expect(orders.lockOrder).not.toHaveBeenCalled();
        } finally { vi.unstubAllEnvs(); }
    });
});

describe('a paid commission is frozen', () => {
    it('shows the recorded amount, whatever the rules say now', async () => {
        orders.listOrders.mockResolvedValue([stored({ status: 'comissao_paga' })]);
        payments.listCommissionPayments.mockResolvedValue(new Map([[orderId, 12_345]]));
        const [order] = await service.list(actor('operacoes'));
        expect(order.commission_cents).toBe(12_345);
        expect(calculation.listOrderCommissionItems).not.toHaveBeenCalled();
    });

    it('leaves a paid Order without a record unvalued instead of recalculating it', async () => {
        orders.listOrders.mockResolvedValue([stored({ status: 'comissao_paga' })]);
        const [order] = await service.list(actor('operacoes'));
        expect(order.commission_cents).toBeNull();
    });
});

/** The Story 1.3 snapshots of the legacy payment, replayed on the new path. Reversal has no equivalent here. */
const snapshots = fixture.serviceSnapshotCommitCases;
const rulesFrom = (rules: Record<string, { base: number; new: number }> | null) =>
    Object.entries(rules ?? {}).flatMap(([category, rate]) => (['base', 'new'] as const).map((classification) => ({
        seller_id: ownerId, category, account_classification: classification, rate_bps: rate[classification] * 100,
    })));

describe('characterized commission values', () => {
    it.each(snapshots.filter((item) => item.snapshot.status === 'pending'))('$name', async ({ snapshot, expectedCommit }) => {
        const deal = snapshot.deal as { is_new_client: boolean; deal_products: {
            category: string; quantity: number; unit_price: number; cost: number; pricing_model: string }[] };
        orders.listOrders.mockResolvedValue([stored({ is_new_client: deal.is_new_client })]);
        calculation.listOrderCommissionItems.mockResolvedValue(deal.deal_products.map((item) => ({ recordId: orderId,
            unitPriceCents: item.unit_price * 100, costCents: item.cost * 100, quantity: item.quantity,
            pricingModel: item.pricing_model, productCategory: item.category })));
        calculation.listCommissionRules.mockResolvedValue(rulesFrom(snapshot.rules));
        await pay();
        expect(payments.insertCommissionPayment).toHaveBeenCalledExactlyOnceWith(tx,
            { orderId, sellerId: ownerId, amountCents: Math.round(Number(expectedCommit.p_value) * (snapshot.rules ? 100 : 500)) });
    });

    it.each(snapshots.filter((item) => item.snapshot.status === 'paid' && item.updates.commission_status === 'paid'))(
        '$name', async ({ snapshot, expectedCommit }) => {
            orders.listOrders.mockResolvedValue([stored({ status: 'comissao_paga' })]);
            payments.listCommissionPayments.mockResolvedValue(new Map([[orderId, Math.round(Number(snapshot.value) * 100)]]));
            calculation.listCommissionRules.mockResolvedValue(rulesFrom(snapshot.rules));
            const [order] = await service.list(actor('operacoes'));
            expect(order.commission_cents).toBe(Math.round(Number(expectedCommit.p_value) * 100));
        });
});
