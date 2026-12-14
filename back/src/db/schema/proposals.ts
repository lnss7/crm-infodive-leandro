import { sql } from 'drizzle-orm';
import { boolean, check, foreignKey, index, integer, jsonb, numeric, pgPolicy, pgRole, pgTable, text, timestamp, unique, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import type { ProposalBrand, ProposalContent, ProposalDistributor, ProposalItem, ProposalState } from '../../contracts/proposal-document';
import { organizations } from './organizations';
import { opportunities } from './opportunities';
import { profiles } from './profiles';

const app = pgRole('crm_app').existing();
const org = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;
const actor = sql`NULLIF(current_setting('app.user_id', true), '')::uuid`;
const writer = sql`EXISTS (SELECT 1 FROM public.profiles profile WHERE profile.id = ${actor}
    AND profile.organization_id = ${org} AND profile.status = 'active' AND profile.role IN ('admin','vendedor'))`;
const admin = sql`EXISTS (SELECT 1 FROM public.profiles profile WHERE profile.id = ${actor}
    AND profile.organization_id = ${org} AND profile.status = 'active' AND profile.role = 'admin')`;
const timestamps = () => ({
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const proposals = pgTable('proposals', {
    id: uuid('id').defaultRandom().primaryKey(),
    organization_id: uuid('organization_id').notNull().default(org).references(() => organizations.id, { onDelete: 'restrict' }),
    deal_id: uuid('deal_id').notNull().references((): AnyPgColumn => opportunities.id, { onDelete: 'restrict' }),
    number: text('number').notNull(),
    status: text('status').$type<ProposalState>().notNull().default('draft'),
    current_version: integer('current_version').notNull().default(1),
    allow_signature: boolean('allow_signature').notNull().default(false),
    sent_at: timestamp('sent_at', { withTimezone: true }),
    viewed_at: timestamp('viewed_at', { withTimezone: true }),
    signed_at: timestamp('signed_at', { withTimezone: true }),
    signed_source: text('signed_source').$type<'manual' | 'public_link'>(),
    accepted_by: uuid('accepted_by').references(() => profiles.id, { onDelete: 'restrict' }),
    revision: integer('revision').notNull().default(1),
    created_by: uuid('created_by').notNull().default(actor).references(() => profiles.id, { onDelete: 'restrict' }),
    ...timestamps(),
}, table => {
    const tenant = sql`${table.organization_id} = ${org}`;
    // The subquery runs under the deals policies: a Seller reaches their own, Operations only the won ones.
    const visibleDeal = sql`EXISTS (SELECT 1 FROM public.deals deal
        WHERE deal.id = ${table.deal_id} AND deal.organization_id = ${org})`;
    const editableDeal = sql`${tenant} AND ${writer} AND EXISTS (SELECT 1 FROM public.deals deal
        WHERE deal.id = ${table.deal_id} AND deal.organization_id = ${org}
          AND deal.stage IN ('qualification','proposal','negotiation'))`;
    return [
        unique('proposals_org_number_unique').on(table.organization_id, table.number),
        unique('proposals_org_id_unique').on(table.organization_id, table.id),
        index('proposals_org_deal_idx').on(table.organization_id, table.deal_id),
        check('proposals_status_check', sql`${table.status} IN ('draft','sent','viewed','signed','rejected')`),
        check('proposals_version_check', sql`${table.current_version} > 0 AND ${table.revision} > 0`),
        check('proposals_signature_check', sql`(${table.status} = 'signed') = (${table.signed_at} IS NOT NULL AND ${table.signed_source} IS NOT NULL)`),
        check('proposals_signed_source_check', sql`${table.signed_source} IN ('manual','public_link')`),
        check('proposals_manual_acceptance_check', sql`(${table.accepted_by} IS NOT NULL) = (${table.signed_source} IS NOT DISTINCT FROM 'manual')`),
        pgPolicy('proposals_read', { for: 'select', to: app, using: sql`${tenant} AND ${visibleDeal}` }),
        pgPolicy('proposals_insert', { for: 'insert', to: app,
            withCheck: sql`${editableDeal} AND ${table.status} = 'draft' AND ${table.created_by} = ${actor}` }),
        // A signed row never matches USING again, so it cannot be changed.
        pgPolicy('proposals_update', { for: 'update', to: app,
            using: sql`${editableDeal} AND ${table.status} <> 'signed'`,
            withCheck: sql`${editableDeal} AND (${table.accepted_by} IS NULL OR ${table.accepted_by} = ${actor})
                AND ${table.signed_source} IS DISTINCT FROM 'public_link'` }),
        pgPolicy('proposals_remove', { for: 'delete', to: app,
            using: sql`${tenant} AND ${admin} AND ${table.status} = 'draft' AND ${table.sent_at} IS NULL` }),
    ];
});

/** Versions are insert-only for the app; they leave only together with a removable draft. */
export const proposalVersions = pgTable('proposal_versions', {
    id: uuid('id').defaultRandom().primaryKey(),
    organization_id: uuid('organization_id').notNull().default(org),
    proposal_id: uuid('proposal_id').notNull(),
    version: integer('version').notNull(),
    title: text('title').notNull(),
    deal_title: text('deal_title').notNull(),
    customer_name: text('customer_name').notNull(),
    content: jsonb('content').$type<ProposalContent & { estimated_brl?: boolean }>().notNull(),
    items: jsonb('items').$type<ProposalItem[]>().notNull(),
    distributors: jsonb('distributors').$type<ProposalDistributor[]>().notNull(),
    brand: jsonb('brand').$type<ProposalBrand>().notNull(),
    total: numeric('total', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').$type<'BRL' | 'USD'>().notNull(),
    created_by: uuid('created_by').notNull().default(actor).references(() => profiles.id, { onDelete: 'restrict' }),
    ...timestamps(),
}, table => {
    const tenant = sql`${table.organization_id} = ${org}`;
    return [
        foreignKey({ name: 'proposal_versions_proposal_fk', columns: [table.organization_id, table.proposal_id],
            foreignColumns: [proposals.organization_id, proposals.id] }).onDelete('cascade'),
        unique('proposal_versions_proposal_version_unique').on(table.proposal_id, table.version),
        check('proposal_versions_version_check', sql`${table.version} > 0`),
        check('proposal_versions_total_check', sql`${table.total} >= 0`),
        check('proposal_versions_currency_check', sql`${table.currency} IN ('BRL','USD')`),
        pgPolicy('proposal_versions_read', { for: 'select', to: app, using: sql`${tenant} AND EXISTS (
            SELECT 1 FROM public.proposals proposal WHERE proposal.id = ${table.proposal_id} AND proposal.organization_id = ${org})` }),
        pgPolicy('proposal_versions_insert', { for: 'insert', to: app, withCheck: sql`${tenant} AND ${table.created_by} = ${actor} AND ${writer}
            AND EXISTS (SELECT 1 FROM public.proposals proposal JOIN public.deals deal ON deal.id = proposal.deal_id
                WHERE proposal.id = ${table.proposal_id} AND proposal.organization_id = ${org} AND proposal.status = 'draft'
                  AND proposal.current_version = ${table.version} AND deal.stage IN ('qualification','proposal','negotiation'))` }),
    ];
});

/** One sequence per Organization and year, so a removed draft never frees its number. */
export const proposalNumberCounters = pgTable('proposal_number_counters', {
    id: uuid('id').defaultRandom().primaryKey(),
    organization_id: uuid('organization_id').notNull().default(org).references(() => organizations.id, { onDelete: 'restrict' }),
    year: integer('year').notNull(),
    last_number: integer('last_number').notNull(),
    ...timestamps(),
}, table => {
    const allowed = sql`${table.organization_id} = ${org} AND ${writer}`;
    return [
        unique('proposal_number_counters_org_year_unique').on(table.organization_id, table.year),
        check('proposal_number_counters_number_check', sql`${table.last_number} > 0`),
        pgPolicy('proposal_number_counters_read', { for: 'select', to: app, using: allowed }),
        pgPolicy('proposal_number_counters_insert', { for: 'insert', to: app, withCheck: allowed }),
        pgPolicy('proposal_number_counters_update', { for: 'update', to: app, using: allowed, withCheck: allowed }),
    ];
});

export type ProposalRow = typeof proposals.$inferSelect;
export type ProposalVersionRow = typeof proposalVersions.$inferSelect;
