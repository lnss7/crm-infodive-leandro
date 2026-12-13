'use client';

import { ArrowUpRight } from 'lucide-react';
import { formatCurrency } from '@crm/back/contracts/format';
import { WorkspaceGrid, WorkspacePanel, WorkspacePanelHeader } from '@/components/layout/WorkspaceComposition';
import type { HeatmapWeek } from '@/app/(dashboard)/sales/tabs/dashboard-metrics';

interface SalesInsightsRowProps {
    heatmapWeeks: HeatmapWeek[];
    completedOrdersCount: number;
    totalOrdersCount: number;
    overdueInstallments: number;
    pendingInvoicesCount: number;
    onNavigateToOrders: (filter?: string) => void;
}

export function SalesInsightsRow({
    heatmapWeeks,
    completedOrdersCount,
    totalOrdersCount,
    overdueInstallments,
    pendingInvoicesCount,
    onNavigateToOrders,
}: SalesInsightsRowProps) {
    return (
        <WorkspaceGrid>
            {/* Receivables Heatmap Area */}
            <WorkspacePanel span="half">
                <WorkspacePanelHeader as="h3" title="Recebíveis · próximas 8 semanas" />
                <div className="grid grid-cols-4 gap-2 h-full">
                    {heatmapWeeks.map((week, idx) => {
                        const tintPercent = Math.round((0.05 + week.intensity * 0.2) * 100);
                        return (
                            <div
                                key={idx}
                                className="group relative rounded-[var(--radius-panel)] border border-border/50 p-3 flex flex-col justify-between transition-all hover:scale-[1.02] hover:shadow-overlay-ui"
                                style={{
                                    background: `color-mix(in oklch, var(--warning) ${tintPercent}%, transparent)`,
                                    borderColor: week.intensity > 0.5 ? 'color-mix(in oklch, var(--warning) 40%, transparent)' : 'var(--border)',
                                }}
                            >
                                <div className="text-metadata-ui font-semibold ds-case-default tracking-normal text-foreground">{week.label}</div>
                                <div className="text-metadata-ui font-semibold text-foreground bg-card inline-block rounded px-1 mt-1">{formatCurrency(week.amount)}</div>

                                <div className="absolute inset-0 opacity-0 group-hover:opacity-100 bg-background flex items-center justify-center p-2 rounded-[var(--radius-panel)] transition-opacity pointer-events-none border border-warning/30">
                                    <span className="text-metadata-ui font-semibold text-foreground leading-tight text-center">
                                        {week.dateRange}
                                    </span>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </WorkspacePanel>

            {/* Health Indicator */}
            <WorkspacePanel span="quarter">
                <WorkspacePanelHeader as="h3" title="Saúde do pipeline" />
                <div className="space-y-3">
                    <div className="flex justify-between items-center">
                        <span className="text-metadata-ui text-muted-foreground">Ciclo Completo</span>
                        <span className="text-body-ui font-bold text-foreground">{completedOrdersCount} / {totalOrdersCount}</span>
                    </div>
                    <div className="w-full bg-muted rounded-full h-2 overflow-hidden">
                        <div
                            className="ds-gradient-context from-primary to-success-subtle h-full rounded-full transition-all duration-700"
                            style={{ width: totalOrdersCount > 0 ? `${(completedOrdersCount / totalOrdersCount) * 100}%` : '0%' }}
                        />
                    </div>
                    <div className="flex justify-between items-center pt-1">
                        <span className="text-metadata-ui text-muted-foreground font-bold">VENCIDAS:</span>
                        <span className="text-metadata-ui font-semibold text-foreground">{overdueInstallments}</span>
                    </div>
                </div>
            </WorkspacePanel>

            {/* Quick Actions */}
            <WorkspacePanel span="quarter">
                <WorkspacePanelHeader as="h3" title="Ações rápidas" />
                <div className="space-y-2">
                    {pendingInvoicesCount > 0 && (
                        <button
                            type="button"
                            onClick={() => onNavigateToOrders('pedido_gerado')}
                            className="w-full flex items-center justify-between px-3 py-2 rounded-[var(--radius-panel)] bg-warning-subtle border border-border hover:bg-muted transition-all text-left"
                        >
                            <span className="text-metadata-ui font-bold text-foreground">{pendingInvoicesCount} NF PEN.</span>
                            <ArrowUpRight className="w-3 h-3 text-warning-readable" />
                        </button>
                    )}
                    {overdueInstallments > 0 && (
                        <button
                            type="button"
                            onClick={() => onNavigateToOrders()}
                            className="w-full flex items-center justify-between px-3 py-2 rounded-[var(--radius-panel)] bg-destructive-subtle border border-border hover:bg-muted transition-all text-left"
                        >
                            <span className="text-metadata-ui font-bold text-foreground">{overdueInstallments} VENCIDOS</span>
                            <ArrowUpRight className="w-3 h-3 text-destructive-readable" />
                        </button>
                    )}
                </div>
            </WorkspacePanel>
        </WorkspaceGrid>
    );
}
