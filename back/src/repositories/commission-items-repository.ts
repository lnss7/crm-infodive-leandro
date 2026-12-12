import { and, eq, inArray, sql } from 'drizzle-orm';
import type { ActorTransaction } from '../db/actor';
import { opportunityItems, products, salesOrderItems } from '../db/schema';
import type { OwnedCommissionItem } from '../domain/commission';
import { numericToCents } from './money';

const org = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;

export type CommissionItemRow = OwnedCommissionItem & { readonly recordId: string };
/** An Opportunity Item also tells whether it counts toward the sale value (FR-15). */
export type OpportunityCommissionItemRow = CommissionItemRow & {
    readonly id: string; readonly parent_id: string | null; readonly is_optional: boolean; readonly purchased: boolean;
};

interface StoredItem {
    recordId: string;
    unit_price: string;
    unit_cost: string;
    quantity: number;
    pricing_model: string;
    category: string | null;
    product_id: string | null;
}

const project = (row: StoredItem): CommissionItemRow => ({
    recordId: row.recordId, unitPriceCents: numericToCents(row.unit_price), costCents: numericToCents(row.unit_cost),
    quantity: row.quantity, pricingModel: row.pricing_model, productCategory: row.category, productId: row.product_id,
});

/** What the commission needs from each Item: the category of its catalog Product, else the one the Seller chose. */
export async function listOpportunityCommissionItems(tx: ActorTransaction, dealIds: string[]): Promise<OpportunityCommissionItemRow[]> {
    if (!dealIds.length) return [];
    const rows = await tx.select({
        id: opportunityItems.id, parent_id: opportunityItems.parent_id, is_optional: opportunityItems.is_optional,
        purchased: opportunityItems.purchased, product_id: opportunityItems.product_id, recordId: opportunityItems.deal_id, unit_price: opportunityItems.unit_price, unit_cost: opportunityItems.effective_cost,
        quantity: opportunityItems.quantity, pricing_model: opportunityItems.pricing_model,
        category: sql<string | null>`COALESCE(${products.category}, ${opportunityItems.category})`,
    }).from(opportunityItems)
        .leftJoin(products, and(eq(products.id, opportunityItems.product_id), eq(products.organization_id, org)))
        .where(and(eq(opportunityItems.organization_id, org), inArray(opportunityItems.deal_id, dealIds)));
    return rows.map(({ id, parent_id, is_optional, purchased, ...row }) => ({ ...project(row), id, parent_id, is_optional, purchased }));
}

export async function listOrderCommissionItems(tx: ActorTransaction, orderIds: string[]): Promise<CommissionItemRow[]> {
    if (!orderIds.length) return [];
    const rows = await tx.select({
        recordId: salesOrderItems.sales_order_id, product_id: salesOrderItems.product_id, unit_price: salesOrderItems.unit_price, unit_cost: salesOrderItems.unit_cost,
        quantity: salesOrderItems.quantity, pricing_model: salesOrderItems.pricing_model,
        category: sql<string | null>`COALESCE(${products.category}, ${salesOrderItems.category})`,
    }).from(salesOrderItems)
        .leftJoin(products, and(eq(products.id, salesOrderItems.product_id), eq(products.organization_id, org)))
        .where(and(eq(salesOrderItems.organization_id, org), inArray(salesOrderItems.sales_order_id, orderIds)));
    return rows.map(project);
}
