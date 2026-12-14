import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { WonOpportunity } from '../contracts/opportunity';
import type { CommissionSnapshot } from '../contracts/commission-rules';
import type { OpportunityItemRecord } from '../contracts/opportunity-item';
import type { InvoiceInstallment } from '../contracts/invoice';
import type { ManualOrderInput, OrderInstallmentRecord, OrderItemRecord, OrderStatus } from '../contracts/order';
import type { ActorTransaction } from '../db/actor';
import { accounts, opportunities, profiles, salesOrderInstallments, salesOrderItems, salesOrders, type SalesOrderRow } from '../db/schema';
import type { ClosingOrder } from '../domain/opportunity-closing';
import { appendAuditEvent } from './audit-events-repository';
import { centsToNumeric, numericToCents } from './money';

const org = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;

export type StoredOrder = SalesOrderRow & {
    deal_title: string | null;
    customer_name: string | null;
    seller_name: string | null;
    /** Owner of the Opportunity, for the 'own' permission scope and the commission rules. */
    owner_id: string | null;
    is_new_client: boolean | null;
    items: OrderItemRecord[];
    installments: OrderInstallmentRecord[];
};

/** RLS limits the rows: a seller only gets the Orders of their own Opportunities. */
export async function listOrders(tx: ActorTransaction, filter: { id?: string; dealId?: string; activeOnly?: boolean } = {}): Promise<StoredOrder[]> {
    const rows = await tx.select({
        order: salesOrders,
        deal_title: opportunities.title,
        deal_company: opportunities.company,
        account_name: accounts.name,
        seller_name: profiles.name,
        owner_id: opportunities.owner_id,
        is_new_client: opportunities.is_new_client,
    }).from(salesOrders)
        .leftJoin(opportunities, and(eq(opportunities.id, salesOrders.deal_id), eq(opportunities.organization_id, org)))
        .leftJoin(accounts, and(eq(accounts.id, opportunities.account_id), eq(accounts.organization_id, org)))
        .leftJoin(profiles, and(eq(profiles.id, opportunities.owner_id), eq(profiles.organization_id, org)))
        .where(and(eq(salesOrders.organization_id, org),
            filter.id ? eq(salesOrders.id, filter.id) : undefined,
            filter.dealId ? eq(salesOrders.deal_id, filter.dealId) : undefined,
            filter.activeOnly ? isNull(salesOrders.cancelled_at) : undefined))
        .orderBy(desc(salesOrders.created_at), asc(salesOrders.id));
    if (!rows.length) return [];
    const orderIds = rows.map(row => row.order.id);
    const items = await tx.select().from(salesOrderItems)
        .where(and(eq(salesOrderItems.organization_id, org), inArray(salesOrderItems.sales_order_id, orderIds)))
        .orderBy(asc(salesOrderItems.position), asc(salesOrderItems.id));
    const installments = await tx.select().from(salesOrderInstallments)
        .where(and(eq(salesOrderInstallments.organization_id, org), inArray(salesOrderInstallments.sales_order_id, orderIds)))
        .orderBy(asc(salesOrderInstallments.due_date), asc(salesOrderInstallments.id));
    const itemsByOrder = Map.groupBy(items, item => item.sales_order_id);
    const installmentsByOrder = Map.groupBy(installments, installment => installment.sales_order_id);
    return rows.map(row => ({
        ...row.order,
        deal_title: row.deal_title,
        customer_name: row.account_name ?? row.deal_company,
        seller_name: row.seller_name,
        owner_id: row.owner_id,
        is_new_client: row.is_new_client,
        items: (itemsByOrder.get(row.order.id) ?? []).map(item => ({
            id: item.id, sku: item.sku, name: item.name, quantity: item.quantity,
            unit_price_cents: numericToCents(item.unit_price),
        })),
        installments: (installmentsByOrder.get(row.order.id) ?? []).map(installment => {
            const amount = numericToCents(installment.amount);
            const received = numericToCents(installment.received_amount);
            return { id: installment.id, due_date: installment.due_date, status: installment.status,
                amount_cents: amount, received_cents: received, balance_cents: amount - received };
        }),
    }));
}

export async function lockOrder(tx: ActorTransaction, id: string): Promise<SalesOrderRow | undefined> {
    const [row] = await tx.select().from(salesOrders)
        .where(and(eq(salesOrders.organization_id, org), eq(salesOrders.id, id))).for('update');
    return row;
}

/** AD-18: the update only applies while the Order is still where the caller saw it. */
export async function updateOrderStatus(tx: ActorTransaction, previous: SalesOrderRow, status: OrderStatus, now: Date): Promise<boolean> {
    const [row] = await tx.update(salesOrders).set({
        status,
        revision: previous.revision + 1,
        updated_at: now,
        ...(status === 'nf_emitida' ? { billed_at: now } : {}),
        ...(status === 'entregue' ? { delivered_at: now } : {}),
    }).where(and(eq(salesOrders.organization_id, org), eq(salesOrders.id, previous.id),
        eq(salesOrders.status, previous.status), eq(salesOrders.revision, previous.revision)))
        .returning({ id: salesOrders.id });
    if (!row) return false;
    await appendAuditEvent(tx, { action: 'order.status_changed', entity: 'sales_orders', entity_id: previous.id,
        before: { status: previous.status, revision: previous.revision },
        after: { status, revision: previous.revision + 1 } });
    return true;
}

/** Links the invoice file, creates its installments and audits, guarded like any status change. */
export async function linkInvoice(tx: ActorTransaction, previous: SalesOrderRow, invoice: {
    fileId: string; number: string; installments: InvoiceInstallment[]; status: OrderStatus; now: Date;
}): Promise<boolean> {
    const [row] = await tx.update(salesOrders).set({
        invoice_file_id: invoice.fileId,
        invoice_number: invoice.number,
        status: invoice.status,
        billed_at: previous.billed_at ?? invoice.now,
        revision: previous.revision + 1,
        updated_at: invoice.now,
    }).where(and(eq(salesOrders.organization_id, org), eq(salesOrders.id, previous.id),
        eq(salesOrders.status, previous.status), eq(salesOrders.revision, previous.revision)))
        .returning({ id: salesOrders.id });
    if (!row) return false;
    if (invoice.installments.length) {
        const values = invoice.installments.map(installment =>
            sql`(${previous.id}, ${centsToNumeric(installment.amount_cents)}::numeric, ${installment.due_date}::date)`);
        await tx.execute(sql`INSERT INTO ${salesOrderInstallments} (sales_order_id, amount, due_date)
            VALUES ${sql.join(values, sql`, `)}`);
    }
    await appendAuditEvent(tx, { action: 'order.invoice_attached', entity: 'sales_orders', entity_id: previous.id,
        before: { status: previous.status, revision: previous.revision },
        after: { status: invoice.status, revision: previous.revision + 1, invoice_number: invoice.number,
            invoice_file_id: invoice.fileId, installments: invoice.installments.map(installment => ({ ...installment })) } });
    return true;
}

export interface LockedInstallment {
    order: SalesOrderRow;
    installment: { id: string; amount_cents: number; received_cents: number };
}
export type InstallmentPaymentAction = 'installment.payment_registered' | 'installment.payment_reversed';

/** Locks the Order first, like every other write on it, then the installment. */
export async function lockInstallment(tx: ActorTransaction, id: string): Promise<LockedInstallment | null> {
    const where = and(eq(salesOrderInstallments.organization_id, org), eq(salesOrderInstallments.id, id));
    const [found] = await tx.select({ orderId: salesOrderInstallments.sales_order_id }).from(salesOrderInstallments).where(where);
    if (!found) return null;
    const order = await lockOrder(tx, found.orderId);
    if (!order) return null;
    const [row] = await tx.select().from(salesOrderInstallments).where(where).for('update');
    if (!row) return null;
    return { order, installment: { id: row.id, amount_cents: numericToCents(row.amount), received_cents: numericToCents(row.received_amount) } };
}

export async function saveInstallmentPayment(tx: ActorTransaction, change: {
    orderId: string;
    installment: LockedInstallment['installment'];
    received_cents: number;
    status: OrderInstallmentRecord['status'];
    action: InstallmentPaymentAction;
    now: Date;
}): Promise<boolean> {
    const { installment } = change;
    const [row] = await tx.update(salesOrderInstallments)
        .set({ received_amount: centsToNumeric(change.received_cents), status: change.status, updated_at: change.now })
        .where(and(eq(salesOrderInstallments.organization_id, org), eq(salesOrderInstallments.id, installment.id),
            eq(salesOrderInstallments.received_amount, centsToNumeric(installment.received_cents))))
        .returning({ id: salesOrderInstallments.id });
    if (!row) return false;
    await appendAuditEvent(tx, { action: change.action, entity: 'sales_order_installments', entity_id: installment.id,
        before: { sales_order_id: change.orderId, received_cents: installment.received_cents },
        after: { sales_order_id: change.orderId, received_cents: change.received_cents, status: change.status,
            amount_cents: installment.amount_cents } });
    return true;
}

export async function insertManualOrder(tx: ActorTransaction, order: ManualOrderInput, totalCents: number): Promise<string> {
    const { rows: [row] } = await tx.execute<{ id: string }>(sql`INSERT INTO ${salesOrders} (deal_id, distributor_id, billing_entity, total, is_manual)
        VALUES (${order.deal_id}, ${order.distributor_id}, ${order.billing_entity}, ${centsToNumeric(totalCents)}::numeric, true)
        RETURNING id`);
    const items = order.items.map((item, position) => sql`(${row.id}, ${item.sku}, ${item.name}, ${item.quantity}, 'one_time', false,
        ${centsToNumeric(item.unit_price_cents)}::numeric, ${centsToNumeric(item.unit_cost_cents)}::numeric, ${position})`);
    await tx.execute(sql`INSERT INTO ${salesOrderItems}
        (sales_order_id, sku, name, quantity, pricing_model, is_optional, unit_price, unit_cost, position)
        VALUES ${sql.join(items, sql`, `)}`);
    await appendAuditEvent(tx, { action: 'order.created_manually', entity: 'sales_orders', entity_id: row.id, before: null,
        after: { deal_id: order.deal_id, distributor_id: order.distributor_id, billing_entity: order.billing_entity,
            total_cents: totalCents, item_count: order.items.length } });
    return row.id;
}

export async function deleteOrder(tx: ActorTransaction, order: SalesOrderRow): Promise<boolean> {
    await tx.delete(salesOrderItems)
        .where(and(eq(salesOrderItems.organization_id, org), eq(salesOrderItems.sales_order_id, order.id)));
    const [row] = await tx.delete(salesOrders)
        .where(and(eq(salesOrders.organization_id, org), eq(salesOrders.id, order.id), eq(salesOrders.revision, order.revision)))
        .returning({ id: salesOrders.id });
    if (!row) return false;
    await appendAuditEvent(tx, { action: 'order.deleted', entity: 'sales_orders', entity_id: order.id,
        before: { deal_id: order.deal_id, status: order.status, total_cents: numericToCents(order.total) }, after: null });
    return true;
}

/** Writes one closing Order with the snapshot of its Items and its audit event. */
export async function insertClosingOrder(
    tx: ActorTransaction,
    dealId: string,
    order: ClosingOrder<OpportunityItemRecord>,
    commissionSnapshot: CommissionSnapshot,
): Promise<WonOpportunity['orders'][number]> {
    // Explicit columns keep the column grants: organization, author and status come from DEFAULTs.
    const { rows: [row] } = await tx.execute<SalesOrderRow>(sql`INSERT INTO ${salesOrders} (deal_id, distributor_id, billing_entity, total, commission_snapshot)
        VALUES (${dealId}, ${order.distributor_id}, ${order.billing_entity}, ${centsToNumeric(order.total_cents)}::numeric,
            ${JSON.stringify(commissionSnapshot)}::jsonb)
        RETURNING *`);
    const items = order.items.map((item, position) => sql`(${row.id}, ${item.id}, ${item.product_id ?? null}, ${item.sku ?? null},
        ${item.name}, ${item.quantity}, ${item.pricing_model}, ${item.is_optional}, ${item.category},
        ${centsToNumeric(item.unit_price_cents)}::numeric, ${centsToNumeric(item.effective_cost_cents)}::numeric,
        ${item.margin_bps}, ${position})`);
    const batchSize = 500;
    for (let offset = 0; offset < items.length; offset += batchSize) {
        await tx.execute(sql`INSERT INTO ${salesOrderItems}
            (sales_order_id, opportunity_item_id, product_id, sku, name, quantity, pricing_model, is_optional, category,
             unit_price, unit_cost, margin_bps, position)
            VALUES ${sql.join(items.slice(offset, offset + batchSize), sql`, `)}`);
    }
    const created = {
        id: row.id, distributor_id: order.distributor_id, billing_entity: order.billing_entity,
        status: row.status, total_cents: order.total_cents, item_count: order.items.length,
    };
    await appendAuditEvent(tx, { action: 'order.created', entity: 'sales_orders', entity_id: row.id,
        before: null, after: { ...created, deal_id: dealId } });
    return created;
}

/** Locks the Orders before checking payments so cancellation and Order writes serialize. */
export async function listDealPaymentEvidence(tx: ActorTransaction, dealId: string) {
    const orders = await tx.select({ id: salesOrders.id, status: salesOrders.status })
        .from(salesOrders).where(and(eq(salesOrders.organization_id, org), eq(salesOrders.deal_id, dealId)))
        .orderBy(salesOrders.id).for('update');
    if (!orders.length) return { statuses: [] as OrderStatus[], receivedCents: [] as number[] };
    const installments = await tx.select({ received: salesOrderInstallments.received_amount })
        .from(salesOrderInstallments).where(and(eq(salesOrderInstallments.organization_id, org),
            inArray(salesOrderInstallments.sales_order_id, orders.map((order) => order.id))));
    return {
        statuses: orders.map((order) => order.status),
        receivedCents: installments.map((installment) => numericToCents(installment.received)),
    };
}

/** Marks the Orders of a cancelled sale; they stay in the database. */
export async function cancelDealOrders(tx: ActorTransaction, dealId: string, now: Date) {
    await tx.update(salesOrders).set({ cancelled_at: now, updated_at: now })
        .where(and(eq(salesOrders.organization_id, org), eq(salesOrders.deal_id, dealId), isNull(salesOrders.cancelled_at)));
}
