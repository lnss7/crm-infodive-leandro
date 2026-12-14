import { addDays, addWeeks, format, isAfter, isSameWeek, startOfDay, startOfWeek } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { isSaleActive } from '@crm/back/contracts/sale-cancellation';
import type { OrderRecord } from '@/hooks/useSalesOrders';
export type { SalesAlert as SalesRiskAlert } from '@crm/back/contracts/sales-alerts';

export const STATUS_COLORS: Record<string, string> = {
    pedido_gerado: 'var(--primary)',
    nf_emitida: 'var(--stage-proposal)',
    entregue: 'var(--stage-negotiation)',
    cliente_pagou: 'var(--success)',
    distribuidor_pagou: 'var(--info)',
    comissao_paga: 'var(--stage-won)',
};

export const STATUS_LABELS: Record<string, string> = {
    pedido_gerado: 'Pedido Gerado',
    nf_emitida: 'NF Emitida',
    entregue: 'Entregue',
    cliente_pagou: 'Cliente Pagou',
    distribuidor_pagou: 'Distr. Pagou',
    comissao_paga: 'Comissão Paga',
};

export interface StatusDataPoint {
    name: string;
    value: number;
    color: string;
}

export interface EntityDataPoint {
    name: string;
    value: number;
}

export interface CashFlowPoint {
    date: string;
    rawDate: Date;
    amount: number;
    cumulative: number;
}

export interface HeatmapWeek {
    label: string;
    dateRange: string;
    amount: number;
    intensity: number;
}

export interface SalesDashboardMetrics {
    totalSalesValue: number;
    activeOrdersCount: number;
    completedOrdersCount: number;
    avgDays: string;
    pendingInvoicesCount: number;
    overdueInstallments: number;
    statusData: StatusDataPoint[];
    entityData: EntityDataPoint[];
    cashFlowData: CashFlowPoint[];
    currentCumulative: number;
    heatmapWeeks: HeatmapWeek[];
}

export function computeSalesDashboardMetrics(
    records: OrderRecord[],
    referenceDate: Date = new Date(),
): SalesDashboardMetrics {
    const orders = records.filter(isSaleActive);
    const totalSalesValue = orders.reduce((sum, o) => sum + o.total_cents, 0) / 100;
    const activeOrdersCount = orders.filter((o) => o.status !== 'comissao_paga').length;
    const completedOrdersCount = orders.filter((o) => o.status === 'comissao_paga').length;

    const ordersWithNF = orders.filter((o) => o.status !== 'pedido_gerado' && o.created_at);
    const nowMs = referenceDate.getTime();
    const avgDays =
        ordersWithNF.length > 0
            ? (
                  ordersWithNF.reduce((sum, o) => {
                      const start = new Date(o.created_at).getTime();
                      const end = o.updated_at ? new Date(o.updated_at).getTime() : nowMs;
                      return sum + (end - start);
                  }, 0) /
                  ordersWithNF.length /
                  (1000 * 60 * 60 * 24)
              ).toFixed(1).replace('.', ',')
            : '---';

    const pendingInvoicesCount = orders.filter((o) => o.status === 'pedido_gerado').length;

    const allInstallments = orders.flatMap((o) => o.installments || []);
    const today = startOfDay(referenceDate);

    const overdueInstallments = allInstallments.filter((i) => {
        if (i.status === 'paid') return false;
        return new Date(i.due_date) < today;
    }).length;

    const statusCounts = orders.reduce<Record<string, number>>((acc, o) => {
        acc[o.status] = (acc[o.status] || 0) + 1;
        return acc;
    }, {});

    const statusData: StatusDataPoint[] = Object.entries(statusCounts)
        .map(([status, count]) => ({
            name: STATUS_LABELS[status] || status,
            value: count,
            color: STATUS_COLORS[status] || 'var(--muted-foreground)',
        }))
        .sort((a, b) => b.value - a.value);

    const entityVolumes = orders.reduce<Record<string, number>>((acc, o) => {
        const entity = o.billing_entity === 'infodive' ? 'Infodive' : 'Distribuidor';
        acc[entity] = (acc[entity] || 0) + o.total_cents / 100;
        return acc;
    }, {});

    const entityData: EntityDataPoint[] = Object.entries(entityVolumes).map(([name, value]) => ({
        name,
        value,
    }));

    const upcomingInstallments = allInstallments
        .filter((i) => i.status !== 'paid')
        .map((i) => ({ ...i, date: new Date(i.due_date) }))
        .filter((i) => isAfter(i.date, today) || i.date.getTime() === today.getTime())
        .sort((a, b) => a.date.getTime() - b.date.getTime());

    const cashFlowData: CashFlowPoint[] = [];
    let currentCumulative = 0;

    for (let i = 0; i < 13; i++) {
        const weekDate = addWeeks(today, i);
        const weekLabel = i === 0 ? 'Hoje' : format(weekDate, 'dd/MM', { locale: ptBR });

        const installsThisWeek = upcomingInstallments.filter(
            (inst) =>
                isAfter(inst.date, addWeeks(today, i - 1)) &&
                (isAfter(addWeeks(today, i), inst.date) || isSameWeek(addWeeks(today, i), inst.date)),
        );

        const weekAmount = installsThisWeek.reduce((s, inst) => s + inst.balance_cents, 0) / 100;
        currentCumulative += weekAmount;

        cashFlowData.push({
            date: weekLabel,
            rawDate: weekDate,
            amount: weekAmount,
            cumulative: currentCumulative,
        });
    }

    const heatmapWeeks: HeatmapWeek[] = Array.from({ length: 8 }).map((_, i) => {
        const date = addWeeks(today, i);
        const start = startOfWeek(date);
        const amount = allInstallments
            .filter((inst) => inst.status !== 'paid' && isSameWeek(new Date(inst.due_date), date))
            .reduce((s, inst) => s + inst.balance_cents, 0) / 100;

        return {
            label: `Semana ${i + 1}`,
            dateRange: `${format(start, 'dd/MM')} - ${format(addDays(start, 6), 'dd/MM')}`,
            amount,
            intensity: Math.min(amount / 50000, 1),
        };
    });

    return {
        totalSalesValue,
        activeOrdersCount,
        completedOrdersCount,
        avgDays,
        pendingInvoicesCount,
        overdueInstallments,
        statusData,
        entityData,
        cashFlowData,
        currentCumulative,
        heatmapWeeks,
    };
}
