/**
 * Compara o schema real do Postgres (via SCHEMA_COMPARE_URL) com o schema
 * esperado do Drizzle e do snapshot de segurança gerado após as migrations.
 * Para regenerar o snapshot, rode com --security-snapshot contra um banco
 * local recém-migrado por crm_migrator e grave a saída no JSON adjacente.
 *
 * Saída: JSON em stdout, resumo humano em stderr.
 * Exit code: 0 = idêntico, 1 = desvio detectado, 2 = erro de execução.
 *
 * Uso: SCHEMA_COMPARE_URL=<postgres-url> tsx scripts/schema-compare.ts
 */

import { pathToFileURL } from 'node:url';
import { is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { Pool, type PoolClient } from 'pg';
import securitySnapshot from './schema-compare-security.json';
import * as schema from '../src/db/schema/index';

export type DiffType =
    | 'extra_table'
    | 'missing_table'
    | 'extra_column'
    | 'missing_column'
    | 'type_mismatch'
    | 'nullable_mismatch'
    | 'missing_rls_baseline'
    | 'rls_enabled_mismatch'
    | 'rls_forced_mismatch'
    | 'extra_security_definer'
    | 'missing_security_definer'
    | 'security_definer_owner_mismatch';

export interface DiffEntry {
    type: DiffType;
    schema: string;
    table?: string;
    function?: string;
    column?: string;
    live?: string;
    expected?: string;
}

export interface CompareResult {
    equal: boolean;
    diffs: DiffEntry[];
    summary: {
        tables_expected: number;
        tables_live: number;
        diffs_total: number;
    };
}

interface ColumnDef {
    name: string;
    sqlType: string;
    notNull: boolean;
}

interface TableDef {
    schema: string;
    name: string;
    key: string;
    columns: ColumnDef[];
}

interface LiveColumnRow {
    table_schema: string;
    table_name: string;
    column_name: string;
    data_type: string;
    udt_name: string;
    is_nullable: string;
    numeric_precision: number | null;
    numeric_scale: number | null;
}

type Database = Pick<PoolClient, 'query'>;

interface TableSecurity {
    schema: string;
    name: string;
    enabled: boolean;
    forced: boolean;
}

interface FunctionSecurity {
    schema: string;
    name: string;
    arguments: string;
    owner: string;
}

async function querySecurity(db: Database) {
    const { rows: tables } = await db.query<TableSecurity>(`
        SELECT n.nspname AS schema, c.relname AS name,
               c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname IN ('public', 'auth') AND c.relkind IN ('r', 'p')
        ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C"
    `);
    const { rows: functions } = await db.query<FunctionSecurity>(`
        SELECT n.nspname AS schema, p.proname AS name,
               pg_catalog.oidvectortypes(p.proargtypes) AS arguments,
               pg_catalog.pg_get_userbyid(p.proowner) AS owner
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname NOT IN ('information_schema', 'pg_catalog')
          AND n.nspname !~ '^pg_'
          AND p.prokind IN ('f', 'w') AND p.prosecdef
        ORDER BY n.nspname COLLATE "C", p.proname COLLATE "C",
                 pg_catalog.oidvectortypes(p.proargtypes) COLLATE "C"
    `);
    return { tables, functions };
}

function tableKey(schemaName: string, tableName: string): string {
    return `${schemaName}.${tableName}`;
}

function normalizeType(type: string): string {
    const lower = type.toLowerCase().trim();
    // Postgres information_schema reports 'timestamp without time zone';
    // Drizzle getSQLType() returns 'timestamp' for the same thing.
    if (lower === 'timestamp without time zone') return 'timestamp';
    return lower;
}

function buildLiveType(row: LiveColumnRow): string {
    const dt = row.data_type.toLowerCase();

    if (dt === 'array') {
        // udt_name uses underscore prefix for arrays: '_text' → 'text[]'
        const baseUdt = row.udt_name.startsWith('_') ? row.udt_name.slice(1) : row.udt_name;
        return `${baseUdt}[]`;
    }

    if (dt === 'numeric' || dt === 'decimal') {
        if (row.numeric_precision !== null && row.numeric_scale !== null) {
            return `numeric(${row.numeric_precision}, ${row.numeric_scale})`;
        }
        return 'numeric';
    }

    if (dt === 'user-defined') {
        return row.udt_name.toLowerCase();
    }

    return dt;
}

function extractExpected(): Map<string, TableDef> {
    const tables = new Map<string, TableDef>();

    for (const [, value] of Object.entries(schema)) {
        if (!is(value, PgTable)) continue;
        const cfg = getTableConfig(value as Parameters<typeof getTableConfig>[0]);
        const schemaName = cfg.schema ?? 'public';
        const key = tableKey(schemaName, cfg.name);

        tables.set(key, {
            schema: schemaName,
            name: cfg.name,
            key,
            columns: cfg.columns.map((col) => ({
                name: col.name,
                sqlType: normalizeType(col.getSQLType()),
                notNull: col.notNull,
            })),
        });
    }

    return tables;
}

async function queryLive(db: Database): Promise<Map<string, TableDef>> {
    const { rows } = await db.query<LiveColumnRow>(`
        SELECT
            c.table_schema,
            c.table_name,
            c.column_name,
            c.data_type,
            c.udt_name,
            c.is_nullable,
            c.numeric_precision,
            c.numeric_scale
        FROM information_schema.columns c
        WHERE c.table_schema IN ('public', 'auth')
        ORDER BY c.table_schema, c.table_name, c.ordinal_position
    `);

    const tables = new Map<string, TableDef>();
    for (const row of rows) {
        const key = tableKey(row.table_schema, row.table_name);
        if (!tables.has(key)) {
            tables.set(key, {
                schema: row.table_schema,
                name: row.table_name,
                key,
                columns: [],
            });
        }
        tables.get(key)!.columns.push({
            name: row.column_name,
            sqlType: normalizeType(buildLiveType(row)),
            notNull: row.is_nullable === 'NO',
        });
    }
    return tables;
}

function computeDiffs(expected: Map<string, TableDef>, live: Map<string, TableDef>): DiffEntry[] {
    const diffs: DiffEntry[] = [];

    for (const [key, liveTable] of live) {
        if (!expected.has(key)) {
            diffs.push({ type: 'extra_table', schema: liveTable.schema, table: liveTable.name });
        }
    }

    for (const [key, expectedTable] of expected) {
        if (!live.has(key)) {
            diffs.push({ type: 'missing_table', schema: expectedTable.schema, table: expectedTable.name });
            continue;
        }

        const liveTable = live.get(key)!;
        const liveByName = new Map(liveTable.columns.map((c) => [c.name, c]));
        const expectedByName = new Map(expectedTable.columns.map((c) => [c.name, c]));

        for (const [colName, liveCol] of liveByName) {
            if (!expectedByName.has(colName)) {
                diffs.push({
                    type: 'extra_column',
                    schema: expectedTable.schema,
                    table: expectedTable.name,
                    column: colName,
                    live: liveCol.sqlType,
                });
            }
        }

        for (const [colName, expectedCol] of expectedByName) {
            const liveCol = liveByName.get(colName);
            if (!liveCol) {
                diffs.push({
                    type: 'missing_column',
                    schema: expectedTable.schema,
                    table: expectedTable.name,
                    column: colName,
                    expected: expectedCol.sqlType,
                });
                continue;
            }

            if (liveCol.sqlType !== expectedCol.sqlType) {
                diffs.push({
                    type: 'type_mismatch',
                    schema: expectedTable.schema,
                    table: expectedTable.name,
                    column: colName,
                    live: liveCol.sqlType,
                    expected: expectedCol.sqlType,
                });
            }

            if (liveCol.notNull !== expectedCol.notNull) {
                diffs.push({
                    type: 'nullable_mismatch',
                    schema: expectedTable.schema,
                    table: expectedTable.name,
                    column: colName,
                    live: liveCol.notNull ? 'NOT NULL' : 'NULLABLE',
                    expected: expectedCol.notNull ? 'NOT NULL' : 'NULLABLE',
                });
            }
        }
    }

    return diffs;
}

function computeSecurityDiffs(live: Awaited<ReturnType<typeof querySecurity>>): DiffEntry[] {
    const diffs: DiffEntry[] = [];
    const expectedTables = new Map(securitySnapshot.tables.map((table) => [
        tableKey(table.schema, table.name), table,
    ]));
    for (const { schema, name, enabled, forced } of live.tables) {
        const expected = expectedTables.get(tableKey(schema, name));
        if (!expected) {
            diffs.push({ type: 'missing_rls_baseline', schema, table: name });
            continue;
        }
        for (const [type, liveValue, expectedValue] of [
            ['rls_enabled_mismatch', enabled, expected.enabled],
            ['rls_forced_mismatch', forced, expected.forced],
        ] as const) {
            if (liveValue !== expectedValue) {
                diffs.push({
                    type, schema, table: name,
                    live: String(liveValue), expected: String(expectedValue),
                });
            }
        }
    }

    const signature = (fn: FunctionSecurity) => `${fn.name}(${fn.arguments})`;
    const key = (fn: FunctionSecurity) => JSON.stringify([fn.schema, fn.name, fn.arguments]);
    const expectedFunctions = new Map(securitySnapshot.functions.map((fn) => [key(fn), fn]));
    const liveFunctions = new Map(live.functions.map((fn) => [key(fn), fn]));
    for (const fn of live.functions) {
        const expected = expectedFunctions.get(key(fn));
        if (!expected) {
            diffs.push({
                type: 'extra_security_definer', schema: fn.schema, function: signature(fn), live: fn.owner,
            });
        } else if (fn.owner !== expected.owner) {
            diffs.push({
                type: 'security_definer_owner_mismatch', schema: fn.schema, function: signature(fn),
                live: fn.owner, expected: expected.owner,
            });
        }
    }
    for (const fn of securitySnapshot.functions) {
        if (!liveFunctions.has(key(fn))) {
            diffs.push({
                type: 'missing_security_definer', schema: fn.schema, function: signature(fn), expected: fn.owner,
            });
        }
    }
    return diffs;
}

export async function compareSchema(db: Database): Promise<CompareResult> {
    const expected = extractExpected();
    const live = await queryLive(db);
    const diffs = [...computeDiffs(expected, live), ...computeSecurityDiffs(await querySecurity(db))];

    return {
        equal: diffs.length === 0,
        diffs,
        summary: {
            tables_expected: expected.size,
            tables_live: live.size,
            diffs_total: diffs.length,
        },
    };
}

async function main(): Promise<void> {
    const url = process.env.SCHEMA_COMPARE_URL?.trim();
    if (!url) {
        process.stderr.write('CRM_SCHEMA_COMPARE_MISSING_URL: SCHEMA_COMPARE_URL não está definida.\n');
        process.exitCode = 2;
        return;
    }

    const pool = new Pool({ connectionString: url, max: 1 });
    try {
        if (process.argv[2] === '--security-snapshot') {
            process.stdout.write(JSON.stringify(await querySecurity(pool), null, 2) + '\n');
            return;
        }
        printResult(await compareSchema(pool));
    } finally {
        await pool.end();
    }
}

function printResult(result: CompareResult): void {
    const { diffs } = result;
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');

    if (diffs.length > 0) {
        process.stderr.write(`Desvio de schema detectado: ${diffs.length} diferença(s).\n`);
        for (const d of diffs) {
            const col = d.column ? `.${d.column}` : '';
            const detail = d.live !== undefined && d.expected !== undefined
                ? ` (live: ${d.live}, esperado: ${d.expected})`
                : d.live !== undefined ? ` (live: ${d.live})` : d.expected !== undefined ? ` (esperado: ${d.expected})` : '';
            process.stderr.write(`  ${d.type}: ${d.schema}.${d.table ?? d.function}${col}${detail}\n`);
        }
        process.exitCode = 1;
        return;
    }

    process.stderr.write('Schema idêntico ao Drizzle e ao snapshot de segurança.\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((err: unknown) => {
        process.stderr.write(`CRM_SCHEMA_COMPARE_ERROR: ${err instanceof Error ? err.message : String(err)}\n`);
        process.exitCode = 2;
    });
}
