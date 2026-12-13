'use client';

import {
    Bar,
    BarChart,
    CartesianGrid,
    Cell,
    Pie,
    PieChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import { AccessibleChart } from '@/components/charts/AccessibleChart';
import { WorkspaceGrid, WorkspacePanel, WorkspacePanelHeader } from '@/components/layout/WorkspaceComposition';
import { formatCurrency } from '@crm/back/contracts/format';
import type { EntityDataPoint, StatusDataPoint } from '@/app/(dashboard)/sales/tabs/dashboard-metrics';

interface SalesSecondaryChartsProps {
    statusData: StatusDataPoint[];
    entityData: EntityDataPoint[];
}

export function SalesSecondaryCharts({ statusData, entityData }: SalesSecondaryChartsProps) {
    return (
        <WorkspaceGrid>
            {/* Status Distribution (Pie) */}
            <WorkspacePanel span="aside">
                <WorkspacePanelHeader as="h3" title="Distribuição por status" />
                <div className="h-[var(--ds-workspace-chart-height)] min-w-0 w-full">
                    <AccessibleChart
                        label="Pedidos por situação"
                        entries={statusData.map((point) => `${point.name}: ${point.value} pedidos`)}
                    >
                        <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                                <Pie
                                    data={statusData}
                                    cx="50%"
                                    cy="50%"
                                    innerRadius={55}
                                    outerRadius={75}
                                    paddingAngle={5}
                                    dataKey="value"
                                    animationBegin={0}
                                    animationDuration={1500}
                                >
                                    {statusData.map((entry, index) => (
                                        <Cell key={`cell-${index}`} fill={entry.color} />
                                    ))}
                                </Pie>
                                <Tooltip
                                    content={({ active, payload }) => {
                                        if (active && payload && payload.length) {
                                            return (
                                                <div className="glass-card p-3 border border-border/50 text-metadata-ui shadow-overlay-ui">
                                                    <p className="font-bold text-foreground">{payload[0].name}</p>
                                                    <p className="text-primary mt-1 font-semibold">{payload[0].value} Pedido(s)</p>
                                                </div>
                                            );
                                        }
                                        return null;
                                    }}
                                />
                            </PieChart>
                        </ResponsiveContainer>
                    </AccessibleChart>
                </div>
            </WorkspacePanel>

            {/* Sales Volume by Entity (Bar) */}
            <WorkspacePanel span="main">
                <WorkspacePanelHeader as="h3" title="Volume por faturamento" />
                <div className="h-[var(--ds-workspace-chart-height)] min-w-0 w-full">
                    <AccessibleChart
                        label="Volume de vendas por faturamento"
                        entries={entityData.map((point) => `${point.name}: ${formatCurrency(point.value)}`)}
                    >
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={entityData} layout="vertical" margin={{ left: 40, right: 40 }}>
                                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--border)" />
                                <XAxis type="number" hide />
                                <YAxis
                                    dataKey="name"
                                    type="category"
                                    axisLine={false}
                                    tickLine={false}
                                    tick={false}
                                />
                                <Tooltip
                                    cursor={{ fill: 'var(--muted)', fillOpacity: 0.2 }}
                                    content={({ active, payload }) => {
                                        if (active && payload && payload.length) {
                                            return (
                                                <div className="glass-card p-3 border border-border/50 text-metadata-ui shadow-overlay-ui">
                                                    <p className="font-bold text-foreground">{payload[0].payload.name}</p>
                                                    <p className="text-foreground mt-1 font-semibold">{formatCurrency(Number(payload[0].value) || 0)}</p>
                                                </div>
                                            );
                                        }
                                        return null;
                                    }}
                                />
                                <Bar
                                    dataKey="value"
                                    radius={[0, 4, 4, 0]}
                                    animationDuration={1500}
                                    barSize={30}
                                >
                                    {entityData.map((entry, index) => (
                                        <Cell
                                            key={`cell-${index}`}
                                            fill={entry.name === 'Infodive' ? 'var(--primary)' : 'var(--success)'}
                                        />
                                    ))}
                                </Bar>
                            </BarChart>
                        </ResponsiveContainer>
                    </AccessibleChart>
                </div>
            </WorkspacePanel>
        </WorkspaceGrid>
    );
}
