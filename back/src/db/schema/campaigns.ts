import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, index, integer, numeric, pgPolicy, pgRole, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { products } from './catalog';
import { organizations } from './organizations';

const crmApp = pgRole('crm_app').existing();
const organizationId = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;
const userId = sql`NULLIF(current_setting('app.user_id', true), '')::uuid`;
const activeAdmin = sql`EXISTS (SELECT 1 FROM public.profiles AS actor WHERE actor.id = ${userId}
    AND actor.organization_id = ${organizationId} AND actor.status = 'active' AND actor.role = 'admin')`;
const activeSeller = sql`EXISTS (SELECT 1 FROM public.profiles AS actor WHERE actor.id = ${userId}
    AND actor.organization_id = ${organizationId} AND actor.status = 'active' AND actor.role = 'vendedor')`;

export const campaigns = pgTable('campaigns', {
    id: uuid('id').defaultRandom().primaryKey(),
    organization_id: uuid('organization_id').default(organizationId).notNull().references(() => organizations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    description: text('description').default('').notNull(),
    start_date: date('start_date').notNull(),
    end_date: date('end_date').notNull(),
    target: numeric('target', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency', { enum: ['BRL', 'USD'] }).notNull(),
    rule_type: text('rule_type', { enum: ['none', 'extra_percent', 'goal_bonus'] }).default('none').notNull(),
    product_id: uuid('product_id'),
    extra_rate_bps: integer('extra_rate_bps'),
    bonus: numeric('bonus', { precision: 14, scale: 2 }),
    active: boolean('active').default(true).notNull(),
    revision: integer('revision').default(0).notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
    index('campaigns_org_period_idx').on(table.organization_id, table.start_date),
    index('campaigns_org_product_idx').on(table.organization_id, table.product_id),
    foreignKey({ columns: [table.organization_id, table.product_id],
        foreignColumns: [products.organization_id, products.id] }).onDelete('restrict'),
    check('campaigns_rule_check', sql`(${table.rule_type} = 'none' AND ${table.product_id} IS NULL
        AND ${table.extra_rate_bps} IS NULL AND ${table.bonus} IS NULL)
        OR (${table.rule_type} = 'extra_percent' AND ${table.product_id} IS NOT NULL
        AND ${table.extra_rate_bps} IS NOT NULL AND ${table.extra_rate_bps} BETWEEN 1 AND 10000 AND ${table.bonus} IS NULL)
        OR (${table.rule_type} = 'goal_bonus' AND ${table.product_id} IS NULL AND ${table.extra_rate_bps} IS NULL
        AND ${table.bonus} IS NOT NULL AND ${table.bonus} > 0)`),
    check('campaigns_name_check', sql`length(btrim(${table.name})) BETWEEN 1 AND 200`),
    check('campaigns_description_check', sql`length(${table.description}) <= 2000`),
    check('campaigns_period_check', sql`${table.end_date} >= ${table.start_date}`),
    check('campaigns_target_check', sql`${table.target} > 0`),
    check('campaigns_currency_check', sql`${table.currency} IN ('BRL', 'USD')`),
    check('campaigns_revision_check', sql`${table.revision} >= 0`),
    pgPolicy('campaigns_read', { for: 'select', to: crmApp,
        using: sql`${table.organization_id} = ${organizationId} AND (${activeAdmin} OR (${activeSeller} AND ${table.active}))` }),
    pgPolicy('campaigns_admin_insert', { for: 'insert', to: crmApp,
        withCheck: sql`${table.organization_id} = ${organizationId} AND ${activeAdmin}` }),
    pgPolicy('campaigns_admin_update', { for: 'update', to: crmApp,
        using: sql`${table.organization_id} = ${organizationId} AND ${activeAdmin}`,
        withCheck: sql`${table.organization_id} = ${organizationId} AND ${activeAdmin}` }),
    pgPolicy('campaigns_admin_delete', { for: 'delete', to: crmApp,
        using: sql`${table.organization_id} = ${organizationId} AND ${activeAdmin}` }),
]).enableRLS();

export type CampaignRow = typeof campaigns.$inferSelect;
