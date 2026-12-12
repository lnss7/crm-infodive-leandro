import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';
import { pgDsn, useFoundationDatabase } from './pg-harness';
import {
    assertDatabaseSchemaCompliance,
    checkProfilesOrganizationIdNotNull,
    findDuplicateAppliedMigrations,
    findTablesWithoutRls,
    findUninventoriedSecurityDefinerFunctions,
    SECURITY_DEFINER_INVENTORY,
} from './schema-guards';

describe.skipIf(!pgDsn)('database catalog and migration guards (PostgreSQL 18.7, Story 3.6)', () => {
    const database = useFoundationDatabase();

    async function withRolledBackTransaction(
        fn: (client: PoolClient) => Promise<void>,
    ): Promise<void> {
        const pool = database.rolePool('crm_migrator', 1);
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await fn(client);
        } finally {
            try {
                await client.query('ROLLBACK');
            } finally {
                client.release();
                await pool.end();
            }
        }
    }

    it('passes all catalog and migration checks on the current Drizzle schema', async () => {
        const pool = database.rolePool('crm_migrator', 1);
        try {
            await expect(assertDatabaseSchemaCompliance(pool)).resolves.toBeUndefined();
            expect(await findTablesWithoutRls(pool)).toEqual([]);
            expect(await findDuplicateAppliedMigrations(pool)).toEqual([]);
            expect(await checkProfilesOrganizationIdNotNull(pool)).toEqual({ ok: true });
            expect(await findUninventoriedSecurityDefinerFunctions(pool)).toEqual([]);

            // Sanity check: the inventoried SECURITY DEFINER functions are exactly the ones in the DB.
            expect(SECURITY_DEFINER_INVENTORY.map((item) => item.name)).toEqual(['account_has_won_sale', 'resolve_actor', 'transfer_account_seller']);
            const definers = await pool.query<{ proname: string }>(`
                SELECT p.proname
                FROM pg_proc p
                JOIN pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname = 'public'
                  AND p.prosecdef = true
                ORDER BY p.proname
            `);
            expect(definers.rows).toEqual([{ proname: 'account_has_won_sale' }, { proname: 'resolve_actor' }, { proname: 'transfer_account_seller' }]);
        } finally {
            await pool.end();
        }
    });

    it('fails when a table in public has RLS disabled', async () => {
        await withRolledBackTransaction(async (client) => {
            await client.query(`
                CREATE TABLE public.unprotected_rls_fixture (
                    id uuid PRIMARY KEY DEFAULT gen_random_uuid()
                )
            `);

            expect(await findTablesWithoutRls(client)).toContain('unprotected_rls_fixture');
            await expect(assertDatabaseSchemaCompliance(client)).rejects.toThrow(
                /CRM_DB_SCHEMA_GUARD_FAILED[\s\S]*public\.unprotected_rls_fixture/,
            );
        });
    });

    it('fails when a migration version is duplicated in drizzle.__drizzle_migrations or on disk', async () => {
        await withRolledBackTransaction(async (client) => {
            await client.query(`
                INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
                SELECT hash, created_at
                FROM drizzle.__drizzle_migrations
                ORDER BY id
                LIMIT 1
            `);

            const dbViolations = await findDuplicateAppliedMigrations(client);
            expect(dbViolations.length).toBeGreaterThanOrEqual(2);
            await expect(assertDatabaseSchemaCompliance(client)).rejects.toThrow(
                /CRM_DB_SCHEMA_GUARD_FAILED[\s\S]*Migration duplicada no banco/,
            );
        });

        // Also confirm full guard rejects duplicate file/journal versions on disk.
        const tempDir = mkdtempSync(join(tmpdir(), 'crm-dup-migration-pg-'));
        const pool = database.rolePool('crm_migrator', 1);
        try {
            mkdirSync(join(tempDir, 'meta'), { recursive: true });
            writeFileSync(join(tempDir, '0000_a.sql'), '-- a\n', 'utf-8');
            writeFileSync(join(tempDir, '0000_b.sql'), '-- b\n', 'utf-8');
            writeFileSync(
                join(tempDir, 'meta', '_journal.json'),
                JSON.stringify({
                    version: '7',
                    dialect: 'postgresql',
                    entries: [
                        { idx: 0, version: '7', when: 1, tag: '0000_a', breakpoints: true },
                        { idx: 1, version: '7', when: 2, tag: '0000_b', breakpoints: true },
                    ],
                }),
                'utf-8',
            );

            await expect(
                assertDatabaseSchemaCompliance(pool, { migrationsDir: tempDir }),
            ).rejects.toThrow(/CRM_DB_SCHEMA_GUARD_FAILED[\s\S]*prefixo 0000/);
        } finally {
            rmSync(tempDir, { recursive: true, force: true });
            await pool.end();
        }
    });

    it('fails when public.profiles.organization_id becomes nullable', async () => {
        await withRolledBackTransaction(async (client) => {
            await client.query(`
                ALTER TABLE public.profiles
                ALTER COLUMN organization_id DROP NOT NULL
            `);

            const check = await checkProfilesOrganizationIdNotNull(client);
            expect(check.ok).toBe(false);
            expect(check.reason).toContain('profiles.organization_id');

            await expect(assertDatabaseSchemaCompliance(client)).rejects.toThrow(
                /CRM_DB_SCHEMA_GUARD_FAILED[\s\S]*profiles\.organization_id/,
            );
        });
    });

    it('fails when a SECURITY DEFINER function exists outside the inventory', async () => {
        await withRolledBackTransaction(async (client) => {
            await client.query(`
                CREATE FUNCTION public.unapproved_definer_fixture()
                RETURNS integer
                LANGUAGE sql
                SECURITY DEFINER
                SET search_path = ''
                AS $$ SELECT 1; $$
            `);

            // Also verify overloaded function with the same name as an inventoried function is caught.
            await client.query(`
                CREATE FUNCTION public.resolve_actor(p_only_text text)
                RETURNS void
                LANGUAGE sql
                SECURITY DEFINER
                SET search_path = ''
                AS $$ SELECT NULL::void; $$
            `);

            const uninventoried = await findUninventoriedSecurityDefinerFunctions(client);
            expect(uninventoried.map((fn) => fn.signature)).toEqual([
                'public.resolve_actor(text)',
                'public.unapproved_definer_fixture()',
            ]);

            await expect(assertDatabaseSchemaCompliance(client)).rejects.toThrow(
                /CRM_DB_SCHEMA_GUARD_FAILED[\s\S]*public\.unapproved_definer_fixture\(\)/,
            );
        });
    });
});
