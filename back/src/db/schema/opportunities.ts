import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, index, integer, numeric, pgPolicy, pgRole, pgTable, text, timestamp, uuid, type PgTableExtraConfigValue } from 'drizzle-orm/pg-core';
import type { BillingType, OpportunityLossReason, OpportunityStage } from '../../contracts/opportunity';
import { organizations } from './organizations';
import { profiles } from './profiles';
import { accounts } from './accounts';
import { storedFiles } from './stored-files';
import { proposals } from './proposals';

const app = pgRole('crm_app').existing();
const migrator = pgRole('crm_migrator').existing();
const org = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;
const user = sql`NULLIF(current_setting('app.user_id', true), '')::uuid`;
const actorRole = (role: string) => sql`EXISTS (SELECT 1 FROM public.profiles actor WHERE actor.id = ${user}
    AND actor.organization_id = ${org} AND actor.status = 'active' AND actor.role = ${sql.raw(`'${role}'`)})`;
const admin = actorRole('admin');
const seller = actorRole('vendedor');
const operations = actorRole('operacoes');

export const opportunities = pgTable('deals', {
    id: uuid('id').defaultRandom().primaryKey(),
    organization_id: uuid('organization_id').notNull().default(org).references(() => organizations.id, { onDelete: 'restrict' }),
    owner_id: uuid('owner_id').notNull().default(user).references(() => profiles.id, { onDelete: 'restrict' }),
    account_id: uuid('account_id').references(() => accounts.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    company: text('company').notNull(),
    description: text('description').notNull().default(''),
    stage: text('stage').$type<OpportunityStage>().notNull().default('qualification'),
    value: numeric('value', { precision: 14, scale: 2 }).notNull().default('0'),
    currency: text('currency').$type<'BRL' | 'USD'>().notNull().default('BRL'),
    /** Selects the new-Account commission rate (FR-27). */
    is_new_client: boolean('is_new_client').notNull().default(false),
    expected_close_date: date('expected_close_date'),
    won_at: timestamp('won_at', { withTimezone: true }),
    lost_at: timestamp('lost_at', { withTimezone: true }),
    loss_reason: text('loss_reason').$type<OpportunityLossReason>(),
    loss_notes: text('loss_notes').notNull().default(''),
    billing_type: text('billing_type').$type<BillingType>(),
    closing_evidence_file_id: uuid('closing_evidence_file_id').references(() => storedFiles.id, { onDelete: 'restrict' }),
    /** The Proposal the client signed by the public link, when it is the closing evidence. */
    closing_evidence_proposal_id: uuid('closing_evidence_proposal_id'),
    /** Set when an Admin cancels a won sale (FR-43). The row stays; reports and Commission skip it. */
    cancelled_at: timestamp('cancelled_at', { withTimezone: true }),
    cancelled_by: uuid('cancelled_by').references(() => profiles.id, { onDelete: 'restrict' }),
    cancel_reason: text('cancel_reason'),
    stage_changed_at: timestamp('stage_changed_at', { withTimezone: true }).notNull().defaultNow(),
    revision: integer('revision').notNull().default(1),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
// The return type is written out: the foreign key to proposals, which refers back here, would make it circular.
}, (table): PgTableExtraConfigValue[] => {
    const commercial = sql`${table.organization_id} = ${org} AND (${admin} OR (${seller} AND ${table.owner_id} = ${user}))`;
    const relations = sql`EXISTS (SELECT 1 FROM public.profiles owner WHERE owner.id = ${table.owner_id} AND owner.organization_id = ${org})
        AND (${table.account_id} IS NULL OR EXISTS (SELECT 1 FROM public.accounts account WHERE account.id = ${table.account_id} AND account.organization_id = ${org}))`;
    return [
        index('deals_org_owner_stage_idx').on(table.organization_id, table.owner_id, table.stage),
        index('deals_org_account_idx').on(table.organization_id, table.account_id),
        index('deals_org_forecast_idx').on(table.organization_id, table.expected_close_date),
        index('deals_org_closed_idx').on(table.organization_id, table.won_at, table.lost_at),
        check('deals_title_check', sql`length(btrim(${table.title})) BETWEEN 1 AND 200`),
        check('deals_company_check', sql`length(btrim(${table.company})) BETWEEN 1 AND 200`),
        check('deals_value_check', sql`${table.value} >= 0`),
        check('deals_revision_check', sql`${table.revision} > 0`),
        check('deals_currency_check', sql`${table.currency} IN ('BRL', 'USD')`),
        check('deals_stage_check', sql`${table.stage} IN ('qualification', 'proposal', 'negotiation', 'won', 'lost')`),
        check('deals_close_date_check', sql`(${table.stage} = 'won' AND ${table.won_at} IS NOT NULL AND ${table.lost_at} IS NULL)
            OR (${table.stage} = 'lost' AND ${table.lost_at} IS NOT NULL AND ${table.won_at} IS NULL)
            OR (${table.stage} IN ('qualification','proposal','negotiation') AND ${table.won_at} IS NULL AND ${table.lost_at} IS NULL)`),
        check('deals_loss_reason_check', sql`${table.loss_reason} IN ('price', 'competitor', 'feature', 'timing', 'ghosted', 'other')`),
        check('deals_loss_check', sql`(${table.stage} = 'lost') = (${table.loss_reason} IS NOT NULL)`),
        check('deals_loss_notes_check', sql`length(${table.loss_notes}) <= 2000`),
        check('deals_cancel_check', sql`(${table.cancelled_at} IS NULL) = (${table.cancel_reason} IS NULL)
            AND (${table.cancelled_at} IS NULL) = (${table.cancelled_by} IS NULL)
            AND (${table.cancelled_at} IS NULL OR ${table.stage} = 'won')
            AND (${table.cancel_reason} IS NULL OR length(btrim(${table.cancel_reason})) BETWEEN 1 AND 500)`),
        check('deals_billing_type_check', sql`${table.billing_type} IN ('direct', 'indirect')`),
        foreignKey({ name: 'deals_closing_evidence_proposal_fk', columns: [table.organization_id, table.closing_evidence_proposal_id],
            foreignColumns: [proposals.organization_id, proposals.id] }).onDelete('restrict'),
        // Billing type and evidence (a file or a signed Proposal, never both) come from the winning
        // operation. Records imported at cutover may have neither.
        check('deals_closing_check', sql`(${table.billing_type} IS NULL) = (num_nonnulls(${table.closing_evidence_file_id}, ${table.closing_evidence_proposal_id}) = 0)
            AND num_nonnulls(${table.closing_evidence_file_id}, ${table.closing_evidence_proposal_id}) <= 1
            AND (${table.billing_type} IS NULL OR ${table.stage} = 'won')`),
        pgPolicy('deals_role_read', { for: 'select', to: app, using: sql`${commercial} OR (${table.organization_id} = ${org} AND ${operations} AND ${table.stage} = 'won')` }),
        // Owner of public.account_has_won_sale: it only reads won sales of the Organization of the session, to tell a first purchase.
        pgPolicy('deals_won_sale_lookup', { for: 'select', to: migrator, using: sql`${table.organization_id} = ${org} AND ${table.stage} = 'won'` }),
        pgPolicy('deals_commercial_insert', { for: 'insert', to: app, withCheck: sql`${commercial} AND ${relations} AND ${table.stage} IN ('qualification','proposal','negotiation')` }),
        pgPolicy('deals_commercial_update', { for: 'update', to: app, using: commercial,
            withCheck: sql`${commercial} AND ${relations} AND (${table.stage} <> 'won' OR num_nonnulls(${table.closing_evidence_file_id}, ${table.closing_evidence_proposal_id}) = 1)` }),
        // Sole owner exception for transfer_account_seller() under FORCE RLS: only the session's organization,
        // and only open Opportunities can be written.
        pgPolicy('deals_account_transfer_read', { for: 'select', to: migrator, using: sql`${table.organization_id} = ${org}` }),
        pgPolicy('deals_account_transfer_update', { for: 'update', to: migrator,
            using: sql`${table.organization_id} = ${org} AND ${table.stage} IN ('qualification','proposal','negotiation')`,
            withCheck: sql`${table.organization_id} = ${org} AND ${table.stage} IN ('qualification','proposal','negotiation')` }),
        pgPolicy('deals_admin_delete', { for: 'delete', to: app, using: sql`${table.organization_id} = ${org} AND ${admin} AND ${table.stage} IN ('qualification','proposal','negotiation')` }),
    ];
});
export type OpportunityRow = typeof opportunities.$inferSelect;
