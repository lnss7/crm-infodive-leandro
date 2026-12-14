import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpportunityRecord, OpportunityStageDefinition } from '@crm/back/contracts/opportunity';
import PipelinePage from '@/app/(dashboard)/pipeline/page';
import { PipelineClientPage } from '@/app/(dashboard)/pipeline/client-page';
import { CommandBar } from '@/components/layout/CommandBar';
import { PipelineSettings } from '@/components/settings/PipelineSettings';

const mocks = vi.hoisted(() => ({ get: vi.fn(), stages: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), lose: vi.fn(), win: vi.fn(), cancel: vi.fn(), organization: vi.fn(), evidence: vi.fn(), accounts: vi.fn(), items: vi.fn(), mutateItems: vi.fn(), proposals: vi.fn(), proposal: vi.fn(), push: vi.fn(), replace: vi.fn(),
    permissions: new Set<string>(['deals:read', 'deals:create', 'deals:edit']),
    drop: null as null | ((result: unknown) => void) }));
vi.mock('@hello-pangea/dnd', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@hello-pangea/dnd')>();
    return { ...actual, DragDropContext: ({ onDragEnd, children }: { onDragEnd: (result: unknown) => void; children: React.ReactNode }) => {
        mocks.drop = onDragEnd;
        return <actual.DragDropContext onDragEnd={onDragEnd}>{children}</actual.DragDropContext>;
    } };
});
vi.mock('@/api-clients/opportunities', () => ({ getOpportunities: mocks.get, getOpportunityStages: mocks.stages,
    createOpportunity: mocks.create, updateOpportunity: mocks.update, deleteOpportunity: mocks.remove, loseOpportunity: mocks.lose, winOpportunity: mocks.win, cancelSale: mocks.cancel, uploadClosingEvidence: mocks.evidence,
    listOpportunityItems: mocks.items, mutateOpportunityItems: mocks.mutateItems }));
vi.mock('@/api-clients/proposals', () => ({ listProposals: mocks.proposals, getProposal: mocks.proposal }));
vi.mock('@/api-clients/settings', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api-clients/settings')>()), getOrganization: mocks.organization }));
vi.mock('@/api-clients/customers', () => ({ getAccounts: mocks.accounts }));
vi.mock('@/api-clients/dashboard', () => ({ searchGlobal: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: mocks.replace }) }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ can: (permission: string) => mocks.permissions.has(permission) }) }));
vi.mock('@/components/auth/PermissionGate', () => ({ PermissionGate: ({ permission, children }: { permission: string; children: React.ReactNode }) =>
    mocks.permissions.has(permission) ? <>{children}</> : null }));

const stages: OpportunityStageDefinition[] = [
    { id: 'qualification', label: 'Qualificação', probability: 30 }, { id: 'proposal', label: 'Proposta', probability: 50 },
    { id: 'negotiation', label: 'Negociação', probability: 75 }, { id: 'won', label: 'Ganho', probability: 100 }, { id: 'lost', label: 'Perdido', probability: 0 },
];
const deal: OpportunityRecord = {
    id: '11111111-1111-4111-8111-111111111111', organization_id: '22222222-2222-4222-8222-222222222222',
    owner_id: '33333333-3333-4333-8333-333333333333', owner_name: 'Vendedor Sintético', account_id: null,
    title: 'Projeto Sintético', company: 'Empresa Sintética', description: '', stage: 'qualification', probability: 30,
    has_items: false, has_links: false, value_cents: 123456, currency: 'BRL', is_new_client: false, expected_close_date: '2026-12-20', won_at: null, lost_at: null, loss_reason: null, loss_notes: '',
    cancelled_at: null, cancel_reason: null,
    stage_changed_at: '2026-11-01T12:00:00Z', days_in_stage: 39, is_stagnant: true, revision: 1,
    created_at: '2026-11-01T12:00:00Z', updated_at: '2026-11-01T12:00:00Z',
};
const totals = [{ currency: 'BRL' as const, total_cents: 123456, weighted_cents: 37037 }];
const snapshot = (deals: Array<OpportunityRecord & { proposal_access?: 'editor' | 'read' }>) => ({
    commission: { by_opportunity: { [deal.id]: 37920 }, projected_cents: 11376, won_cents: 56880 },
    deals, stages, total_count: deals.length, open_totals: totals,
    stage_counts: Object.fromEntries(stages.map(stage => [
        stage.id, deals.filter(row => row.stage === stage.id && !row.cancelled_at).length,
    ])),
    stage_totals: { qualification: totals, proposal: [], negotiation: [], won: [], lost: [] },
});
const dropOn = (stage: string) => act(async () => {
    mocks.drop?.({ draggableId: deal.id, source: { droppableId: 'qualification', index: 0 }, destination: { droppableId: stage, index: 0 } });
});
describe('opportunities on the new database (Story 6.1)', () => {
    beforeEach(() => {
        vi.clearAllMocks(); mocks.permissions = new Set(['deals:read', 'deals:create', 'deals:edit']);
        mocks.get.mockResolvedValue(snapshot([deal])); mocks.stages.mockResolvedValue(stages); mocks.accounts.mockResolvedValue([]);
        mocks.proposals.mockResolvedValue([]);
        mocks.organization.mockResolvedValue({ allow_sale_cancellation: false });
    });
    it('opens the editor from the opportunity menu and removes the obsolete notice', async () => {
        const user = userEvent.setup();
        mocks.get.mockResolvedValue(snapshot([{ ...deal, proposal_access: 'editor' }]));
        render(<PipelineClientPage />);
        await user.click(await screen.findByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Propostas' }));
        expect(mocks.push).toHaveBeenCalledWith(`/pipeline/proposals/editor/${deal.id}`);
        expect(screen.queryByText(/disponibilizados nas próximas atualizações/)).toBeNull();
    });
    it('reopens the opportunity on Propostas and shows its empty state for read-only access', async () => {
        const user = userEvent.setup();
        mocks.get.mockResolvedValue(snapshot([{ ...deal, stage: 'won', proposal_access: 'read' }]));
        const board = render(<PipelineClientPage />);
        await user.click(await screen.findByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Propostas' }));
        expect(mocks.push).toHaveBeenCalledWith(`/pipeline?dealId=${deal.id}&tab=proposals`);
        board.rerender(await PipelinePage({ searchParams: Promise.resolve({ dealId: deal.id, tab: 'proposals' }) }));
        const dialog = within(await screen.findByRole('dialog', { name: /Projeto Sintético/ }));
        expect(dialog.getByRole('heading', { name: 'Propostas' })).toBeInTheDocument();
        expect(await dialog.findByText('Nenhuma proposta encontrada')).toBeInTheDocument();
        expect(dialog.queryByRole('button', { name: 'Nova Proposta' })).toBeNull();
        expect(mocks.proposals).toHaveBeenCalledWith(deal.id);
    });
    it('opens a saved proposal in consultation without edit or status controls', async () => {
        const user = userEvent.setup();
        const saved = { id: 'proposal-1', title: 'Proposta existente', status: 'draft', currency: 'BRL', total_cents: 131250,
            deal_id: deal.id, number: 'PROP-2026-0001', current_version: 1, created_at: deal.created_at };
        mocks.get.mockResolvedValue(snapshot([{ ...deal, stage: 'won', proposal_access: 'read' }]));
        mocks.proposals.mockResolvedValue([saved]);
        mocks.proposal.mockResolvedValue(saved);
        render(<PipelineClientPage proposalDealId={deal.id} />);
        await user.click(await screen.findByRole('button', { name: 'Abrir proposta Proposta existente' }));
        const consultation = within(await screen.findByRole('dialog', { name: 'Proposta existente' }));
        expect(consultation.getByRole('tab', { name: 'Financeiro' })).toBeInTheDocument();
        expect(consultation.queryByRole('tab', { name: 'Ações' })).toBeNull();
        expect(mocks.proposal).toHaveBeenCalledWith(saved.id);
    });
    it('shows a list failure as an error in the proposal tab', async () => {
        mocks.get.mockResolvedValue(snapshot([{ ...deal, stage: 'won', proposal_access: 'read' }]));
        mocks.proposals.mockRejectedValue(new Error('Falha de rede'));
        render(<PipelineClientPage proposalDealId={deal.id} />);
        const dialog = within(await screen.findByRole('dialog', { name: /Projeto Sintético/ }));
        expect(await dialog.findByRole('alert')).toHaveTextContent('Erro ao carregar propostas.');
        expect(dialog.queryByText('Nenhuma proposta encontrada')).toBeNull();
    });
    it('shows fixed stages, server totals and stagnation in board and list, and sends period filtering to the server', async () => {
        const user = userEvent.setup(); render(<PipelineClientPage />);
        await screen.findByText('Projeto Sintético');
        const column = screen.getByRole('region', { name: 'Qualificação: 1 oportunidades' });
        expect(within(column).getByText('Estagnada')).toBeInTheDocument();
        expect(within(column).getByText('39d na etapa')).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Resumo do pipeline' })).toHaveTextContent(/370/);
        await user.click(screen.getByRole('button', { name: 'Visualização em lista' }));
        expect(screen.getByRole('table', { name: 'Oportunidades' })).toHaveTextContent('Estagnada · 39 dias na etapa');
        const year = new Date().getFullYear();
        await user.click(screen.getByRole('button', { name: 'Filtrar por Q1' }));
        await user.click(screen.getByRole('button', { name: 'Filtrar por Q3' }));
        await waitFor(() => expect(mocks.get).toHaveBeenLastCalledWith({ search: '', quarters: [`${year}-Q1`, `${year}-Q3`] }));
    });
    it('shows the commission forecast the server calculated in the header, the board and the list', async () => {
        const user = userEvent.setup(); render(<PipelineClientPage />);
        await screen.findByText('Projeto Sintético');
        const summary = screen.getByRole('region', { name: 'Resumo do pipeline' });
        expect(summary).toHaveTextContent('Comissão prevista');
        expect(summary).toHaveTextContent(/113,76/);
        expect(summary).toHaveTextContent(/Ganhas: R\$\s?568,80/);
        expect(screen.getByRole('region', { name: 'Qualificação: 1 oportunidades' })).toHaveTextContent(/Comissão prevista\s*R\$\s?379,20/);
        await user.click(screen.getByRole('button', { name: 'Visualização em lista' }));
        expect(screen.getByRole('row', { name: /Projeto Sintético/ })).toHaveTextContent(/379,20/);
    });
    it('leaves the new-customer decision to the system: no mark in the form and none sent (Story 13.3)', async () => {
        const user = userEvent.setup();
        mocks.update.mockResolvedValue({ ...deal, revision: 2 });
        render(<PipelineClientPage />);
        await user.click(await screen.findByRole('button', { name: 'Editar oportunidade Projeto Sintético' }));
        const dialog = within(await screen.findByRole('dialog', { name: 'Editar Oportunidade' }));
        expect(dialog.queryByRole('checkbox', { name: 'Conta nova' })).toBeNull();
        await user.click(dialog.getByRole('button', { name: 'Salvar oportunidade' }));
        await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
        expect(mocks.update.mock.calls[0][1]).not.toHaveProperty('is_new_client');
    });
    it('adds an Item from the funil, displays the server price and locks the manual estimate', async () => {
        const user = userEvent.setup();
        mocks.permissions.add('items:read');
        mocks.items.mockResolvedValue({ items: [], revision: 1, value_cents: deal.value_cents, currency: 'BRL' });
        mocks.mutateItems.mockImplementation(async (_dealId, change) => ({
            items: [{ ...change.item, id: '55555555-5555-4555-8555-555555555555', unit_price_cents: 87564 }],
            revision: 2, value_cents: 87564, currency: 'BRL',
        }));
        mocks.update.mockResolvedValue({ ...deal, has_items: true, revision: 3 });
        render(<PipelineClientPage />);
        await user.click(await screen.findByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Itens' }));
        const itemsDialog = within(await screen.findByRole('dialog', { name: 'Itens da oportunidade' }));
        await user.click(await itemsDialog.findByRole('button', { name: 'Adicionar Item' }));
        await user.type(itemsDialog.getByLabelText('Nome do Item'), 'Servidor Sintético');
        await user.selectOptions(itemsDialog.getByLabelText('Categoria'), 'software');
        await user.type(itemsDialog.getByLabelText('Custo unitário (BRL)'), '600');
        await user.type(itemsDialog.getByLabelText('Margem (%)'), '20');
        mocks.get.mockResolvedValue(snapshot([{ ...deal, has_items: true, revision: 2, value_cents: 87564 }]));
        await user.click(itemsDialog.getByRole('button', { name: 'Salvar Item' }));

        expect(await itemsDialog.findByRole('row', { name: /Servidor Sintético/ })).toHaveTextContent('875,64');
        expect(mocks.mutateItems).toHaveBeenCalledExactlyOnceWith(deal.id, { action: 'add', revision: 1, item: {
            name: 'Servidor Sintético', quantity: 1, pricing_model: 'one_time', parent_id: null, distributor_id: null,
            is_optional: false, category: 'software', is_bid: false, is_usd: false, present_in_usd: false,
            cost_cents: 60000, usd_cost_cents: null, exchange_rate: null, margin_bps: 2000, explicit_price_cents: null,
        } });
        await user.click(itemsDialog.getByRole('button', { name: 'Fechar' }));
        await user.click(screen.getByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Editar' }));
        const editDialog = within(await screen.findByRole('dialog', { name: 'Editar Oportunidade' }));
        expect(editDialog.getByLabelText('Valor dos Itens')).toHaveAttribute('readonly');
        expect(editDialog.getByLabelText('Moeda')).toBeDisabled();
        await user.click(editDialog.getByRole('button', { name: 'Salvar oportunidade' }));
        await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
        expect(mocks.update.mock.calls[0][1]).not.toHaveProperty('estimated_value');
        expect(mocks.update.mock.calls[0][1]).not.toHaveProperty('currency');
    });

    it('moves a dropped card between open stages using the revision, and ignores a drop on a closing stage', async () => {
        mocks.update.mockResolvedValue({ ...deal, stage: 'proposal', revision: 2 });
        render(<PipelineClientPage />); await screen.findByText(deal.title);
        await dropOn('won');
        expect(mocks.update).not.toHaveBeenCalled();
        await dropOn('proposal');
        expect(mocks.update).toHaveBeenCalledExactlyOnceWith(deal.id, { stage: 'proposal', revision: 1 });
    });
    it('creates with optional Account, refreshes the list without navigation, and never sends ownership or probability', async () => {
        const user = userEvent.setup(); const created = { ...deal, id: '44444444-4444-4444-8444-444444444444', title: 'Novo Projeto' };
        mocks.create.mockResolvedValue(created);
        render(<PipelineClientPage />); await screen.findByText(deal.title);
        await user.click(screen.getByRole('button', { name: 'Nova Oportunidade' }));
        const dialog = await screen.findByRole('dialog');
        await user.type(within(dialog).getByLabelText('Título'), 'Novo Projeto');
        await user.type(within(dialog).getByLabelText('Empresa'), 'Empresa Sintética');
        const value = within(dialog).getByLabelText('Valor estimado'); await user.clear(value); await user.type(value, '2500,50');
        mocks.get.mockResolvedValue(snapshot([created, deal]));
        await user.click(within(dialog).getByRole('button', { name: 'Salvar oportunidade' }));
        await screen.findByText('Novo Projeto');
        expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ estimated_value: '2500,50', company: 'Empresa Sintética', account_id: null }));
        expect(mocks.create.mock.calls[0][0]).not.toHaveProperty('owner_id');
        expect(mocks.create.mock.calls[0][0]).not.toHaveProperty('probability');
        expect(screen.queryByRole('dialog')).toBeNull();
    });
    it('hides Excluir when the server reports Opportunity links', async () => {
        const user = userEvent.setup();
        mocks.permissions.add('deals:delete');
        mocks.get.mockResolvedValue(snapshot([{ ...deal, has_links: true }]));
        render(<PipelineClientPage />);
        await user.click(await screen.findByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        expect(screen.queryByRole('menuitem', { name: 'Excluir' })).toBeNull();
    });
    it('shows server conflict honestly and gives Operations a read-only screen', async () => {
        mocks.update.mockRejectedValue(new Error('Os dados foram alterados. Atualize e tente novamente.'));
        const view = render(<PipelineClientPage />); await screen.findByText(deal.title);
        await dropOn('proposal');
        expect(await screen.findByRole('alert')).toHaveTextContent('Os dados foram alterados');
        view.unmount(); mocks.permissions = new Set(['deals:read']);
        render(<PipelineClientPage />); await screen.findByText(deal.title);
        expect(screen.queryByRole('button', { name: 'Nova Oportunidade' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Arrastar oportunidade Projeto Sintético' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Ações da oportunidade Projeto Sintético' })).toBeNull();
    });
    it('moves an open opportunity from the command bar, offering only open stages', async () => {
        const user = userEvent.setup(); mocks.update.mockResolvedValue({ ...deal, stage: 'negotiation', revision: 2 });
        mocks.get.mockResolvedValue(snapshot([deal, { ...deal, id: '55555555-5555-4555-8555-555555555555', title: 'Projeto Ganho', stage: 'won' }]));
        Element.prototype.scrollIntoView = vi.fn(); // jsdom lacks it; cmdk calls it on selection.
        render(<CommandBar open onOpenChange={vi.fn()} />);
        await user.click(await screen.findByText('Mover Oportunidade...'));
        expect(await screen.findByText(deal.title)).toBeInTheDocument();
        expect(screen.queryByText('Projeto Ganho')).toBeNull();
        await user.click(screen.getByText(deal.title));
        expect(screen.queryByText('Ganho')).toBeNull();
        await user.click(screen.getByText('Negociação'));
        await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(deal.id, { stage: 'negotiation', revision: 1 }));
    });
    it('loses an open opportunity only after a reason is chosen, with the revision and an idempotency key (Story 6.6)', async () => {
        const user = userEvent.setup(); mocks.permissions.add('deals:close');
        mocks.lose.mockResolvedValue({ ...deal, stage: 'lost', loss_reason: 'competitor', revision: 2 });
        render(<PipelineClientPage />); await screen.findByText(deal.title);
        await user.click(screen.getByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Marcar como perdida' }));
        const dialog = await screen.findByRole('dialog', { name: 'Registrar perda da oportunidade' });
        const confirm = within(dialog).getByRole('button', { name: 'Confirmar Perda' });
        expect(confirm).toBeDisabled();
        await user.click(within(dialog).getByRole('button', { name: /Concorrência/ }));
        await user.type(within(dialog).getByLabelText('Observações adicionais da perda'), 'Nota sintética');
        mocks.get.mockResolvedValue(snapshot([{ ...deal, stage: 'lost', revision: 2 }]));
        await user.click(confirm);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mocks.lose).toHaveBeenCalledExactlyOnceWith(deal.id,
            { reason: 'competitor', notes: 'Nota sintética', revision: 1 }, expect.any(String));
        expect(await screen.findByRole('region', { name: 'Perdido: 1 oportunidades' })).toHaveTextContent(deal.title);
        // Closed Opportunities keep their row menu for Clonar; the open-stage actions are gone.
        await user.click(screen.getByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        expect(await screen.findByRole('menuitem', { name: 'Clonar oportunidade' })).toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: 'Marcar como perdida' })).toBeNull();
    });
    it('shows a cancelled opportunity in Ganho without counting its card as a win', async () => {
        mocks.get.mockResolvedValue(snapshot([{ ...deal, stage: 'won', cancelled_at: '2026-12-11T12:00:00Z' }]));
        render(<PipelineClientPage />);
        const column = await screen.findByRole('region', { name: 'Ganho: 0 oportunidades' });
        expect(within(column).getByText(deal.title)).toBeInTheDocument();
        expect(within(column).getByText('Cancelada')).toBeInTheDocument();
    });

    it('lets the Admin cancel a won sale with a reason, sending the revision and the trimmed reason (FR-43)', async () => {
        const user = userEvent.setup(); mocks.permissions.add('settings:manage_organization');
        mocks.organization.mockResolvedValue({ allow_sale_cancellation: true });
        const won = { ...deal, stage: 'won' as const, won_at: '2026-12-01T12:00:00Z', revision: 2 };
        mocks.get.mockResolvedValue(snapshot([won]));
        mocks.cancel.mockResolvedValue({ ...won, revision: 3, cancelled_at: '2026-12-11T12:00:00Z', cancel_reason: 'Ganhei por engano' });
        render(<PipelineClientPage />); await screen.findByText(deal.title);
        await user.click(screen.getByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Cancelar venda' }));
        const dialog = await screen.findByRole('dialog', { name: 'Cancelar venda' });
        const confirm = within(dialog).getByRole('button', { name: 'Cancelar venda' });
        expect(confirm).toBeDisabled();
        await user.type(within(dialog).getByLabelText('Motivo do cancelamento'), '  Ganhei por engano  ');
        await user.click(confirm);
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Cancelar venda' })).toBeNull());
        expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith(won.id, { revision: 2, reason: 'Ganhei por engano' });
    });
    it('does not offer Cancelar venda when the organization keeps it off', async () => {
        const user = userEvent.setup(); mocks.permissions.add('settings:manage_organization');
        mocks.organization.mockResolvedValue({ allow_sale_cancellation: false });
        mocks.get.mockResolvedValue(snapshot([{ ...deal, stage: 'won' as const, won_at: '2026-12-01T12:00:00Z' }]));
        render(<PipelineClientPage />); await screen.findByText(deal.title);
        await user.click(screen.getByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        expect(await screen.findByRole('menuitem', { name: 'Clonar oportunidade' })).toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: 'Cancelar venda' })).toBeNull();
    });
    it('keeps the loss dialog open with the server message and reuses the key when the same request is retried', async () => {
        const user = userEvent.setup(); mocks.permissions.add('deals:close');
        mocks.lose.mockRejectedValue(new Error('Não foi possível conectar ao CRM. Tente novamente.'));
        render(<PipelineClientPage />); await screen.findByText(deal.title);
        await user.click(screen.getByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Marcar como perdida' }));
        const dialog = await screen.findByRole('dialog', { name: 'Registrar perda da oportunidade' });
        await user.click(within(dialog).getByRole('button', { name: /Preço/ }));
        await user.click(within(dialog).getByRole('button', { name: 'Confirmar Perda' }));
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('Não foi possível conectar ao CRM');
        await user.click(within(dialog).getByRole('button', { name: 'Confirmar Perda' }));
        await waitFor(() => expect(mocks.lose).toHaveBeenCalledTimes(2));
        expect(mocks.lose.mock.calls[1][2]).toBe(mocks.lose.mock.calls[0][2]);
    });
    it('does not offer to lose without the permission to close', async () => {
        const user = userEvent.setup(); render(<PipelineClientPage />); await screen.findByText(deal.title);
        await user.click(screen.getByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        expect(await screen.findByRole('menuitem', { name: 'Editar' })).toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: 'Marcar como perdida' })).toBeNull();
    });
    async function openWinDialog(user: ReturnType<typeof userEvent.setup>) {
        await screen.findByText('Projeto Sintético');
        await user.click(screen.getByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Marcar como ganha' }));
        return screen.findByRole('dialog', { name: 'Ganhar Oportunidade' });
    }
    const evidenceFile = () => new File(['synthetic'], 'pedido-sintetico.pdf', { type: 'application/pdf' });

    it('wins an open opportunity: sends the evidence file, the billing type, the revision and an idempotency key (Story 6.5)', async () => {
        const user = userEvent.setup(); mocks.permissions.add('deals:close');
        mocks.evidence.mockResolvedValue({ id: '66666666-6666-4666-8666-666666666666' });
        mocks.win.mockResolvedValue({ opportunity: { ...deal, stage: 'won' }, orders: [] });
        render(<PipelineClientPage />);
        const dialog = await openWinDialog(user);
        await user.selectOptions(within(dialog).getByLabelText('Tipo de faturamento'), 'indirect');
        await user.selectOptions(within(dialog).getByLabelText('Tipo de evidência'), 'proposta_assinada');
        const file = evidenceFile();
        await user.upload(within(dialog).getByLabelText('Arquivo da evidência'), file);
        await user.click(within(dialog).getByRole('button', { name: 'Confirmar ganho' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ganhar Oportunidade' })).toBeNull());
        expect(mocks.evidence).toHaveBeenCalledWith(deal.id, file, 'proposta_assinada');
        expect(mocks.win).toHaveBeenCalledWith(deal.id,
            { revision: 1, billing_type: 'indirect', purchased_optional_item_ids: [], evidence_file_id: '66666666-6666-4666-8666-666666666666' }, expect.any(String));
        await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
    });

    it('shows what the server says is missing, and a retry reuses the uploaded file and the key (Story 6.5)', async () => {
        const user = userEvent.setup(); mocks.permissions.add('deals:close');
        mocks.evidence.mockResolvedValue({ id: '66666666-6666-4666-8666-666666666666' });
        mocks.win.mockRejectedValue(new Error('Para ganhar a Oportunidade falta: ao menos um Item.'));
        render(<PipelineClientPage />);
        const dialog = await openWinDialog(user);
        await user.selectOptions(within(dialog).getByLabelText('Tipo de faturamento'), 'direct');
        await user.upload(within(dialog).getByLabelText('Arquivo da evidência'), evidenceFile());
        await user.click(within(dialog).getByRole('button', { name: 'Confirmar ganho' }));
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('falta: ao menos um Item');
        await user.click(within(dialog).getByRole('button', { name: 'Confirmar ganho' }));
        await waitFor(() => expect(mocks.win).toHaveBeenCalledTimes(2));
        expect(mocks.evidence).toHaveBeenCalledTimes(1);
        expect(mocks.win.mock.calls[1]![2]).toBe(mocks.win.mock.calls[0]![2]);
    });

    it('without a file asks the server, which answers what is missing (Story 6.5)', async () => {
        const user = userEvent.setup(); mocks.permissions.add('deals:close');
        mocks.win.mockRejectedValue(new Error('Para ganhar a Oportunidade falta: a Evidência de fechamento.'));
        render(<PipelineClientPage />);
        const dialog = await openWinDialog(user);
        await user.selectOptions(within(dialog).getByLabelText('Tipo de faturamento'), 'direct');
        await user.click(within(dialog).getByRole('button', { name: 'Confirmar ganho' }));
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('Evidência de fechamento');
        expect(mocks.evidence).not.toHaveBeenCalled();
        expect(mocks.win).toHaveBeenCalledWith(deal.id, { revision: 1, billing_type: 'direct', purchased_optional_item_ids: [] }, expect.any(String));
    });

    it('does not offer to win without the permission to close', async () => {
        const user = userEvent.setup(); render(<PipelineClientPage />);
        await screen.findByText('Projeto Sintético');
        await user.click(screen.getByRole('button', { name: 'Ações da oportunidade Projeto Sintético' }));
        await screen.findByRole('menuitem', { name: 'Editar' });
        expect(screen.queryByRole('menuitem', { name: 'Marcar como ganha' })).toBeNull();
    });

    it('offers no stage reordering controls in Settings', async () => {
        render(<PipelineSettings />); await screen.findByText('Qualificação · 30%');
        expect(screen.getAllByRole('listitem')).toHaveLength(5);
        expect(screen.queryByRole('button')).toBeNull();
    });
});
