import { sql } from 'drizzle-orm';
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
import {
    STORED_FILE_MAX_BYTES,
    type StoredFileAllowedMimeType,
    type StoredFileEntityType,
    type StoredFileStatus,
} from '../../contracts/stored-file';
import { canWriteAccountChild } from './accounts';
import { organizations } from './organizations';
import { profiles } from './profiles';

const appRole = pgRole('crm_app').existing();
const currentOrganizationId = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;
const currentUserId = sql`NULLIF(current_setting('app.user_id', true), '')::uuid`;

export const storedFiles = pgTable(
    'stored_files',
    {
        id: uuid('id').defaultRandom().primaryKey(),
        organization_id: uuid('organization_id')
            .notNull()
            .default(currentOrganizationId)
            .references(() => organizations.id, { onDelete: 'restrict' }),
        uploaded_by: uuid('uploaded_by')
            .notNull()
            .default(currentUserId)
            .references(() => profiles.id, { onDelete: 'restrict' }),
        entity_type: text('entity_type').$type<StoredFileEntityType>().notNull(),
        entity_id: uuid('entity_id').notNull(),
        category: text('category').notNull().default('outro'),
        file_name: text('file_name').notNull(),
        object_key: text('object_key').notNull(),
        content_type: text('content_type').$type<StoredFileAllowedMimeType>().notNull(),
        size_bytes: integer('size_bytes').notNull(),
        status: text('status').$type<StoredFileStatus>().notNull().default('pending'),
        deleted_at: timestamp('deleted_at', { withTimezone: true }),
        deleted_by: uuid('deleted_by').references(() => profiles.id, { onDelete: 'restrict' }),
        created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        uniqueIndex('stored_files_object_key_unique').on(table.object_key),
        index('stored_files_org_entity_idx').on(table.organization_id, table.entity_type, table.entity_id),
        index('stored_files_org_status_idx').on(table.organization_id, table.status),
        check(
            'stored_files_entity_type_check',
            sql`${table.entity_type} IN ('account', 'deal', 'proposal', 'sales_order', 'organization')`,
        ),
        check(
            'stored_files_category_check',
            sql`length(${table.category}) BETWEEN 1 AND 60 AND ${table.category} ~ '^[a-z][a-z0-9_]*$'`,
        ),
        check(
            'stored_files_file_name_check',
            sql`length(btrim(${table.file_name})) BETWEEN 1 AND 255`,
        ),
        check(
            'stored_files_object_key_check',
            sql`${table.object_key} LIKE (${table.organization_id}::text || '/%') AND position('..' in ${table.object_key}) = 0 AND position(E'\\\\' in ${table.object_key}) = 0`,
        ),
        check(
            'stored_files_content_type_check',
            sql`length(btrim(${table.content_type})) > 0`,
        ),
        check(
            'stored_files_size_bytes_check',
            sql`${table.size_bytes} BETWEEN 1 AND ${sql.raw(String(STORED_FILE_MAX_BYTES))}`,
        ),
        check(
            'stored_files_status_check',
            sql`${table.status} IN ('pending', 'active', 'deleted')`,
        ),
        check(
            'stored_files_deleted_consistency_check',
            sql`(${table.status} = 'deleted' AND ${table.deleted_at} IS NOT NULL AND ${table.deleted_by} IS NOT NULL) OR (${table.status} <> 'deleted' AND ${table.deleted_at} IS NULL AND ${table.deleted_by} IS NULL)`,
        ),
        pgPolicy('stored_files_tenant_read', {
            for: 'select',
            to: appRole,
            using: sql`${table.organization_id} = ${currentOrganizationId}`,
        }),
        pgPolicy('stored_files_actor_insert', {
            for: 'insert',
            to: appRole,
            withCheck: sql`${table.organization_id} = ${currentOrganizationId}
                AND (${table.entity_type} <> 'account' OR ${canWriteAccountChild(table.entity_id)})
                AND ${table.uploaded_by} = ${currentUserId}
                AND ${table.status} = 'pending'
                AND ${table.deleted_at} IS NULL
                AND ${table.deleted_by} IS NULL
                AND EXISTS (
                    SELECT 1 FROM public.profiles AS actor
                    WHERE actor.id = ${currentUserId}
                      AND actor.organization_id = ${currentOrganizationId}
                      AND actor.status = 'active'
                )`,
        }),
        pgPolicy('stored_files_actor_update', {
            for: 'update',
            to: appRole,
            using: sql`${table.organization_id} = ${currentOrganizationId}
                AND (${table.entity_type} <> 'account' OR ${canWriteAccountChild(table.entity_id)})
                AND EXISTS (
                    SELECT 1 FROM public.profiles AS actor
                    WHERE actor.id = ${currentUserId}
                      AND actor.organization_id = ${currentOrganizationId}
                      AND actor.status = 'active'
                )`,
            withCheck: sql`${table.organization_id} = ${currentOrganizationId}
                AND (${table.entity_type} <> 'account' OR ${canWriteAccountChild(table.entity_id)})
                AND (${table.deleted_by} IS NULL OR ${table.deleted_by} = ${currentUserId})
                AND (${table.status} <> 'deleted' OR ${table.entity_type} = 'account' OR EXISTS (
                    SELECT 1 FROM public.profiles AS actor
                    WHERE actor.id = ${currentUserId}
                      AND actor.organization_id = ${currentOrganizationId}
                      AND actor.status = 'active' AND actor.role = 'admin'
                ))
                AND EXISTS (
                    SELECT 1 FROM public.profiles AS actor
                    WHERE actor.id = ${currentUserId}
                      AND actor.organization_id = ${currentOrganizationId}
                      AND actor.status = 'active'
                )`,
        }),
    ],
);

export type StoredFileRow = typeof storedFiles.$inferSelect;
