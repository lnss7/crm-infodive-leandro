import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, LineChart, Line, PieChart, Pie } from 'recharts';
import { AccessibleChart } from '@/components/charts/AccessibleChart';
import { Package } from 'lucide-react';
import { formatCurrency } from '@crm/back/contracts/format';
import { monthLabel, reportingMonthKeys, type ConversionFunnelData, type SalesPerformance as SalesPerformanceData } from '@crm/back/contracts/analytics';

function EmptyChartState({ message = 'Sem dados para os filtros selecionados.' }: { message?: string }) {
    return (
        <div role="status" className="ds-report-empty-plot flex min-w-0 items-center justify-center rounded-[var(--radius-control)] bg-surface-subtle px-3 py-3 text-center ds-type-body text-muted-foreground">
            {message}
        </div>
    );
}

export function ConversionFunnel({ data, onBarClick }: { data: ConversionFunnelData[], onBarClick?: (stage: string) => void }) {

    return (
        <div className={data.some(point => point.count !== 0) ? "h-[var(--ds-report-chart-height)] w-full" : "min-w-0 w-full"}>
            {data.every((point) => point.count === 0) ? <EmptyChartState /> : (
            <AccessibleChart label="Distribuição atual por etapa comercial" entries={data.map((point) => `${point.stage}: ${point.count} oportunidades`)} onSelect={onBarClick ? (index) => onBarClick(data[index].stageCode || data[index].stage) : undefined}>
<ResponsiveContainer width="100%" height="100%">
                <BarChart 
                    data={data} 
                    layout="vertical" 
                    margin={{ top: 5, right: 30, left: 20, bottom: 5 }}
                >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis type="number" tick={false} />
                    <YAxis dataKey="stage" type="category" tick={false} width={12} />
                    <Tooltip
                        contentStyle={{ backgroundColor: 'var(--popover)', border: '1px solid var(--border)' }}
                        itemStyle={{ color: 'var(--foreground)' }}
                        cursor={{ fill: 'var(--muted)', opacity: 0.1 }}
                    />
                    <Bar 
                        dataKey="count" 
                        fill="var(--primary)" 
                        radius={[0, 4, 4, 0]} 
                        className="cursor-pointer"
                        onClick={(entry) => {
                            const payload = (entry as { payload?: ConversionFunnelData } | undefined)?.payload;
                            if (onBarClick && payload) {
                                onBarClick(payload.stageCode || payload.stage);
                            }
                        }}
                    >
                        {data.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={`var(--chart-${(index % 5) + 1})`} />
                        ))}
                    </Bar>
                </BarChart>
            </ResponsiveContainer>
</AccessibleChart>
            )}
        </div>
    );
}

export function SalesPerformance({ data, onBarClick }: { data: SalesPerformanceData[], onBarClick?: (seller: string) => void }) {
    return (
        <div className={data.some(point => Number(point.totalRevenue) !== 0) ? "h-[var(--ds-report-chart-height)] w-full" : "min-w-0 w-full"}>
            {data.length === 0 ? <EmptyChartState message="Nenhuma receita por vendedor no período selecionado." /> : (
            <AccessibleChart label="Receita por vendedor" entries={data.map((point) => `${point.seller}: ${formatCurrency(point.totalRevenue)}`)} onSelect={onBarClick ? (index) => onBarClick(data[index].sellerId) : undefined}>
{data.every(point => Number(point.totalRevenue) === 0) ? <EmptyChartState message="Nenhuma receita por vendedor no período selecionado." /> : <ResponsiveContainer width="100%" height="100%">
                <BarChart 
                    data={data} 
                    margin={{ top: 5, right: 30, left: 20, bottom: 5 }}
                >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                    <XAxis dataKey="seller" tick={false} />
                    <YAxis tick={false} />
                    <Tooltip
                        contentStyle={{ backgroundColor: 'var(--popover)', border: '1px solid var(--border)' }}
                        itemStyle={{ color: 'var(--foreground)' }}
                        cursor={{ fill: 'var(--muted)', opacity: 0.1 }}
                    />
                    <Bar 
                        dataKey="totalRevenue" 
                        fill="var(--success)" 
                        radius={[4, 4, 0, 0]} 
                        name="Receita" 
                        className="cursor-pointer"
                        onClick={(entry) => {
                            const payload = (entry as { payload?: SalesPerformanceData } | undefined)?.payload;
                            if (onBarClick && payload?.sellerId) {
                                onBarClick(payload.sellerId);
                            }
                        }}
                    />
                </BarChart>
            </ResponsiveContainer>}
</AccessibleChart>
            )}
        </div>
    );
}

export function RevenueForecast({ forecast }: { forecast: number[] }) {
    const keys=forecast.length?reportingMonthKeys(forecast.length):[];
    const data=forecast.map((value,i)=>({month:monthLabel(keys[i]),value}));

    return (
        <div className={data.some(point => point.value !== 0) ? "h-[var(--ds-report-chart-height)] w-full" : "min-w-0 w-full"}>
            {data.every((point) => point.value === 0) ? <EmptyChartState message="Nenhum valor ponderado para as datas e filtros selecionados." /> : (
            <AccessibleChart label="Previsão ponderada por mês de fechamento" entries={data.map((point) => `${point.month}: ${formatCurrency(point.value)}`)}>
<ResponsiveContainer width="100%" height="100%">
                <LineChart data={data} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                    <XAxis dataKey="month" tick={false} />
                    <YAxis tick={false} />
                    <Tooltip
                        contentStyle={{ backgroundColor: 'var(--popover)', border: '1px solid var(--border)' }}
                        itemStyle={{ color: 'var(--foreground)' }}
                    />
                    <Line type="monotone" dataKey="value" stroke="var(--primary)" strokeWidth={3} dot={{ r: 4, fill: 'var(--primary)' }} name="Previsão" />
                </LineChart>
            </ResponsiveContainer>
</AccessibleChart>
            )}
        </div>
    );
}

export function LossReasonChart({ data, onPieClick }: { data: Array<{ name: string; value: number }>, onPieClick?: (reason: string) => void }) {
    return (
        <div className={data.length > 0 ? "h-[var(--ds-report-chart-height)] w-full" : "min-w-0 w-full"}>
            {data.length === 0 ? <EmptyChartState message="Não há motivos de perda nos filtros selecionados." /> : (
            <AccessibleChart label="Motivos de perda" entries={data.map((point) => `${point.name}: ${point.value} ocorrências`)} onSelect={onPieClick ? (index) => onPieClick(data[index].name) : undefined}>
<ResponsiveContainer width="100%" height="100%">
                <PieChart>
                    <Pie
                        data={data}
                        cx="50%"
                        cy="50%"
                        innerRadius={60}
                        outerRadius={80}
                        fill="var(--primary)"
                        paddingAngle={5}
                        dataKey="value"
                        className="cursor-pointer"
                        onClick={(entry) => {
                            if (onPieClick && entry && entry.name) {
                                onPieClick(entry.name);
                            }
                        }}
                    >
                        {data.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={`var(--chart-${(index % 5) + 1})`} />
                        ))}
                    </Pie>
                    <Tooltip
                        contentStyle={{ backgroundColor: 'var(--popover)', border: '1px solid var(--border)' }}
                        itemStyle={{ color: 'var(--foreground)' }}
                    />
                </PieChart>
            </ResponsiveContainer>
</AccessibleChart>
            )}
        </div>
    );
}

interface ProductAnalysisProps {
    data: Array<{
        productName: string;
        quantitySold: number;
        revenue: number;
        avgPrice: number;
    }>;
}

export const ProductAnalysis = ({ data }: ProductAnalysisProps) => {

    const topProduct = data[0];

    return (
        <div className="min-w-0">
            <div className="mb-3 space-y-1">
                <h3 className="ds-type-section-title text-foreground">Produtos em oportunidades ganhas</h3>
                <p className="ds-type-body text-muted-foreground">Classificação pelo valor dos itens</p>
            </div>

            {data.length === 0 ? <EmptyChartState message="Não há produtos ganhos para os filtros selecionados." /> : <>

            {/* Top Product */}
            {topProduct && (
                <div className="mb-6 p-4 bg-primary/5 rounded-[var(--radius-control)] border border-primary/20">
                    <div className="flex items-center gap-3">
                        <div className="h-12 w-12 rounded-full bg-primary flex items-center justify-center">
                            <Package className="h-6 w-6 text-primary-foreground" />
                        </div>
                        <div className="flex-1">
                            <p className="ds-type-label text-muted-foreground ds-case-default">Mais Vendido</p>
                            <p className="ds-type-section-title text-foreground">{topProduct.productName}</p>
                        </div>
                        <div className="text-right">
                            <p className="ds-type-metric text-primary">{formatCurrency(topProduct.revenue, { compact: true })}</p>
                            <p className="ds-type-label text-muted-foreground">{topProduct.quantitySold} unidades</p>
                        </div>
                    </div>
                </div>
            )}

            {/* Chart */}
            <div className="h-[250px] w-full">
                <AccessibleChart label="Valor de itens ganhos por produto" entries={data.map((point) => `${point.productName}: ${formatCurrency(point.revenue)}, ${point.quantitySold} unidades`)}>
<ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data} layout="vertical">
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                        <XAxis type="number" tick={false} />
                        <YAxis dataKey="productName" type="category" width={150} tick={false} />
                        <Tooltip
                            contentStyle={{ backgroundColor: 'var(--popover)', border: '1px solid var(--border)' }}
                            itemStyle={{ color: 'var(--foreground)' }}
                            cursor={{ fill: 'var(--muted)', opacity: 0.1 }}
                        />
                        <Bar dataKey="revenue" fill="var(--primary)" radius={[0, 8, 8, 0]} />
                    </BarChart>
                </ResponsiveContainer>
</AccessibleChart>
            </div>

            {/* Product List */}
            <div className="mt-6 space-y-3">
                {data.map((product, index) => (
                    <div key={product.productName} className="flex items-center justify-between p-3 bg-muted/30 rounded-[var(--radius-control)] hover:bg-muted/50 transition-colors">
                        <div className="flex items-center gap-3">
                            <span className="w-6 h-6 rounded-full bg-primary text-primary-foreground flex items-center justify-center ds-type-label">
                                {index + 1}
                            </span>
                            <div>
                                <p className="text-foreground ds-type-emphasis">{product.productName}</p>
                                <p className="ds-type-label text-muted-foreground">{product.quantitySold} unidades vendidas</p>
                            </div>
                        </div>
                        <div className="text-right">
                            <p className="font-bold text-primary">{formatCurrency(product.revenue, { compact: true })}</p>
                            <p className="ds-type-label text-muted-foreground">{formatCurrency(product.avgPrice)}/un</p>
                        </div>
                    </div>
                ))}
            </div>
            </>}
        </div>
    );
};

