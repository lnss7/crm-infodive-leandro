import { reportingMonthKeys } from '../contracts/analytics';
import type { DashboardAmount, DashboardCurrency, DashboardStatusTotal, DashboardTask, DashboardWorkspace } from '../contracts/dashboard';
import type { OpportunityRecord } from '../contracts/opportunity';
import { roundCommissionRatio } from './commission';
import { OPPORTUNITY_STAGES, isOpenOpportunity, totalOpportunities } from './opportunity';
import { itemSubtotalCents, opportunityItemUnitPrice } from './opportunity-item';

export type DashboardDeal = Pick<OpportunityRecord, 'id' | 'title' | 'company' | 'value_cents' | 'currency' |
    'stage' | 'won_at' | 'lost_at' | 'expected_close_date' | 'loss_reason'> & { ownerId: string; owner: string };
export interface DashboardProduct {
    id: string;
    dealId: string;
    productId: string | null;
    name: string;
    quantity: number;
    unitPriceCents: number;
    pricingModel: string;
    currency: DashboardCurrency;
    exchangeRate: string | null;
}
export interface DashboardOperationsRow {
    id: string;
    date: string;
    status: string;
    currency: DashboardCurrency;
    value_cents: number;
    title?: string | null;
    company?: string | null;
}

const currencies = ['BRL', 'USD'] as const;

function countBy<T>(rows: readonly T[], key: (row: T) => string) {
    const groups = new Map<string, T[]>();
    for (const row of rows) {
        const id = key(row);
        const group = groups.get(id);
        if (group) group.push(row);
        else groups.set(id, [row]);
    }
    return [...groups];
}

function amounts(rows: readonly DashboardDeal[]): DashboardAmount[] {
    return currencies.flatMap((currency) => {
        const matching = rows.filter((row) => row.currency === currency);
        return matching.length ? [{ currency, total_cents: sum(matching) }] : [];
    });
}

function sum(rows: readonly { value_cents: number }[]) {
    return roundCommissionRatio(rows.reduce((total, row) => total + BigInt(row.value_cents), BigInt(0)), BigInt(1));
}

export function summarizeDashboardOperations(rows: readonly DashboardOperationsRow[]): DashboardStatusTotal[] {
    return countBy(rows, (row) => row.status).flatMap(([status, matching]) => currencies.flatMap((currency) => {
        const bucket = matching.filter((row) => row.currency === currency);
        return bucket.length ? [{ status, currency, count: bucket.length, total_cents: sum(bucket) }] : [];
    })).sort((first, second) => first.status.localeCompare(second.status));
}

function outcomes(rows: readonly DashboardDeal[]) {
    const winners = rows.filter((row) => row.stage === 'won');
    const won = winners.length;
    const lost = rows.filter((row) => row.stage === 'lost').length;
    return { won, lost, revenue: amounts(winners),
        winRateBps: won + lost ? roundCommissionRatio(BigInt(won) * BigInt(10_000), BigInt(won + lost)) : 0 };
}

function rankProducts(products: readonly DashboardProduct[], currency: DashboardCurrency) {
    const totals = countBy(products, (product) => product.productId ?? product.id).map(([id, items]) => ({
        id, name: items[0].name, currency,
        quantity: items.reduce((total, item) => total + item.quantity, 0),
        revenue_cents: roundCommissionRatio(items.reduce((total, item) => {
            const price = opportunityItemUnitPrice(item.unitPriceCents, currency, item.exchangeRate);
            return total + itemSubtotalCents({ quantity: item.quantity, unit_price_cents: price, pricing_model: item.pricingModel });
        }, BigInt(0)), BigInt(1)),
    }));
    return totals.sort((first, second) => second.revenue_cents - first.revenue_cents || first.id.localeCompare(second.id)).slice(0, 5);
}

export function summarizeDashboardCommercial(
    deals: readonly DashboardDeal[], products: readonly DashboardProduct[], tasks: DashboardTask[], now: Date,
): NonNullable<DashboardWorkspace['commercial']> {
    const open = deals.filter((row) => isOpenOpportunity(row.stage));
    // Some historical USD wins lack a rate. Leave that ranking unavailable
    // rather than mistaking the stored BRL unit price for USD.
    const incompleteProductCurrencies = currencies.filter((currency) => currency === 'USD' && products.some(
        (item) => item.currency === currency && item.unitPriceCents > 0 && !item.exchangeRate,
    ));
    return {
        count: deals.length, ...outcomes(deals), pipeline: amounts(open),
        funnel: OPPORTUNITY_STAGES.map(({ id: stage, label }) => {
            const rows = deals.filter((row) => row.stage === stage);
            return { stage, label, count: rows.length, amounts: amounts(rows) };
        }),
        forecast: reportingMonthKeys(3, 0, now).map((month) => ({
            month,
            amounts: totalOpportunities(open.filter((row) => row.expected_close_date?.startsWith(month)))
                .map(({ currency, weighted_cents }) => ({ currency, total_cents: weighted_cents })),
        })),
        sellers: countBy(deals, (row) => row.ownerId).map(([id, rows]) => ({
            id, name: rows[0].owner, ...outcomes(rows),
        })).sort((first, second) => second.won - first.won || first.name.localeCompare(second.name, 'pt-BR')),
        losses: countBy(deals.filter((row) => row.stage === 'lost'), (row) => row.loss_reason ?? '')
            .map(([reason, rows]) => ({ reason, count: rows.length }))
            .sort((first, second) => second.count - first.count || first.reason.localeCompare(second.reason)),
        products: currencies.flatMap((currency) => incompleteProductCurrencies.includes(currency)
            ? [] : rankProducts(products.filter((item) => item.currency === currency), currency)),
        incompleteProductCurrencies, tasks,
    };
}
