import { describe, expect, it, vi } from 'vitest';
import type { Actor, ActorTransaction } from '../src/db/actor';
import { summarizeDashboardCommercial, summarizeDashboardOperations, type DashboardDeal } from '../src/domain/dashboard';
import { createDashboardService } from '../src/services/DashboardService';

const actor = { role: 'vendedor', userId: 'seller', organizationId: 'org' } as Actor;
const tx = {} as ActorTransaction;
const runWithActor = async <T>(_actor: Actor, work: (transaction: ActorTransaction) => Promise<T>) => work(tx);
const deal: DashboardDeal = {
    id: 'deal', title: 'Venda sintética', company: 'Empresa sintética', ownerId: 'seller', owner: 'Vendedor',
    stage: 'qualification', currency: 'BRL', value_cents: 101, won_at: null, lost_at: null,
    expected_close_date: '2027-03-30', loss_reason: null,
};
const order = { id: 'order', status: 'pedido_gerado' as const, date: '2027-04-01T02:59:00Z',
    currency: 'BRL' as const, value_cents: 123, title: 'Pedido sintético', company: 'Empresa sintética' };
const readOperations = async () => ({ orders: [order], installments: [{
    ...order, id: 'installment', orderId: order.id, status: 'pending' as const, date: '2027-04-01',
}] });
const now = () => new Date('2027-03-01T02:00:00Z');

describe('dashboard aggregates', () => {
    it('uses fixed stage probabilities, rounds in cents, and preserves currencies', () => {
        const report = summarizeDashboardCommercial([deal, { ...deal, currency: 'USD', value_cents: 105 },
            { ...deal, stage: 'won', value_cents: 500 }, { ...deal, stage: 'lost', loss_reason: 'price' }], [], [], now());
        expect(report).toMatchObject({ count: 4, won: 1, lost: 1, winRateBps: 5000,
            revenue: [{ currency: 'BRL', total_cents: 500 }],
            losses: [{ reason: 'price', count: 1 }],
            forecast: [
                { month: '2027-02', amounts: [] },
                { month: '2027-03', amounts: [{ currency: 'BRL', total_cents: 30 }, { currency: 'USD', total_cents: 32 }] },
                { month: '2027-04', amounts: [] },
            ] });
    });

    it('combines catalog products and returns only the five highest recorded revenues', () => {
        const items = Array.from({ length: 7 }, (_, index) => ({
            id: String(index), productId: String(index), dealId: deal.id, name: 'Produto sintético',
            quantity: 2, unitPriceCents: index + 1, pricingModel: 'one_time', currency: 'BRL' as const, exchangeRate: null,
        }));
        const result = summarizeDashboardCommercial([{ ...deal, stage: 'won' }],
            [...items, { ...items[0], id: 'repeat', quantity: 20 }], [], now());
        expect(result.products.map(({ id, revenue_cents }) => [id, revenue_cents])).toEqual([
            ['0', 22], ['6', 14], ['5', 12], ['4', 10], ['3', 8],
        ]);
    });

    it('counts a monthly product as 12 months in its revenue (Story 6.8)', () => {
        const monthly = { id: 'm', productId: 'support', dealId: 'd', name: 'Suporte sintético', quantity: 1, unitPriceCents: 10_000,
            pricingModel: 'monthly', exchangeRate: null, currency: 'BRL' as const };
        expect(summarizeDashboardCommercial([], [monthly], [], now()).products).toMatchObject([{ id: 'support', revenue_cents: 120_000 }]);
    });

    it('ranks the same product separately in BRL and USD using the recorded item rate', () => {
        const product = { id: 'brl-item', productId: 'product', dealId: 'brl-deal', name: 'Produto sintético',
            quantity: 2, unitPriceCents: 1000, pricingModel: 'one_time', exchangeRate: null, currency: 'BRL' as const };
        const usd = { ...product, id: 'usd-item', dealId: 'usd-deal', currency: 'USD' as const, exchangeRate: '5.00' };
        const products = [product, { ...product, id: 'brl-repeat' }, usd];
        expect(summarizeDashboardCommercial([], products, [], now())).toMatchObject({
            products: [
                { id: 'product', quantity: 4, currency: 'BRL', revenue_cents: 4000 },
                { id: 'product', quantity: 2, currency: 'USD', revenue_cents: 400 },
            ],
            incompleteProductCurrencies: [],
        });
        expect(summarizeDashboardCommercial([], [product, { ...usd, exchangeRate: null }], [], now())).toMatchObject({
            products: [{ currency: 'BRL', revenue_cents: 2000 }],
            incompleteProductCurrencies: ['USD'],
        });
    });

    it('keeps status totals separate by currency', () => {
        expect(summarizeDashboardOperations([order, order, { ...order, currency: 'USD' }])).toEqual([
            { status: 'pedido_gerado', count: 2, currency: 'BRL', total_cents: 246 },
            { status: 'pedido_gerado', count: 1, currency: 'USD', total_cents: 123 },
        ]);
    });
});

describe('dashboard worksheet scope', () => {
    it('filters by the real closing timestamp and the forecast date and keeps scoped quarter options', async () => {
        const readCommercial = vi.fn().mockResolvedValue({ deals: [deal,
            { ...deal, id: 'other', stage: 'won', won_at: '2027-04-01T03:00:00Z' },
            { ...deal, id: 'won', stage: 'won', won_at: '2027-04-01T02:59:00Z', expected_close_date: '2027-05-01' },
        ], products: [], tasks: [] });
        const service = createDashboardService({ runWithActor, readCommercial, readOperations, now });
        const result = await service.workspace(actor, { quarters: ['2027-Q1'] });
        expect(readCommercial).toHaveBeenCalledWith(tx, actor, actor.userId);
        expect(result.quarters).toEqual(['2027-Q2', '2027-Q1']);
        expect(result.commercial).toMatchObject({ count: 2, won: 1 });
        expect(result.operations).toEqual({ orders: [{ status: 'pedido_gerado', count: 1, currency: 'BRL', total_cents: 123 }],
            installments: [] });
    });

    it('does not query commercial records for Operações', async () => {
        const readCommercial = vi.fn();
        const service = createDashboardService({ runWithActor, readCommercial, readOperations, now });
        const result = await service.workspace({ ...actor, role: 'operacoes' }, { quarters: ['2027-Q2'] });
        expect(readCommercial).not.toHaveBeenCalled();
        expect(result.commercial).toBeNull();
        expect(result.operations).toEqual({ orders: [], installments: [
            { status: 'pending', count: 1, currency: 'BRL', total_cents: 123 },
        ] });
    });

    it('rejects a role outside the matrix before accessing data', async () => {
        const read = vi.fn();
        const service = createDashboardService({ runWithActor: read });
        await expect(service.workspace({ ...actor, role: 'support' } as unknown as Actor, { quarters: [] }))
            .rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        expect(read).not.toHaveBeenCalled();
    });

    it('propagates database errors instead of substituting empty metrics', async () => {
        const failure = Error('Consulta indisponível');
        const service = createDashboardService({ runWithActor: vi.fn().mockRejectedValue(failure) });
        await expect(service.workspace(actor, { quarters: [] })).rejects.toBe(failure);
    });
});
