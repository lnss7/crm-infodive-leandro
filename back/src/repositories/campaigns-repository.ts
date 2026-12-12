import { and, desc, eq, sql } from 'drizzle-orm';
import { CrmApiError } from '../contracts/api-rpc';
import { campaignSchema, type Campaign } from '../contracts/campaign';
import type { ActorTransaction } from '../db/actor';
import { campaigns, products, opportunities, salesOrders, commissionPayments, type CampaignRow } from '../db/schema';
import { appendAuditEvent } from './audit-events-repository';
import { centsToNumeric, numericToCents } from './money';

const organizationId = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;
const whereCampaign = (id: string) => and(eq(campaigns.id, id), eq(campaigns.organization_id, organizationId));
const project = (row: CampaignRow): Campaign => campaignSchema.parse({
    id: row.id, name: row.name, description: row.description, start_date: row.start_date, end_date: row.end_date,
    rule_type: row.rule_type, product_id: row.product_id, extra_rate_bps: row.extra_rate_bps,
    bonus_cents: row.bonus === null ? null : numericToCents(row.bonus),
    target_cents: numericToCents(row.target), currency: row.currency, active: row.active, revision: row.revision,
});

export async function listCampaigns(tx: ActorTransaction, filters: { activeOnly: boolean }) {
    const rows = await tx.select().from(campaigns)
        .where(and(eq(campaigns.organization_id, organizationId), filters.activeOnly ? eq(campaigns.active, true) : undefined))
        .orderBy(desc(campaigns.start_date), campaigns.name, campaigns.id);
    return rows.map(project);
}

export async function createCampaign(tx: ActorTransaction, input: Omit<Campaign, 'id' | 'revision'>) {
    await requireCampaignProduct(tx, input.product_id);
    const result = await tx.execute<CampaignRow>(sql`INSERT INTO ${campaigns}
        (name, description, start_date, end_date, target, currency, active, rule_type, product_id, extra_rate_bps, bonus)
        VALUES (${input.name}, ${input.description}, ${input.start_date}::date, ${input.end_date}::date,
            ${centsToNumeric(input.target_cents)}::numeric, ${input.currency}, ${input.active}, ${input.rule_type},
            ${input.product_id}, ${input.extra_rate_bps}, ${input.bonus_cents === null ? null : centsToNumeric(input.bonus_cents)})
        RETURNING id, name, description, start_date::text, end_date::text, target, currency, active, revision, rule_type, product_id, extra_rate_bps, bonus`);
    const row = result.rows[0];
    if (!row) throw new CrmApiError('CRM_FORBIDDEN');
    const after = project(row);
    await appendAuditEvent(tx, { action: 'campaign.created', entity: 'campaigns', entity_id: row.id, before: null, after });
    return after;
}

async function lockCampaign(tx: ActorTransaction, id: string, revision: number) {
    const [row] = await tx.select().from(campaigns).where(whereCampaign(id)).for('update');
    if (!row) throw new CrmApiError('CRM_NOT_FOUND', 'Campanha não encontrada.');
    if (row.revision !== revision) throw new CrmApiError('CRM_CONFLICT');
    return row;
}

export async function updateCampaign(tx: ActorTransaction, id: string, input: Omit<Campaign, 'id'>) {
    const previous = await lockCampaign(tx, id, input.revision);
    await requireCampaignProduct(tx, input.product_id);
    const [row] = await tx.update(campaigns).set({
        name: input.name, description: input.description, start_date: input.start_date, end_date: input.end_date,
        target: centsToNumeric(input.target_cents), currency: input.currency, active: input.active,
        rule_type: input.rule_type, product_id: input.product_id, extra_rate_bps: input.extra_rate_bps,
        bonus: input.bonus_cents === null ? null : centsToNumeric(input.bonus_cents),
        revision: input.revision + 1, updated_at: new Date(),
    }).where(whereCampaign(id)).returning();
    if (!row) throw new CrmApiError('CRM_FORBIDDEN');
    const after = project(row);
    await appendAuditEvent(tx, { action: 'campaign.updated', entity: 'campaigns', entity_id: id, before: project(previous), after });
    return after;
}

export async function deleteCampaign(tx: ActorTransaction, id: string, revision: number) {
    const previous = await lockCampaign(tx, id, revision);
    const [row] = await tx.delete(campaigns).where(whereCampaign(id)).returning();
    if (!row) throw new CrmApiError('CRM_FORBIDDEN');
    await appendAuditEvent(tx, { action: 'campaign.deleted', entity: 'campaigns', entity_id: id,
        before: project(previous), after: null });
    return { id };
}

async function requireCampaignProduct(tx: ActorTransaction, id: string | null) {
    if (id === null) return;
    const [product] = await tx.select({ id: products.id }).from(products)
        .where(and(eq(products.id, id), eq(products.organization_id, organizationId)));
    if (!product) throw new CrmApiError('CRM_VALIDATION', 'Selecione um produto do catálogo da organização.');
}

/** Serialize finalizing wins for the same seller, including sales closed by an Admin. */
export async function lockCampaignSeller(tx: ActorTransaction, ownerId: string) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(
        jsonb_build_array('campaign-bonus', ${organizationId}, ${ownerId}::uuid)::text, 0))`);
}

/**
 * A bonus belongs to the earliest unpaid Order whose frozen rule still qualifies with uncancelled wins.
 * A payment records the Campaign ids it settled, even if contributing sales are cancelled later.
 */
export async function listCampaignBonusAwards(tx: ActorTransaction, ownerIds: readonly string[]) {
    const { rows } = await tx.execute<{ order_id: string; campaign_id: string }>(sql`
        SELECT DISTINCT ON (sale.owner_id, rule->>'id')
            pending.id AS order_id, rule->>'id' AS campaign_id
        FROM ${salesOrders} AS pending
        JOIN ${opportunities} AS sale ON sale.id = pending.deal_id AND sale.organization_id = ${organizationId}
        CROSS JOIN LATERAL jsonb_array_elements(pending.commission_snapshot->'campaigns') AS rule
        WHERE pending.organization_id = ${organizationId}
            AND sale.owner_id IN (${sql.join(ownerIds.map((id) => sql`${id}::uuid`), sql`, `)})
            AND sale.stage = 'won' AND pending.status <> 'comissao_paga' AND pending.cancelled_at IS NULL AND sale.cancelled_at IS NULL
            AND pending.commission_snapshot->>'owner_id' = sale.owner_id::text
            AND rule->>'rule_type' = 'goal_bonus' AND rule->>'eligible_at_close' = 'true'
            AND NOT EXISTS (
                SELECT 1 FROM ${commissionPayments} AS paid
                WHERE paid.organization_id = ${organizationId} AND paid.seller_id = sale.owner_id
                    AND (rule->>'id')::uuid = ANY(paid.campaign_bonus_ids)
            )
            AND (SELECT sum(win.value) FROM ${opportunities} AS win
                WHERE win.organization_id = ${organizationId} AND win.owner_id = sale.owner_id
                    AND win.stage = 'won' AND win.cancelled_at IS NULL AND win.currency = rule->>'currency'
                    AND win.won_at <= sale.won_at
                    AND (win.won_at AT TIME ZONE 'America/Sao_Paulo')::date
                        BETWEEN (rule->>'start_date')::date AND (rule->>'end_date')::date
            ) * 100 >= (rule->>'target_cents')::numeric
        ORDER BY sale.owner_id, rule->>'id', sale.won_at, pending.created_at, pending.id`);
    return new Map([...Map.groupBy(rows, (row) => row.order_id)].map(([id, awards]) =>
        [id, new Set(awards.map((award) => award.campaign_id))]));
}
