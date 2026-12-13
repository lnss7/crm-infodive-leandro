import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareSchema, type CompareResult } from '../../scripts/schema-compare';
import { pgDsn, REPO_ROOT, useFoundationDatabase } from './pg-harness';

const tsx = resolve(REPO_ROOT, 'node_modules/.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
const script = resolve(REPO_ROOT, 'back/scripts/schema-compare.ts');

describe.skipIf(!pgDsn)('schema-compare', () => {
    const database = useFoundationDatabase();

    async function compareWithDrift(...statements: string[]): Promise<CompareResult> {
        const client = await database.rolePool().connect();
        try {
            await client.query('BEGIN');
            for (const statement of statements) await client.query(statement);
            return await compareSchema(client);
        } finally {
            try {
                await client.query('ROLLBACK');
            } finally {
                client.release();
            }
        }
    }

    it('exits 0 when the migrated database matches Drizzle and the security snapshot', () => {
        const result = spawnSync(tsx, [script], {
            cwd: REPO_ROOT,
            env: { ...process.env, SCHEMA_COMPARE_URL: database.roleDsn('crm_migrator') },
            encoding: 'utf-8',
            timeout: 30_000,
        });

        expect(result.status, result.stdout + result.stderr).toBe(0);
        const output = JSON.parse(result.stdout) as CompareResult;
        expect(output.equal).toBe(true);
        expect(output.diffs).toEqual([]);
        expect(output.summary.tables_expected).toBeGreaterThan(0);
    });

    it('reports an extra column', async () => {
        const result = await compareWithDrift('ALTER TABLE public.profiles ADD COLUMN manual_drift text');

        expect(result.equal).toBe(false);
        expect(result.diffs).toEqual([
            { type: 'extra_column', schema: 'public', table: 'profiles', column: 'manual_drift', live: 'text' },
        ]);
    });

    it('reports changes to both RLS flags', async () => {
        const result = await compareWithDrift(
            'ALTER TABLE public.organizations DISABLE ROW LEVEL SECURITY',
            'ALTER TABLE public.organizations NO FORCE ROW LEVEL SECURITY',
        );

        expect(result.diffs).toEqual([
            { type: 'rls_enabled_mismatch', schema: 'public', table: 'organizations', live: 'false', expected: 'true' },
            { type: 'rls_forced_mismatch', schema: 'public', table: 'organizations', live: 'false', expected: 'true' },
        ]);
    });

    it('reports a missing SECURITY DEFINER and detects an extra overload', async () => {
        const result = await compareWithDrift(
            'ALTER FUNCTION public.resolve_actor(text, uuid, text, boolean) SECURITY INVOKER',
            'CREATE FUNCTION public.resolve_actor(integer) RETURNS integer LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$',
            'ALTER FUNCTION public.resolve_actor(integer) OWNER TO crm_migrator',
        );

        expect(result.diffs).toEqual([
            { type: 'extra_security_definer', schema: 'public', function: 'resolve_actor(integer)', live: 'crm_migrator' },
            {
                type: 'missing_security_definer',
                schema: 'public',
                function: 'resolve_actor(text, uuid, text, boolean)',
                expected: 'crm_migrator',
            },
        ]);
    });

    it('reports a SECURITY DEFINER owner change', async () => {
        const result = await compareWithDrift(
            'ALTER FUNCTION public.resolve_actor(text, uuid, text, boolean) OWNER TO crm_app',
        );

        expect(result.diffs).toEqual([{
            type: 'security_definer_owner_mismatch',
            schema: 'public',
            function: 'resolve_actor(text, uuid, text, boolean)',
            live: 'crm_app',
            expected: 'crm_migrator',
        }]);
    });
});
