import { z } from 'zod';

const POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:']);
const HTTP_PROTOCOLS = new Set(['http:', 'https:']);

function isValidUrlWithProtocols(raw: string, allowedProtocols: ReadonlySet<string>): boolean {
    try {
        const parsed = new URL(raw);
        return allowedProtocols.has(parsed.protocol) && parsed.hostname.length > 0;
    } catch {
        return false;
    }
}

function normalizeOptionalString(value: unknown): unknown {
    if (typeof value !== 'string') {
        return value;
    }
    const trimmed = value.trim();
    return trimmed.length === 0 ? undefined : trimmed;
}

function requiredPostgresUrlSchema(varName: string) {
    return z
        .string({
            error: () => `${varName} é obrigatória.`,
        })
        .trim()
        .min(1, `${varName} é obrigatória.`)
        .refine(
            (value) => isValidUrlWithProtocols(value, POSTGRES_PROTOCOLS),
            `${varName} deve ser uma URL PostgreSQL válida (postgres:// ou postgresql://).`,
        );
}

function optionalPostgresUrlSchema(varName: string) {
    return z.preprocess(
        normalizeOptionalString,
        z
            .string()
            .refine(
                (value) => isValidUrlWithProtocols(value, POSTGRES_PROTOCOLS),
                `${varName} deve ser uma URL PostgreSQL válida (postgres:// ou postgresql://).`,
            )
            .optional(),
    );
}

function optionalHttpUrlSchema(varName: string) {
    return z.preprocess(
        normalizeOptionalString,
        z
            .string()
            .refine(
                (value) => isValidUrlWithProtocols(value, HTTP_PROTOCOLS),
                `${varName} deve ser uma URL HTTP/HTTPS válida.`,
            )
            .optional(),
    );
}

function optionalNonEmptyStringSchema(varName: string, minLength = 1) {
    return z.preprocess(
        normalizeOptionalString,
        z
            .string()
            .min(
                minLength,
                `${varName} deve ter pelo menos ${minLength} caractere(s) quando informada.`,
            )
            .optional(),
    );
}

function requiredPasswordSchema(varName: string) {
    return z
        .string({
            error: () => `${varName} é obrigatória.`,
        })
        .trim()
        .min(1, `${varName} é obrigatória.`);
}

const optionalUuidSchema = (varName: string) =>
    z.preprocess(
        normalizeOptionalString,
        z.string().uuid(`${varName} deve ser um GUID (UUID) válido do tenant Microsoft.`).optional(),
    );

/**
 * Variáveis de ambiente da arquitetura-alvo (ARCHITECTURE-SPINE.md — Structural Seed).
 *
 * Obrigatórias apenas nos contextos já ativos na história 3.1:
 * - Banco do app: `DATABASE_URL`
 * - Migrator: `DATABASE_URL_MIGRATOR` (via `migratorEnvSchema`)
 * - Bootstrap de papéis: senhas dos 5 papéis (via `bootstrapRolesEnvSchema`)
 *
 * Demais variáveis do spine permanecem opcionais com validação de formato quando
 * presentes até as histórias que as consomem. Variáveis de IA não fazem parte do contrato.
 */
export const structuralSeedOptionalEnvSchema = z.object({
    DATABASE_URL_MIGRATOR: optionalPostgresUrlSchema('DATABASE_URL_MIGRATOR'),
    DATABASE_URL_OPS: optionalPostgresUrlSchema('DATABASE_URL_OPS'),
    DATABASE_URL_BACKUP: optionalPostgresUrlSchema('DATABASE_URL_BACKUP'),
    S3_ENDPOINT: optionalHttpUrlSchema('S3_ENDPOINT'),
    S3_BUCKET: optionalNonEmptyStringSchema('S3_BUCKET'),
    S3_ACCESS_KEY_ID: optionalNonEmptyStringSchema('S3_ACCESS_KEY_ID'),
    S3_SECRET_ACCESS_KEY: optionalNonEmptyStringSchema('S3_SECRET_ACCESS_KEY'),
    S3_REGION: optionalNonEmptyStringSchema('S3_REGION'),
    BETTER_AUTH_SECRET: optionalNonEmptyStringSchema('BETTER_AUTH_SECRET', 32),
    BETTER_AUTH_URL: optionalHttpUrlSchema('BETTER_AUTH_URL'),
    MS_TENANT_ID: optionalUuidSchema('MS_TENANT_ID'),
    MS_CLIENT_ID: optionalNonEmptyStringSchema('MS_CLIENT_ID'),
    MS_CLIENT_SECRET: optionalNonEmptyStringSchema('MS_CLIENT_SECRET'),
    TOKEN_ENCRYPTION_KEY: optionalNonEmptyStringSchema('TOKEN_ENCRYPTION_KEY', 32),
    B2_ENDPOINT: optionalHttpUrlSchema('B2_ENDPOINT'),
    B2_BUCKET: optionalNonEmptyStringSchema('B2_BUCKET'),
    B2_KEY_ID: optionalNonEmptyStringSchema('B2_KEY_ID'),
    B2_APP_KEY: optionalNonEmptyStringSchema('B2_APP_KEY'),
    SEED_FILE: optionalNonEmptyStringSchema('SEED_FILE'),
});

export const backEnvSchema = structuralSeedOptionalEnvSchema.extend({
    DATABASE_URL: requiredPostgresUrlSchema('DATABASE_URL'),
    CRM_REQUEST_HASH_SECRET: optionalNonEmptyStringSchema('CRM_REQUEST_HASH_SECRET', 32),
    CRM_TRUSTED_PROXY: z.enum(['none', 'vercel']).optional(),
});

export const requestProtectionEnvSchema = z.object({
    CRM_REQUEST_HASH_SECRET: z.string({ error: 'CRM_REQUEST_HASH_SECRET é obrigatória.' })
        .trim().min(32, 'CRM_REQUEST_HASH_SECRET deve ter pelo menos 32 caracteres.'),
    CRM_TRUSTED_PROXY: z.enum(['none', 'vercel']).default('none'),
});

export const migratorEnvSchema = z.object({
    DATABASE_URL_MIGRATOR: requiredPostgresUrlSchema('DATABASE_URL_MIGRATOR'),
});

export const rpcEnvSchema = z.object({
    SITE_URL: z.string({ error: 'SITE_URL é obrigatória para a API do CRM.' }).trim()
        .refine((raw) => {
            if (!isValidUrlWithProtocols(raw, HTTP_PROTOCOLS)) return false;
            const url = new URL(raw);
            return !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash;
        }, 'SITE_URL deve ser uma origem HTTP/HTTPS sem caminho, credenciais, query ou fragmento.')
        .transform((raw) => new URL(raw).origin),
});

function requiredNonEmptyStringSchema(varName: string) {
    return z
        .string({
            error: () => `${varName} é obrigatória.`,
        })
        .trim()
        .min(1, `${varName} é obrigatória.`);
}

const S3_BUCKET_NAME_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

export const storageEnvSchema = z.object({
    S3_ENDPOINT: z
        .string({ error: () => 'S3_ENDPOINT é obrigatória.' })
        .trim()
        .min(1, 'S3_ENDPOINT é obrigatória.')
        .refine((raw) => {
            if (!isValidUrlWithProtocols(raw, HTTP_PROTOCOLS)) return false;
            const parsed = new URL(raw);
            return !parsed.username && !parsed.password && !parsed.search && !parsed.hash;
        }, 'S3_ENDPOINT deve ser uma URL HTTP/HTTPS válida sem credenciais, query ou fragmento.'),
    S3_BUCKET: requiredNonEmptyStringSchema('S3_BUCKET').refine(
        (value) => S3_BUCKET_NAME_RE.test(value),
        'S3_BUCKET deve conter entre 3 e 63 caracteres minúsculos, dígitos, ponto ou hífen.',
    ),
    S3_ACCESS_KEY_ID: requiredNonEmptyStringSchema('S3_ACCESS_KEY_ID'),
    S3_SECRET_ACCESS_KEY: requiredNonEmptyStringSchema('S3_SECRET_ACCESS_KEY'),
    S3_REGION: requiredNonEmptyStringSchema('S3_REGION'),
    S3_FORCE_PATH_STYLE: z
        .preprocess(
            normalizeOptionalString,
            z.enum(['true', 'false'], {
                error: () => 'S3_FORCE_PATH_STYLE deve ser "true" ou "false" quando informada.',
            }).optional(),
        )
        .transform((value) => value === 'true'),
});

export const bootstrapRolesEnvSchema = z.object({
    CRM_MIGRATOR_PASSWORD: requiredPasswordSchema('CRM_MIGRATOR_PASSWORD'),
    CRM_APP_PASSWORD: requiredPasswordSchema('CRM_APP_PASSWORD'),
    CRM_OPS_PASSWORD: requiredPasswordSchema('CRM_OPS_PASSWORD'),
    CRM_BACKUP_PASSWORD: requiredPasswordSchema('CRM_BACKUP_PASSWORD'),
});

const MICROSOFT_DISALLOWED_TENANTS = new Set(['common', 'organizations', 'consumers']);

export const microsoftAuthEnvSchema = z.object({
    BETTER_AUTH_SECRET: z
        .string({ error: () => 'BETTER_AUTH_SECRET é obrigatória.' })
        .trim()
        .min(32, 'BETTER_AUTH_SECRET deve ter pelo menos 32 caracteres.'),
    BETTER_AUTH_URL: z
        .string({ error: () => 'BETTER_AUTH_URL é obrigatória.' })
        .trim()
        .refine((raw) => {
            if (!isValidUrlWithProtocols(raw, HTTP_PROTOCOLS)) return false;
            const parsed = new URL(raw);
            return !parsed.username && !parsed.password && parsed.pathname === '/' && !parsed.search && !parsed.hash;
        }, 'BETTER_AUTH_URL deve ser uma origem HTTP/HTTPS válida sem caminho, credenciais, query ou fragmento.')
        .transform((raw) => new URL(raw).origin),
    MS_TENANT_ID: z
        .string({ error: () => 'MS_TENANT_ID é obrigatória.' })
        .trim()
        .refine(
            (value) => !MICROSOFT_DISALLOWED_TENANTS.has(value.toLowerCase()),
            'MS_TENANT_ID deve ser o GUID do tenant da Infodive, nunca "common", "organizations" ou "consumers".',
        )
        .pipe(z.uuid('MS_TENANT_ID deve ser um GUID (UUID) válido do tenant Microsoft.'))
        .transform((value) => value.toLowerCase()),
    MS_CLIENT_ID: requiredNonEmptyStringSchema('MS_CLIENT_ID'),
    MS_CLIENT_SECRET: requiredNonEmptyStringSchema('MS_CLIENT_SECRET'),
});

export type BackEnv = z.infer<typeof backEnvSchema>;
export type MigratorEnv = z.infer<typeof migratorEnvSchema>;
export type StorageEnv = z.infer<typeof storageEnvSchema>;
export type BootstrapRolesEnv = z.infer<typeof bootstrapRolesEnvSchema>;
export type MicrosoftAuthEnv = z.infer<typeof microsoftAuthEnvSchema>;

export const STRUCTURAL_SEED_ENV_KEYS = [
    'DATABASE_URL',
    'DATABASE_URL_MIGRATOR',
    'DATABASE_URL_OPS',
    'DATABASE_URL_BACKUP',
    'S3_ENDPOINT',
    'S3_BUCKET',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    'S3_REGION',
    'BETTER_AUTH_SECRET',
    'BETTER_AUTH_URL',
    'MS_TENANT_ID',
    'MS_CLIENT_ID',
    'MS_CLIENT_SECRET',
    'TOKEN_ENCRYPTION_KEY',
    'B2_ENDPOINT',
    'B2_BUCKET',
    'B2_KEY_ID',
    'B2_APP_KEY',
    'SEED_FILE',
] as const;

export class EnvValidationError extends Error {
    readonly context: string;
    readonly issues: ReadonlyArray<{ variable: string; message: string }>;

    constructor(context: string, issues: ReadonlyArray<{ variable: string; message: string }>) {
        const formattedIssues = issues
            .map((issue) => `- ${issue.variable}: ${issue.message}`)
            .join('\n');
        super(`Configuração de ambiente inválida (${context}):\n${formattedIssues}`);
        this.name = 'EnvValidationError';
        this.context = context;
        this.issues = issues;
    }
}

function parseWithSchema<TSchema extends z.ZodType>(
    context: string,
    schema: TSchema,
    rawEnv: Record<string, string | undefined>,
): z.infer<TSchema> {
    const result = schema.safeParse(rawEnv);
    if (result.success) {
        return result.data;
    }

    const issues = result.error.issues.map((issue) => ({
        variable: issue.path.length > 0 ? issue.path.join('.') : 'env',
        message: issue.message,
    }));

    throw new EnvValidationError(context, issues);
}

export function parseBackEnv(
    rawEnv: Record<string, string | undefined> = process.env,
): BackEnv {
    return parseWithSchema('back', backEnvSchema, rawEnv);
}

export function parseMigratorEnv(
    rawEnv: Record<string, string | undefined> = process.env,
): MigratorEnv {
    return parseWithSchema('migrator', migratorEnvSchema, rawEnv);
}

/** Independent of the database: only the allowed origin of the CRM API. */
export function parseRpcEnv(rawEnv: Record<string, string | undefined> = process.env) {
    return parseWithSchema('rpc', rpcEnvSchema, rawEnv);
}

/** Validated on demand for S3-compatible bucket access (MinIO local or Railway Bucket). */
export function parseStorageEnv(
    rawEnv: Record<string, string | undefined> = process.env,
): StorageEnv {
    return parseWithSchema('storage', storageEnvSchema, rawEnv);
}

export function parseRequestProtectionEnv(rawEnv: Record<string, string | undefined> = process.env) {
    return parseWithSchema('request-protection', requestProtectionEnvSchema, rawEnv);
}

export function parseBootstrapRolesEnv(
    rawEnv: Record<string, string | undefined> = process.env,
): BootstrapRolesEnv {
    return parseWithSchema('bootstrap-roles', bootstrapRolesEnvSchema, rawEnv);
}

/** Validated on demand for Better Auth + Microsoft Entra ID login (Story 4.1). */
export function parseMicrosoftAuthEnv(
    rawEnv: Record<string, string | undefined> = process.env,
): MicrosoftAuthEnv {
    return parseWithSchema('microsoft-auth', microsoftAuthEnvSchema, rawEnv);
}
