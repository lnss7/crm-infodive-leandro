import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor, ActorTransaction } from '../src/db/actor';

const repo = vi.hoisted(() => ({
    listOrders: vi.fn(), listOpportunities: vi.fn(), listStatementPayments: vi.fn(),
    listOrderCommissionItems: vi.fn(), listOpportunityCommissionItems: vi.fn(), listCommissionRules: vi.fn(),
}));
vi.mock('../src/repositories/sales-orders-repository', () => ({ listOrders: repo.listOrders }));
vi.mock('../src/repositories/opportunities-repository', () => ({ listOpportunities: repo.listOpportunities }));
vi.mock('../src/repositories/commission-payments-repository', () => ({ listStatementPayments: repo.listStatementPayments }));
vi.mock('../src/repositories/commission-items-repository', () => ({
    listOrderCommissionItems: repo.listOrderCommissionItems, listOpportunityCommissionItems: repo.listOpportunityCommissionItems,
}));
vi.mock('../src/repositories/commission-rules-repository', () => ({ listCommissionRules: repo.listCommissionRules }));

import { createCommissionStatementService } from '../src/services/CommissionStatementService';

const me = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const actor = (role: Actor['role'], userId = '11111111-1111-4111-8111-111111111111') =>
    ({ userId, organizationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role }) as Actor;
const service = createCommissionStatementService({
    runWithActor: <T,>(_actor: Actor, work: (tx: ActorTransaction) => Promise<T>) => work({} as ActorTransaction),
});
const created = new Date('2026-12-01T12:00:00Z');
const order = (id: string, owner: string | null, status = 'entregue', installments: { status: string }[] = []) => ({
    id, owner_id: owner, status, installments, is_new_client: false, deal_title: `Pedido ${id}`, customer_name: 'Conta sintética',
    seller_name: 'Vendedor sintético', total: '20000.00', created_at: created,
});
const deal = (id: string, owner: string, stage = 'proposal') => ({
    id, owner_id: owner, stage, is_new_client: false, title: `Oportunidade ${id}`, company: 'Empresa sintética',
    owner_name: 'Vendedor sintético', expected_close_date: '2027-01-15', has_items: true,
});
/** One Item worth R$ 379,20 of commission at the 8% rule, for every record asked. */
const itemsFor = async (_tx: unknown, ids: string[]) => ids.map((recordId) => ({
    recordId, unitPriceCents: 1_000_000, costCents: 700_000, quantity: 2, pricingModel: 'one_time', productCategory: null,
}));

beforeEach(() => {
    vi.resetAllMocks();
    repo.listOpportunities.mockResolvedValue([deal('d-mine', me), deal('d-other', other), deal('d-won', me, 'won'), deal('d-lost', me, 'lost')]);
    repo.listOrders.mockResolvedValue([order('o-mine', me), order('o-other', other, 'entregue', [{ status: 'paid' }, { status: 'pending' }]), order('o-paid', me, 'comissao_paga'), order('o-loose', null)]);
    repo.listStatementPayments.mockResolvedValue([{ orderId: 'o-paid', sellerId: me, sellerName: 'Vendedor sintético',
        title: 'Pedido o-paid', customerName: 'Conta sintética', orderTotalCents: 2_000_000, amountCents: 12_345, paidAt: created }]);
    repo.listOrderCommissionItems.mockImplementation(itemsFor);
    repo.listOpportunityCommissionItems.mockImplementation(itemsFor);
    repo.listCommissionRules.mockResolvedValue([me, other].map((seller_id) =>
        ({ seller_id, category: 'hardware', account_classification: 'base', rate_bps: 800 })));
});

const summary = (entries: { id: string; status: string; amount_cents: number }[]) =>
    entries.map(({ id, status, amount_cents }) => [id, status, amount_cents]);

describe('commission statement (Story 9.4)', () => {
    it('gives the Admin the predicted, pending and paid commissions of everyone', async () => {
        const statement = await service.get(actor('admin'));
        expect(statement.statuses).toEqual(['predicted', 'pending', 'eligible', 'paid']);
        expect(summary(statement.entries)).toEqual([
            ['d-mine', 'predicted', 37_920], ['d-other', 'predicted', 37_920],
            ['o-mine', 'pending', 37_920], ['o-other', 'eligible', 37_920],
            ['o-paid', 'paid', 12_345],
        ]);
        expect(statement.entries.find((entry) => entry.id === 'o-other')).toMatchObject({
            status: 'eligible',
            payable_reason: 'Aguardando o pagamento do cliente.',
        });
    });

    it('asks only for the own records of a Seller and drops any other that comes back', async () => {
        const statement = await service.get(actor('vendedor', me));
        // Cancelled sales (FR-43) are left out of the predicted lines.
        expect(repo.listOpportunities).toHaveBeenCalledWith(expect.anything(), { ownerId: me, activeOnly: true });
        expect(repo.listStatementPayments).toHaveBeenCalledWith(expect.anything(), { sellerId: me });
        expect(summary(statement.entries)).toEqual([
            ['d-mine', 'predicted', 37_920], ['o-mine', 'pending', 37_920], ['o-paid', 'paid', 12_345],
        ]);
    });

    it('gives Operations pending and paid only, without ever reading open Opportunities', async () => {
        const statement = await service.get(actor('operacoes'));
        expect(statement.statuses).toEqual(['pending', 'eligible', 'paid']);
        expect(statement.entries.map((entry) => entry.status)).toEqual(['pending', 'eligible', 'paid']);
        expect(repo.listOpportunities).not.toHaveBeenCalled();
        expect(repo.listOpportunityCommissionItems).not.toHaveBeenCalled();
    });

    it('dates each line by what happened: expected closing, Order creation or payment', async () => {
        const { entries } = await service.get(actor('admin'));
        expect(entries.find((entry) => entry.id === 'd-mine')).toMatchObject({ date: '2027-01-15', order_total_cents: null });
        expect(entries.find((entry) => entry.id === 'o-mine')).toMatchObject({ date: created.toISOString(), order_total_cents: 2_000_000 });
        expect(entries.find((entry) => entry.id === 'o-paid')).toMatchObject({ date: created.toISOString(), order_total_cents: 2_000_000 });
    });
});
