import { and, asc, desc, eq, ilike, isNull, or } from 'drizzle-orm';
import type { Actor, ActorTransaction } from '../db/actor';
import { accounts, opportunities, opportunityItems, salesOrderInstallments, salesOrders } from '../db/schema';
import { countedOpportunityItems } from '../domain/opportunity-item';
import { listActivities } from './activity-repository';
import { numericToCents } from './money';
import { listOpportunities } from './opportunities-repository';

export async function readDashboardCommercial(tx: ActorTransaction, actor: Actor, ownerId?: string) {
    const org = actor.organizationId;
    const deals = await listOpportunities(tx, { ownerId, activeOnly: true });
    const products = await tx.select({
        id: opportunityItems.id, parentId: opportunityItems.parent_id, isOptional: opportunityItems.is_optional,
        purchased: opportunityItems.purchased, dealId: opportunityItems.deal_id, productId: opportunityItems.product_id,
        name: opportunityItems.name, quantity: opportunityItems.quantity, price: opportunityItems.unit_price, pricingModel: opportunityItems.pricing_model,
        currency: opportunities.currency, exchangeRate: opportunityItems.exchange_rate,
    }).from(opportunityItems).innerJoin(opportunities, and(eq(opportunityItems.deal_id, opportunities.id),
        eq(opportunities.organization_id, org), eq(opportunities.stage, 'won'), isNull(opportunities.cancelled_at)))
        .where(and(eq(opportunityItems.organization_id, org),
            ownerId ? eq(opportunities.owner_id, ownerId) : undefined))
        .orderBy(opportunityItems.position);
    const tasks = await listActivities(tx, { upcoming: true, ownerId });
    return {
        deals: deals.map((deal) => ({
            id: deal.id, title: deal.title, company: deal.company, ownerId: deal.owner_id, owner: deal.owner_name ?? '',
            stage: deal.stage, currency: deal.currency, value_cents: numericToCents(deal.value), loss_reason: deal.loss_reason,
            won_at: deal.won_at?.toISOString() ?? null, lost_at: deal.lost_at?.toISOString() ?? null,
            expected_close_date: deal.expected_close_date,
        })),
        // The Dashboard shows what was sold: the counted Items of each won Opportunity.
        products: countedOpportunityItems(products.map(row => ({ ...row, parent_id: row.parentId, is_optional: row.isOptional })))
            .map(row => ({ id: row.id, dealId: row.dealId, productId: row.productId, name: row.name, quantity: row.quantity,
                pricingModel: row.pricingModel, currency: row.currency, exchangeRate: row.exchangeRate,
                unitPriceCents: numericToCents(row.price) })),
        tasks: tasks.map(({ activity, ownerName }) => ({
            id: activity.id, title: activity.title, dueDate: activity.due_date, owner: ownerName,
        })),
    };
}

export async function readDashboardOperations(tx: ActorTransaction, actor: Actor, ownerId?: string) {
    const org = actor.organizationId;
    const visibleDeal = and(eq(opportunities.id, salesOrders.deal_id), eq(opportunities.organization_id, org));
    const ownerFilter = ownerId ? eq(opportunities.owner_id, ownerId) : undefined;
    const orders = await tx.select({ id: salesOrders.id, status: salesOrders.status, date: salesOrders.created_at, amount: salesOrders.total,
        title: opportunities.title, company: opportunities.company })
        .from(salesOrders).leftJoin(opportunities, visibleDeal)
        .where(and(eq(salesOrders.organization_id, org), isNull(salesOrders.cancelled_at), ownerFilter)).orderBy(salesOrders.id);
    const installments = await tx.select({ id: salesOrderInstallments.id, orderId: salesOrderInstallments.sales_order_id,
        status: salesOrderInstallments.status, date: salesOrderInstallments.due_date, amount: salesOrderInstallments.amount,
        title: opportunities.title, company: opportunities.company })
        .from(salesOrderInstallments).innerJoin(salesOrders, and(eq(salesOrders.id, salesOrderInstallments.sales_order_id),
            eq(salesOrders.organization_id, org)))
        .leftJoin(opportunities, visibleDeal)
        .where(and(eq(salesOrderInstallments.organization_id, org), isNull(salesOrders.cancelled_at), ownerFilter)).orderBy(salesOrderInstallments.id);
    // These two tables store amounts in BRL by contract.
    return {
        orders: orders.map(({ date, amount, ...row }) => ({ ...row, date: date.toISOString(),
            currency: 'BRL' as const, value_cents: numericToCents(amount) })),
        installments: installments.map(({ amount, ...row }) => ({ ...row,
            currency: 'BRL' as const, value_cents: numericToCents(amount) })),
    };
}

/** Escapa curingas do LIKE para o termo digitado virar texto literal. */
function likePattern(term: string): string {
    return `%${term.replace(/[\\%_]/g, '\\$&')}%`;
}

export async function searchOpportunitiesForGlobalSearch(
    tx: ActorTransaction,
    actor: Actor,
    filter: { term: string; ownerId?: string },
) {
    const pattern = likePattern(filter.term);
    const rows = await tx.select({
        id: opportunities.id, title: opportunities.title, company: opportunities.company,
        stage: opportunities.stage, value: opportunities.value,
    }).from(opportunities)
        .where(and(eq(opportunities.organization_id, actor.organizationId),
            or(ilike(opportunities.title, pattern), ilike(opportunities.company, pattern)),
            filter.ownerId ? eq(opportunities.owner_id, filter.ownerId) : undefined))
        .orderBy(desc(opportunities.created_at), desc(opportunities.id))
        .limit(5);
    return rows.map(({ value, ...row }) => ({ ...row, value_cents: numericToCents(value) }));
}

export async function searchAccountsForGlobalSearch(tx: ActorTransaction, actor: Actor, term: string) {
    return tx.select({ id: accounts.id, name: accounts.name, segment: accounts.segment, status: accounts.status })
        .from(accounts)
        .where(and(eq(accounts.organization_id, actor.organizationId), ilike(accounts.name, likePattern(term))))
        .orderBy(asc(accounts.name), asc(accounts.id))
        .limit(5);
}
