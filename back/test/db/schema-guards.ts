import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Pool, PoolClient } from 'pg';

export type QueryExecutor = Pick<Pool | PoolClient, 'query'>;

export interface SecurityDefinerInventoryEntry {
    readonly schema: string;
    readonly name: string;
    readonly argTypes: string;
    readonly approvedBy: string;
}

export interface SecurityDefinerFunction {
    readonly schema: string;
    readonly name: string;
    readonly argTypes: string;
    readonly signature: string;
}

export interface ColumnNotNullCheckResult {
    readonly ok: boolean;
    readonly reason?: string;
}

/**
 * Inventário único de funções SECURITY DEFINER aprovadas no banco (NFR-20).
 * Qualquer nova função SECURITY DEFINER exige aprovação arquitetural no
 * ARCHITECTURE-SPINE e inclusão explícita nesta lista na história correspondente.
 */
export const SECURITY_DEFINER_INVENTORY: readonly SecurityDefinerInventoryEntry[] = [
    {
        schema: 'public',
        name: 'account_has_won_sale',
        argTypes: 'uuid, uuid',
        approvedBy:
            'Story 13.3 (migration 0050): só responde true/false sobre vendas ganhas da Organização da sessão, que o RLS do Vendedor esconde',
    },
    {
        schema: 'public',
        name: 'resolve_actor',
        argTypes: 'text, uuid, text, boolean',
        approvedBy:
            'ARCHITECTURE-SPINE AD-16 (Histórias 3.2/4.1/4.2, migrations 0002/0007/0009)',
    },
    {
        schema: 'public',
        name: 'transfer_account_seller',
        argTypes: 'uuid, uuid',
        approvedBy:
            'Decisão do orquestrador na Story 13.2 (FR-42): troca do Vendedor responsável e das Oportunidades abertas, ator validado pela sessão',
    },
] as const;

export const DEFAULT_MIGRATIONS_DIR = resolve(__dirname, '../../db/migrations');

const MIGRATION_VERSION_PREFIX_RE = /^(\d+)_/;

interface DrizzleJournalEntry {
    readonly idx?: unknown;
    readonly tag?: unknown;
    readonly when?: unknown;
}

interface DrizzleJournalFile {
    readonly entries?: unknown;
}

export function formatFunctionSignature(schema: string, name: string, argTypes: string): string {
    return `${schema}.${name}(${argTypes})`;
}

export async function findTablesWithoutRls(db: QueryExecutor): Promise<string[]> {
    const result = await db.query<{ table_name: string }>(`
        SELECT c.relname AS table_name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
          AND NOT c.relrowsecurity
        ORDER BY c.relname
    `);
    return result.rows.map((row) => row.table_name);
}

export async function checkProfilesOrganizationIdNotNull(
    db: QueryExecutor,
): Promise<ColumnNotNullCheckResult> {
    const result = await db.query<{ is_not_null: boolean }>(`
        SELECT a.attnotnull AS is_not_null
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'profiles'
          AND a.attname = 'organization_id'
          AND a.attnum > 0
          AND NOT a.attisdropped
    `);

    if (result.rows.length !== 1) {
        return {
            ok: false,
            reason: 'Coluna public.profiles.organization_id não encontrada no catálogo.',
        };
    }

    if (!result.rows[0].is_not_null) {
        return {
            ok: false,
            reason: 'Coluna public.profiles.organization_id está anulável (attnotnull = false).',
        };
    }

    return { ok: true };
}

export async function findUninventoriedSecurityDefinerFunctions(
    db: QueryExecutor,
    inventory: readonly SecurityDefinerInventoryEntry[] = SECURITY_DEFINER_INVENTORY,
): Promise<SecurityDefinerFunction[]> {
    const allowed = new Set(
        inventory.map((entry) => formatFunctionSignature(entry.schema, entry.name, entry.argTypes)),
    );

    const result = await db.query<{
        schema_name: string;
        function_name: string;
        arg_types: string;
    }>(`
        SELECT
            n.nspname AS schema_name,
            p.proname AS function_name,
            oidvectortypes(p.proargtypes) AS arg_types
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE p.prosecdef = true
          AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        ORDER BY n.nspname, p.proname, arg_types
    `);

    return result.rows
        .map((row) => ({
            schema: row.schema_name,
            name: row.function_name,
            argTypes: row.arg_types,
            signature: formatFunctionSignature(row.schema_name, row.function_name, row.arg_types),
        }))
        .filter((fn) => !allowed.has(fn.signature));
}

export async function findDuplicateAppliedMigrations(db: QueryExecutor): Promise<string[]> {
    const violations: string[] = [];

    const duplicateHashes = await db.query<{ hash: string; occurrences: number }>(`
        SELECT hash, count(*)::int AS occurrences
        FROM drizzle.__drizzle_migrations
        GROUP BY hash
        HAVING count(*) > 1
        ORDER BY hash
    `);
    for (const row of duplicateHashes.rows) {
        violations.push(
            `Migration duplicada no banco (drizzle.__drizzle_migrations.hash=${row.hash}, ocorrências=${row.occurrences}).`,
        );
    }

    const duplicateTimestamps = await db.query<{ created_at: string; occurrences: number }>(`
        SELECT created_at::text AS created_at, count(*)::int AS occurrences
        FROM drizzle.__drizzle_migrations
        GROUP BY created_at
        HAVING count(*) > 1
        ORDER BY created_at
    `);
    for (const row of duplicateTimestamps.rows) {
        violations.push(
            `Migration duplicada no banco (drizzle.__drizzle_migrations.created_at=${row.created_at}, ocorrências=${row.occurrences}).`,
        );
    }

    return violations;
}

export function findDuplicateMigrationVersionsInDir(
    migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): string[] {
    const violations: string[] = [];

    const sqlFiles = readdirSync(migrationsDir)
        .filter((entry) => entry.endsWith('.sql'))
        .sort();

    const filePrefixes = new Map<string, string[]>();
    for (const fileName of sqlFiles) {
        const match = MIGRATION_VERSION_PREFIX_RE.exec(fileName);
        if (!match) {
            violations.push(`Arquivo de migration sem prefixo numérico de versão: ${fileName}.`);
            continue;
        }
        const prefix = match[1];
        const existing = filePrefixes.get(prefix) ?? [];
        existing.push(fileName);
        filePrefixes.set(prefix, existing);
    }

    for (const [prefix, files] of filePrefixes.entries()) {
        if (files.length > 1) {
            violations.push(
                `Versão de migration duplicada nos arquivos (prefixo ${prefix}): ${files.join(', ')}.`,
            );
        }
    }

    const journalPath = join(migrationsDir, 'meta', '_journal.json');
    const rawJournal = JSON.parse(readFileSync(journalPath, 'utf-8')) as DrizzleJournalFile;
    if (!Array.isArray(rawJournal.entries)) {
        violations.push(`Journal de migrations inválido em ${journalPath}: campo entries ausente.`);
        return violations;
    }

    const seenIdx = new Map<number, number>();
    const seenTags = new Map<string, number>();
    const seenTagPrefixes = new Map<string, string[]>();
    const seenWhen = new Map<number, string[]>();

    for (const entry of rawJournal.entries as DrizzleJournalEntry[]) {
        if (typeof entry.idx === 'number') {
            seenIdx.set(entry.idx, (seenIdx.get(entry.idx) ?? 0) + 1);
        } else {
            violations.push('Entrada no _journal.json sem campo numérico idx.');
        }

        const tag = typeof entry.tag === 'string' ? entry.tag : '';
        if (!tag) {
            violations.push('Entrada no _journal.json sem campo string tag.');
        } else {
            seenTags.set(tag, (seenTags.get(tag) ?? 0) + 1);
            const match = MIGRATION_VERSION_PREFIX_RE.exec(tag);
            if (!match) {
                violations.push(`Tag no _journal.json sem prefixo numérico de versão: ${tag}.`);
            } else {
                const prefix = match[1];
                const tagsWithPrefix = seenTagPrefixes.get(prefix) ?? [];
                tagsWithPrefix.push(tag);
                seenTagPrefixes.set(prefix, tagsWithPrefix);
            }
        }

        if (typeof entry.when === 'number') {
            const tagsWithWhen = seenWhen.get(entry.when) ?? [];
            tagsWithWhen.push(tag || `idx:${String(entry.idx)}`);
            seenWhen.set(entry.when, tagsWithWhen);
        } else {
            violations.push(`Entrada no _journal.json sem campo numérico when (tag=${tag || 'desconhecida'}).`);
        }
    }

    for (const [idx, count] of seenIdx.entries()) {
        if (count > 1) {
            violations.push(`Índice idx duplicado no _journal.json: idx=${idx} (${count} entradas).`);
        }
    }

    for (const [tag, count] of seenTags.entries()) {
        if (count > 1) {
            violations.push(`Tag duplicada no _journal.json: ${tag} (${count} entradas).`);
        }
    }

    for (const [prefix, tags] of seenTagPrefixes.entries()) {
        if (tags.length > 1) {
            violations.push(
                `Versão de migration duplicada no _journal.json (prefixo ${prefix}): ${tags.join(', ')}.`,
            );
        }
    }

    for (const [when, tags] of seenWhen.entries()) {
        if (tags.length > 1) {
            violations.push(
                `Timestamp when duplicado no _journal.json (when=${when}): ${tags.join(', ')}.`,
            );
        }
    }

    return violations;
}

export async function assertDatabaseSchemaCompliance(
    db: QueryExecutor,
    options?: {
        migrationsDir?: string;
        inventory?: readonly SecurityDefinerInventoryEntry[];
    },
): Promise<void> {
    const violations: string[] = [];

    const tablesWithoutRls = await findTablesWithoutRls(db);
    for (const table of tablesWithoutRls) {
        violations.push(`Tabela em public sem RLS habilitado: public.${table}.`);
    }

    violations.push(...findDuplicateMigrationVersionsInDir(options?.migrationsDir));
    violations.push(...(await findDuplicateAppliedMigrations(db)));

    const profileOrgCheck = await checkProfilesOrganizationIdNotNull(db);
    if (!profileOrgCheck.ok && profileOrgCheck.reason) {
        violations.push(profileOrgCheck.reason);
    }

    const uninventoriedDefiners = await findUninventoriedSecurityDefinerFunctions(
        db,
        options?.inventory,
    );
    for (const fn of uninventoriedDefiners) {
        violations.push(`Função SECURITY DEFINER fora do inventário: ${fn.signature}.`);
    }

    if (violations.length > 0) {
        throw new Error(`CRM_DB_SCHEMA_GUARD_FAILED:\n- ${violations.join('\n- ')}`);
    }
}
