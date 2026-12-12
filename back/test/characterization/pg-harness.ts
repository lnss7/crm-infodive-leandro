const ALLOWED_LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

export function validateLocalPostgresDsn(rawDsn: string): URL {
    let parsed: URL;
    try {
        parsed = new URL(rawDsn);
    } catch {
        throw new Error('CRM_PG_UNSAFE_TARGET: invalid PostgreSQL DSN');
    }

    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
        throw new Error(`CRM_PG_UNSAFE_TARGET: unsupported DSN protocol "${parsed.protocol}"`);
    }

    const normalizedHost = parsed.hostname.toLowerCase();
    if (!ALLOWED_LOCAL_HOSTS.has(normalizedHost)) {
        throw new Error(
            `CRM_PG_UNSAFE_TARGET: refusing non-local host "${parsed.hostname}" (only 127.0.0.1 or localhost allowed)`,
        );
    }

    if (!parsed.pathname || parsed.pathname === '/') {
        throw new Error('CRM_PG_UNSAFE_TARGET: DSN must include a database name');
    }

    return parsed;
}

export function resolveCharacterizationPgDsn(
    env: Record<string, string | undefined> = process.env,
): string | null {
    const raw = env.CRM_CHARACTERIZATION_PG_DSN?.trim();
    const required = env.CRM_CHARACTERIZATION_PG_REQUIRED === 'true';

    if (!raw) {
        if (required) {
            throw new Error(
                'CRM_PG_REQUIRED: CRM_CHARACTERIZATION_PG_DSN must be set when CRM_CHARACTERIZATION_PG_REQUIRED=true',
            );
        }
        return null;
    }

    validateLocalPostgresDsn(raw);
    return raw;
}
