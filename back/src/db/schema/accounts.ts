import { sql, type SQLWrapper } from 'drizzle-orm';
import {
    check,
    index,
    integer,
    pgPolicy,
    pgRole,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { profiles } from './profiles';
import { storedFiles } from './stored-files';

const crmAppRole = pgRole('crm_app').existing();
const migratorRole = pgRole('crm_migrator').existing();
const currentOrganizationId = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;
const currentUserId = sql`NULLIF(current_setting('app.user_id', true), '')::uuid`;

const activeActorWithRoles = (rolesSql: string) => sql`EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = ${currentUserId}
      AND actor.organization_id = ${currentOrganizationId}
      AND actor.status = 'active'
      AND actor.role IN (${sql.raw(rolesSql)})
)`;

const activeAdmin = activeActorWithRoles(`'admin'`);
const activeSeller = activeActorWithRoles(`'vendedor'`);
const activeOperations = activeActorWithRoles(`'operacoes'`);
const ownsAccount = (owner: SQLWrapper) => sql`(${activeAdmin} OR (${activeSeller} AND ${owner} = ${currentUserId}))`;
export const canWriteAccountChild = (accountId: SQLWrapper) => sql`EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = ${accountId}
      AND parent.organization_id = ${currentOrganizationId} AND ${ownsAccount(sql`parent.responsible_seller_id`)}
)`;

/**
 * Contas (empresas) da Organização (FR-5 / Story 5.1).
 *
 * REGRA DE INTEGRIDADE: toda tabela futura que referencie `public.accounts(id)`
 * (ex.: contatos na 5.2, oportunidades na 6.1, pedidos na 8.1) DEVE declarar
 * chave estrangeira com `ON DELETE RESTRICT` (nunca `CASCADE`), garantindo no
 * banco que Contas com vínculos não possam ser excluídas.
 */
export const accounts = pgTable(
    'accounts',
    {
        id: uuid('id').defaultRandom().primaryKey(),
        organization_id: uuid('organization_id')
            .notNull()
            .default(currentOrganizationId)
            .references(() => organizations.id, { onDelete: 'restrict' }),
        name: text('name').notNull(),
        cnpj: text('cnpj'),
        ie: text('ie').default('').notNull(),
        segment: text('segment').default('Geral').notNull(),
        relationship_type: text('relationship_type').default('Cliente').notNull(),
        status: text('status').default('Ativo').notNull(),
        phone: text('phone'),
        zip: text('zip'),
        street: text('street').default('').notNull(),
        number: text('number').default('').notNull(),
        complement: text('complement').default('').notNull(),
        neighborhood: text('neighborhood').default('').notNull(),
        city: text('city').default('').notNull(),
        state: text('state').default('').notNull(),
        payment_terms: text('payment_terms').default('').notNull(),
        tags: text('tags').array().default(sql`ARRAY[]::text[]`).notNull(),
        description: text('description').default('').notNull(),
        revision: integer('revision').default(0).notNull(),
        created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        responsible_seller_id: uuid('responsible_seller_id').references(() => profiles.id, { onDelete: 'restrict' }),
    },
    (table) => [
        index('accounts_org_seller_idx').on(table.organization_id, table.responsible_seller_id),
        check('accounts_client_seller_check', sql`${table.responsible_seller_id} IS NULL OR ${table.relationship_type} = 'Cliente'`),
        index('accounts_org_name_idx').on(table.organization_id, table.name),
        index('accounts_org_relationship_idx').on(table.organization_id, table.relationship_type),
        uniqueIndex('accounts_org_cnpj_unique')
            .on(table.organization_id, table.cnpj)
            .where(sql`${table.cnpj} IS NOT NULL`),
        check('accounts_name_not_blank', sql`length(btrim(${table.name})) BETWEEN 1 AND 200`),
        check(
            'accounts_cnpj_format_check',
            sql`${table.cnpj} IS NULL OR ${table.cnpj} ~ '^[0-9]{2}\\.[0-9]{3}\\.[0-9]{3}/[0-9]{4}-[0-9]{2}$'`,
        ),
        check(
            'accounts_phone_format_check',
            sql`${table.phone} IS NULL OR ${table.phone} ~ '^\\([0-9]{2}\\) [0-9]{4,5}-[0-9]{4}$'`,
        ),
        check(
            'accounts_zip_format_check',
            sql`${table.zip} IS NULL OR ${table.zip} ~ '^[0-9]{5}-[0-9]{3}$'`,
        ),
        check('accounts_state_check', sql`${table.state} = '' OR ${table.state} ~ '^[A-Z]{2}$'`),
        check('accounts_status_check', sql`${table.status} IN ('Ativo', 'Inativo')`),
        check(
            'accounts_relationship_type_check',
            sql`${table.relationship_type} IN ('Cliente', 'Parceiro', 'Fornecedor', 'Distribuidor', 'Fabricante', 'Outro')`,
        ),
        check('accounts_revision_check', sql`${table.revision} >= 0`),
        pgPolicy('accounts_tenant_read', {
            for: 'select',
            to: crmAppRole,
            using: sql`${table.organization_id} = ${currentOrganizationId}`,
        }),
        pgPolicy('accounts_commercial_insert', {
            for: 'insert',
            to: crmAppRole,
            withCheck: sql`${table.organization_id} = ${currentOrganizationId} AND (
                (${activeAdmin} AND ${table.responsible_seller_id} IS NULL) OR
                (${activeSeller} AND ${table.responsible_seller_id} IS NOT DISTINCT FROM
                    CASE WHEN ${table.relationship_type} = 'Cliente' THEN ${currentUserId} END)
            )`,
        }),
        pgPolicy('accounts_actor_update', {
            for: 'update',
            to: crmAppRole,
            using: sql`${table.organization_id} = ${currentOrganizationId} AND (${ownsAccount(table.responsible_seller_id)} OR ${activeOperations})`,
            withCheck: sql`${table.organization_id} = ${currentOrganizationId} AND (${activeAdmin} OR ${activeOperations} OR ${activeSeller})`,
        }),
        // Sole owner exception for transfer_account_seller() under FORCE RLS: only the session's organization.
        pgPolicy('accounts_seller_transfer_read', { for: 'select', to: migratorRole, using: sql`${table.organization_id} = ${currentOrganizationId}` }),
        pgPolicy('accounts_seller_transfer_update', { for: 'update', to: migratorRole,
            using: sql`${table.organization_id} = ${currentOrganizationId}`, withCheck: sql`${table.organization_id} = ${currentOrganizationId}` }),
        pgPolicy('accounts_admin_delete', {
            for: 'delete',
            to: crmAppRole,
            using: sql`${table.organization_id} = ${currentOrganizationId} AND ${activeAdmin}`,
        }),
    ],
);

/** Filiais vinculadas a uma Conta. FK sem cascata (ON DELETE RESTRICT). */
export const accountBranches = pgTable(
    'account_branches',
    {
        id: uuid('id').defaultRandom().primaryKey(),
        organization_id: uuid('organization_id')
            .notNull()
            .default(currentOrganizationId)
            .references(() => organizations.id, { onDelete: 'restrict' }),
        account_id: uuid('account_id')
            .notNull()
            .references(() => accounts.id, { onDelete: 'restrict' }),
        name: text('name').notNull(),
        cnpj: text('cnpj'),
        ie: text('ie').default('').notNull(),
        phone: text('phone'),
        zip: text('zip'),
        street: text('street').default('').notNull(),
        number: text('number').default('').notNull(),
        complement: text('complement').default('').notNull(),
        neighborhood: text('neighborhood').default('').notNull(),
        city: text('city').default('').notNull(),
        state: text('state').default('').notNull(),
        payment_terms: text('payment_terms').default('').notNull(),
        created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        index('account_branches_org_account_idx').on(table.organization_id, table.account_id),
        uniqueIndex('account_branches_org_cnpj_unique')
            .on(table.organization_id, table.cnpj)
            .where(sql`${table.cnpj} IS NOT NULL`),
        check('account_branches_name_not_blank', sql`length(btrim(${table.name})) BETWEEN 1 AND 200`),
        check(
            'account_branches_cnpj_format_check',
            sql`${table.cnpj} IS NULL OR ${table.cnpj} ~ '^[0-9]{2}\\.[0-9]{3}\\.[0-9]{3}/[0-9]{4}-[0-9]{2}$'`,
        ),
        check(
            'account_branches_phone_format_check',
            sql`${table.phone} IS NULL OR ${table.phone} ~ '^\\([0-9]{2}\\) [0-9]{4,5}-[0-9]{4}$'`,
        ),
        check(
            'account_branches_zip_format_check',
            sql`${table.zip} IS NULL OR ${table.zip} ~ '^[0-9]{5}-[0-9]{3}$'`,
        ),
        check('account_branches_state_check', sql`${table.state} = '' OR ${table.state} ~ '^[A-Z]{2}$'`),
        pgPolicy('account_branches_tenant_read', {
            for: 'select',
            to: crmAppRole,
            using: sql`${table.organization_id} = ${currentOrganizationId}`,
        }),
        pgPolicy('account_branches_commercial_insert', {
            for: 'insert',
            to: crmAppRole,
            withCheck: sql`${table.organization_id} = ${currentOrganizationId}
                AND EXISTS (
                    SELECT 1 FROM public.accounts AS parent
                    WHERE parent.id = ${table.account_id}
                      AND parent.organization_id = ${currentOrganizationId}
                )
                AND ${canWriteAccountChild(table.account_id)}`,
        }),
        pgPolicy('account_branches_actor_update', {
            for: 'update',
            to: crmAppRole,
            using: sql`${table.organization_id} = ${currentOrganizationId} AND (${canWriteAccountChild(table.account_id)} OR ${activeOperations})`,
            withCheck: sql`${table.organization_id} = ${currentOrganizationId}
                AND EXISTS (
                    SELECT 1 FROM public.accounts AS parent
                    WHERE parent.id = ${table.account_id}
                      AND parent.organization_id = ${currentOrganizationId}
                )
                AND (${canWriteAccountChild(table.account_id)} OR ${activeOperations})`,
        }),
        pgPolicy('account_branches_commercial_delete', {
            for: 'delete',
            to: crmAppRole,
            using: sql`${table.organization_id} = ${currentOrganizationId} AND ${canWriteAccountChild(table.account_id)}`,
        }),
    ],
);

/** Documentos de Conta vinculados ao bucket via stored_files (AD-11). FKs sem cascata. */
export const accountDocuments = pgTable(
    'account_documents',
    {
        id: uuid('id').defaultRandom().primaryKey(),
        organization_id: uuid('organization_id')
            .notNull()
            .default(currentOrganizationId)
            .references(() => organizations.id, { onDelete: 'restrict' }),
        account_id: uuid('account_id')
            .notNull()
            .references(() => accounts.id, { onDelete: 'restrict' }),
        stored_file_id: uuid('stored_file_id')
            .notNull()
            .references(() => storedFiles.id, { onDelete: 'restrict' }),
        category: text('category').default('outro').notNull(),
        description: text('description').default('').notNull(),
        uploaded_by: uuid('uploaded_by')
            .notNull()
            .default(currentUserId)
            .references(() => profiles.id, { onDelete: 'restrict' }),
        deleted_at: timestamp('deleted_at', { withTimezone: true }),
        deleted_by: uuid('deleted_by').references(() => profiles.id, { onDelete: 'restrict' }),
        created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        uniqueIndex('account_documents_stored_file_unique').on(table.stored_file_id),
        index('account_documents_org_account_idx').on(table.organization_id, table.account_id, table.deleted_at),
        check(
            'account_documents_category_check',
            sql`${table.category} IN ('contrato_social', 'financeiro', 'fiscal', 'certificado', 'contrato', 'nf', 'outro')`,
        ),
        check('account_documents_description_check', sql`length(${table.description}) <= 500`),
        check(
            'account_documents_deleted_pair_check',
            sql`(${table.deleted_at} IS NULL AND ${table.deleted_by} IS NULL) OR (${table.deleted_at} IS NOT NULL AND ${table.deleted_by} IS NOT NULL)`,
        ),
        pgPolicy('account_documents_tenant_read', {
            for: 'select',
            to: crmAppRole,
            using: sql`${table.organization_id} = ${currentOrganizationId}`,
        }),
        pgPolicy('account_documents_commercial_insert', {
            for: 'insert',
            to: crmAppRole,
            withCheck: sql`${table.organization_id} = ${currentOrganizationId}
                AND ${table.uploaded_by} = ${currentUserId}
                AND ${table.deleted_at} IS NULL
                AND ${table.deleted_by} IS NULL
                AND EXISTS (
                    SELECT 1 FROM public.accounts AS parent
                    WHERE parent.id = ${table.account_id}
                      AND parent.organization_id = ${currentOrganizationId}
                )
                AND EXISTS (
                    SELECT 1 FROM public.stored_files AS sf
                    WHERE sf.id = ${table.stored_file_id}
                      AND sf.organization_id = ${currentOrganizationId}
                      AND sf.entity_type = 'account' AND sf.entity_id = ${table.account_id}
                      AND sf.status = 'active'
                )
                AND ${canWriteAccountChild(table.account_id)}`,
        }),
        pgPolicy('account_documents_admin_update', {
            for: 'update',
            to: crmAppRole,
            using: sql`${table.organization_id} = ${currentOrganizationId} AND ${canWriteAccountChild(table.account_id)}`,
            withCheck: sql`${table.organization_id} = ${currentOrganizationId}
                AND (${table.deleted_by} IS NULL OR ${table.deleted_by} = ${currentUserId})
                AND ${canWriteAccountChild(table.account_id)}`,
        }),
        pgPolicy('account_documents_admin_delete', {
            for: 'delete',
            to: crmAppRole,
            using: sql`${table.organization_id} = ${currentOrganizationId} AND ${activeAdmin}`,
        }),
    ],
);

export type AccountRow = typeof accounts.$inferSelect;
export type AccountBranchRow = typeof accountBranches.$inferSelect;
export type AccountDocumentRow = typeof accountDocuments.$inferSelect;
