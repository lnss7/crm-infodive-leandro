'use client';

import { useState, type ReactNode } from 'react';
import { DragDropContext, Draggable, Droppable, type DropResult } from '@hello-pangea/dnd';
import { Activity, CircleDollarSign, Download, GripHorizontal, RotateCcw, Settings, TrendingUp, X } from 'lucide-react';
import { toast } from 'sonner';
import { monthLabel } from '@crm/back/contracts/analytics';
import type { DashboardAmount, DashboardStatusTotal, DashboardWorkspace } from '@crm/back/contracts/dashboard';
import { OPPORTUNITY_LOSS_REASONS } from '@crm/back/contracts/opportunity';
import { ORDER_STATUS_LABELS } from '@crm/back/contracts/order';
import { exportDashboardCsv } from '@/api-clients/dashboard';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatsGrid } from '@/components/layout/StatsGrid';
import { WorkspaceFrame, WorkspaceGrid, WorkspacePanel, WorkspacePanelHeader, type WorkspaceSpan } from '@/components/layout/WorkspaceComposition';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { reorderVisibleDashboardWidgets } from '@/lib/dashboard-layout';

const installmentLabels = { pending: 'Pendente', partial: 'Parcial', paid: 'Paga' };

function money({ currency, total_cents }: DashboardAmount) {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(total_cents / 100).replace(/\s/g, '\u00a0');
}

function amounts(values: DashboardAmount[]) {
    return values.map(money).join(' · ') || '—';
}

function percent(bps: number) {
    return new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 2 }).format(bps / 10_000);
}

function DashboardTable({ title, description, columns, rows }: {
    title: string; description?: string; columns: string[]; rows: { id: string; cells: ReactNode[] }[];
}) {
    return <WorkspacePanel>
        <WorkspacePanelHeader title={title} description={description} />
        {rows.length === 0
            ? <p className="ds-type-body text-muted-foreground">Nenhum registro.</p>
            : <Table aria-label={title} className="table-fixed">
                <TableHeader><TableRow>{columns.map((column) => <TableHead key={column} scope="col"
                    className="h-auto whitespace-normal px-1 py-2 [overflow-wrap:anywhere] sm:px-2">{column}</TableHead>)}</TableRow></TableHeader>
                <TableBody>{rows.map(({ id, cells }) => <TableRow key={id}>
                    {cells.map((cell, index) => <TableCell key={columns[index]}
                        className="whitespace-normal px-1 [overflow-wrap:anywhere] sm:px-2">{cell}</TableCell>)}
                </TableRow>)}</TableBody>
            </Table>}
    </WorkspacePanel>;
}

function OperationsTable({ title, rows, labels }: {
    title: string; rows: DashboardStatusTotal[]; labels: Readonly<Partial<Record<string, string>>>;
}) {
    return <DashboardTable title={title} columns={['Status', 'Quantidade', 'Total']} rows={rows.map((row) => ({
        id: row.status + row.currency, cells: [labels[row.status] ?? row.status, row.count, money(row)],
    }))} />;
}

export function DashboardSellerPerformance({ sellers }: { sellers: NonNullable<DashboardWorkspace['commercial']>['sellers'] }) {
    return <WorkspacePanel>
        <WorkspacePanelHeader title="Desempenho por vendedor" />
        {sellers.length === 0 ? <p className="ds-type-body text-muted-foreground">Nenhum registro.</p> :
            <ul className="divide-y divide-border">
                {sellers.map((row) => <li key={row.id} className="py-2">
                    <p className="ds-type-record [overflow-wrap:anywhere]">{row.name || 'Sem nome'}</p>
                    <dl className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {Object.entries({ Ganhas: row.won, Perdidas: row.lost, 'Taxa de ganho': percent(row.winRateBps),
                            'Valor ganho': amounts(row.revenue) }).map(([label, value]) => <div key={label} className="min-w-0">
                            <dt className="ds-type-metadata text-muted-foreground">{label}</dt>
                            <dd className="ds-type-body [overflow-wrap:anywhere]">{value}</dd>
                        </div>)}
                    </dl>
                </li>)}
            </ul>}
    </WorkspacePanel>;
}

interface DashboardWidget {
    id: string;
    label: string;
    span: WorkspaceSpan;
    isVisible: boolean;
    content: ReactNode;
}

function dashboardWidgets(workspace: DashboardWorkspace): DashboardWidget[] {
    const operations: DashboardWidget[] = [
        { id: 'orders', label: 'Pedidos', span: 'half', isVisible: true,
            content: <OperationsTable title="Pedidos" rows={workspace.operations.orders} labels={ORDER_STATUS_LABELS} /> },
        { id: 'installments', label: 'Parcelas', span: 'half', isVisible: true,
            content: <OperationsTable title="Parcelas" rows={workspace.operations.installments} labels={installmentLabels} /> },
    ];
    const data = workspace.commercial;
    if (!data) return operations;
    return [
        { id: 'stats', label: 'Estatísticas Principais', span: 'full', isVisible: true, content: <StatsGrid items={[
            { label: 'Oportunidades', value: data.count, description: `${data.won} ${data.won === 1 ? 'ganha' : 'ganhas'} · ${data.lost} ${data.lost === 1 ? 'perdida' : 'perdidas'}`, icon: Activity },
            { label: 'Funil ativo', value: amounts(data.pipeline), description: 'Oportunidades em aberto', icon: CircleDollarSign },
            { label: 'Vendas ganhas', value: amounts(data.revenue), description: 'Valor das oportunidades ganhas', icon: TrendingUp },
            { label: 'Taxa de ganho', value: percent(data.winRateBps), description: 'Entre ganhas e perdidas', icon: Activity },
        ]} /> },
        { id: 'funnel', label: 'Funil de vendas', span: 'main', isVisible: true, content: <DashboardTable title="Funil de vendas"
            columns={['Etapa', 'Oportunidades', 'Valor']} rows={data.funnel.map((row) => ({
                id: row.stage, cells: [row.label, row.count, amounts(row.amounts)],
            }))} /> },
        { id: 'forecast', label: 'Previsão de 3 meses', span: 'aside', isVisible: true, content: <DashboardTable title="Previsão de 3 meses"
            columns={['Mês', 'Valor ponderado']} rows={data.forecast.map((row) => ({
                id: row.month, cells: [monthLabel(row.month), amounts(row.amounts)],
            }))} /> },
        { id: 'performers', label: 'Desempenho por responsável', span: 'main', isVisible: true,
            content: <DashboardSellerPerformance sellers={data.sellers} /> },
        { id: 'losses', label: 'Motivos de perda', span: 'aside', isVisible: true, content: <DashboardTable title="Motivos de perda"
            columns={['Motivo', 'Ocorrências']} rows={data.losses.map((row) => ({
                id: row.reason, cells: [OPPORTUNITY_LOSS_REASONS.find((reason) => reason.id === row.reason)?.label ?? 'Não especificado', row.count],
            }))} /> },
        { id: 'products', label: 'Produtos mais vendidos', span: 'half', isVisible: true, content: <DashboardTable
            title="5 produtos mais vendidos por moeda"
            description={data.incompleteProductCurrencies.includes('USD') ? 'Ranking em USD indisponível. Há itens ganhos sem câmbio informado.' : undefined}
            columns={['Produto', 'Unidades', 'Receita']} rows={data.products.map((row) => ({
                id: row.id + row.currency, cells: [row.name, row.quantity, money({ currency: row.currency, total_cents: row.revenue_cents })],
            }))} /> },
        { id: 'tasks', label: 'Tarefas', span: 'half', isVisible: true, content: <DashboardTable title="Tarefas em aberto"
            columns={['Tarefa', 'Responsável', 'Vencimento']} rows={data.tasks.map((row) => ({
                id: row.id, cells: [row.title, row.owner, row.dueDate?.split('-').reverse().join('/') ?? '—'],
            }))} /> },
        ...operations,
    ];
}

export function DashboardWorkspaceView({ workspace, selectedQuarter }: { workspace: DashboardWorkspace; selectedQuarter: string }) {
    const layout = dashboardWidgets(workspace);
    const [widgets, setWidgets] = useState(() => layout.map(({ id, isVisible }) => ({ id, isVisible })));
    const [showConfig, setShowConfig] = useState(false);
    const [exporting, setExporting] = useState(false);

    async function onExport() {
        setExporting(true);
        try {
            await exportDashboardCsv({ quarters: selectedQuarter ? [selectedQuarter] : [] });
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Não foi possível exportar o CSV.');
        } finally {
            setExporting(false);
        }
    }

    function onDragEnd({ source, destination, draggableId }: DropResult) {
        if (destination) setWidgets((current) => reorderVisibleDashboardWidgets(current, source.index, destination.index, draggableId));
    }

    const displayed = widgets.flatMap((state) => {
        const widget = layout.find(({ id }) => id === state.id);
        return widget ? [{ ...widget, isVisible: state.isVisible }] : [];
    });

    return <WorkspaceFrame>
        <PageHeader title="Painel">
            <form action="/dashboard" className="flex flex-wrap items-center gap-2">
                <label htmlFor="dashboard-quarter" className="ds-type-label">Trimestre</label>
                <NativeSelect id="dashboard-quarter" name="quarter" className="ds-type-control" defaultValue={selectedQuarter}>
                    <option value="">Todos os períodos</option>
                    {workspace.quarters.map((quarter) => <option key={quarter} value={quarter}>{quarter.replace('-Q', ' · T')}</option>)}
                </NativeSelect>
                <Button type="submit" variant="outline" size="sm">Aplicar</Button>
            </form>
            <Button type="button" variant="outline" size="sm" disabled={exporting} onClick={onExport}>
                <Download aria-hidden="true" />{exporting ? 'Exportando…' : 'Exportar CSV'}
            </Button>
            <Button type="button" variant="outline" size="sm" data-slot="dashboard-layout-toggle"
                aria-label={showConfig ? 'Concluir personalização do dashboard' : 'Personalizar dashboard'}
                aria-expanded={showConfig} aria-controls={showConfig ? 'dashboard-layout-options' : undefined}
                onClick={() => setShowConfig((value) => !value)}>
                <Settings aria-hidden="true" />{showConfig ? 'Concluir personalização' : 'Personalizar'}
            </Button>
        </PageHeader>

        {showConfig && <WorkspacePanel id="dashboard-layout-options" role="region" aria-label="Personalizar dashboard">
            <WorkspacePanelHeader title="Personalizar painel" action={<Button type="button" variant="outline" size="sm"
                aria-label="Concluir personalização" onClick={() => setShowConfig(false)}><X aria-hidden="true" /> Concluir</Button>} />
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {displayed.map((widget) => <label key={widget.id} className="flex min-w-0 items-center gap-2">
                    <input type="checkbox" className="size-4 shrink-0 accent-primary focus-ring" checked={widget.isVisible}
                        onChange={(event) => {
                            const isVisible = event.currentTarget.checked;
                            setWidgets((current) => current.map((item) => item.id === widget.id ? { ...item, isVisible } : item));
                        }} />
                    <span className="ds-type-control">{widget.label}</span>
                </label>)}
            </div>
            <Button type="button" variant="outline" size="sm" className="mt-3"
                onClick={() => setWidgets(layout.map(({ id, isVisible }) => ({ id, isVisible })))}>
                <RotateCcw aria-hidden="true" /> Restaurar Padrão
            </Button>
        </WorkspacePanel>}

        <DragDropContext onDragEnd={onDragEnd}>
            <Droppable droppableId="dashboard-grid">{(grid) =>
                <WorkspaceGrid {...grid.droppableProps} ref={grid.innerRef} className="ds-dashboard-grid">
                    {displayed.filter((widget) => widget.isVisible).map((widget, index) =>
                        <Draggable key={widget.id} draggableId={widget.id} index={index} isDragDisabled={!showConfig}>
                            {(item) => <div ref={item.innerRef} {...item.draggableProps}
                                data-qa-region={widget.id === 'stats' ? 'dashboard-stats-widget' : widget.id}
                                data-workspace-span={widget.span} className="relative min-w-0">
                                {showConfig && <>
                                    <span id={`dashboard-drag-instructions-${widget.id}`} className="sr-only">
                                        Pressione espaço para selecionar, use as setas para mover e pressione espaço para soltar ou Escape para cancelar.
                                    </span>
                                    <div {...item.dragHandleProps} aria-label={`Mover widget ${widget.label}`}
                                        aria-describedby={`dashboard-drag-instructions-${widget.id}`}
                                        className="focus-ring mb-2 flex min-w-0 items-center gap-2 rounded-[var(--radius-control)] border border-border bg-surface-raised px-3 py-2 ds-type-control">
                                        <GripHorizontal aria-hidden="true" /> Mover widget {widget.label}
                                    </div>
                                </>}
                                <div data-slot="dashboard-widget-content" className="min-w-0">{widget.content}</div>
                            </div>}
                        </Draggable>)}
                    {grid.placeholder}
                </WorkspaceGrid>}
            </Droppable>
        </DragDropContext>
    </WorkspaceFrame>;
}
