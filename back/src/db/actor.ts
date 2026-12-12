import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { z } from 'zod';
import { rateLimitScopeSchema, type RateLimitScope } from '../contracts/request-protection';
import { CrmApiError } from '../contracts/api-rpc';
import { parseBackEnv } from '../lib/env';
import { logOperationalError } from '../lib/operational-telemetry';
import { incrementRateLimit } from '../repositories/rate-limit-repository';
import * as schema from './schema';
import { authAccount, authSession, betterAuthDrizzleSchema } from './schema/auth';

const actorBrand: unique symbol = Symbol('ResolvedActor');

/** Produced only from the trusted identity resolved by PostgreSQL (AD-16). */
export type Actor = Readonly<{
    userId: string;
    organizationId: string;
    role: 'admin' | 'vendedor' | 'operacoes';
    [actorBrand]: true;
}>;

const identitySchema = z.object({
    authUserId: z.string().trim().min(1),
    msOid: z.uuid(),
    email: z.email().trim().nullable(),
}).strict();

const resolvedActorSchema = z.object({
    profile_id: z.uuid(),
    organization_id: z.uuid(),
    role: z.enum(['admin', 'vendedor', 'operacoes']),
});

export type ActorIdentity = z.infer<typeof identitySchema>;

export interface ResolveActorOptions {
    /** True only during confirmed login callbacks; false (default) for per-request reads. */
    readonly recordLogin?: boolean;
}

type Database = ReturnType<typeof drizzle<typeof schema>>;
export type ActorTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export class ActorUnavailableError extends Error {
    constructor() {
        super('Usuário indisponível ou arquivado. Procure um administrador.');
        this.name = 'ActorUnavailableError';
    }
}

/** The pool and raw Drizzle client remain private; only transaction callbacks
 * and the inventoried identity function can access them. Env is validated here,
 * rather than on import. */
export function createActorDatabase(options: {
    env?: Record<string, string | undefined>;
    maxConnections?: number;
} = {}) {
    const env = parseBackEnv(options.env);
    const pool = new Pool({ connectionString: env.DATABASE_URL, max: options.maxConnections ?? 5 });
    pool.on('error', (error: Error) => logOperationalError('db.pool', error));
    const db = drizzle(pool, { schema });
    // AD-16: Better Auth shares the crm_app pool but is restricted to schema `auth`.
    // The raw Drizzle client remains private inside this module (AD-4).
    const authDb = drizzle(pool, { schema: betterAuthDrizzleSchema });
    const betterAuthAdapter = drizzleAdapter(authDb, {
        provider: 'pg',
        schema: betterAuthDrizzleSchema,
        transaction: true,
    });
    const issuedActors = new WeakSet<Actor>();

    async function resolveActor(
        identity: ActorIdentity,
        options: ResolveActorOptions = {},
    ): Promise<Actor> {
        const input = identitySchema.parse(identity);
        const recordLogin = options.recordLogin === true;
        const result = await db.execute(sql`SELECT profile_id, organization_id, role
            FROM public.resolve_actor(${input.authUserId}::text, ${input.msOid}::uuid, ${input.email}::text, ${recordLogin}::boolean)`);
        const parsed = resolvedActorSchema.safeParse(result.rows[0]);
        if (result.rows.length !== 1 || !parsed.success) throw new ActorUnavailableError();
        const actor: Actor = Object.freeze({
            userId: parsed.data.profile_id,
            organizationId: parsed.data.organization_id,
            role: parsed.data.role,
            [actorBrand]: true as const,
        });
        issuedActors.add(actor);
        return actor;
    }

    async function withActor<T>(actor: Actor, work: (tx: ActorTransaction) => Promise<T>): Promise<T> {
        // Also enforce provenance at runtime: a cast/spread or an actor from a
        // different pool must not turn client-supplied tenant IDs into authority.
        if (!issuedActors.has(actor)) throw new ActorUnavailableError();
        return db.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('app.organization_id', ${actor.organizationId}, true),
                set_config('app.user_id', ${actor.userId}, true)`);
            const active = await tx.query.profiles.findFirst({
                columns: { id: true, role: true },
                where: (profile, { and, eq }) => and(eq(profile.id, actor.userId), eq(profile.status, 'active')),
            });
            if (!active) throw new ActorUnavailableError();
            if (active.role !== actor.role) throw new CrmApiError('CRM_FORBIDDEN');
            return work(tx);
        });
    }

    /** Pre-auth counters have a separate, key-scoped transaction. Returning the
     * decision commits denied attempts too; callers throw 429 after commit. */
    async function consumeRateLimit(scope: RateLimitScope, keyHash: string): Promise<boolean> {
        rateLimitScopeSchema.parse(scope);
        z.string().regex(/^[a-f0-9]{64}$/).parse(keyHash);
        return db.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('app.rate_limit_scope', ${scope}, true),
                set_config('app.rate_limit_key', ${keyHash}, true)`);
            return incrementRateLimit(tx, scope, keyHash);
        });
    }

    async function findMicrosoftOidByAuthUserId(authUserId: string): Promise<string | null> {
        const trimmed = authUserId.trim();
        if (!trimmed) return null;
        const rows = await authDb
            .select({ accountId: authAccount.accountId })
            .from(authAccount)
            .where(and(eq(authAccount.userId, trimmed), eq(authAccount.providerId, 'microsoft')))
            .limit(1);
        return rows[0]?.accountId ?? null;
    }

    async function deleteAuthSessionByToken(token: string): Promise<void> {
        const trimmed = token.trim();
        if (!trimmed) return;
        await authDb.delete(authSession).where(eq(authSession.token, trimmed));
    }

    async function deleteAuthSessionsByUserId(authUserId: string): Promise<void> {
        const trimmed = authUserId.trim();
        if (!trimmed) return;
        await authDb.delete(authSession).where(eq(authSession.userId, trimmed));
    }

    return {
        resolveActor,
        withActor,
        consumeRateLimit,
        betterAuthAdapter,
        findMicrosoftOidByAuthUserId,
        deleteAuthSessionByToken,
        deleteAuthSessionsByUserId,
        close: () => pool.end(),
    };
}

let appDatabase: ReturnType<typeof createActorDatabase> | undefined;

function getAppDatabase() {
    return appDatabase ??= createActorDatabase();
}

/** Call with the server-verified provider identity, never request body claims. */
export function resolveActor(
    identity: ActorIdentity,
    options?: ResolveActorOptions,
): Promise<Actor> {
    return getAppDatabase().resolveActor(identity, options);
}

export function withActor<T>(actor: Actor, work: (tx: ActorTransaction) => Promise<T>): Promise<T> {
    return getAppDatabase().withActor(actor, work);
}

export function consumeRateLimit(scope: RateLimitScope, keyHash: string): Promise<boolean> {
    return getAppDatabase().consumeRateLimit(scope, keyHash);
}

/** Better Auth Drizzle adapter restricted to the `auth` schema (AD-4, AD-16). */
export function getBetterAuthAdapter() {
    return getAppDatabase().betterAuthAdapter;
}

export function findMicrosoftOidByAuthUserId(authUserId: string): Promise<string | null> {
    return getAppDatabase().findMicrosoftOidByAuthUserId(authUserId);
}

export function deleteAuthSessionByToken(token: string): Promise<void> {
    return getAppDatabase().deleteAuthSessionByToken(token);
}

export function deleteAuthSessionsByUserId(authUserId: string): Promise<void> {
    return getAppDatabase().deleteAuthSessionsByUserId(authUserId);
}
