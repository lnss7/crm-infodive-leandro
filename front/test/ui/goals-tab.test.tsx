import React from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Permission } from '@crm/back/contracts/auth';
import type { SellerGoalWithProgress } from '@crm/back/contracts/seller-goals';
import { RpcClientError } from '@/api-clients/rpc-client';

const mocks = vi.hoisted(() => ({
    permissions: [] as Permission[],
    listSellerGoals: vi.fn(),
    getSellerGoalsSummary: vi.fn(),
    listGoalSellers: vi.fn(),
    createSellerGoal: vi.fn(),
    updateSellerGoal: vi.fn(),
    deleteSellerGoal: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/hooks/usePermissions', () => ({
    usePermissions: () => ({ can: (permission: Permission) => mocks.permissions.includes(permission) }),
}));
vi.mock('@/api-clients/seller-goals', () => ({
    listSellerGoals: mocks.listSellerGoals,
    getSellerGoalsSummary: mocks.getSellerGoalsSummary,
    listGoalSellers: mocks.listGoalSellers,
    createSellerGoal: mocks.createSellerGoal,
    updateSellerGoal: mocks.updateSellerGoal,
    deleteSellerGoal: mocks.deleteSellerGoal,
}));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));

import { GoalsTab } from '@/components/goals/tabs/GoalsTab';
import { GoalsClientPage } from '@/app/(dashboard)/goals/client-page';

const YEAR = new Date().getFullYear();
const ANA = { id: '11111111-1111-4111-8111-111111111111', name: 'Ana Sintética' };
const BIA = { id: '22222222-2222-4222-8222-222222222222', name: 'Bia Sintética' };

function goal(overrides: Partial<SellerGoalWithProgress> = {}): SellerGoalWithProgress {
    return {
        id: '33333333-3333-4333-8333-333333333333', seller_id: ANA.id, seller_name: ANA.name,
        year: YEAR, period: 'year', period_number: 1, currency: 'BRL', target_cents: 12_000_000, revision: 2,
        achieved_cents: 6_000_000, progress_bps: 5000,
        ...overrides,
    };
}

const ADMIN: Permission[] = ['goals:read', 'goals:create', 'goals:edit', 'goals:delete'];
const rowOf = (name: string) => screen.getByRole('row', { name: new RegExp(name) });

describe('GoalsTab on the new API (Story 9.5)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.permissions = [];
        mocks.listSellerGoals.mockResolvedValue([]);
        mocks.getSellerGoalsSummary.mockResolvedValue({ totals: [], annual_mismatches: [] });
        mocks.listGoalSellers.mockResolvedValue([ANA, BIA]);
    });
    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('shows a single restricted state when none of the Goals tabs is allowed', () => {
        mocks.permissions = [];
        render(<GoalsClientPage />);
        expect(screen.getByRole('alert')).toHaveTextContent('Acesso restrito');
        expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    });

    it('shows only the tabs allowed to a Seller', () => {
        mocks.permissions = ['goals:read', 'campaigns:read'];
        render(<GoalsClientPage />);
        expect(screen.getByRole('tab', { name: 'Metas de Vendas' })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'Gestão de Campanhas' })).toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: 'Regras de Comissão' })).not.toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: 'Planejamento Financeiro' })).not.toBeInTheDocument();
    });

    it('shows a Seller their own target, achieved amount and percentage read-only', async () => {
        mocks.permissions = ['goals:read'];
        mocks.listSellerGoals.mockResolvedValue([goal()]);

        render(<GoalsTab />);

        const row = await screen.findByRole('row', { name: /Ana Sintética/ });
        expect(row).toHaveTextContent('R$ 120.000,00');
        expect(within(row).getByText('R$ 60.000,00')).toBeVisible();
        expect(within(row).getByText('50%')).toBeVisible();
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Ações da meta/ })).not.toBeInTheDocument();
        expect(mocks.listGoalSellers).not.toHaveBeenCalled();
    });

    it('shows achieved sales with an unavailable percentage for a zero target', async () => {
        mocks.permissions = ['goals:read'];
        mocks.listSellerGoals.mockResolvedValue([goal({ target_cents: 0, achieved_cents: 12_500, progress_bps: null })]);
        render(<GoalsTab />);

        const row = await screen.findByRole('row', { name: /Ana Sintética/ });
        expect(within(row).getByText('R$ 125,00')).toBeVisible();
        expect(within(row).getByText('Indisponível')).toBeVisible();
    });

    it('tells a Seller without a goal that none was defined instead of showing zero', async () => {
        mocks.permissions = ['goals:read'];

        render(<GoalsTab />);

        expect(await screen.findByText('Nenhuma meta definida para este período.')).toBeVisible();
        expect(screen.queryByText(/R\$/)).not.toBeInTheDocument();
    });

    it('does not load anything for a role without goal access', () => {
        mocks.permissions = ['commissions:read'];

        render(<GoalsTab />);

        expect(screen.getByRole('alert')).toHaveTextContent('Sem permissão para visualizar Metas.');
        expect(mocks.listSellerGoals).not.toHaveBeenCalled();
        expect(mocks.getSellerGoalsSummary).not.toHaveBeenCalled();
        expect(mocks.listGoalSellers).not.toHaveBeenCalled();
    });

    it('lets Admin define a goal in cents for a Seller who has none', async () => {
        mocks.permissions = ADMIN;
        const saved = goal({ seller_id: BIA.id, seller_name: BIA.name, target_cents: 150_050, revision: 0 });
        mocks.createSellerGoal.mockResolvedValue(saved);
        mocks.listSellerGoals.mockResolvedValueOnce([]).mockResolvedValue([saved]);
        const user = userEvent.setup();

        render(<GoalsTab />);
        const input = await screen.findByRole('textbox', { name: 'Meta de Bia Sintética' });
        expect(input).toHaveValue('');
        await user.type(input, '150050');
        await user.tab();

        await waitFor(() => expect(mocks.createSellerGoal).toHaveBeenCalledWith({
            seller_id: BIA.id, year: YEAR, period: 'year', period_number: 1, currency: 'BRL', target_cents: 150_050,
        }));
        expect(mocks.toastSuccess).toHaveBeenCalledWith('Meta salva.');
        await waitFor(() => expect(screen.getByRole('textbox', { name: 'Meta de Bia Sintética' })).toHaveValue('1.500,50'));
    });

    it('updates an existing goal with the revision it was read with', async () => {
        mocks.permissions = ADMIN;
        mocks.listSellerGoals.mockResolvedValue([goal()]);
        mocks.updateSellerGoal.mockResolvedValue(goal({ target_cents: 9_900, revision: 3 }));
        const user = userEvent.setup();

        render(<GoalsTab />);
        const input = await screen.findByRole('textbox', { name: 'Meta de Ana Sintética' });
        await waitFor(() => expect(input).toHaveValue('120.000,00'));
        await user.clear(input);
        await user.type(input, '9900');
        await user.tab();

        await waitFor(() => expect(mocks.updateSellerGoal).toHaveBeenCalledWith(goal().id, { target_cents: 9_900, revision: 2 }));
        expect(mocks.createSellerGoal).not.toHaveBeenCalled();
    });

    it('shows the server reason and restores the stored value when saving fails', async () => {
        mocks.permissions = ADMIN;
        mocks.listSellerGoals.mockResolvedValue([goal()]);
        mocks.updateSellerGoal.mockRejectedValue(new RpcClientError('CRM_CONFLICT', 'A meta mudou. Recarregue.'));
        const user = userEvent.setup();

        render(<GoalsTab />);
        const input = await screen.findByRole('textbox', { name: 'Meta de Ana Sintética' });
        await user.clear(input);
        await user.type(input, '100');
        await user.tab();

        await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('A meta mudou. Recarregue.'));
        await waitFor(() => expect(screen.getByRole('textbox', { name: 'Meta de Ana Sintética' })).toHaveValue('120.000,00'));
        expect(mocks.toastSuccess).not.toHaveBeenCalled();
    });

    it('filters by the selected period and reloads when the currency changes', async () => {
        mocks.permissions = ['goals:read'];
        mocks.listSellerGoals.mockResolvedValue([
            goal(),
            goal({ id: '44444444-4444-4444-8444-444444444444', period: 'quarter', period_number: 2, target_cents: 3_000_000 }),
        ]);
        const user = userEvent.setup();

        render(<GoalsTab />);
        await screen.findByRole('row', { name: /Ana Sintética/ });
        await user.selectOptions(screen.getByRole('combobox', { name: 'Período' }), 'quarter:2');
        expect(rowOf('Ana Sintética')).toHaveTextContent('R$ 30.000,00');

        await user.selectOptions(screen.getByRole('combobox', { name: 'Moeda' }), 'USD');
        await waitFor(() => expect(mocks.listSellerGoals).toHaveBeenLastCalledWith({ year: YEAR, currency: 'USD' }));
    });

    it('lets Admin delete a goal after confirming', async () => {
        mocks.permissions = ADMIN;
        mocks.listSellerGoals.mockResolvedValueOnce([goal()]).mockResolvedValue([]);
        mocks.deleteSellerGoal.mockResolvedValue({ id: goal().id });
        vi.stubGlobal('confirm', vi.fn(() => true));
        const user = userEvent.setup();

        render(<GoalsTab />);
        await user.click(await screen.findByRole('button', { name: 'Ações da meta de Ana Sintética' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Excluir meta' }));

        await waitFor(() => expect(mocks.deleteSellerGoal).toHaveBeenCalledWith(goal().id, 2));
        await waitFor(() => expect(screen.getByRole('textbox', { name: 'Meta de Ana Sintética' })).toHaveValue(''));
    });

    it('shows the total of the goals of the selected period', async () => {
        mocks.permissions = ADMIN;
        mocks.listSellerGoals.mockResolvedValue([goal()]);
        mocks.getSellerGoalsSummary.mockResolvedValue({
            totals: [{ period: 'year', period_number: 1, target_cents: 20_000_000, seller_count: 2 }],
            annual_mismatches: [],
        });

        render(<GoalsTab />);

        const summary = await screen.findByRole('region', { name: 'Resumo das metas' });
        expect(summary).toHaveTextContent('Meta total (Ano completo)');
        expect(summary).toHaveTextContent('R$ 200.000,00');
        expect(summary).toHaveTextContent('2 Vendedores com meta');
        expect(mocks.getSellerGoalsSummary).toHaveBeenCalledWith({ year: YEAR, currency: 'BRL' });
    });

    it('warns in the annual view when the quarters do not add up to the annual goal', async () => {
        mocks.permissions = ADMIN;
        mocks.listSellerGoals.mockResolvedValue([goal()]);
        mocks.getSellerGoalsSummary.mockResolvedValue({
            totals: [],
            annual_mismatches: [{ seller_id: ANA.id, difference_cents: 2_000_000 }, { seller_id: BIA.id, difference_cents: -500 }],
        });
        const user = userEvent.setup();

        render(<GoalsTab />);

        expect(await screen.findByRole('row', { name: /Ana Sintética/ })).toHaveTextContent('Faltam R$ 20.000,00 nos trimestres');
        expect(rowOf('Bia Sintética')).toHaveTextContent('Sobram R$ 5,00 nos trimestres');
        await user.selectOptions(screen.getByRole('combobox', { name: 'Período' }), 'quarter:1');
        expect(screen.queryByText(/nos trimestres/)).not.toBeInTheDocument();
    });

    it('shows a Seller the warning even when only quarterly goals were defined', async () => {
        mocks.permissions = ['goals:read'];
        mocks.listSellerGoals.mockResolvedValue([goal({ period: 'quarter', period_number: 1, target_cents: 700 })]);
        mocks.getSellerGoalsSummary.mockResolvedValue({
            totals: [], annual_mismatches: [{ seller_id: ANA.id, difference_cents: -700 }],
        });

        render(<GoalsTab />);

        const row = await screen.findByRole('row', { name: /Ana Sintética/ });
        expect(row).toHaveTextContent('Sem meta');
        expect(row).toHaveTextContent('Sobram R$ 7,00 nos trimestres');
    });

    it('shows a real error with retry instead of an empty list when loading fails', async () => {
        mocks.permissions = ['goals:read'];
        mocks.listSellerGoals.mockRejectedValueOnce(new RpcClientError('CRM_INTERNAL', 'Falha sintética.'));
        mocks.listSellerGoals.mockResolvedValueOnce([goal()]);
        const user = userEvent.setup();

        render(<GoalsTab />);
        expect(await screen.findByRole('alert')).toHaveTextContent('Falha sintética.');
        expect(screen.queryByText('Nenhuma meta definida para este período.')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));

        expect(await screen.findByRole('row', { name: /Ana Sintética/ })).toBeInTheDocument();
    });
});
