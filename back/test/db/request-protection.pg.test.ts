import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool, PoolConfig } from 'pg';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createDomainRpcHandler, declareRpcOperation } from '../../src/api/rpc-handler';
import { CrmApiError, CRM_ERRORS } from '../../src/contracts/api-rpc';
import { createActorDatabase, type Actor, type ActorTransaction } from '../../src/db/actor';
import { hashRequestIdentifier } from '../../src/lib/request-hash';
import { createProfile, findProfileById } from '../../src/repositories/profiles-repository';
import { enforceLoginRateLimit } from '../../src/services/RateLimitService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

const { createdPools, logError } = vi.hoisted(() => ({ createdPools: [] as Pool[], logError: vi.fn() }));
vi.mock('../../src/lib/operational-telemetry', () => ({ logOperationalError: logError }));
vi.mock('pg', async (importOriginal) => {
    const pg = await importOriginal<typeof import('pg')>();
    const { trackPool } = await import('./pool-lifecycle');
    return { ...pg, Pool: class extends pg.Pool {
        constructor(config?: PoolConfig) {
            super(config);
            trackPool(this);
            createdPools.push(this);
        }
    } };
});

const ORIGIN = 'https://crm.example.invalid';
const SECRET = 'synthetic-request-hash-secret-not-for-use-outside-tests';
const schema = z.tuple([z.strictObject({ value: z.string() })]);
type Work = (tx: ActorTransaction, input: { value: string }) => Promise<unknown>;

function request(key: string | null, value = 'synthetic', op = 'save', origin = ORIGIN) {
    return new Request(`${ORIGIN}/api/crm/synthetic`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin, ...(key === null ? {} : { 'Idempotency-Key': key }) },
        body: JSON.stringify({ op, args: [{ value }] }) });
}

describe.skipIf(!pgDsn)('request protection (PostgreSQL 18.7, Story 3.5)', () => {
    const database = useFoundationDatabase();
    database.onCleanup(async () => { for (const pool of createdPools) database.registerPool(pool); });
    const orgA = randomUUID();
    const orgB = randomUUID();
    let root: Pool;
    let ops: Pool;
    let rawApp: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let actorA: Actor;
    let actorA2: Actor;
    let actorB: Actor;
    let seller: Actor;

    beforeEach(() => {
        vi.stubEnv('SITE_URL', ORIGIN);
        vi.stubEnv('CRM_REQUEST_HASH_SECRET', SECRET);
        vi.stubEnv('CRM_TRUSTED_PROXY', 'vercel');
        logError.mockClear();
    });
    afterEach(() => vi.unstubAllEnvs());

    async function seedActor(org: string, role = 'admin') {
        const id = randomUUID();
        const email = `synthetic-${id}@example.invalid`;
        await ops.query(`INSERT INTO public.profiles (id, organization_id, name, email, role)
            VALUES ($1, $2, 'Synthetic Actor', $3, $4)`, [id, org, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }

    beforeAll(async () => {
        root = database.rolePool(); ops = database.rolePool('crm_ops'); rawApp = database.rolePool('crm_app', 1);
        await ops.query(`INSERT INTO public.organizations (id, name, slug)
            VALUES ($1, 'Synthetic A', $2), ($3, 'Synthetic B', $4)`, [orgA, orgA, orgB, orgB]);
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(app.close);
        actorA = await seedActor(orgA); actorA2 = await seedActor(orgA); actorB = await seedActor(orgB);
        seller = await seedActor(orgA, 'vendedor');
    });

    function handlerFor(actor: Actor, work: Work, options: {
        authorize?: () => Promise<Actor>; op?: string; domain?: string;
    } = {}) {
        return createDomainRpcHandler(options.domain ?? 'synthetic', {
            [options.op ?? 'save']: declareRpcOperation({ schema, kind: 'write',
                idempotency: { authorize: options.authorize ?? (async () => actor) }, handler: work }),
        }, { withActor: app.withActor });
    }

    async function cached(key: string) {
        return (await ops.query(`SELECT * FROM public.idempotency_keys WHERE key_hash = $1`,
            [hashRequestIdentifier(SECRET, 'idempotency-key', key)])).rows;
    }

    async function createSyntheticProfile(tx: ActorTransaction, input: { value: string }) {
        return createProfile(tx, { name: 'Synthetic Profile', email: input.value, role: 'vendedor', status: 'active' });
    }

    it('replays the exact full public response and creates one real profile and one audit event', async () => {
        const key = randomUUID(); const email = `repeat-${randomUUID()}@example.invalid`;
        const work = vi.fn(createSyntheticProfile);
        const handle = handlerFor(actorA, work);
        const first = await handle(request(key, email));
        const second = await handle(request(key, email));
        expect(first.status).toBe(200); expect(second.status).toBe(200);
        const body = await first.text();
        expect(await second.text()).toBe(body);
        const profileId = JSON.parse(body).data.id;
        expect(work).toHaveBeenCalledOnce();
        expect((await ops.query('SELECT id FROM public.profiles WHERE email = $1', [email])).rows).toHaveLength(1);
        expect((await ops.query(`SELECT id FROM public.audit_events WHERE entity_id = $1 AND action = 'profile.created'`, [profileId])).rows).toHaveLength(1);
        const rows = await cached(key);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ organization_id: orgA, actor_id: actorA.userId, operation: 'synthetic.save',
            response_body: body, response_status: 200 });
        expect(rows[0].expires_at.getTime() - rows[0].created_at.getTime()).toBe(24 * 60 * 60 * 1000);
        expect(rows[0].key_hash).not.toContain(key);
        expect(first.headers.get('cache-control')).toBe('private, no-store');
    });

    it('executes simultaneous same-key requests once, across multiple pool connections', async () => {
        const key = randomUUID(); const email = `parallel-${randomUUID()}@example.invalid`;
        let release!: () => void; let entered!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        const started = new Promise<void>((resolve) => { entered = resolve; });
        const work = vi.fn(async (tx: ActorTransaction, input: { value: string }) => {
            entered(); await gate; return createSyntheticProfile(tx, input);
        });
        const handle = handlerFor(actorA, work);
        const first = handle(request(key, email));
        await started;
        const others = Array.from({ length: 9 }, () => handle(request(key, email)));
        release();
        const responses = await Promise.all([first, ...others]);
        expect(responses.every((response) => response.status === 200)).toBe(true);
        const bodies = await Promise.all(responses.map((response) => response.text()));
        expect(new Set(bodies).size).toBe(1); expect(work).toHaveBeenCalledOnce();
        expect((await cached(key))).toHaveLength(1);
    });

    it('rejects a different body with CRM_CONFLICT and preserves the first response', async () => {
        const key = randomUUID(); const work = vi.fn(async () => randomUUID());
        const handle = handlerFor(actorA, work);
        const original = await (await handle(request(key, 'first'))).text();
        const conflict = await handle(request(key, 'second'));
        expect(conflict.status).toBe(409);
        expect(await conflict.json()).toEqual({ ok: false, error: { code: 'CRM_CONFLICT', message: 'Idempotency-Key já usada com outros dados.' } });
        expect(await (await handle(request(key, 'first'))).text()).toBe(original);
        expect(work).toHaveBeenCalledOnce();
    });

    it('scopes the same key independently by organization, user and operation', async () => {
        const key = randomUUID(); const work = vi.fn(async () => randomUUID());
        const responses = await Promise.all([
            handlerFor(actorA, work)(request(key)), handlerFor(actorA2, work)(request(key)),
            handlerFor(actorB, work)(request(key)), handlerFor(actorA, work, { op: 'other' })(request(key, 'synthetic', 'other')),
        ]);
        expect(responses.every((response) => response.status === 200)).toBe(true);
        expect(new Set(await Promise.all(responses.map((response) => response.text()))).size).toBe(4);
        expect(work).toHaveBeenCalledTimes(4); expect(await cached(key)).toHaveLength(4);
    });

    it.each([null, '', 'with spaces', 'a,b', 'x'.repeat(201)])('refuses an absent/invalid key (%s) before auth or work', async (key) => {
        const work = vi.fn(async () => null); const authorize = vi.fn(async () => actorA);
        const response = await handlerFor(actorA, work, { authorize })(request(key));
        expect(response.status).toBe(400); expect((await response.json()).error.code).toBe('CRM_VALIDATION');
        expect(work).not.toHaveBeenCalled(); expect(authorize).not.toHaveBeenCalled();
    });

    it('validates the contract and Origin before touching the cache or business action', async () => {
        const work = vi.fn(async () => null); const key = randomUUID();
        const handle = handlerFor(actorA, work);
        const invalid = request(key);
        const wrong = new Request(invalid.url, { method: 'POST', headers: invalid.headers,
            body: JSON.stringify({ op: 'save', args: [{ value: 'synthetic', injected: true }] }) });
        expect((await handle(wrong)).status).toBe(400);
        expect((await handle(request(key, 'synthetic', 'save', 'https://forged.example.invalid'))).status).toBe(403);
        expect(work).not.toHaveBeenCalled(); expect(await cached(key)).toHaveLength(0);
    });

    it('rechecks authorization before a replay and refuses a revoked permission', async () => {
        const key = randomUUID(); const actor = await seedActor(orgA);
        const authorize = vi.fn(async () => {
            const current = await app.withActor(actor, (tx) => findProfileById(tx, actor.userId));
            if (current?.role !== 'admin') throw new CrmApiError('CRM_FORBIDDEN');
            return actor;
        });
        const work = vi.fn(async () => 'synthetic-result');
        const handle = handlerFor(actor, work, { authorize });
        expect((await handle(request(key))).status).toBe(200);
        await ops.query(`UPDATE public.profiles SET role = 'vendedor' WHERE id = $1`, [actor.userId]);
        const response = await handle(request(key));
        expect(response.status).toBe(403); expect((await response.json()).error.code).toBe('CRM_FORBIDDEN');
        expect(authorize).toHaveBeenCalledTimes(2); expect(work).toHaveBeenCalledOnce();
    });

    it('refuses a seller in server authorization before the action/cache (NFR-2)', async () => {
        const key = randomUUID(); const work = vi.fn(createSyntheticProfile);
        const authorize = async () => {
            const current = await app.withActor(seller, (tx) => findProfileById(tx, seller.userId));
            if (current?.role !== 'admin') throw new CrmApiError('CRM_FORBIDDEN');
            return seller;
        };
        const response = await handlerFor(seller, work, { authorize })(request(key, `denied-${randomUUID()}@example.invalid`));
        expect(response.status).toBe(403); expect((await response.json()).error.code).toBe('CRM_FORBIDDEN');
        expect(work).not.toHaveBeenCalled(); expect(await cached(key)).toHaveLength(0);
    });

    it('also refuses unauthorized writes at RLS when a domain authorization callback is incomplete', async () => {
        const key = randomUUID(); const email = `seller-${randomUUID()}@example.invalid`;
        const response = await handlerFor(seller, createSyntheticProfile)(request(key, email));
        expect(response.status).toBe(500); expect((await response.json()).error.code).toBe('CRM_INTERNAL');
        expect(await cached(key)).toHaveLength(0);
        expect((await ops.query('SELECT id FROM public.profiles WHERE email = $1', [email])).rows).toHaveLength(0);
    });

    it('replays multipart requests independent of boundaries, rejecting changed file bytes', async () => {
        const key = randomUUID();
        const work = vi.fn(async (_tx: ActorTransaction, form: FormData) => (form.get('file') as File).text());
        const handle = createDomainRpcHandler('synthetic', { upload: declareRpcOperation({
            schema: z.tuple([z.instanceof(FormData)]), kind: 'write',
            idempotency: { authorize: async () => actorA }, handler: work,
        }) }, { withActor: app.withActor });
        function upload(bytes: string) {
            const form = new FormData(); form.set('__op', 'upload');
            form.set('file', new File([bytes], 'synthetic.txt', { type: 'text/plain' }));
            return new Request(`${ORIGIN}/api/upload`, { method: 'POST', body: form,
                headers: { Origin: ORIGIN, 'Idempotency-Key': key } });
        }
        const first = await handle(upload('synthetic bytes')); const second = await handle(upload('synthetic bytes'));
        expect(first.status).toBe(200); expect(await second.text()).toBe(await first.text());
        const conflict = await handle(upload('changed synthetic bytes'));
        expect(conflict.status).toBe(409); expect((await conflict.json()).error.code).toBe('CRM_CONFLICT');
        expect(work).toHaveBeenCalledOnce();
    });

    it('rolls back business/audit before replaying a typed 4xx response', async () => {
        const key = randomUUID(); const email = `business-${randomUUID()}@example.invalid`;
        const work = vi.fn(async (tx: ActorTransaction, input: { value: string }) => {
            await createSyntheticProfile(tx, input);
            throw new CrmApiError('CRM_CONFLICT', 'Regra sintética recusada.');
        });
        const handle = handlerFor(actorA, work);
        const first = await handle(request(key, email)); const second = await handle(request(key, email));
        expect(first.status).toBe(409); expect(await second.text()).toBe(await first.text());
        expect(work).toHaveBeenCalledOnce(); expect(await cached(key)).toHaveLength(1);
        expect((await ops.query('SELECT id FROM public.profiles WHERE email = $1', [email])).rows).toHaveLength(0);
        expect((await ops.query(`SELECT id FROM public.audit_events WHERE "after" ->> 'email' = $1`, [email])).rows).toHaveLength(0);
    });

    it('does not cache unexpected failures and rolls back the profile and its audit', async () => {
        const key = randomUUID(); const email = `unexpected-${randomUUID()}@example.invalid`;
        const work = vi.fn(async (tx: ActorTransaction, input: { value: string }) => {
            await createSyntheticProfile(tx, input); throw new Error('Synthetic private failure');
        });
        const handle = handlerFor(actorA, work);
        for (let attempt = 0; attempt < 2; attempt++) {
            const response = await handle(request(key, email));
            expect(response.status).toBe(500);
            expect(await response.json()).toEqual({ ok: false, error: { code: 'CRM_INTERNAL', message: CRM_ERRORS.CRM_INTERNAL.message } });
        }
        expect(work).toHaveBeenCalledTimes(2); expect(logError).toHaveBeenCalledTimes(2);
        expect(await cached(key)).toHaveLength(0);
        expect((await ops.query('SELECT id FROM public.profiles WHERE email = $1', [email])).rows).toHaveLength(0);
        expect((await ops.query(`SELECT id FROM public.audit_events WHERE "after" ->> 'email' = $1`, [email])).rows).toHaveLength(0);
    });

    it('rolls back the real action/audit if storing the response fails a database constraint', async () => {
        const key = randomUUID(); const email = `cache-failure-${randomUUID()}@example.invalid`;
        // The registry name exceeds the cache column constraint; the real
        // profile action succeeds first, so the final cache INSERT must undo it.
        const response = await handlerFor(actorA, createSyntheticProfile, { domain: 'synthetic'.repeat(30) })(request(key, email));
        expect(response.status).toBe(500); expect((await response.json()).error.code).toBe('CRM_INTERNAL');
        expect(await cached(key)).toHaveLength(0);
        expect((await ops.query('SELECT id FROM public.profiles WHERE email = $1', [email])).rows).toHaveLength(0);
        expect((await ops.query(`SELECT id FROM public.audit_events WHERE "after" ->> 'email' = $1`, [email])).rows).toHaveLength(0);
    });

    it.each([{ details: 'Synthetic private row' }, { hint: 'Synthetic private schema' }, { cause: { code: '23505' } }])
        ('sanitizes typed errors containing database details and never caches them: %j', async (details) => {
            const key = randomUUID();
            const error = Object.assign(new CrmApiError('CRM_CONFLICT', 'Synthetic private failure'), details);
            const work = vi.fn(async () => { throw error; });
            const handle = handlerFor(actorA, work);
            for (let attempt = 0; attempt < 2; attempt++) {
                const response = await handle(request(key));
                expect(response.status).toBe(500);
                expect(await response.json()).toEqual({ ok: false, error: { code: 'CRM_INTERNAL', message: CRM_ERRORS.CRM_INTERNAL.message } });
            }
            expect(work).toHaveBeenCalledTimes(2); expect(await cached(key)).toHaveLength(0);
            expect(logError).toHaveBeenCalledTimes(2);
        });

    it('expires after 24 hours and deletes an expired response before reusing its key', async () => {
        const key = randomUUID(); const work = vi.fn(async () => randomUUID());
        const handle = handlerFor(actorA, work);
        const first = await (await handle(request(key))).text();
        const [old] = await cached(key);
        await root.query(`UPDATE public.idempotency_keys SET expires_at = statement_timestamp() - interval '1 second' WHERE id = $1`, [old.id]);
        const second = await handle(request(key));
        expect(second.status).toBe(200); expect(await second.text()).not.toBe(first);
        expect(work).toHaveBeenCalledTimes(2);
        const rows = await cached(key); expect(rows).toHaveLength(1); expect(rows[0].id).not.toBe(old.id);
    });

    it('hides cached responses outside context and across organizations/users, with immutable live rows', async () => {
        const key = randomUUID(); await handlerFor(actorA, async () => 'private synthetic result')(request(key));
        const [row] = await cached(key);
        expect((await rawApp.query('SELECT id FROM public.idempotency_keys')).rows).toEqual([]);
        for (const other of [actorA2, actorB]) {
            const result = await app.withActor(other, (tx) => tx.execute(sql`SELECT id FROM public.idempotency_keys WHERE id = ${row.id}::uuid`));
            expect(result.rows).toEqual([]);
            const removed = await app.withActor(other, (tx) => tx.execute(sql`DELETE FROM public.idempotency_keys WHERE id = ${row.id}::uuid`));
            expect(removed.rowCount).toBe(0);
        }
        const removed = await app.withActor(actorA, (tx) => tx.execute(sql`DELETE FROM public.idempotency_keys WHERE id = ${row.id}::uuid`));
        expect(removed.rowCount).toBe(0);
        await expect(app.withActor(actorA, (tx) => tx.execute(sql`UPDATE public.idempotency_keys SET response_body = '{}' WHERE id = ${row.id}::uuid`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
        await expect(app.withActor(actorA, (tx) => tx.execute(sql`INSERT INTO public.idempotency_keys
            (organization_id, actor_id, operation, key_hash, request_hash, response_status, response_body)
            VALUES (${orgB}::uuid, ${actorB.userId}::uuid, 'forged', ${row.key_hash}, ${row.request_hash}, 200, '{}')`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
    });

    it.each([['login', 10, 900]] as const)
        ('enforces the NFR-3 %s threshold of %i per %is, atomically', async (scope, limit, windowSeconds) => {
        const hash = hashRequestIdentifier(SECRET, `rate-limit:${scope}`, randomUUID());
        const results = await Promise.all(Array.from({ length: limit + 5 }, () => app.consumeRateLimit(scope, hash)));
        expect(results.filter(Boolean)).toHaveLength(limit);
        expect(results.filter((allowed) => !allowed)).toHaveLength(5);
        const rows = (await ops.query(`SELECT * FROM public.rate_limit_counters WHERE scope = $1 AND key_hash = $2`, [scope, hash])).rows;
        expect(rows).toHaveLength(1); expect(rows[0].request_count).toBe(limit + 1);
        expect(rows[0].expires_at.getTime() - rows[0].window_start.getTime()).toBe(24 * 60 * 60 * 1000);
        expect(rows[0].window_start.getTime() % (windowSeconds * 1000)).toBe(0);
        expect(await app.consumeRateLimit(scope, hashRequestIdentifier(SECRET, 'other', randomUUID()))).toBe(true);
    });

    it('ignores a previous fixed window', async () => {
        const hash = hashRequestIdentifier(SECRET, 'rate-limit:synthetic', randomUUID());
        await app.consumeRateLimit('login', hash);
        await root.query(`UPDATE public.rate_limit_counters SET window_start = window_start - interval '15 minutes', request_count = 11
            WHERE scope = 'login' AND key_hash = $1`, [hash]);
        expect(await app.consumeRateLimit('login', hash)).toBe(true);
        // One row for the old fixed window (kept until it expires) and one for the new window, counted from 1.
        const rows = (await ops.query(`SELECT window_start, request_count FROM public.rate_limit_counters
            WHERE key_hash = $1 ORDER BY window_start`, [hash])).rows;
        expect(rows).toHaveLength(2);
        expect(rows[1].request_count).toBe(1);
    });

    it('returns the CRM_RATE_LIMITED envelope and stores only an HMAC for a trusted IP', async () => {
        const ip = '192.0.2.35';
        const incoming = new Request(`${ORIGIN}/api/login`, { headers: { 'x-vercel-forwarded-for': ip, 'x-forwarded-for': '198.51.100.1' } });
        const handle = createDomainRpcHandler('synthetic-login', { start: declareRpcOperation({ schema: z.tuple([]), kind: 'read',
            handler: async () => { await enforceLoginRateLimit(incoming, app.consumeRateLimit); return 'allowed'; } }) });
        for (let i = 0; i < 10; i++) expect((await handle(new Request(`${ORIGIN}/api/login`, { method: 'POST', body: '{"op":"start"}' }))).status).toBe(200);
        const response = await handle(new Request(`${ORIGIN}/api/login`, { method: 'POST', body: '{"op":"start"}' }));
        expect(response.status).toBe(429);
        expect(await response.json()).toEqual({ ok: false, error: { code: 'CRM_RATE_LIMITED', message: CRM_ERRORS.CRM_RATE_LIMITED.message } });
        const hash = hashRequestIdentifier(SECRET, 'rate-limit:login', ip);
        const rows = (await ops.query('SELECT * FROM public.rate_limit_counters WHERE key_hash = $1', [hash])).rows;
        expect(rows).toHaveLength(1); expect(rows[0].key_hash).toMatch(/^[a-f0-9]{64}$/);
        expect(JSON.stringify(rows)).not.toContain(ip); expect(JSON.stringify(rows)).not.toContain('198.51.100.1');
    });

    it('does not leak counter context between transactions on a size-one pool', async () => {
        const single = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') }, maxConnections: 1 });
        const pool = createdPools.at(-1)!; database.onCleanup(single.close);
        const hash = hashRequestIdentifier(SECRET, 'counter', randomUUID());
        await single.consumeRateLimit('login', hash);
        expect((await pool.query('SELECT id FROM public.rate_limit_counters')).rows).toEqual([]);
        const context = await pool.query(`SELECT NULLIF(current_setting('app.rate_limit_key', true), '') AS key,
            NULLIF(current_setting('app.rate_limit_scope', true), '') AS scope`);
        expect(context.rows).toEqual([{ key: null, scope: null }]);
        await single.consumeRateLimit('login', hash);
        expect((await pool.query('SELECT id FROM public.rate_limit_counters')).rows).toEqual([]);
        expect(pool.totalCount).toBe(1);
    });

    it('refuses counter reads/writes with no context or a different key, including attempted resets', async () => {
        const hash = hashRequestIdentifier(SECRET, 'counter', randomUUID());
        await app.consumeRateLimit('login', hash);
        expect((await rawApp.query('SELECT id FROM public.rate_limit_counters')).rows).toEqual([]);
        await expect(rawApp.query(`INSERT INTO public.rate_limit_counters (scope, key_hash, window_start, request_count, expires_at)
            VALUES ('login', $1, now(), 1, now() + interval '24 hours')`, [hash])).rejects.toMatchObject({ code: '42501' });
        const client = await rawApp.connect();
        try {
            await client.query('BEGIN');
            await client.query(`SELECT set_config('app.rate_limit_scope', 'login', true), set_config('app.rate_limit_key', $1, true)`, ['a'.repeat(64)]);
            expect((await client.query('SELECT id FROM public.rate_limit_counters WHERE key_hash = $1', [hash])).rows).toEqual([]);
            expect((await client.query('UPDATE public.rate_limit_counters SET request_count = 1 WHERE key_hash = $1', [hash])).rowCount).toBe(0);
            expect((await client.query('DELETE FROM public.rate_limit_counters WHERE key_hash = $1', [hash])).rowCount).toBe(0);
            await client.query('ROLLBACK');
        } finally { client.release(); }
    });

    it('cleans expired counters opportunistically, and permits global expiry maintenance only to ops', async () => {
        const hash = hashRequestIdentifier(SECRET, 'counter', randomUUID());
        await app.consumeRateLimit('login', hash);
        const old = (await ops.query('SELECT id FROM public.rate_limit_counters WHERE key_hash = $1', [hash])).rows[0];
        await root.query(`UPDATE public.rate_limit_counters SET expires_at = now() - interval '1 second' WHERE id = $1`, [old.id]);
        await app.consumeRateLimit('login', hash);
        const current = (await ops.query('SELECT id FROM public.rate_limit_counters WHERE key_hash = $1', [hash])).rows;
        expect(current).toHaveLength(1); expect(current[0].id).not.toBe(old.id);

        const key = randomUUID(); await handlerFor(actorB, async () => 'expired')(request(key));
        const [expired] = await cached(key);
        await root.query(`UPDATE public.idempotency_keys SET expires_at = now() - interval '1 second' WHERE id = $1`, [expired.id]);
        expect((await rawApp.query('DELETE FROM public.idempotency_keys WHERE expires_at <= statement_timestamp()')).rowCount).toBe(0);
        expect((await ops.query('DELETE FROM public.idempotency_keys WHERE expires_at <= statement_timestamp()')).rowCount).toBeGreaterThanOrEqual(1);
        expect(await cached(key)).toHaveLength(0);
    });

    it.each(['idempotency_keys', 'rate_limit_counters'] as const)('has FORCE RLS and minimal grants on %s, without additional SECURITY DEFINER', async (table) => {
        const metadata = await root.query(`SELECT relrowsecurity, relforcerowsecurity, pg_get_userbyid(relowner) AS owner
            FROM pg_class WHERE oid = $1::regclass`, [`public.${table}`]);
        expect(metadata.rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true, owner: 'crm_migrator' }]);
        await expect(rawApp.query(`TRUNCATE public.${table}`)).rejects.toMatchObject({ code: '42501' });
        await expect(ops.query(`UPDATE public.${table} SET updated_at = now()`)).rejects.toMatchObject({ code: '42501' });
        const publicPool = database.rolePool('crm_public'); const backup = database.rolePool('crm_backup');
        await expect(publicPool.query(`SELECT id FROM public.${table}`)).rejects.toMatchObject({ code: '42501' });
        expect((await backup.query(`SELECT id FROM public.${table}`)).rowCount).toBeGreaterThan(0);
        await expect(backup.query(`DELETE FROM public.${table}`)).rejects.toMatchObject({ code: '42501' });
        const functions = await root.query(`SELECT proname FROM pg_proc WHERE prosecdef AND pronamespace = 'public'::regnamespace ORDER BY proname`);
        expect(functions.rows).toEqual([{ proname: 'account_has_won_sale' }, { proname: 'resolve_actor' }, { proname: 'transfer_account_seller' }]);
    });
});
