import { z } from 'zod';
import { opportunityPeriodSchema, type OpportunityRecord } from './opportunity';

export const dashboardPeriodSchema = opportunityPeriodSchema.pick({ quarters: true });
export const dashboardArgsSchema = z.tuple([dashboardPeriodSchema]);
export const DASHBOARD_CSV_FILENAME = 'painel.csv';
export type DashboardPeriod = z.infer<typeof dashboardPeriodSchema>;
export type DashboardCurrency = OpportunityRecord['currency'];

export interface DashboardAmount {
    currency: DashboardCurrency;
    total_cents: number;
}

export interface DashboardStatusTotal extends DashboardAmount {
    status: string;
    count: number;
}

export interface DashboardTask {
    id: string;
    title: string;
    dueDate: string | null;
    owner: string;
}

export interface DashboardWorkspace {
    quarters: string[];
    operations: { orders: DashboardStatusTotal[]; installments: DashboardStatusTotal[] };
    commercial: {
        count: number;
        won: number;
        lost: number;
        winRateBps: number;
        revenue: DashboardAmount[];
        pipeline: DashboardAmount[];
        funnel: { stage: string; label: string; count: number; amounts: DashboardAmount[] }[];
        forecast: { month: string; amounts: DashboardAmount[] }[];
        sellers: { id: string; name: string; won: number; lost: number; winRateBps: number; revenue: DashboardAmount[] }[];
        losses: { reason: string; count: number }[];
        products: { id: string; name: string; quantity: number; revenue_cents: number; currency: DashboardCurrency }[];
        incompleteProductCurrencies: DashboardCurrency[];
        tasks: DashboardTask[];
    } | null;
}

/** Resultado da pesquisa rápida da barra de comandos (valores em centavos). */
export interface GlobalSearchResult {
    deals: Array<{ id: string; title: string; company: string; stage: string; stage_label: string; value_cents: number }>;
    customers: Array<{ id: string; name: string; segment: string | null; status: string | null }>;
}
