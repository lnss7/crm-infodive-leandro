import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Activity as ActivityIcon } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import type { Deal } from '@crm/back/contracts/deal';
import { NativeSelect } from '@/components/ui/native-select';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { StatsGrid } from '@/components/layout/StatsGrid';
import { ViewToggle } from '@/components/ui/ViewToggle';
import { DirectoryResults } from '@/components/layout/DirectoryResults';
import { AccessibleChart } from '@/components/charts/AccessibleChart';
import { DealActivityTimeline } from '@/components/pipeline/DealActivityTimeline';
import { useDialogBackgroundInert } from '@/components/ui/useDialogBackgroundInert';
import { ConversionFunnel, SalesPerformance } from '@/components/charts/ReportsCharts';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

describe('NativeSelect component behavior', () => {
    it('forwards ref to the native select and renders a hidden decorative chevron for single selects', () => {
        const ref = React.createRef<HTMLSelectElement>();
        const { container, rerender } = render(
            <NativeSelect ref={ref} aria-label="Filtrar status" defaultValue="open">
                <option value="open">Aberto</option>
                <option value="closed">Fechado</option>
            </NativeSelect>,
        );

        expect(ref.current).toBeInstanceOf(HTMLSelectElement);
        expect(ref.current?.value).toBe('open');
        const indicator = container.querySelector('.ds-native-select-indicator');
        expect(indicator).toHaveAttribute('aria-hidden', 'true');

        rerender(
            <NativeSelect ref={ref} aria-label="Filtrar status" multiple>
                <option value="open">Aberto</option>
            </NativeSelect>,
        );
        expect(container.querySelector('.ds-native-select-indicator')).toBeNull();
    });
});

describe('RowActionsMenu behavior', () => {
    it('renders nothing when no active actions are provided', () => {
        const { container } = render(
            <RowActionsMenu label="Ações da linha" actions={[null, false, undefined]} />,
        );
        expect(container.firstChild).toBeNull();
    });

    it('disables trigger when every provided action is disabled', () => {
        render(
            <RowActionsMenu
                label="Ações da linha"
                actions={[{ label: 'Excluir', disabled: true, onAction: vi.fn() }]}
            />,
        );
        expect(screen.getByRole('button', { name: 'Ações da linha' })).toBeDisabled();
    });

    it('stops row click propagation and invokes selected action with the trigger button', async () => {
        const onRowClick = vi.fn();
        const onEdit = vi.fn();
        const user = userEvent.setup();

        render(
            <div onClick={onRowClick}>
                <RowActionsMenu
                    label="Ações da oportunidade"
                    actions={[{ label: 'Editar', onAction: onEdit }]}
                />
            </div>,
        );

        const trigger = screen.getByRole('button', { name: 'Ações da oportunidade' });
        await user.click(trigger);
        expect(onRowClick).not.toHaveBeenCalled();

        const editItem = await screen.findByRole('menuitem', { name: 'Editar' });
        await user.click(editItem);

        await waitFor(() => expect(onEdit).toHaveBeenCalledWith(trigger));
        expect(onRowClick).not.toHaveBeenCalled();
    });
});

describe('StatsGrid, ViewToggle and DirectoryResults behavior', () => {
    it('renders clickable KPIs as buttons and read-only KPIs as non-interactive elements', async () => {
        const onOpenPipeline = vi.fn();
        const user = userEvent.setup();

        render(
            <StatsGrid
                label="Resumo comercial"
                items={[
                    {
                        label: 'Oportunidades abertas',
                        value: 12,
                        description: 'Em andamento',
                        icon: ActivityIcon,
                        tone: 'primary',
                        onClick: onOpenPipeline,
                    },
                    {
                        label: 'Taxa de conversão',
                        value: '35%',
                        description: 'Somente leitura',
                        icon: ActivityIcon,
                        tone: 'success',
                    },
                ]}
            />,
        );

        const clickable = screen.getByRole('button', { name: /Oportunidades abertas/i });
        await user.click(clickable);
        expect(onOpenPipeline).toHaveBeenCalledTimes(1);

        expect(screen.queryByRole('button', { name: /Taxa de conversão/i })).toBeNull();
        expect(screen.getByText('Taxa de conversão')).toBeInTheDocument();
    });

    it('exposes aria-pressed on ViewToggle and notifies mode changes', async () => {
        const onViewChange = vi.fn();
        const user = userEvent.setup();

        render(<ViewToggle view="list" onViewChange={onViewChange} />);

        const cardsButton = screen.getByRole('button', { name: 'Visualização em cards' });
        const listButton = screen.getByRole('button', { name: 'Visualização em lista' });
        expect(cardsButton).toHaveAttribute('aria-pressed', 'false');
        expect(listButton).toHaveAttribute('aria-pressed', 'true');

        await user.click(cardsButton);
        expect(onViewChange).toHaveBeenCalledWith('cards');
    });

    it('shows clear-filters action in DirectoryResults only when filters are active', async () => {
        const onReset = vi.fn();
        const user = userEvent.setup();

        const { rerender } = render(
            <DirectoryResults
                shown={0}
                total={5}
                hasFilters={false}
                onReset={onReset}
                resetLabel="Limpar filtros de empresas"
            />,
        );
        expect(screen.getByRole('status')).toHaveTextContent('0 de 5 registros');
        expect(screen.queryByRole('button', { name: 'Limpar filtros de empresas' })).toBeNull();

        rerender(
            <DirectoryResults
                shown={0}
                total={5}
                hasFilters={true}
                onReset={onReset}
                resetLabel="Limpar filtros de empresas"
            />,
        );
        await user.click(screen.getByRole('button', { name: 'Limpar filtros de empresas' }));
        expect(onReset).toHaveBeenCalledTimes(1);
    });
});

describe('AccessibleChart and ReportsCharts empty states', () => {
    it('provides an accessible dataset disclosure with clickable drill-down items', async () => {
        const onSelect = vi.fn();
        const user = userEvent.setup();

        render(
            <AccessibleChart
                label="Funil de vendas"
                entries={['Qualificação: 3', 'Proposta: 2']}
                onSelect={onSelect}
            >
                <div data-testid="chart-plot" />
            </AccessibleChart>,
        );

        await user.click(screen.getByText('Ver dados: Funil de vendas'));
        await user.click(screen.getByRole('button', { name: 'Proposta: 2' }));
        expect(onSelect).toHaveBeenCalledWith(1);
    });

    it('renders honest empty states for ConversionFunnel and SalesPerformance when no values exist', () => {
        render(
            <>
                <ConversionFunnel
                    data={[{ stage: 'Qualificação', stageCode: 'qualification', count: 0, value: 0, fill: 'var(--primary)' }]}
                />
                <SalesPerformance data={[]} />
            </>,
        );

        const statuses = screen.getAllByRole('status');
        expect(statuses[0]).toHaveTextContent('Sem dados para os filtros selecionados.');
        expect(statuses[1]).toHaveTextContent('Nenhuma receita por vendedor no período selecionado.');
    });
});

describe('DealActivityTimeline, useDialogBackgroundInert and Table keyboard region', () => {
    it('renders real deal activities sorted descending and an honest empty state when absent', () => {
        const emptyDeal = { id: 'deal-empty', title: 'Oportunidade vazia' } as Deal;
        const { rerender } = render(<DealActivityTimeline deal={emptyDeal} />);

        expect(screen.getByText('Nenhuma atividade registrada')).toBeInTheDocument();

        const populatedDeal = {
            id: 'deal-1',
            title: 'Oportunidade ativa',
            deal_activities: [
                { id: 'a1', title: 'Ligação inicial', status: 'completed', created_at: '2026-04-01T10:00:00Z' },
                { id: 'a2', title: 'Envio de proposta', status: 'pending', created_at: '2026-04-05T10:00:00Z' },
                { id: 'a3', title: 'Follow-up técnico', status: 'in_progress', created_at: '2026-04-03T10:00:00Z' },
                { id: 'a4', title: 'Reunião de fechamento', status: 'pending', created_at: '2026-04-06T10:00:00Z' },
            ],
        } as unknown as Deal;

        rerender(<DealActivityTimeline deal={populatedDeal} compact />);
        const headings = screen.getAllByRole('heading', { level: 4 }).map((el) => el.textContent);
        expect(headings).toEqual(['Reunião de fechamento', 'Envio de proposta', 'Follow-up técnico']);
        expect(screen.getByText('Exibindo 3 de 4 atividades registradas.')).toBeInTheDocument();
    });

    it('marks dashboard shell inert while a dialog is open and restores prior inert state on close', () => {
        function InertProbe({ open }: { open: boolean }) {
            useDialogBackgroundInert(open);
            return null;
        }

        const shell = document.createElement('div');
        shell.setAttribute('data-slot', 'crm-dashboard-shell');
        shell.inert = false;
        document.body.appendChild(shell);

        try {
            const { rerender, unmount } = render(<InertProbe open={false} />);
            expect(shell.inert).toBe(false);

            rerender(<InertProbe open={true} />);
            expect(shell.inert).toBe(true);

            rerender(<InertProbe open={false} />);
            expect(shell.inert).toBe(false);

            shell.inert = true;
            rerender(<InertProbe open={true} />);
            expect(shell.inert).toBe(true);

            unmount();
            expect(shell.inert).toBe(true);
        } finally {
            shell.remove();
        }
    });

    it('renders Table inside a keyboard-focusable horizontal scroll region', () => {
        render(
            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead>Empresa</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    <TableRow>
                        <TableCell>Empresa QA</TableCell>
                    </TableRow>
                </TableBody>
            </Table>,
        );

        const region = screen.getByRole('region', { name: 'Tabela com rolagem horizontal' });
        expect(region).toHaveAttribute('tabindex', '0');
        expect(screen.getByText('Empresa QA')).toBeInTheDocument();
    });
});
