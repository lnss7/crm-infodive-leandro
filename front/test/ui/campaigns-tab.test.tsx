import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Permission } from '@crm/back/contracts/auth';
import type { CampaignList } from '@crm/back/contracts/campaign';
import { RpcClientError } from '@/api-clients/rpc-client';

const mocks = vi.hoisted(() => ({
    permissions: [] as Permission[],
    listCampaigns: vi.fn(),
    getProducts: vi.fn(),
    createCampaign: vi.fn(),
    updateCampaign: vi.fn(),
    deleteCampaign: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('@/hooks/usePermissions', () => ({
    usePermissions: () => ({ can: (permission: Permission) => mocks.permissions.includes(permission) }),
}));
vi.mock('@/api-clients/campaigns', () => ({
    listCampaigns: mocks.listCampaigns,
    createCampaign: mocks.createCampaign,
    updateCampaign: mocks.updateCampaign,
    deleteCampaign: mocks.deleteCampaign,
}));
vi.mock('@/api-clients/products', () => ({ getProducts: mocks.getProducts }));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));

import { CampaignsTab } from '@/components/goals/tabs/CampaignsTab';

const ADMIN: Permission[] = ['campaigns:read', 'campaigns:create', 'campaigns:edit', 'campaigns:delete'];
const CAMPAIGN: CampaignList['campaigns'][number] = {
    id: '11111111-1111-4111-8111-111111111111', name: 'Campanha sintética', description: '',
    start_date: '2027-03-01', end_date: '2027-03-31', target_cents: 10_000_000, currency: 'BRL', active: true, revision: 3,
    rule_type: 'none', product_id: null, extra_rate_bps: null, bonus_cents: null,
    progress: { achieved_cents: 2_500_000, percent_bps: 2500, opportunity_count: 1 },
};

async function fillForm(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Nova campanha' }));
    const form = screen.getByRole('form', { name: 'Nova campanha' });
    await user.type(within(form).getByLabelText('Nome'), 'Fim de trimestre');
    await user.type(within(form).getByLabelText('Início'), '2027-03-01');
    await user.type(within(form).getByLabelText('Fim'), '2027-03-31');
    await user.type(within(form).getByLabelText(/Objetivo de vendas/), '150000');
    return form;
}

describe('CampaignsTab on the new API (Story 9.6)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.permissions = [];
        mocks.listCampaigns.mockResolvedValue({ scope: 'team', campaigns: [] });
    });
    afterEach(() => cleanup());

    it('shows a Seller their own contribution, read-only', async () => {
        mocks.permissions = ['campaigns:read'];
        mocks.listCampaigns.mockResolvedValue({ scope: 'own', campaigns: [CAMPAIGN] });

        render(<CampaignsTab />);

        const card = await screen.findByRole('article', { name: CAMPAIGN.name });
        expect(card).toHaveTextContent('Sua contribuição');
        expect(card).toHaveTextContent('R$ 25.000,00');
        expect(card).toHaveTextContent('25%');
        expect(card).toHaveTextContent('01/03/2027 a 31/03/2027');
        expect(screen.getByText(/o total do time é visível ao Admin/)).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Nova campanha' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Ações da campanha/ })).not.toBeInTheDocument();
    });

    it('creates a campaign with period and target in cents', async () => {
        mocks.permissions = ADMIN;
        mocks.createCampaign.mockResolvedValue({});
        const user = userEvent.setup();
        render(<CampaignsTab />);

        const form = await fillForm(user);
        await user.selectOptions(within(form).getByLabelText('Regra de comissão'), 'goal_bonus');
        await user.type(within(form).getByLabelText(/^Bônus individual/), '50000');
        await user.click(within(form).getByRole('button', { name: 'Salvar campanha' }));

        expect(mocks.createCampaign).toHaveBeenCalledWith({
            name: 'Fim de trimestre', description: '', start_date: '2027-03-01', end_date: '2027-03-31',
            currency: 'BRL', target_cents: 150_000, active: true,
            rule_type: 'goal_bonus', product_id: null, extra_rate_bps: null, bonus_cents: 50_000,
        });
        expect(mocks.toastSuccess).toHaveBeenCalledWith('Campanha criada.');
        expect(screen.queryByRole('form')).not.toBeInTheDocument();
    });

    it('uses the catalog product and saves the extra percentage in basis points', async () => {
        mocks.permissions = ADMIN;
        mocks.createCampaign.mockResolvedValue({});
        const productId = '33333333-3333-4333-8333-333333333333';
        mocks.getProducts.mockResolvedValue([{ id: productId, name: 'Produto sintético', sku: 'SYN' }]);
        const user = userEvent.setup();
        render(<CampaignsTab />);

        const form = await fillForm(user);
        await user.selectOptions(within(form).getByLabelText('Regra de comissão'), 'extra_percent');
        await within(form).findByRole('option', { name: 'Produto sintético (SYN)' });
        await user.selectOptions(within(form).getByRole('combobox', { name: 'Produto' }), productId);
        await user.type(within(form).getByLabelText('Percentual extra (%)'), '2.5');
        await user.click(within(form).getByRole('button', { name: 'Salvar campanha' }));
        expect(mocks.createCampaign).toHaveBeenCalledWith(expect.objectContaining({
            rule_type: 'extra_percent', product_id: productId, extra_rate_bps: 250, bonus_cents: null,
        }));
    });

    it('keeps the form open with the server message when saving fails', async () => {
        mocks.permissions = ADMIN;
        mocks.createCampaign.mockRejectedValue(new RpcClientError('CRM_VALIDATION', 'Dados inválidos.'));
        const user = userEvent.setup();
        render(<CampaignsTab />);

        const form = await fillForm(user);
        await user.click(within(form).getByRole('button', { name: 'Salvar campanha' }));

        expect(mocks.toastError).toHaveBeenCalledWith('Dados inválidos.');
        expect(mocks.toastSuccess).not.toHaveBeenCalled();
        expect(within(form).getByLabelText('Nome')).toHaveValue('Fim de trimestre');
    });

    it('deactivates a campaign keeping its fields and the revision that was read', async () => {
        mocks.permissions = ADMIN;
        mocks.listCampaigns.mockResolvedValue({ scope: 'team', campaigns: [CAMPAIGN] });
        mocks.updateCampaign.mockResolvedValue({});
        const user = userEvent.setup();
        render(<CampaignsTab />);

        await user.click(await screen.findByRole('button', { name: `Ações da campanha ${CAMPAIGN.name}` }));
        await user.click(screen.getByRole('menuitem', { name: 'Desativar campanha' }));

        await vi.waitFor(() => expect(mocks.updateCampaign).toHaveBeenCalledWith(CAMPAIGN.id, {
            name: CAMPAIGN.name, description: '', start_date: '2027-03-01', end_date: '2027-03-31',
            target_cents: 10_000_000, currency: 'BRL', active: false, revision: 3,
            rule_type: 'none', product_id: null, extra_rate_bps: null, bonus_cents: null,
        }));
    });

    it('shows the load error instead of an empty list', async () => {
        mocks.permissions = ADMIN;
        mocks.listCampaigns.mockRejectedValue(new RpcClientError('CRM_INTERNAL', 'Falha ao carregar.'));
        render(<CampaignsTab />);

        expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao carregar.');
        expect(screen.queryByText('Nenhuma campanha cadastrada.')).not.toBeInTheDocument();
    });

    it('tells a role without access that it cannot see campaigns and loads nothing', () => {
        render(<CampaignsTab />);
        expect(screen.getByRole('alert')).toHaveTextContent('Sem permissão');
        expect(mocks.listCampaigns).not.toHaveBeenCalled();
    });
});
