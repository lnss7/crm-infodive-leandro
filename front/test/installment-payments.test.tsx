import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderInstallmentRecord, OrderRecord } from '@crm/back/contracts/order';
import { InstallmentsTab } from '@/app/(dashboard)/sales/tabs/InstallmentsTab';
import { computeSalesDashboardMetrics } from '@/app/(dashboard)/sales/tabs/dashboard-metrics';
import { OrderExpandedDetails } from '@/components/sales/OrderExpandedDetails';

const api = vi.hoisted(() => ({ registerInstallmentPayment: vi.fn(), reverseInstallmentPayment: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@/api-clients/sales', () => api);
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/usePermissions', () => ({
    usePermissions: () => ({ can: (permission: string) => permission === 'installments:edit' }),
}));

const installment = (change: Partial<OrderInstallmentRecord> = {}): OrderInstallmentRecord => ({
    id: 'inst-1', due_date: '2099-01-15', amount_cents: 33_334, received_cents: 10_000, balance_cents: 23_334,
    status: 'partial', ...change,
});
const order = (installments: OrderInstallmentRecord[], change: Partial<OrderRecord> = {}): OrderRecord => ({
    id: 'synthetic-order', deal_id: null, distributor_id: null, status: 'nf_emitida', cancelled_at: null, next_statuses: [],
    billing_entity: 'infodive', total_cents: 33_334, currency: 'BRL', is_manual: false, revision: 2, billed_at: null,
    delivered_at: null, created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z', invoice_number: '45001',
    deal: { title: 'Pedido sintético', customer: { name: 'Conta sintética' } }, seller_name: null,
    items: [], alerts: [], installments, ...change,
});
const onReload = vi.fn(async () => {});

beforeEach(() => {
    vi.clearAllMocks();
    api.registerInstallmentPayment.mockResolvedValue(order([]));
    api.reverseInstallmentPayment.mockResolvedValue(order([]));
});
afterEach(cleanup);

async function chooseAction(name: string) {
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Ações da parcela Pedido sintético' }));
    await user.click(await screen.findByRole('menuitem', { name }));
}
const dialog = () => screen.getByRole('dialog');
const amountField = () => within(dialog()).getByLabelText('Valor recebido (R$)') as HTMLInputElement;
const save = () => fireEvent.click(within(dialog()).getByRole('button', { name: 'Salvar pagamento' }));

describe('registering a payment (FR-23)', () => {
    const open = async () => {
        render(<InstallmentsTab orders={[order([installment()])]} canEdit onReload={onReload} />);
        await chooseAction('Registrar pagamento');
    };

    it('starts with the balance and sends the typed amount in cents', async () => {
        await open();
        expect(amountField().value).toBe('233,34');
        fireEvent.change(amountField(), { target: { value: '100,50' } });
        save();
        await waitFor(() => expect(onReload).toHaveBeenCalled());
        expect(api.registerInstallmentPayment).toHaveBeenCalledWith('inst-1', { amount_cents: 10_050 }, expect.any(String));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it.each(['', '0', '100.50', 'abc', '1,234'])('refuses "%s" without sending anything', async value => {
        await open();
        fireEvent.change(amountField(), { target: { value } });
        save();
        expect(within(dialog()).getByRole('alert')).toHaveTextContent('Informe um valor como 1.234,56.');
        expect(api.registerInstallmentPayment).not.toHaveBeenCalled();
    });

    it('shows why the server refused, keeps the dialog and reuses the key on retry', async () => {
        api.registerInstallmentPayment.mockRejectedValueOnce(new Error('O pagamento passa do saldo da Parcela.'));
        await open();
        save();
        expect(await within(dialog()).findByRole('alert')).toHaveTextContent('passa do saldo');
        expect(toast.success).not.toHaveBeenCalled();
        save();
        await waitFor(() => expect(onReload).toHaveBeenCalled());
        const [first, second] = api.registerInstallmentPayment.mock.calls;
        expect(second[2]).toBe(first[2]);
    });
});

describe('installments tab', () => {
    it('shows what was received and what is left of a partial installment', () => {
        render(<InstallmentsTab orders={[order([installment()])]} canEdit onReload={onReload} />);
        expect(screen.getByText('Parcial')).toBeInTheDocument();
        expect(screen.getByText(/Recebido R\$\s100,00 · Saldo R\$\s233,34/)).toBeInTheDocument();
    });

    it('reverses everything received', async () => {
        render(<InstallmentsTab orders={[order([installment()])]} canEdit onReload={onReload} />);
        await chooseAction('Reverter para pendente');
        await waitFor(() => expect(onReload).toHaveBeenCalled());
        expect(api.reverseInstallmentPayment).toHaveBeenCalledWith('inst-1');
    });

    it('offers no reversal once the commission was paid', async () => {
        const paid = installment({ status: 'paid', received_cents: 33_334, balance_cents: 0 });
        render(<InstallmentsTab orders={[order([paid], { status: 'comissao_paga' })]} canEdit onReload={onReload} />);
        expect(screen.queryByRole('button', { name: /Ações da parcela/ })).not.toBeInTheDocument();
    });

    it('offers nothing to who can only read', () => {
        render(<InstallmentsTab orders={[order([installment()])]} canEdit={false} onReload={onReload} />);
        expect(screen.queryByRole('button', { name: /Ações da parcela/ })).not.toBeInTheDocument();
        expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });

    it('pays the balance of each selected installment and says how many failed', async () => {
        api.registerInstallmentPayment.mockResolvedValueOnce(order([])).mockRejectedValueOnce(new Error('Parcela alterada.'));
        render(<InstallmentsTab orders={[order([installment(), installment({ id: 'inst-2' })])]} canEdit onReload={onReload} />);
        fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar todas as parcelas em aberto' }));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar Pagamento' }));
        await waitFor(() => expect(onReload).toHaveBeenCalled());
        expect(api.registerInstallmentPayment.mock.calls.map(call => call.slice(0, 2))).toEqual([
            ['inst-1', { amount_cents: 23_334 }], ['inst-2', { amount_cents: 23_334 }],
        ]);
        expect(toast.error).toHaveBeenCalledWith('1 de 2 pagamentos não foram registrados: Parcela alterada.');
        expect(toast.success).not.toHaveBeenCalled();
    });
});

describe('order details', () => {
    it('opens the payment of an installment from the Order', () => {
        render(<table><tbody><OrderExpandedDetails order={order([installment()])} canEdit onReload={onReload} /></tbody></table>);
        fireEvent.click(screen.getByRole('button', { name: 'Registrar pagamento' }));
        expect(amountField().value).toBe('233,34');
    });

    it('does not offer document actions to a role without documents:write', () => {
        render(<table><tbody><OrderExpandedDetails order={order([], { deal_id: 'deal-1' })} canEdit onReload={onReload} /></tbody></table>);
        expect(screen.queryByText('Documentos / Notas Fiscais')).not.toBeInTheDocument();
    });
});

describe('receivables on the dashboard', () => {
    it('excludes cancelled order value, count and installments from the sales overview', () => {
        const cancelled = order([installment({ due_date: '2026-12-01' })], { cancelled_at: '2026-12-09T12:00:00Z' });
        const reference = new Date('2026-12-10T12:00:00Z');
        const active = order([]);
        expect(computeSalesDashboardMetrics([active, cancelled], reference))
            .toEqual(computeSalesDashboardMetrics([active], reference));
    });

    it('counts only the balance still to be received', () => {
        const metrics = computeSalesDashboardMetrics([order([installment({ due_date: '2026-12-11' })])], new Date('2026-12-10T12:00:00Z'));
        expect(metrics.heatmapWeeks[0].amount).toBe(233.34);
    });
});
