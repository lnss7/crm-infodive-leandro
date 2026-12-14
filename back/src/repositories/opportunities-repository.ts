import { and, desc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm';
import type { ActorTransaction } from '../db/actor';
import { accounts, activities, opportunities, opportunityItems, profiles, proposals, salesOrders, type OpportunityRow } from '../db/schema';
import type { BillingType, OpportunityLossReason } from '../contracts/opportunity';
import { OPEN_OPPORTUNITY_STAGES } from '../domain/opportunity';
import { appendAuditEvent } from './audit-events-repository';

const org = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;
export interface OpportunityWithOwner extends OpportunityRow { owner_name: string | null; has_items: boolean; has_links?: boolean }
export type OpportunityValues = Pick<OpportunityRow, 'title' | 'company' | 'account_id' | 'description' | 'stage' | 'currency' | 'expected_close_date'> & { value_cents: number };
function centsToNumeric(cents: number): string {
    return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}
export function numericToCents(value: string): number {
    const [whole, fraction = ''] = value.split('.');
    return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
/**
 * FR-9 and FR-27: a customer is new until its first purchase, so the system decides. It is new when the Account has no other
 * won Opportunity (a Lead converted into an Account has none). The lookup is a database function because the Seller's RLS hides other Sellers' sales. A cancelled sale does not count as a purchase.
 * `deal` is the Opportunity being classified; its own win never counts against it.
 */
function isFirstPurchase(accountId: string | null, dealId: string | null) {
    return sql`NOT public.account_has_won_sale(${accountId}::uuid, ${dealId}::uuid)`;
}
/** A won Opportunity keeps the classification it had when it was won; an open one follows the Account's history. */
const liveNewClient = sql<boolean>`CASE WHEN ${opportunities.stage} = 'won' THEN ${opportunities.is_new_client}
    ELSE NOT public.account_has_won_sale(${opportunities.account_id}, ${opportunities.id}) END`;
export async function listOpportunities(tx: ActorTransaction, scope: { ownerId?: string; wonOnly?: boolean; activeOnly?: boolean }) {
    return tx.select({ ...getTableColumns(opportunities), is_new_client: liveNewClient, owner_name: profiles.name,
        has_items: sql<boolean>`EXISTS (SELECT 1 FROM ${opportunityItems}
            WHERE ${opportunityItems.deal_id} = ${opportunities.id} AND ${opportunityItems.organization_id} = ${org})`,
        has_links: sql<boolean>`EXISTS (SELECT 1 FROM ${opportunityItems} WHERE ${opportunityItems.deal_id} = ${opportunities.id} AND ${opportunityItems.organization_id} = ${org})
            OR EXISTS (SELECT 1 FROM ${activities} WHERE ${activities.deal_id} = ${opportunities.id} AND ${activities.organization_id} = ${org})
            OR EXISTS (SELECT 1 FROM ${proposals} WHERE ${proposals.deal_id} = ${opportunities.id} AND ${proposals.organization_id} = ${org})
            OR EXISTS (SELECT 1 FROM ${salesOrders} WHERE ${salesOrders.deal_id} = ${opportunities.id} AND ${salesOrders.organization_id} = ${org})`,
    }).from(opportunities)
        .leftJoin(profiles, eq(opportunities.owner_id, profiles.id))
        .where(and(eq(opportunities.organization_id, org),
            scope.ownerId ? eq(opportunities.owner_id, scope.ownerId) : undefined,
            scope.wonOnly ? eq(opportunities.stage, 'won') : undefined,
            scope.activeOnly ? isNull(opportunities.cancelled_at) : undefined))
        .orderBy(desc(opportunities.created_at), desc(opportunities.id));
}
/** Won Opportunities as the domain reads them for Campaign progress; RLS still limits a Seller to their own. */
export async function listWonOpportunities(tx: ActorTransaction, scope: { ownerId?: string }) {
    const rows = await tx.select({ won_at: opportunities.won_at, currency: opportunities.currency, value: opportunities.value })
        .from(opportunities).where(and(eq(opportunities.organization_id, org), eq(opportunities.stage, 'won'),
            isNull(opportunities.cancelled_at), scope.ownerId ? eq(opportunities.owner_id, scope.ownerId) : undefined));
    // deals_close_date_check guarantees won_at on every won row.
    return rows.map((row) => ({ won_at: row.won_at!, currency: row.currency, value_cents: numericToCents(row.value) }));
}
export async function findOpportunity(tx: ActorTransaction, id: string) {
    const [row] = await tx.select().from(opportunities)
        .where(and(eq(opportunities.organization_id, org), eq(opportunities.id, id)));
    return row;
}
export async function opportunityHasItems(tx: ActorTransaction, id: string): Promise<boolean> {
    const [row] = await tx.select({ id: opportunityItems.id }).from(opportunityItems)
        .where(and(eq(opportunityItems.organization_id, org), eq(opportunityItems.deal_id, id))).limit(1);
    return Boolean(row);
}
export async function opportunityHasLinks(tx: ActorTransaction, id: string): Promise<boolean> {
    const { rows: [row] } = await tx.execute<{ has_links: boolean }>(sql`
        SELECT EXISTS (
            SELECT 1 FROM ${opportunityItems} WHERE ${opportunityItems.deal_id} = ${id} AND ${opportunityItems.organization_id} = ${org}
        ) OR EXISTS (
            SELECT 1 FROM ${activities} WHERE ${activities.deal_id} = ${id} AND ${activities.organization_id} = ${org}
        ) OR EXISTS (
            SELECT 1 FROM ${proposals} WHERE ${proposals.deal_id} = ${id} AND ${proposals.organization_id} = ${org}
        ) OR EXISTS (
            SELECT 1 FROM ${salesOrders} WHERE ${salesOrders.deal_id} = ${id} AND ${salesOrders.organization_id} = ${org}
        ) AS has_links`);
    return Boolean(row?.has_links);
}
export async function lockOpportunity(tx: ActorTransaction, id: string) {
    const [row] = await tx.select().from(opportunities)
        .where(and(eq(opportunities.organization_id, org), eq(opportunities.id, id))).for('update');
    return row;
}
export async function opportunityOwnerName(tx: ActorTransaction, ownerId: string) {
    const [row] = await tx.select({ name: profiles.name }).from(profiles)
        .where(and(eq(profiles.organization_id, org), eq(profiles.id, ownerId)));
    return row?.name ?? '';
}
export async function opportunityAccount(tx: ActorTransaction, id: string) {
    const [row] = await tx.select({ id: accounts.id, name: accounts.name }).from(accounts)
        .where(and(eq(accounts.organization_id, org), eq(accounts.id, id)));
    return row;
}
export async function insertOpportunity(tx: ActorTransaction, values: OpportunityValues, ownerId?: string): Promise<OpportunityRow> {
    const result = await tx.execute<OpportunityRow>(sql`INSERT INTO ${opportunities}
        (title, company, account_id, description, stage, value, currency, expected_close_date, is_new_client, owner_id)
        VALUES (${values.title}, ${values.company}, ${values.account_id}, ${values.description}, ${values.stage},
            ${centsToNumeric(values.value_cents)}::numeric, ${values.currency}, ${values.expected_close_date}, ${isFirstPurchase(values.account_id, null)}, COALESCE(${ownerId ?? null}::uuid, NULLIF(current_setting('app.user_id', true), '')::uuid)) RETURNING *`);
    const row = result.rows[0];
    await auditOpportunity(tx, 'opportunity.created', null, row);
    return row;
}
export async function updateOpportunityRow(tx: ActorTransaction, previous: OpportunityRow, values: Partial<OpportunityValues>, now: Date) {
    const { value_cents, ...fields } = values;
    const [row] = await tx.update(opportunities).set({ ...fields,
        ...(fields.account_id !== undefined ? { is_new_client: isFirstPurchase(fields.account_id, previous.id) } : {}),
        ...(value_cents !== undefined ? { value: centsToNumeric(value_cents) } : {}),
        ...(fields.stage && fields.stage !== previous.stage ? { stage_changed_at: now } : {}),
        revision: previous.revision + 1, updated_at: now,
    }).where(and(eq(opportunities.organization_id, org), eq(opportunities.id, previous.id),
        eq(opportunities.revision, previous.revision), eq(opportunities.stage, previous.stage))).returning();
    if (row) await auditOpportunity(tx, 'opportunity.updated', previous, row);
    return row;
}
export async function markOpportunityLost(tx: ActorTransaction, previous: OpportunityRow, loss: { reason: OpportunityLossReason; notes: string }, now: Date) {
    const [row] = await tx.update(opportunities).set({ stage: 'lost', lost_at: now, stage_changed_at: now,
        loss_reason: loss.reason, loss_notes: loss.notes, revision: previous.revision + 1, updated_at: now,
    }).where(and(eq(opportunities.organization_id, org), eq(opportunities.id, previous.id),
        eq(opportunities.revision, previous.revision), eq(opportunities.stage, previous.stage))).returning();
    if (row) await auditOpportunity(tx, 'opportunity.lost', previous, row);
    return row;
}
export async function markOpportunityWon(tx: ActorTransaction, previous: OpportunityRow,
    closing: { billingType: BillingType; valueCents: number; evidenceFileId: string }, now: Date) {
    const [row] = await tx.update(opportunities).set({ stage: 'won', won_at: now, stage_changed_at: now,
        billing_type: closing.billingType, is_new_client: isFirstPurchase(previous.account_id, previous.id), value: centsToNumeric(closing.valueCents), closing_evidence_file_id: closing.evidenceFileId, revision: previous.revision + 1, updated_at: now,
    }).where(and(eq(opportunities.organization_id, org), eq(opportunities.id, previous.id),
        eq(opportunities.revision, previous.revision), eq(opportunities.stage, previous.stage))).returning();
    if (row) await auditOpportunity(tx, 'opportunity.won', previous, row);
    return row;
}
/** FR-43: the won Opportunity stays in the database; only the cancellation fields are set. */
export async function markOpportunityCancelled(tx: ActorTransaction, previous: OpportunityRow,
    cancellation: { reason: string; cancelledBy: string }, now: Date) {
    const [row] = await tx.update(opportunities).set({ cancelled_at: now, cancelled_by: cancellation.cancelledBy,
        cancel_reason: cancellation.reason, revision: previous.revision + 1, updated_at: now,
    }).where(and(eq(opportunities.organization_id, org), eq(opportunities.id, previous.id),
        eq(opportunities.revision, previous.revision), eq(opportunities.stage, 'won'), isNull(opportunities.cancelled_at))).returning();
    if (row) await auditOpportunity(tx, 'opportunity.cancelled', previous, row);
    return row;
}
export async function deleteOpportunityRow(tx: ActorTransaction, previous: OpportunityRow) {
    const [row] = await tx.delete(opportunities).where(and(eq(opportunities.organization_id, org),
        eq(opportunities.id, previous.id), eq(opportunities.revision, previous.revision))).returning();
    if (row) await auditOpportunity(tx, 'opportunity.deleted', previous, null);
    return row;
}
async function auditOpportunity(tx: ActorTransaction, action: string, before: OpportunityRow | null, after: OpportunityRow | null) {
    const snapshot = (row: OpportunityRow | null) => row ? {
        stage: row.stage, owner_id: row.owner_id, account_id: row.account_id,
        value_cents: numericToCents(row.value), currency: row.currency, is_new_client: row.is_new_client, revision: row.revision,
        ...(row.loss_reason ? { loss_reason: row.loss_reason, lost_at: row.lost_at!.toISOString() } : {}),
        ...(row.billing_type ? { billing_type: row.billing_type, won_at: row.won_at!.toISOString(),
            ...(row.closing_evidence_proposal_id ? { closing_evidence_proposal_id: row.closing_evidence_proposal_id }
                : { closing_evidence_file_id: row.closing_evidence_file_id }) } : {}),
    } : null;
    await appendAuditEvent(tx, { action, entity: 'deals', entity_id: (after ?? before)!.id,
        before: snapshot(before), after: snapshot(after) });
}
export async function transferOpenOpportunities(tx: ActorTransaction, owners: { fromProfileId: string; toProfileId: string }) {
    const moved = await tx.update(opportunities).set({ owner_id: owners.toProfileId, updated_at: new Date(), revision: sql`${opportunities.revision} + 1` })
        .where(and(eq(opportunities.organization_id, org), eq(opportunities.owner_id, owners.fromProfileId),
            inArray(opportunities.stage, [...OPEN_OPPORTUNITY_STAGES]))).returning({ id: opportunities.id });
    return moved.length;
}
