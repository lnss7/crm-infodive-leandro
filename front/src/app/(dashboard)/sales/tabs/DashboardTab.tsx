'use client';

import React, { useMemo } from 'react';
import type { OrderRecord } from '@/hooks/useSalesOrders';
import { formatCurrency } from '@crm/back/contracts/format';
import { Clock, FileText, ShoppingBag, TrendingUp } from 'lucide-react';
import {
    Area,
    AreaChart,
    CartesianGrid,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import { AccessibleChart } from '@/components/charts/AccessibleChart';
import { toast } from 'sonner';
import { getSalesAlerts } from '@/api-clients/sales';
import { StatsGrid, type StatItem } from '@/components/layout/StatsGrid';
import { WorkspaceFrame, WorkspaceGrid, WorkspacePanel, WorkspacePanelHeader } from '@/components/layout/WorkspaceComposition';
import { SalesRiskAlertsPanel } from '@/components/sales/SalesRiskAlertsPanel';
import { SalesSecondaryCharts } from '@/components/sales/SalesSecondaryCharts';
import { SalesInsightsRow } from '@/components/sales/SalesInsightsRow';
import {
    computeSalesDashboardMetrics,
    type SalesRiskAlert,
} from './dashboard-metrics';

interface DashboardTabProps {
    orders: OrderRecord[];
    onNavigateToOrders: (filter?: string) => void;
}

export function DashboardTab({ orders, onNavigateToOrders }: DashboardTabProps) {
    const [alerts, setAlerts] = React.useState<SalesRiskAlert[]>([]);
    const [isLoadingAlerts, setIsLoadingAlerts] = React.useState(true);

    React.useEffect(() => {
        const fetchAlerts = async () => {
            try {
                setAlerts(await getSalesAlerts());
            } catch {
                toast.error('Não foi possível carregar os alertas.');
            } finally {
                setIsLoadingAlerts(false);
            }
        };
        fetchAlerts();
    }, []);

    const handleSelectAlert = (alert: SalesRiskAlert) => {
        onNavigateToOrders(alert.type === 'faturamento_atrasado' ? 'pedido_gerado' : 'active');
    };

    const metrics = useMemo(() => computeSalesDashboardMetrics(orders), [orders]);

    const stats: StatItem[] = [
        {
            label: 'Total em Vendas',
            value: formatCurrency(metrics.totalSalesValue),
            description: 'Valor bruto consolidado',
            icon: TrendingUp,
            tone: 'primary',
        },
        {
            label: 'Pedidos Ativos',
            value: metrics.activeOrdersCount.toString(),
            description: 'Ciclo em andamento',
            icon: ShoppingBag,
            tone: 'info',
            onClick: () => onNavigateToOrders('active'),
        },
        {
            label: 'Média de Faturamento',
            value: `${metrics.avgDays} dias`,
            description: 'Eficiência logística',
            icon: Clock,
            tone: 'success',
        },
        {
            label: 'NFs Pendentes',
            value: metrics.pendingInvoicesCount.toString(),
            description: 'Aguardando faturamento',
            icon: FileText,
            tone: 'warning',
            onClick: () => onNavigateToOrders('pedido_gerado'),
        },
    ];

    return (
        <WorkspaceFrame>
            <StatsGrid items={stats} />

            <WorkspaceGrid>
                {/* MAIN ANALYTICS: Cash Flow Projection */}
                <div data-workspace-span="main" className="min-w-0">
                    <WorkspacePanel>
                        <WorkspacePanelHeader
                            as="h3"
                            title="Projeção de fluxo de caixa"
                            description="Expectativa de recebimento acumulado para os próximos 90 dias"
                            action={
                                <div className="text-right">
                                    <p className="ds-type-metadata text-muted-foreground">Total projetado</p>
                                    <p className="ds-type-emphasis tabular-nums text-foreground">{formatCurrency(metrics.currentCumulative)}</p>
                                </div>
                            }
                        />
                        <div className="h-[var(--ds-workspace-chart-height)] min-w-0 w-full">
                            <AccessibleChart
                                label="Fluxo de caixa por semana"
                                entries={metrics.cashFlowData.map(
                                    (point) =>
                                        `${point.date}: recebimento ${formatCurrency(point.amount)}, acumulado ${formatCurrency(point.cumulative)}`,
                                )}
                            >
                                <ResponsiveContainer width="100%" height="100%">
                                    <AreaChart data={metrics.cashFlowData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                                        <defs>
                                            <linearGradient id="colorCumulative" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="5%" stopColor="var(--primary)" stopOpacity={0.3} />
                                                <stop offset="95%" stopColor="var(--primary)" stopOpacity={0} />
                                            </linearGradient>
                                        </defs>
                                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                                        <XAxis
                                            dataKey="date"
                                            axisLine={false}
                                            tickLine={false}
                                            tick={false}
                                        />
                                        <YAxis
                                            axisLine={false}
                                            tickLine={false}
                                            tick={false}
                                            tickFormatter={(val) => `R$ ${val / 1000}k`}
                                        />
                                        <Tooltip
                                            content={({ active, payload }) => {
                                                if (active && payload && payload.length) {
                                                    return (
                                                        <div className="glass-card p-4 border border-border/50 shadow-overlay-ui animate-in fade-in zoom-in-95 duration-200">
                                                            <p className="text-metadata-ui font-semibold ds-case-default tracking-normal text-muted-foreground mb-2">Semana de {payload[0].payload.date}</p>
                                                            <div className="space-y-1">
                                                                <div className="flex justify-between gap-8 items-center">
                                                                    <span className="text-metadata-ui font-bold text-muted-foreground">RECEBIMENTO:</span>
                                                                    <span className="text-metadata-ui font-semibold text-foreground">{formatCurrency(payload[0].payload.amount)}</span>
                                                                </div>
                                                                <div className="flex justify-between gap-8 items-center">
                                                                    <span className="text-metadata-ui font-bold text-primary">ACUMULADO:</span>
                                                                    <span className="text-body-ui font-semibold text-primary">{formatCurrency(payload[0].payload.cumulative)}</span>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    );
                                                }
                                                return null;
                                            }}
                                        />
                                        <Area
                                            type="monotone"
                                            dataKey="cumulative"
                                            stroke="var(--primary)"
                                            strokeWidth={3}
                                            fillOpacity={1}
                                            fill="url(#colorCumulative)"
                                            animationDuration={2000}
                                        />
                                    </AreaChart>
                                </ResponsiveContainer>
                            </AccessibleChart>
                        </div>
                    </WorkspacePanel>
                </div>

                {/* RISK ALERTS SECTION */}
                <SalesRiskAlertsPanel
                    alerts={alerts}
                    isLoadingAlerts={isLoadingAlerts}
                    onSelectAlert={handleSelectAlert}
                />
            </WorkspaceGrid>

            <SalesSecondaryCharts statusData={metrics.statusData} entityData={metrics.entityData} />

            <SalesInsightsRow
                heatmapWeeks={metrics.heatmapWeeks}
                completedOrdersCount={metrics.completedOrdersCount}
                totalOrdersCount={orders.length}
                overdueInstallments={metrics.overdueInstallments}
                pendingInvoicesCount={metrics.pendingInvoicesCount}
                onNavigateToOrders={onNavigateToOrders}
            />
        </WorkspaceFrame>
    );
}
