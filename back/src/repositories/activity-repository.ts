import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import type { ActorTransaction } from "../db/actor";
import { accounts, activities, activityReminders, activityMonitoringRules, leads, opportunities, profiles } from "../db/schema";
import { OPEN_OPPORTUNITY_STAGES } from "../domain/opportunity";

const organization = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;
const openStatuses = ["pending", "in_progress"] as const;

export function listActivities(tx: ActorTransaction, options: { dealId?: string; upcoming?: boolean; ownerId?: string }) {
    const query = tx.select({ activity: activities, dealTitle: opportunities.title, leadName: leads.company, accountName: accounts.name, ownerName: profiles.name })
        .from(activities)
        .leftJoin(opportunities, and(eq(activities.deal_id, opportunities.id), eq(opportunities.organization_id, organization)))
        .leftJoin(leads, and(eq(activities.lead_id, leads.id), eq(leads.organization_id, organization)))
        .leftJoin(accounts, and(eq(activities.account_id, accounts.id), eq(accounts.organization_id, organization)))
        .innerJoin(profiles, and(eq(activities.owner_id, profiles.id), eq(profiles.organization_id, organization)))
        .where(and(eq(activities.organization_id, organization),
            options.ownerId ? eq(activities.owner_id, options.ownerId) : undefined,
            options.dealId ? eq(activities.deal_id, options.dealId) : undefined,
            options.upcoming ? inArray(activities.status, openStatuses) : undefined))
        .orderBy(asc(activities.due_date), asc(activities.due_time), asc(activities.id));
    return options.upcoming ? query.limit(10) : query;
}

export async function listLinks(tx: ActorTransaction) {
    const leadLinks = await tx.select({ id: leads.id, title: leads.company }).from(leads).where(eq(leads.organization_id, organization)).orderBy(leads.company, leads.id);
    const dealLinks = await tx.select({ id: opportunities.id, title: opportunities.title }).from(opportunities)
        .where(eq(opportunities.organization_id, organization)).orderBy(opportunities.title, opportunities.id);
    const accountLinks = await tx.select({ id: accounts.id, title: accounts.name }).from(accounts)
        .where(eq(accounts.organization_id, organization)).orderBy(accounts.name, accounts.id);
    const links: [typeof leadLinks, typeof dealLinks, typeof accountLinks] = [leadLinks, dealLinks, accountLinks];
    return links;
}

export async function linkExists(tx: ActorTransaction, leadId: string | null, dealId: string | null, accountId: string | null) {
    if (leadId) return (await tx.select({ id: leads.id }).from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.organization_id, organization)))).length === 1;
    if (dealId) return (await tx.select({ id: opportunities.id }).from(opportunities)
        .where(and(eq(opportunities.id, dealId), eq(opportunities.organization_id, organization)))).length === 1;
    if (accountId) return (await tx.select({ id: accounts.id }).from(accounts)
        .where(and(eq(accounts.id, accountId), eq(accounts.organization_id, organization)))).length === 1;
    return true;
}

function activityById(id: string) {
    return and(eq(activities.id, id), eq(activities.organization_id, organization));
}

export async function lockActivity(tx: ActorTransaction, id: string) {
    const [row] = await tx.select().from(activities).where(activityById(id)).for("no key update");
    return row;
}

type NewActivity = Pick<typeof activities.$inferInsert, 'owner_id' | 'lead_id' | 'deal_id' | 'account_id'
    | 'title' | 'description' | 'type' | 'priority' | 'status' | 'due_date' | 'due_time' | 'location' | 'source' | 'completed_at'>;

export async function insertActivity(tx: ActorTransaction, values: NewActivity) {
    // Drizzle includes every column with DEFAULT. Explicit columns keep the INSERT within the app grants.
    const result = await tx.execute<{ id: string }>(sql`INSERT INTO ${activities}
        (owner_id, lead_id, deal_id, account_id, title, description, type, priority, status, due_date, due_time, location, source, completed_at)
        VALUES (
            COALESCE(${values.owner_id ?? null}::uuid, NULLIF(current_setting('app.user_id', true), '')::uuid),
            ${values.lead_id ?? null}, ${values.deal_id ?? null}, ${values.account_id ?? null}, ${values.title}, ${values.description ?? ''}, ${values.type},
            ${values.priority ?? 'medium'}, ${values.status ?? 'pending'}, ${values.due_date ?? null},
            ${values.due_time ?? null}, ${values.location ?? ''}, ${values.source ?? 'manual'},
            ${values.completed_at?.toISOString() ?? null}
        ) RETURNING id`);
    const [row] = await tx.select().from(activities).where(activityById(result.rows[0].id));
    return row;
}

/** Raw SQL names only the columns granted to the app. Returns nothing when the key already exists. */
export async function insertFollowUpActivity(tx: ActorTransaction, values: {
    owner_id: string; deal_id: string; title: string; type: string; priority: string; source: string; due_date: string; dedup_key: string;
}) {
    const result = await tx.execute<{ id: string }>(sql`INSERT INTO ${activities}
        (owner_id, deal_id, title, type, priority, source, due_date, dedup_key)
        VALUES (${values.owner_id}, ${values.deal_id}, ${values.title}, ${values.type}, ${values.priority},
            ${values.source}, ${values.due_date}, ${values.dedup_key})
        ON CONFLICT (organization_id, dedup_key) DO NOTHING RETURNING id`);
    return result.rows[0] ? lockActivity(tx, result.rows[0].id) : undefined;
}

export function deleteUntouchedFollowUps(tx: ActorTransaction, dealId: string) {
    return tx.delete(activities).where(and(eq(activities.organization_id, organization), eq(activities.deal_id, dealId),
        eq(activities.source, "automation"), eq(activities.status, "pending"))).returning();
}

export function dealActivityTitles(tx: ActorTransaction, dealId: string) {
    return tx.select({ title: activities.title }).from(activities)
        .where(and(eq(activities.organization_id, organization), eq(activities.deal_id, dealId)))
        .orderBy(activities.created_at, activities.id);
}

export async function updateActivity(tx: ActorTransaction, id: string, values: Partial<typeof activities.$inferInsert>) {
    const [row] = await tx.update(activities).set(values).where(activityById(id)).returning();
    return row;
}

export async function deleteActivity(tx: ActorTransaction, id: string) {
    const [row] = await tx.delete(activities).where(activityById(id)).returning({ id: activities.id });
    return row;
}

export function reminderOpportunities(tx: ActorTransaction, dealId: string | undefined, lock: boolean) {
    const query = tx.select({ deal: opportunities, ownerStatus: profiles.status, ownerRole: profiles.role }).from(opportunities)
        .innerJoin(profiles, and(eq(profiles.id, opportunities.owner_id), eq(profiles.organization_id, organization)))
        .where(and(eq(opportunities.organization_id, organization),
            dealId ? eq(opportunities.id, dealId) : inArray(opportunities.stage, OPEN_OPPORTUNITY_STAGES)))
        .orderBy(opportunities.id);
    if (!lock) return query;
    return query.limit(dealId ? 1 : 501).for("no key update", { of: opportunities });
}

export function pendingReminders(tx: ActorTransaction, now: Date, dealId?: string) {
    return tx.select().from(activityReminders).where(and(
        eq(activityReminders.organization_id, organization), eq(activityReminders.status, "pending"),
        gt(activityReminders.expires_at, now), dealId ? eq(activityReminders.deal_id, dealId) : undefined,
    )).orderBy(activityReminders.expires_at, activityReminders.id);
}

export function openReminderActivities(tx: ActorTransaction, dealId?: string) {
    return tx.select({ dealId: activities.deal_id, ownerId: activities.owner_id }).from(activities)
        .where(and(eq(activities.organization_id, organization), eq(activities.source, "reminder"),
            inArray(activities.status, openStatuses), dealId ? eq(activities.deal_id, dealId) : undefined));
}

type NewReminder = Pick<typeof activityReminders.$inferInsert, 'owner_id' | 'deal_id' | 'rule' | 'rule_day' | 'expires_at'>;

export async function insertReminders(tx: ActorTransaction, rows: NewReminder[]) {
    if (!rows.length) return [];
    const values = rows.map((row) => sql`(${row.owner_id}, ${row.deal_id}, ${row.rule},
        ${row.rule_day}, ${row.expires_at.toISOString()})`);
    const result = await tx.execute<{ id: string }>(sql`INSERT INTO ${activityReminders}
        (owner_id, deal_id, rule, rule_day, expires_at) VALUES ${sql.join(values, sql`, `)}
        ON CONFLICT (organization_id, deal_id, owner_id, rule_day, rule) DO NOTHING RETURNING id`);
    if (!result.rows.length) return [];
    return tx.select().from(activityReminders).where(and(eq(activityReminders.organization_id, organization),
        inArray(activityReminders.id, result.rows.map(({ id }) => id))));
}

function reminderById(id: string) {
    return and(eq(activityReminders.id, id), eq(activityReminders.organization_id, organization));
}

export async function findReminder(tx: ActorTransaction, id: string) {
    const [reminder] = await tx.select().from(activityReminders).where(reminderById(id));
    return reminder;
}

export async function decideReminder(tx: ActorTransaction, id: string, status: "accepted" | "dismissed", activityId: string | null, now: Date) {
    const [row] = await tx.update(activityReminders).set({ status, activity_id: activityId, updated_at: now })
        .where(and(reminderById(id), eq(activityReminders.status, "pending")))
        .returning({ id: activityReminders.id });
    return row;
}

const activeSeller = and(eq(profiles.organization_id, organization), eq(profiles.role, "vendedor"), eq(profiles.status, "active"));

export function listMonitoringSellers(tx: ActorTransaction) {
    return tx.select({ id: profiles.id, name: profiles.name }).from(profiles)
        .where(activeSeller).orderBy(profiles.name, profiles.id);
}

export function listMonitoringRules(tx: ActorTransaction) {
    return tx.select({ id: activityMonitoringRules.id, sellerId: activityMonitoringRules.seller_id,
        sellerName: profiles.name, inactivityDays: activityMonitoringRules.inactivity_days }).from(activityMonitoringRules)
        .innerJoin(profiles, and(eq(profiles.id, activityMonitoringRules.seller_id), eq(profiles.organization_id, organization)))
        .where(eq(activityMonitoringRules.organization_id, organization)).orderBy(profiles.name, activityMonitoringRules.id);
}

export async function insertMonitoringRule(tx: ActorTransaction, sellerId: string, days: number) {
    const [seller] = await tx.select({ id: profiles.id }).from(profiles)
        .where(and(activeSeller, eq(profiles.id, sellerId)));
    if (!seller) return null;
    const result = await tx.execute<{ id: string }>(sql`INSERT INTO ${activityMonitoringRules}
        (seller_id, inactivity_days) VALUES (${sellerId}, ${days})
        ON CONFLICT (organization_id, admin_id, seller_id) DO NOTHING RETURNING id`);
    return result.rows[0]?.id;
}

export async function updateMonitoringRule(tx: ActorTransaction, id: string, days: number) {
    const [row] = await tx.update(activityMonitoringRules).set({ inactivity_days: days })
        .where(and(eq(activityMonitoringRules.id, id), eq(activityMonitoringRules.organization_id, organization)))
        .returning({ seller_id: activityMonitoringRules.seller_id, inactivity_days: activityMonitoringRules.inactivity_days });
    return row;
}

export async function deleteMonitoringRule(tx: ActorTransaction, id: string) {
    const [row] = await tx.delete(activityMonitoringRules)
        .where(and(eq(activityMonitoringRules.id, id), eq(activityMonitoringRules.organization_id, organization)))
        .returning({ seller_id: activityMonitoringRules.seller_id, inactivity_days: activityMonitoringRules.inactivity_days });
    return row;
}

export function listMonitoringAlerts(tx: ActorTransaction, today: string) {
    const lastCompletion = sql`(SELECT max(${activities.completed_at}) FROM ${activities}
        WHERE ${activities.organization_id} = ${organization} AND ${activities.deal_id} = ${opportunities.id}
            AND ${activities.status} = 'completed')`;
    const days = sql<number>`${today}::date - (greatest(${opportunities.stage_changed_at}, ${opportunities.updated_at},
        ${lastCompletion}) AT TIME ZONE 'America/Sao_Paulo')::date`;
    return tx.select({ ruleId: activityMonitoringRules.id, dealId: opportunities.id, dealTitle: opportunities.title,
        sellerName: profiles.name, days }).from(activityMonitoringRules)
        .innerJoin(profiles, and(eq(profiles.id, activityMonitoringRules.seller_id), activeSeller))
        .innerJoin(opportunities, and(eq(opportunities.owner_id, profiles.id), eq(opportunities.organization_id, organization)))
        .where(and(eq(activityMonitoringRules.organization_id, organization), inArray(opportunities.stage, OPEN_OPPORTUNITY_STAGES),
            gt(days, activityMonitoringRules.inactivity_days)))
        .orderBy(sql`${days} DESC`, opportunities.id);
}
