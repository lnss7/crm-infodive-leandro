import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommissionStatementEntry } from '@crm/back/contracts/commission-statement';
import { CommissionRulesTab } from '@/components/goals/tabs/CommissionRulesTab';
import { CommissionStatement } from '@/components/commissions/CommissionStatement';

const mocks = vi.hoisted(() => ({
    sellers: vi.fn(), rules: vi.fn(), create: vi.fn(), update: vi.fn(), statement: vi.fn(),
    permissions: new Set<string>(),
}));
vi.mock('@/api-clients/seller-goals', () => ({ listGoalSellers: mocks.sellers }));
vi.mock('@/api-clients/commission-rules', () => ({
    getCommissionRules: mocks.rules, createCommissionRule: mocks.create, updateCommissionRule: mocks.update,
}));
vi.mock('@/api-clients/sales', () => ({ getCommissionStatement: mocks.statement }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ can: (permission: string) => mocks.permissions.has(permission) }) }));

const seller = { id: '33333333-3333-4333-8333-333333333333', name: 'Vendedor Sintético' };
const rule = { id: '44444444-4444-4444-8444-444444444444', seller_id: seller.id, category: 'hardware' as const,
    account_classification: 'base' as const, rate_bps: 800, revision: 2 };

beforeEach(() => {
    vi.clearAllMocks();
    mocks.permissions = new Set(['commission_rules:read', 'commission_rules:edit', 'commissions:read']);
    mocks.sellers.mockResolvedValue([seller]);
    mocks.rules.mockResolvedValue([rule]);
});
afterEach(() => cleanup());

describe('commission rules on the new database (Story 9.2)', () => {
    it('edits an existing rate and creates a missing one in basis points', async () => {
        const user = userEvent.setup();
        mocks.update.mockResolvedValue({ ...rule, rate_bps: 950, revision: 3 });
        mocks.create.mockResolvedValue({ ...rule, id: 'new-rule', category: 'software', account_classification: 'new', rate_bps: 750, revision: 0 });
        render(<CommissionRulesTab />);
        await user.click(await screen.findByRole('button', { name: /Vendedor Sintético/ }));

        const existing = screen.getByRole('spinbutton', { name: 'Hardware: comissão de cliente base em porcentagem' });
        expect(existing).toHaveValue(8);
        await user.clear(existing); await user.type(existing, '9.5'); await user.tab();
        expect(mocks.update).toHaveBeenCalledExactlyOnceWith(rule.id, { rate_bps: 950, revision: 2 });

        const missing = screen.getByRole('spinbutton', { name: 'Software: comissão de cliente novo em porcentagem' });
        await user.clear(missing); await user.type(missing, '7.5'); await user.tab();
        expect(mocks.create).toHaveBeenCalledExactlyOnceWith({
            seller_id: seller.id, category: 'software', account_classification: 'new', rate_bps: 750,
        });
    });

    it('does not offer the rules to who cannot read them', () => {
        mocks.permissions.clear();
        render(<CommissionRulesTab />);
        expect(screen.getByRole('alert')).toHaveTextContent('Sem permissão');
        expect(mocks.rules).not.toHaveBeenCalled();
    });
});

const line = (change: Partial<CommissionStatementEntry>): CommissionStatementEntry => ({
    id: 'o1', status: 'pending', seller_name: seller.name, title: 'Projeto Sintético', customer_name: 'Conta Sintética',
    date: '2026-12-01T12:00:00Z', order_total_cents: 2_000_000, amount_cents: 37_920, ...change,
});
const everything = {
    statuses: ['predicted', 'pending', 'paid'],
    entries: [
        line({ id: 'd1', status: 'predicted', title: 'Oportunidade aberta', date: null, order_total_cents: null, amount_cents: 500 }),
        line({}),
        line({ id: 'o2', status: 'paid', title: 'Pedido pago', seller_name: 'Outra Vendedora', amount_cents: 100 }),
    ],
};

describe('commission statement (Story 9.4)', () => {
    it('explains what is still missing when a commission is eligible', async () => {
        mocks.statement.mockResolvedValue({
            statuses: ['eligible'],
            entries: [line({ status: 'eligible', payable_reason: 'Aguardando o pagamento do cliente.' })],
        });
        render(<CommissionStatement />);
        const row = await screen.findByRole('row', { name: /Projeto Sintético/ });
        expect(within(row).getByText('Elegível')).toBeInTheDocument();
        expect(within(row).getByText('Aguardando o pagamento do cliente.')).toBeInTheDocument();
    });

    it('shows predicted, pending and paid lines with their amounts and no payment action', async () => {
        mocks.statement.mockResolvedValue(everything);
        render(<CommissionStatement />);
        const pending = within(await screen.findByRole('row', { name: /Projeto Sintético/ }));
        expect(pending.getByText(/379,20/)).toBeInTheDocument();
        expect(pending.getByText('Pendente')).toBeInTheDocument();
        expect(screen.getByRole('row', { name: /Oportunidade aberta/ })).toHaveTextContent('Prevista');
        expect(screen.getByRole('row', { name: /Pedido pago/ })).toHaveTextContent('Paga');
        expect(screen.queryByRole('button', { name: /Ações/ })).not.toBeInTheDocument();
    });

    it('totals each status of the lines on screen and follows the Seller filter', async () => {
        mocks.statement.mockResolvedValue(everything);
        const user = userEvent.setup();
        render(<CommissionStatement />);
        expect(await screen.findByRole('group', { name: 'Total pendente' })).toHaveTextContent('379,20');
        await user.selectOptions(screen.getByRole('combobox', { name: 'Filtrar comissões por vendedor' }), 'Outra Vendedora');
        expect(screen.queryByRole('row', { name: /Projeto Sintético/ })).not.toBeInTheDocument();
        expect(screen.getByRole('group', { name: 'Total pendente' })).toHaveTextContent('0,00');
        expect(screen.getByRole('group', { name: 'Total pago' })).toHaveTextContent('1,00');
    });

    it('offers nothing about predicted commissions to who the server does not send them', async () => {
        mocks.statement.mockResolvedValue({ statuses: ['pending', 'paid'], entries: [line({})] });
        render(<CommissionStatement />);
        await screen.findByRole('row', { name: /Projeto Sintético/ });
        expect(screen.queryByRole('option', { name: 'Prevista' })).not.toBeInTheDocument();
        expect(screen.queryByRole('group', { name: 'Total previsto' })).not.toBeInTheDocument();
    });

    it('says the statement could not be loaded instead of showing it empty', async () => {
        mocks.statement.mockRejectedValue(new Error('Serviço indisponível.'));
        render(<CommissionStatement />);
        expect(await screen.findByRole('alert')).toHaveTextContent('Serviço indisponível.');
    });
});
