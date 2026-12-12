import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { ActorTransaction } from '../db/actor';
import { accounts, commissionPayments, opportunities, profiles, salesOrders } from '../db/schema';
import { appendAuditEvent } from './audit-events-repository';
import { centsToNumeric, numericToCents } from './money';

const org = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;

/** Frozen amount in cents by Order id, limited by RLS to the payments the actor may see. */
export async function listCommissionPayments(tx: ActorTransaction, orderIds: string[]): Promise<Map<string, number>> {
    if (!orderIds.length) return new Map();
    const rows = await tx.select({ orderId: commissionPayments.sales_order_id, amount: commissionPayments.amount })
        .from(commissionPayments)
        .where(and(eq(commissionPayments.organization_id, org), inArray(commissionPayments.sales_order_id, orderIds)));
    return new Map(rows.map((row) => [row.orderId, numericToCents(row.amount)]));
}

/** Left joins keep a payment visible to its Seller even after the Opportunity moved to someone else. */
export async function listStatementPayments(tx: ActorTransaction, filter: { sellerId?: string }) {
    const rows = await tx.select({
        orderId: commissionPayments.sales_order_id, amount: commissionPayments.amount, paidAt: commissionPayments.paid_at,
        sellerName: profiles.name, title: opportunities.title, company: opportunities.company, accountName: accounts.name,
        orderTotal: salesOrders.total,
    }).from(commissionPayments)
        .leftJoin(profiles, and(eq(profiles.id, commissionPayments.seller_id), eq(profiles.organization_id, org)))
        .leftJoin(salesOrders, and(eq(salesOrders.id, commissionPayments.sales_order_id), eq(salesOrders.organization_id, org)))
        .leftJoin(opportunities, and(eq(opportunities.id, salesOrders.deal_id), eq(opportunities.organization_id, org)))
        .leftJoin(accounts, and(eq(accounts.id, opportunities.account_id), eq(accounts.organization_id, org)))
        .where(and(eq(commissionPayments.organization_id, org),
            filter.sellerId ? eq(commissionPayments.seller_id, filter.sellerId) : undefined))
        .orderBy(desc(commissionPayments.paid_at), asc(commissionPayments.id));
    return rows.map((row) => ({
        orderId: row.orderId, sellerName: row.sellerName, title: row.title,
        customerName: row.accountName ?? row.company, paidAt: row.paidAt,
        orderTotalCents: row.orderTotal === null ? null : numericToCents(row.orderTotal),
        amountCents: numericToCents(row.amount),
    }));
}

export async function insertCommissionPayment(
    tx: ActorTransaction,
    payment: { orderId: string; sellerId: string; amountCents: number; campaignBonusIds?: string[] },
): Promise<void> {
    // Explicit columns preserve the application's column grants.
    const { rows: [row] } = await tx.execute<{ id: string }>(sql`INSERT INTO ${commissionPayments} (sales_order_id, seller_id, amount, campaign_bonus_ids)
        VALUES (${payment.orderId}, ${payment.sellerId}, ${centsToNumeric(payment.amountCents)},
            ARRAY[${sql.join((payment.campaignBonusIds ?? []).map((id) => sql`${id}::uuid`), sql`, `)}]::uuid[]) RETURNING id`);
    await appendAuditEvent(tx, { action: 'commission.paid', entity: 'commission_payments', entity_id: row.id,
        before: null,
        after: { sales_order_id: payment.orderId, seller_id: payment.sellerId, amount_cents: payment.amountCents, currency: 'BRL',
            campaign_bonus_ids: payment.campaignBonusIds ?? [] } });
}
