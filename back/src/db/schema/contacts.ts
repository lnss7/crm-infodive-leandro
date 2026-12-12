import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgPolicy, pgRole, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { accounts, canWriteAccountChild } from './accounts';
import { organizations } from './organizations';

const app = pgRole('crm_app').existing();
const org = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;
const user = sql`NULLIF(current_setting('app.user_id', true), '')::uuid`;
const actorWithRoles = (roles: string) => sql`EXISTS (SELECT 1 FROM public.profiles actor
    WHERE actor.id = ${user} AND actor.organization_id = ${org}
      AND actor.status = 'active' AND actor.role IN (${sql.raw(roles)}))`;

// Referências futuras a Contato também usam ON DELETE RESTRICT, nunca cascata (FR-3).
export const contacts = pgTable('contacts', {
    id: uuid('id').defaultRandom().primaryKey(),
    organization_id: uuid('organization_id').notNull().default(org).references(() => organizations.id, { onDelete: 'restrict' }),
    account_id: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    email: text('email').notNull().default(''),
    mobile_phone: text('mobile_phone').notNull().default(''),
    landline_phone: text('landline_phone').notNull().default(''),
    role: text('role').notNull().default(''),
    linkedin: text('linkedin').notNull().default(''),
    is_primary: boolean('is_primary').notNull().default(false),
    revision: integer('revision').notNull().default(0),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
    index('contacts_org_account_name_idx').on(table.organization_id, table.account_id, table.name),
    uniqueIndex('contacts_primary_per_account_unique').on(table.organization_id, table.account_id).where(sql`${table.is_primary} = true`),
    check('contacts_name_not_blank', sql`length(btrim(${table.name})) BETWEEN 1 AND 200`),
    check('contacts_revision_nonnegative', sql`${table.revision} >= 0`),
    pgPolicy('contacts_tenant_read', { for: 'select', to: app,
        using: sql`${table.organization_id} = ${org} AND ${actorWithRoles("'admin', 'vendedor', 'operacoes'")}` }),
    pgPolicy('contacts_commercial_insert', { for: 'insert', to: app,
        withCheck: sql`${table.organization_id} = ${org} AND ${canWriteAccountChild(table.account_id)}` }),
    pgPolicy('contacts_commercial_update', { for: 'update', to: app,
        using: sql`${table.organization_id} = ${org} AND ${canWriteAccountChild(table.account_id)}`,
        withCheck: sql`${table.organization_id} = ${org} AND ${canWriteAccountChild(table.account_id)}` }),
    pgPolicy('contacts_admin_delete', { for: 'delete', to: app,
        using: sql`${table.organization_id} = ${org} AND ${actorWithRoles("'admin'")}` }),
]);

export type ContactRow = typeof contacts.$inferSelect;
