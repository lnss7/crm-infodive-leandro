'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DragDropContext, Droppable, type DropResult } from '@hello-pangea/dnd';
import { CalendarDays, ChevronDown, Coins, Copy, FileText, List, Loader2, Pencil, Plus, Sparkles, Trash2, TrendingUp, Trophy, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import type { OpenOpportunityStage, OpportunityLossReason, OpportunityRecord, OpportunitySnapshot, OpportunityStage, OpportunityTotals } from '@crm/back/contracts/opportunity';
import { cancelSale, cloneOpportunity, deleteOpportunity, getOpportunities, loseOpportunity, updateOpportunity } from '@/api-clients/opportunities';
import { getOrganization } from '@/api-clients/settings';
import { usePermissions } from '@/hooks/usePermissions';
import { OpportunityProposalsDialog } from '@/components/pipeline/OpportunityProposalsDialog';
import { DealCard } from '@/components/pipeline/DealCard';
import { DealFormModal } from '@/components/pipeline/DealFormModal';
import { OpportunityItemsDialog } from '@/components/pipeline/OpportunityItemsDialog';
import { LostDealModal } from '@/components/pipeline/LostDealModal';
import { CancelSaleModal } from '@/components/pipeline/CancelSaleModal';
import { WinOpportunityDialog } from '@/components/pipeline/WinOpportunityDialog';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatsGrid } from '@/components/layout/StatsGrid';
import { WorkspaceFrame } from '@/components/layout/WorkspaceComposition';
import { FilterBar, FilterSearch } from '@/components/layout/FilterBar';
import { DirectoryResults } from '@/components/layout/DirectoryResults';
import { Button } from '@/components/ui/button';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { ViewToggle, type ViewMode } from '@/components/ui/ViewToggle';
import { formatCurrency } from '@crm/back/contracts/format';

const STAGE_STYLES: Record<OpportunityStage, { accent: string; surface: string }> = {
    qualification: { accent: 'bg-stage-qualification', surface: 'bg-surface-subtle border-stage-qualification/20' },
    proposal: { accent: 'bg-stage-proposal', surface: 'bg-surface-subtle border-stage-proposal/20' },
    negotiation: { accent: 'bg-stage-negotiation', surface: 'bg-surface-subtle border-stage-negotiation/20' },
    won: { accent: 'bg-stage-won', surface: 'bg-surface-subtle border-stage-won/20' },
    lost: { accent: 'bg-stage-lost', surface: 'bg-surface-subtle border-stage-lost/20' },
};
const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'] as const;
const CELL = 'px-[var(--ds-table-cell-inline)] py-[var(--ds-table-cell-padding)]';
const EMPTY: OpportunitySnapshot = {
    commission: { by_opportunity: {}, projected_cents: 0, won_cents: 0 },
    deals: [], stages: [], total_count: 0, open_totals: [],
    stage_counts: { qualification: 0, proposal: 0, negotiation: 0, won: 0, lost: 0 },
    stage_totals: { qualification: [], proposal: [], negotiation: [], won: [], lost: [] },
};

const isOpen = (stage: OpportunityStage) => stage !== 'won' && stage !== 'lost';
function formatTotals(totals: readonly OpportunityTotals[], field: 'total_cents' | 'weighted_cents') {
    if (totals.length === 0) return formatCurrency(0, { compact: true });
    return totals.map((total) => formatCurrency(total[field] / 100, { compact: true, currency: total.currency })).join(' + ');
}

export function PipelineClientPage({ proposalDealId }: { proposalDealId?: string }) {
    const { can } = usePermissions();
    return can('deals:read') ? <PipelineWorkspace proposalDealId={proposalDealId} /> : <p role="alert" className="ds-type-body text-destructive-readable">Sem permissão para visualizar oportunidades.</p>;
}

function PipelineWorkspace({ proposalDealId }: { proposalDealId?: string }) {
    const router = useRouter();
    const { can } = usePermissions();
    const [snapshot, setSnapshot] = useState<OpportunitySnapshot>(EMPTY);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [search, setSearch] = useState('');
    const [selectedQuarters, setSelectedQuarters] = useState<string[]>([]);
    const [selectedYear, setSelectedYear] = useState(() => new Date().getFullYear());
    const [view, setView] = useState<ViewMode>('cards');
    const [formOpen, setFormOpen] = useState(false);
    const [editing, setEditing] = useState<OpportunityRecord | null>(null);
    const [itemsDeal, setItemsDeal] = useState<OpportunityRecord | null>(null);
    const [mutating, setMutating] = useState<string | null>(null);
    const [losing, setLosing] = useState<OpportunityRecord | null>(null);
    const [lossError, setLossError] = useState('');
    const lossAttempt = useRef<{ payload: string; key: string } | null>(null);
    const [winning, setWinning] = useState<OpportunityRecord | null>(null);
    const [cancelling, setCancelling] = useState<OpportunityRecord | null>(null);
    const [cancelError, setCancelError] = useState('');
    const [saleCancellationOn, setSaleCancellationOn] = useState(false);
    const canManageOrganization = can('settings:manage_organization');
    const version = useRef(0);

    // Only the Admin sees the option; the server checks the role and the setting again.
    useEffect(() => {
        if (!canManageOrganization) return;
        getOrganization()
            .then((organization) => setSaleCancellationOn(organization.allow_sale_cancellation))
            .catch(() => setSaleCancellationOn(false)); // Without the setting the menu omits the action; the server still refuses.
    }, [canManageOrganization]);

    const load = useCallback(async () => {
        const requestVersion = ++version.current;
        try {
            const result = await getOpportunities({ search, quarters: selectedQuarters });
            if (requestVersion === version.current) setSnapshot(result);
        } catch (reason) {
            if (requestVersion === version.current) setError(reason instanceof Error ? reason.message : 'Não foi possível carregar o funil.');
        } finally {
            if (requestVersion === version.current) setLoading(false);
        }
    }, [search, selectedQuarters]);
    const invalidateRequests = useCallback(() => { ++version.current; }, []);
    useEffect(() => { void load(); return invalidateRequests; }, [load, invalidateRequests]);

    const canEdit = can('deals:edit');
    const refresh = () => { setError(''); void load(); };
    const edit = (deal: OpportunityRecord | null) => { setEditing(deal); setFormOpen(true); };

    const move = async (deal: OpportunityRecord, stage: OpenOpportunityStage) => {
        setMutating(deal.id); setError('');
        setSnapshot((current) => ({ ...current, deals: current.deals.map((row) => row.id === deal.id ? { ...row, stage } : row) }));
        try {
            await updateOpportunity(deal.id, { stage, revision: deal.revision });
            toast.success('Oportunidade atualizada!');
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Não foi possível mover a oportunidade.');
        }
        await load();
        setMutating(null);
    };
    /** FR-44: the copy opens in the first stage; the list reloads so it shows up there. */
    const clone = async (deal: OpportunityRecord) => {
        setMutating(deal.id); setError('');
        try {
            await cloneOpportunity(deal.id);
            toast.success('Oportunidade clonada: a cópia está na primeira etapa.');
            await load();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Não foi possível clonar a oportunidade.');
        } finally {
            setMutating(null);
        }
    };
    const remove = async (deal: OpportunityRecord) => {
        if (!window.confirm(`Excluir a oportunidade "${deal.title}"?`)) return;
        setMutating(deal.id); setError('');
        try {
            await deleteOpportunity(deal.id, deal.revision);
            await load();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Não foi possível excluir a oportunidade.');
        } finally {
            setMutating(null);
        }
    };
    const lose = async (deal: OpportunityRecord, reason: OpportunityLossReason, notes: string) => {
        const input = { reason, notes, revision: deal.revision };
        const payload = JSON.stringify([deal.id, input]);
        // A retry of the same request keeps its key, so the server never applies it twice.
        if (lossAttempt.current?.payload !== payload) lossAttempt.current = { payload, key: crypto.randomUUID() };
        setMutating(deal.id); setLossError('');
        try {
            await loseOpportunity(deal.id, input, lossAttempt.current.key);
            setLosing(null);
            toast.success('Oportunidade marcada como perdida.');
        } catch (failure) {
            setLossError(failure instanceof Error ? failure.message : 'Não foi possível registrar a perda.');
        }
        await load();
        setMutating(null);
    };
    const cancelDealSale = async (deal: OpportunityRecord, reason: string) => {
        setMutating(deal.id); setCancelError('');
        try {
            await cancelSale(deal.id, { revision: deal.revision, reason });
            setCancelling(null);
            toast.success('Venda cancelada.');
        } catch (failure) {
            setCancelError(failure instanceof Error ? failure.message : 'Não foi possível cancelar a venda.');
        }
        await load();
        setMutating(null);
    };
    const onDragEnd = ({ destination, source, draggableId }: DropResult) => {
        if (!destination || destination.droppableId === source.droppableId) return;
        const deal = snapshot.deals.find((row) => row.id === draggableId);
        const stage = destination.droppableId as OpportunityStage;
        if (!deal || !canEdit || !isOpen(deal.stage) || !isOpen(stage)) return;
        void move(deal, stage as OpenOpportunityStage);
    };

    const proposalDeal = snapshot.deals.find((deal) => deal.id === proposalDealId && deal.proposal_access);
    const actions = (deal: OpportunitySnapshot['deals'][number]) => {
        const entries = [
            can('items:read') && { label: 'Itens', icon: List, onAction: () => setItemsDeal(deal) },
            deal.proposal_access && { label: 'Propostas', icon: FileText, onAction: () => router.push(
                deal.proposal_access === 'editor' ? `/pipeline/proposals/editor/${deal.id}` : `/pipeline?dealId=${deal.id}&tab=proposals`,
            ) },
            canEdit && isOpen(deal.stage) && { label: 'Editar', icon: Pencil, onAction: () => edit(deal) },
            can('deals:close') && isOpen(deal.stage) && { label: 'Marcar como ganha', icon: Trophy, onAction: () => setWinning(deal) },
            can('deals:close') && isOpen(deal.stage) && { label: 'Marcar como perdida', icon: XCircle, onAction: () => { setLossError(''); setLosing(deal); } },
            can('deals:create') && !isOpen(deal.stage) && { label: 'Clonar oportunidade', icon: Copy, onAction: () => void clone(deal) },
            canManageOrganization && saleCancellationOn && deal.stage === 'won' && !deal.cancelled_at && { label: 'Cancelar venda', icon: XCircle, destructive: true, onAction: () => { setCancelError(''); setCancelling(deal); } },
            can('deals:delete') && isOpen(deal.stage) && !deal.has_links && { label: 'Excluir', destructive: true, icon: Trash2, onAction: () => void remove(deal) },
        ].filter((entry) => !!entry);
        return entries.length > 0
            ? <RowActionsMenu label={`Ações da oportunidade ${deal.title}`} actions={entries} disabled={mutating === deal.id} />
            : null;
    };
    const hasFilters = search !== '' || selectedQuarters.length > 0;

    return (
        <WorkspaceFrame className="min-h-full flex flex-col relative">
            <PageHeader title="Funil de Vendas" description="Gestão de Pipeline estratégico e acompanhamento de metas.">
                {can('deals:create') && <Button type="button" onClick={() => edit(null)}><Plus aria-hidden="true" /> Nova Oportunidade</Button>}
            </PageHeader>

            <div data-qa-region="pipeline-summary">
                <StatsGrid density="compact" label="Resumo do pipeline" items={[
                    { label: 'Total Pipeline', value: formatTotals(snapshot.open_totals, 'total_cents'), description: 'Valor bruto em aberto', icon: TrendingUp, tone: 'primary' },
                    { label: 'Ponderado', value: formatTotals(snapshot.open_totals, 'weighted_cents'), description: 'Valor em aberto pela probabilidade', icon: Sparkles, tone: 'success' },
                    { label: 'Comissão prevista', value: formatCurrency(snapshot.commission.projected_cents / 100), description: `Em aberto, pela probabilidade. Ganhas: ${formatCurrency(snapshot.commission.won_cents / 100)}`, icon: Coins, tone: 'info' },
                ]} />
            </div>

            <FilterBar>
                <FilterSearch placeholder="Buscar por oportunidade ou empresa..." aria-label="Buscar oportunidades" value={search} onChange={(e) => setSearch(e.target.value)} />
                <div className="flex flex-col sm:flex-row gap-2 bg-surface-subtle p-1 rounded-[var(--radius-panel)] border border-border w-full sm:w-auto h-auto sm:h-[var(--ds-control-height-default)] items-center">
                    <div className="flex items-center gap-1 px-3 border-r border-border shrink-0 h-full">
                        <CalendarDays className="h-4 w-4 text-primary opacity-50" aria-hidden="true" />
                        <select value={selectedYear} onChange={(e) => setSelectedYear(Number(e.target.value))} aria-label="Selecionar ano"
                            className="min-h-9 cursor-pointer bg-transparent py-1 pl-1 pr-4 text-foreground outline-none ds-type-control ds-select-external-indicator">
                            {[selectedYear - 1, selectedYear, selectedYear + 1].map((year) => <option key={year} value={year}>{year}</option>)}
                        </select>
                        <ChevronDown className="h-3 w-3 text-muted-foreground -ml-4 pointer-events-none" aria-hidden="true" />
                    </div>
                    <div role="group" aria-label="Período das oportunidades" className="flex flex-wrap gap-1 items-center px-1">
                        <button type="button" aria-pressed={selectedQuarters.length === 0} onClick={() => setSelectedQuarters([])}
                            className={`focus-ring min-h-9 whitespace-nowrap rounded-[var(--radius-control)] px-3 py-1 ds-type-label transition-colors ${selectedQuarters.length === 0 ? 'bg-primary text-primary-foreground shadow-control-ui' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>
                            Tempo Todo
                        </button>
                        {QUARTERS.map((quarter) => {
                            const value = `${selectedYear}-${quarter}`;
                            const selected = selectedQuarters.includes(value);
                            return (
                                <button key={quarter} type="button" aria-pressed={selected} aria-label={`Filtrar por ${quarter}`}
                                    onClick={() => setSelectedQuarters((current) => current.includes(value) ? current.filter((entry) => entry !== value) : [...current, value].sort())}
                                    className={`focus-ring relative min-h-9 whitespace-nowrap rounded-[var(--radius-control)] px-3 py-1 ds-type-label transition-colors ${selected ? 'bg-primary text-primary-foreground shadow-control-ui' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>
                                    {quarter}
                                </button>
                            );
                        })}
                    </div>
                </div>
                <ViewToggle view={view} onViewChange={setView} gridLabel="Visualização em quadro" />
            </FilterBar>

            <DirectoryResults shown={snapshot.deals.length} total={snapshot.total_count} hasFilters={hasFilters}
                onReset={() => { setSearch(''); setSelectedQuarters([]); }} resetLabel="Limpar filtros de oportunidades" />

            {error && (
                <div role="alert" className="flex flex-wrap items-center gap-2 ds-type-body text-destructive-readable">
                    <span>{error}</span>
                    <Button type="button" variant="outline" size="sm" onClick={refresh}>Tentar novamente</Button>
                </div>
            )}

            {loading ? (
                <p role="status" className="flex justify-center gap-2 p-10 ds-type-body text-muted-foreground"><Loader2 className="size-4 animate-spin text-primary" aria-hidden="true" /> Carregando oportunidades...</p>
            ) : view === 'list' ? (
                <section aria-label="Lista de oportunidades" tabIndex={0} data-qa-region="pipeline-table" className="min-w-0 max-w-full overflow-x-auto focus-ring rounded-[var(--radius-panel)] border border-border bg-card shadow-[var(--shadow-card)]">
                    <table aria-label="Oportunidades" className="min-w-[var(--ds-directory-table-min-width)] w-full text-left ds-type-table">
                        <thead className="border-b border-border bg-muted/40 ds-type-label text-muted-foreground">
                            <tr>
                                <th scope="col" className={CELL}>Oportunidade</th>
                                <th scope="col" className={CELL}>Empresa</th>
                                <th scope="col" className={CELL}>Etapa</th>
                                <th scope="col" className={CELL}>Probabilidade</th>
                                <th scope="col" className={CELL}>Responsável</th>
                                <th scope="col" className={`${CELL} text-right`}>Valor</th>
                                <th scope="col" className={`${CELL} text-right`}>Comissão prevista</th>
                                <th scope="col" className={`${CELL} text-right`}>Ações</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                            {snapshot.deals.map((deal) => (
                                <tr key={deal.id} className="ds-type-body hover:bg-muted/40">
                                    <td className={`${CELL} font-medium text-foreground`}>{deal.title}</td>
                                    <td className={`${CELL} text-muted-foreground`}>{deal.company}</td>
                                    <td className={CELL}>
                                        <span className="inline-flex items-center gap-2 text-muted-foreground">
                                            <span aria-hidden="true" className={`size-2 rounded-full ${STAGE_STYLES[deal.stage].accent}`} />
                                            {deal.cancelled_at ? 'Cancelada' : snapshot.stages.find((stage) => stage.id === deal.stage)?.label}
                                        </span>
                                        {deal.is_stagnant && <span className="block ds-type-metadata-emphasis text-destructive-readable">Estagnada · {deal.days_in_stage} dias na etapa</span>}
                                    </td>
                                    <td className={`${CELL} text-muted-foreground`}>{deal.probability}%</td>
                                    <td className={`${CELL} text-muted-foreground`}>{deal.owner_name}</td>
                                    <td className={`${CELL} text-right font-medium text-foreground`}>{formatCurrency(deal.value_cents / 100, { currency: deal.currency })}</td>
                                    <td className={`${CELL} text-right text-muted-foreground`}>{snapshot.commission.by_opportunity[deal.id] === undefined ? '-' : formatCurrency(snapshot.commission.by_opportunity[deal.id] / 100)}</td>
                                    <td className={`${CELL} text-right`}>{actions(deal)}</td>
                                </tr>
                            ))}
                            {snapshot.deals.length === 0 && (
                                <tr><td colSpan={8} className="px-4 py-12 text-center ds-type-body text-muted-foreground">Nenhuma oportunidade corresponde aos filtros atuais.</td></tr>
                            )}
                        </tbody>
                    </table>
                </section>
            ) : (
                <DragDropContext onDragEnd={onDragEnd}>
                    <div role="region" aria-label="Quadro de oportunidades" tabIndex={0} className="min-w-0 flex-1 overflow-visible pb-4 focus-ring xl:overflow-x-auto">
                        <div className="flex min-h-[var(--ds-kanban-board-min-height)] flex-col gap-[var(--ds-stat-gap)] xl:flex-row">
                            {snapshot.stages.map((stage) => {
                                const stageDeals = snapshot.deals.filter((deal) => deal.stage === stage.id);
                                return (
                                    <section key={stage.id} data-qa-stage={stage.id} aria-label={`${stage.label}: ${snapshot.stage_counts[stage.id]} oportunidades`} className="flex w-full shrink-0 flex-col xl:w-auto xl:grow xl:shrink xl:basis-[var(--ds-kanban-column-width)] xl:min-w-[var(--ds-kanban-column-min-width)]">
                                        <header className="mb-2 flex min-w-0 flex-wrap items-start justify-between gap-2 rounded-[var(--radius-control)] border-b border-border bg-surface-subtle p-2">
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2">
                                                    <span aria-hidden="true" data-qa-stage-dot="" className={`size-2 rounded-full ${STAGE_STYLES[stage.id].accent}`} />
                                                    <h3 className="ds-type-emphasis text-foreground">{stage.label}</h3>
                                                </div>
                                                <p className="mt-1 ds-type-label text-muted-foreground [overflow-wrap:anywhere]">{snapshot.stage_counts[stage.id]} oportunidades</p>
                                            </div>
                                            <span className="ds-type-emphasis text-foreground">{formatTotals(snapshot.stage_totals[stage.id], 'total_cents')}</span>
                                        </header>
                                        <Droppable droppableId={stage.id} isDropDisabled={!canEdit || !isOpen(stage.id)}>
                                            {(provided, state) => (
                                                <div ref={provided.innerRef} {...provided.droppableProps}
                                                    className={`min-h-[var(--ds-kanban-column-min-height)] flex-1 space-y-2 rounded-[var(--radius-panel)] border p-1.5 transition-colors ${STAGE_STYLES[stage.id].surface} ${state.isDraggingOver ? 'ring-2 ring-primary/30' : ''}`}>
                                                    {stageDeals.map((deal, index) => (
                                                        <DealCard key={deal.id} deal={deal} index={index}
                                                            commissionCents={snapshot.commission.by_opportunity[deal.id]}
                                                            draggable={canEdit && isOpen(deal.stage) && mutating !== deal.id}
                                                            onClick={canEdit && isOpen(deal.stage) ? () => edit(deal) : undefined}
                                                            actions={actions(deal)} />
                                                    ))}
                                                    {provided.placeholder}
                                                </div>
                                            )}
                                        </Droppable>
                                    </section>
                                );
                            })}
                        </div>
                    </div>
                </DragDropContext>
            )}

            {proposalDeal && <OpportunityProposalsDialog key={proposalDeal.id} deal={proposalDeal}
                onClose={() => router.replace('/pipeline', { scroll: false })} />}
            {!loading && !error && proposalDealId && !proposalDeal && (
                <p role="alert" className="ds-type-body text-destructive-readable">Propostas da oportunidade indisponíveis.</p>
            )}
            {itemsDeal && <OpportunityItemsDialog key={itemsDeal.id} deal={itemsDeal}
                editable={canEdit && isOpen(itemsDeal.stage)} onClose={() => setItemsDeal(null)} onSaved={refresh} />}
            <DealFormModal open={formOpen} onOpenChange={setFormOpen} deal={editing} stages={snapshot.stages} onSaved={refresh} />
            {winning && <WinOpportunityDialog key={winning.id}
                deal={snapshot.deals.find((row) => row.id === winning.id) ?? winning}
                onClose={() => setWinning(null)} onSettled={refresh} />}
            {losing && <LostDealModal key={losing.id} deal={losing} isOpen busy={mutating === losing.id} error={lossError}
                onClose={() => setLosing(null)}
                onConfirm={(reason, notes) => void lose(snapshot.deals.find((row) => row.id === losing.id) ?? losing, reason, notes)} />}
            {cancelling && <CancelSaleModal key={cancelling.id} title={cancelling.title} busy={mutating === cancelling.id} error={cancelError}
                onClose={() => setCancelling(null)}
                onConfirm={(reason) => void cancelDealSale(snapshot.deals.find((row) => row.id === cancelling.id) ?? cancelling, reason)} />}
        </WorkspaceFrame>
    );
}
