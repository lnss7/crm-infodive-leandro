import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderRecord } from '@crm/back/contracts/order';
import { OrdersTab } from '@/app/(dashboard)/sales/tabs/OrdersTab';

const api = vi.hoisted(() => ({ payCommission: vi.fn(), getInvoiceDownloadUrl: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@/api-clients/sales', () => api);
vi.mock('sonner', () => ({ toast }));

const order = (change: Partial<OrderRecord> = {}): OrderRecord => ({
    id: 'synthetic-order', deal_id: 'synthetic-deal', distributor_id: null, status: 'cliente_pagou', cancelled_at: null, next_statuses: [],
    billing_entity: 'infodive', total_cents: 2_000_000, currency: 'BRL', is_manual: false, revision: 4, billed_at: null,
    delivered_at: null, created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z', invoice_number: '45001',
    deal: { title: 'Pedido sintético', customer: { name: 'Conta sintética' } }, seller_name: 'Vendedor sintético',
    items: [], alerts: [], installments: [], commission_cents: 37_920,
    commission_eligible: true, commission_payable: true, ...change,
});
const onReload = vi.fn(async () => {});

beforeEach(() => {
    vi.clearAllMocks();
    api.payCommission.mockResolvedValue(order({ status: 'comissao_paga' }));
});
afterEach(cleanup);

async function openActions(orders: OrderRecord[], canPayCommission = true) {
    render(<OrdersTab orders={orders} canEdit={false} onStatusUpdate={vi.fn()} canEditInstallments={false}
        canPayCommission={canPayCommission} onReload={onReload} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Ações do pedido Pedido sintético' }));
    await screen.findByRole('menuitem', { name: 'Ver Parcelas/Detalhes' });
    return user;
}
const payAction = () => screen.queryByRole('menuitem', { name: 'Marcar comissão como paga' });
const dialog = () => screen.getByRole('dialog');
const confirm = () => fireEvent.click(within(dialog()).getByRole('button', { name: 'Confirmar pagamento' }));

describe('marking a commission as paid (Story 9.3)', () => {
    it('shows who receives how much and sends only the Order revision', async () => {
        const user = await openActions([order()]);
        await user.click(payAction()!);
        expect(dialog()).toHaveTextContent('Vendedor sintético');
        expect(dialog()).toHaveTextContent(/379,20/);
        confirm();
        await waitFor(() => expect(onReload).toHaveBeenCalled());
        expect(api.payCommission).toHaveBeenCalledWith('synthetic-order', { revision: 4 }, expect.any(String));
        expect(toast.success).toHaveBeenCalled();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('offers the payment after the distributor paid too', async () => {
        await openActions([order({ status: 'distribuidor_pagou' })]);
        expect(payAction()).not.toBeNull();
    });

    it('shows why the server refused, keeps the dialog and reuses the key on retry', async () => {
        api.payCommission.mockRejectedValueOnce(new Error('Os dados foram alterados.'));
        const user = await openActions([order()]);
        await user.click(payAction()!);
        confirm();
        expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Os dados foram alterados.');
        expect(toast.success).not.toHaveBeenCalled();
        confirm();
        await waitFor(() => expect(onReload).toHaveBeenCalled());
        const [first, second] = api.payCommission.mock.calls;
        expect(second[2]).toBe(first[2]);
    });

    it.each<[string, Partial<OrderRecord>, boolean]>([
        ['to who cannot pay', {}, false],
        ['before the customer paid', { status: 'entregue', commission_payable: false }, true],
        ['before the first Installment is paid', { commission_eligible: false, commission_payable: false }, true],
        ['while the Distributor has not paid Infodive', { billing_entity: 'distributor', commission_payable: false }, true],
        ['once it was paid', { status: 'comissao_paga', commission_payable: false }, true],
        ['for an Order without commission', { commission_cents: null }, true],
    ])('offers nothing %s', async (_case, change, canPayCommission) => {
        await openActions([order(change)], canPayCommission);
        expect(payAction()).toBeNull();
    });
});
