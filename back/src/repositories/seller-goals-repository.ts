import { and, eq, gte, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { CrmApiError } from '../contracts/api-rpc';
import { sellerGoalSchema, type SellerGoal, type SellerGoalCreate, type SellerGoalFilters, type SellerGoalUpdate } from '../contracts/seller-goals';
import type { Actor, ActorTransaction } from '../db/actor';
import { opportunities, profiles, sellerGoals, type SellerGoalRow } from '../db/schema';
import { appendAuditEvent } from './audit-events-repository';
import { centsToNumeric, numericToCents } from './money';

const organizationId = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;
const whereGoal = (id: string) => and(eq(sellerGoals.id, id), eq(sellerGoals.organization_id, organizationId));
const project = (row: SellerGoalRow, sellerName: string) => sellerGoalSchema.parse({
    id: row.id, seller_id: row.seller_id, seller_name: sellerName, year: row.year, period: row.period,
    period_number: row.period_number, currency: row.currency, target_cents: numericToCents(row.target), revision: row.revision,
});

export function listGoalSellers(tx: ActorTransaction) {
    return tx.select({ id: profiles.id, name: profiles.name }).from(profiles).where(and(
        eq(profiles.organization_id, organizationId), eq(profiles.role, 'vendedor'), eq(profiles.status, 'active'),
    )).orderBy(profiles.name, profiles.id);
}

export async function listSellerGoals(tx: ActorTransaction, actor: Actor, filters: SellerGoalFilters) {
    const rows = await tx.select({ goal: sellerGoals, name: profiles.name }).from(sellerGoals)
        .innerJoin(profiles, and(eq(profiles.id, sellerGoals.seller_id), eq(profiles.organization_id, organizationId)))
        .where(and(eq(sellerGoals.organization_id, organizationId),
            actor.role === 'vendedor' ? eq(sellerGoals.seller_id, actor.userId) : undefined,
            filters.seller_id ? eq(sellerGoals.seller_id, filters.seller_id) : undefined,
            filters.year ? eq(sellerGoals.year, filters.year) : undefined,
            filters.currency ? eq(sellerGoals.currency, filters.currency) : undefined))
        .orderBy(sellerGoals.year, profiles.name, sellerGoals.period, sellerGoals.period_number, sellerGoals.currency);
    return rows.map(({ goal, name }) => project(goal, name));
}

/** Único filtro de venda que conta para Meta; venda cancelada (13.9) sai da conta. */
const countedGoalSale = () => and(eq(opportunities.stage, 'won'), isNotNull(opportunities.won_at), isNull(opportunities.cancelled_at));

export async function listGoalSales(tx: ActorTransaction, goals: readonly SellerGoal[]) {
    if (!goals.length) return [];
    const years = goals.map(goal => goal.year);
    const localYearStart = (year: number) => sql`make_date(${year}, 1, 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'`;

    const rows = await tx.select({
        id: opportunities.id, owner_id: opportunities.owner_id, currency: opportunities.currency,
        won_at: opportunities.won_at,
    }).from(opportunities).where(and(
        eq(opportunities.organization_id, organizationId), countedGoalSale(),
        inArray(opportunities.owner_id, [...new Set(goals.map(goal => goal.seller_id))]),
        inArray(opportunities.currency, [...new Set(goals.map(goal => goal.currency))]),
        gte(opportunities.won_at, localYearStart(Math.min(...years))),
        lt(opportunities.won_at, localYearStart(Math.max(...years) + 1)),
    ));
    return rows.flatMap(row => (row.won_at ? [{ ...row, won_at: row.won_at }] : []));
}

async function sellerName(tx: ActorTransaction, id: string, requireActive = false) {
    const [seller] = await tx.select({ name: profiles.name }).from(profiles).where(and(
        eq(profiles.id, id), eq(profiles.organization_id, organizationId),
        requireActive ? eq(profiles.role, 'vendedor') : undefined,
        requireActive ? eq(profiles.status, 'active') : undefined,
    )).for('share');
    if (!seller) throw new CrmApiError('CRM_VALIDATION', 'Selecione um Vendedor ativo desta Organização.');
    return seller.name;
}

/** Accepts the caller's tx so Story 9.7 can write a scenario's goals in one idempotent use case. */
export async function createSellerGoal(tx: ActorTransaction, input: SellerGoalCreate) {
    const name = await sellerName(tx, input.seller_id, true);
    const result = await tx.execute<SellerGoalRow>(sql`INSERT INTO ${sellerGoals}
        (seller_id, year, period, period_number, currency, target)
        VALUES (${input.seller_id}::uuid, ${input.year}, ${input.period}, ${input.period_number}, ${input.currency}, ${centsToNumeric(input.target_cents)}::numeric)
        RETURNING *`);
    const row = result.rows[0];
    if (!row) throw new CrmApiError('CRM_FORBIDDEN');
    const after = project(row, name);
    await appendAuditEvent(tx, { action: 'seller_goal.created', entity: 'seller_goals', entity_id: row.id, before: null, after });
    return after;
}

/** Locks the year's goals of one currency until the transaction ends. */
export async function lockYearGoals(tx: ActorTransaction, year: number, currency: SellerGoalCreate['currency']) {
    const rows = await tx.select().from(sellerGoals).where(and(eq(sellerGoals.organization_id, organizationId),
        eq(sellerGoals.year, year), eq(sellerGoals.currency, currency))).orderBy(sellerGoals.id).for('update');
    return rows.map((row) => ({ id: row.id, seller_id: row.seller_id, period: row.period,
        period_number: row.period_number, revision: row.revision, target_cents: numericToCents(row.target) }));
}

async function lockGoal(tx: ActorTransaction, id: string, revision: number) {
    const [row] = await tx.select().from(sellerGoals).where(whereGoal(id)).for('update');
    if (!row) throw new CrmApiError('CRM_NOT_FOUND', 'Meta não encontrada.');
    if (row.revision !== revision) throw new CrmApiError('CRM_CONFLICT');
    return row;
}

export async function updateSellerGoal(tx: ActorTransaction, id: string, input: SellerGoalUpdate) {
    const previous = await lockGoal(tx, id, input.revision);
    const name = await sellerName(tx, previous.seller_id);
    const [row] = await tx.update(sellerGoals).set({ target: centsToNumeric(input.target_cents),
        revision: input.revision + 1, updated_at: new Date() }).where(whereGoal(id)).returning();
    if (!row) throw new CrmApiError('CRM_FORBIDDEN');
    const after = project(row, name);
    await appendAuditEvent(tx, { action: 'seller_goal.updated', entity: 'seller_goals', entity_id: id,
        before: project(previous, name), after });
    return after;
}

export async function deleteSellerGoal(tx: ActorTransaction, id: string, revision: number) {
    const previous = await lockGoal(tx, id, revision);
    const name = await sellerName(tx, previous.seller_id);
    const [row] = await tx.delete(sellerGoals).where(whereGoal(id)).returning();
    if (!row) throw new CrmApiError('CRM_FORBIDDEN');
    await appendAuditEvent(tx, { action: 'seller_goal.deleted', entity: 'seller_goals', entity_id: id,
        before: project(previous, name), after: null });
    return { id };
}
