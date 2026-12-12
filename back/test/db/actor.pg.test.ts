import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool, PoolConfig } from 'pg';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ActorUnavailableError, createActorDatabase, type Actor, type ActorIdentity, type ActorTransaction } from '../../src/db/actor';
import { createProfile, findProfileById, listProfiles, updateProfile } from '../../src/repositories/profiles-repository';
import { pgDsn, useFoundationDatabase } from './pg-harness';

// Capture the real pool only in this test bundle to observe its reused physical
// connection outside withActor. The application never exports a raw client.
const { createdPools } = vi.hoisted(() => ({ createdPools: [] as Pool[] }));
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

describe.skipIf(!pgDsn)('profiles and actor isolation (PostgreSQL 18.7, Story 3.2)', () => {
    const database = useFoundationDatabase();
    database.onCleanup(async () => {
        // Includes pools hidden inside createActorDatabase. The control pool is
        // excluded by the harness; its lifetime covers DROP and advisory unlock.
        for (const pool of createdPools) database.registerPool(pool);
    });
    const orgA = randomUUID();
    const orgB = randomUUID();
    let ops: Pool;
    let appPool: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let adminA: Actor;
    let adminB: Actor;
    let sellerA: Actor;
    let operationsA: Actor;
    const fields = { name: 'Synthetic Profile', email: 'new@example.invalid', role: 'vendedor', status: 'active' } as const;

    async function seedProfile(organizationId: string, options: {
        role?: 'admin' | 'vendedor' | 'operacoes'; status?: 'active' | 'archived'; email?: string;
    } = {}) {
        const id = randomUUID();
        const email = options.email ?? `synthetic-${id}@example.invalid`;
        await ops.query(`INSERT INTO public.profiles (id, organization_id, name, email, role, status)
            VALUES ($1, $2, 'Synthetic Profile', $3, $4, $5)`,
        [id, organizationId, email, options.role ?? 'vendedor', options.status ?? 'active']);
        const identity: ActorIdentity = { authUserId: randomUUID(), msOid: randomUUID(), email };
        return { id, identity };
    }

    async function seedActor(organizationId: string, role: 'admin' | 'vendedor' | 'operacoes') {
        const profile = await seedProfile(organizationId, { role });
        return app.resolveActor(profile.identity);
    }

    beforeAll(async () => {
        ops = database.rolePool('crm_ops');
        await ops.query(`INSERT INTO public.organizations (id, name, slug)
            VALUES ($1, 'Synthetic A', $2), ($3, 'Synthetic B', $4)`, [orgA, orgA, orgB, orgB]);
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') }, maxConnections: 1 });
        appPool = createdPools.at(-1)!;
        database.onCleanup(app.close);
        adminA = await seedActor(orgA, 'admin');
        adminB = await seedActor(orgB, 'admin');
        sellerA = await seedActor(orgA, 'vendedor');
        operationsA = await seedActor(orgA, 'operacoes');
    });

    it('links the first login by case-insensitive email and preserves profile identity after email changes', async () => {
        const profile = await seedProfile(orgA);
        const actor = await app.resolveActor({ ...profile.identity, email: profile.identity.email!.toUpperCase() });
        expect(actor).toMatchObject({ userId: profile.id, organizationId: orgA, role: 'vendedor' });
        expect(Object.isFrozen(actor)).toBe(true);
        await expect(app.resolveActor({ ...profile.identity, email: 'changed@example.invalid' })).resolves.toEqual(actor);
        await expect(app.resolveActor({ ...profile.identity, email: null })).resolves.toEqual(actor);
        const linked = await ops.query('SELECT auth_user_id, ms_oid FROM public.profiles WHERE id = $1', [profile.id]);
        expect(linked.rows).toEqual([{ auth_user_id: profile.identity.authUserId, ms_oid: profile.identity.msOid }]);
    });

    it('never relinks an oid or auth identity through a matching email', async () => {
        const first = await seedProfile(orgA);
        const second = await seedProfile(orgB);
        await app.resolveActor(first.identity);
        await expect(app.resolveActor({ ...first.identity, msOid: randomUUID() })).rejects.toBeInstanceOf(ActorUnavailableError);
        await expect(app.resolveActor({ ...first.identity, authUserId: randomUUID() })).rejects.toBeInstanceOf(ActorUnavailableError);
        await expect(app.resolveActor({ ...second.identity, authUserId: first.identity.authUserId })).rejects.toBeInstanceOf(ActorUnavailableError);
        const untouched = await ops.query('SELECT auth_user_id, ms_oid FROM public.profiles WHERE id = $1', [second.id]);
        expect(untouched.rows).toEqual([{ auth_user_id: null, ms_oid: null }]);
        const actor = await app.resolveActor({ ...first.identity, email: second.identity.email });
        expect(actor.userId).toBe(first.id);
    });

    it('serializes concurrent first logins without overwriting the winning identity', async () => {
        const profile = await seedProfile(orgA);
        const otherApp = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(otherApp.close);
        const results = await Promise.all([
            app.resolveActor(profile.identity), otherApp.resolveActor(profile.identity),
        ]);
        expect(results.map((actor) => actor.userId)).toEqual([profile.id, profile.id]);

        const contested = await seedProfile(orgA);
        const identities = [contested.identity, { ...contested.identity, authUserId: randomUUID(), msOid: randomUUID() }];
        const claims = await Promise.allSettled([
            app.resolveActor(identities[0]), otherApp.resolveActor(identities[1]),
        ]);
        expect(claims.filter((claim) => claim.status === 'fulfilled')).toHaveLength(1);
        expect(claims.filter((claim) => claim.status === 'rejected')).toHaveLength(1);
        const bound = await ops.query('SELECT auth_user_id, ms_oid FROM public.profiles WHERE id = $1', [contested.id]);
        const winner = claims[0].status === 'fulfilled' ? identities[0] : identities[1];
        expect(bound.rows).toEqual([{ auth_user_id: winner.authUserId, ms_oid: winner.msOid }]);
    });

    it('refuses absent and archived profiles, and rechecks status before using an issued actor', async () => {
        await expect(app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email: 'missing@example.invalid' }))
            .rejects.toBeInstanceOf(ActorUnavailableError);
        const archived = await seedProfile(orgA, { status: 'archived' });
        await expect(app.resolveActor(archived.identity)).rejects.toBeInstanceOf(ActorUnavailableError);
        const active = await seedProfile(orgA);
        const actor = await app.resolveActor(active.identity);
        await ops.query(`UPDATE public.profiles SET status = 'archived' WHERE id = $1`, [active.id]);
        await expect(app.resolveActor(active.identity)).rejects.toBeInstanceOf(ActorUnavailableError);
        const callback = vi.fn();
        await expect(app.withActor(actor, callback)).rejects.toBeInstanceOf(ActorUnavailableError);
        expect(callback).not.toHaveBeenCalled();
    });

    it('rejects actors assembled by callers, including copies with a different organization', async () => {
        const callback = vi.fn();
        // Compile-time provenance: an object literal cannot satisfy Actor.
        // @ts-expect-error Only resolveActor can produce the private brand.
        const fabricated: Actor = { userId: adminA.userId, organizationId: orgB, role: 'admin' };
        await expect(app.withActor(fabricated, callback)).rejects.toBeInstanceOf(ActorUnavailableError);
        await expect(app.withActor({ ...adminA, organizationId: orgB }, callback)).rejects.toBeInstanceOf(ActorUnavailableError);
        expect(callback).not.toHaveBeenCalled();
    });

    it('allows repositories to read and write the actor organization and blocks reads and writes to B', async () => {
        const rows = await app.withActor(adminA, listProfiles);
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.every((row) => row.organization_id === orgA)).toBe(true);
        await expect(app.withActor(adminA, (tx) => findProfileById(tx, adminB.userId))).resolves.toBeUndefined();
        const created = await app.withActor(adminA, (tx) => createProfile(tx, fields));
        expect(created).toMatchObject({ organization_id: orgA, ...fields });
        await expect(app.withActor(adminA, (tx) => updateProfile(tx, created.id, { ...fields, name: 'Updated Synthetic' })))
            .resolves.toMatchObject({ name: 'Updated Synthetic' });
        await expect(app.withActor(adminA, (tx) => updateProfile(tx, adminB.userId, fields))).rejects.toThrow('sem permissão');
        await expect(app.withActor(adminA, (tx) => tx.execute(sql`INSERT INTO public.profiles
            (organization_id, name, email, role) VALUES (${orgB}::uuid, 'Forbidden', 'forbidden@example.invalid', 'vendedor')`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
        const stillB = await app.withActor(adminB, (tx) => findProfileById(tx, adminB.userId));
        expect(stillB).toMatchObject({ organization_id: orgB, role: 'admin', name: 'Synthetic Profile' });
    });

    it.each(['vendedor', 'operacoes'] as const)('refuses %s writes using the database role, including self-promotion', async (role) => {
        const actor = role === 'vendedor' ? sellerA : operationsA;
        await expect(app.withActor(actor, (tx) => createProfile(tx, { ...fields, email: `${role}@example.invalid` })))
            .rejects.toMatchObject({ cause: { code: '42501' } });
        await expect(app.withActor(actor, (tx) => updateProfile(tx, actor.userId, { ...fields, role: 'admin' })))
            .rejects.toMatchObject({ cause: { code: '42501', message: expect.stringContaining('sem permissão') } });
        const own = await app.withActor(actor, (tx) => findProfileById(tx, actor.userId));
        expect(own?.role).toBe(role);
    });

    it('does not trust the role cached in an actor after its database role changes', async () => {
        const actor = await seedActor(orgA, 'admin');
        await ops.query(`UPDATE public.profiles SET role = 'vendedor' WHERE id = $1`, [actor.userId]);
        expect(actor.role).toBe('admin');
        const work = vi.fn((tx: ActorTransaction) => createProfile(tx, { ...fields, email: 'demoted@example.invalid' }));
        await expect(app.withActor(actor, work)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN', status: 403 });
        expect(work).not.toHaveBeenCalled();
        expect((await ops.query(`SELECT id FROM public.profiles WHERE email = 'demoted@example.invalid'`)).rows).toEqual([]);
    });

    it('shows no rows outside withActor, including before the first transaction on a fresh connection', async () => {
        const freshPool = database.rolePool('crm_app', 1);
        for (const pool of [freshPool, appPool]) {
            expect((await pool.query('SELECT id FROM public.profiles')).rows).toEqual([]);
            expect((await pool.query('SELECT id FROM public.organizations')).rows).toEqual([]);
        }
        await expect(appPool.query(`INSERT INTO public.profiles (organization_id, name, email, role)
            VALUES ($1, 'No Actor', 'no-actor@example.invalid', 'admin')`, [orgA])).rejects.toMatchObject({ code: '42501' });
    });

    it('keeps both context settings transaction-local across A/B transactions on the same pool connection', async () => {
        const first = await app.withActor(adminA, async (tx) => {
            const context = await tx.execute(sql`SELECT pg_backend_pid() AS pid,
                current_setting('app.organization_id', true) AS org, current_setting('app.user_id', true) AS actor`);
            return context.rows[0];
        });
        expect(first).toMatchObject({ org: orgA, actor: adminA.userId });
        const between = await appPool.query(`SELECT pg_backend_pid() AS pid,
            NULLIF(current_setting('app.organization_id', true), '') AS org,
            NULLIF(current_setting('app.user_id', true), '') AS actor`);
        expect(between.rows).toEqual([{ pid: first.pid, org: null, actor: null }]);
        expect((await appPool.query('SELECT id FROM public.profiles')).rows).toEqual([]);
        const second = await app.withActor(adminB, async (tx) => {
            const context = await tx.execute(sql`SELECT pg_backend_pid() AS pid,
                current_setting('app.organization_id', true) AS org, current_setting('app.user_id', true) AS actor`);
            const rows = await listProfiles(tx);
            expect(rows.every((row) => row.organization_id === orgB)).toBe(true);
            return context.rows[0];
        });
        expect(second).toEqual({ pid: first.pid, org: orgB, actor: adminB.userId });
        expect((await appPool.query('SELECT id FROM public.profiles')).rows).toEqual([]);
        expect(appPool.totalCount).toBe(1);
    });

    it('rolls back writes and clears actor context when the case of use throws', async () => {
        const failure = new Error('Synthetic case of use failure');
        await expect(app.withActor(adminA, async (tx) => {
            await createProfile(tx, { ...fields, email: 'rollback@example.invalid' });
            throw failure;
        })).rejects.toBe(failure);
        expect((await ops.query(`SELECT id FROM public.profiles WHERE email = 'rollback@example.invalid'`)).rows).toEqual([]);
        const context = await appPool.query(`SELECT NULLIF(current_setting('app.organization_id', true), '') AS org,
            NULLIF(current_setting('app.user_id', true), '') AS actor`);
        expect(context.rows).toEqual([{ org: null, actor: null }]);
        expect((await appPool.query('SELECT id FROM public.profiles')).rows).toEqual([]);
    });

    it('enforces NOT NULL, FK, roles, statuses, global case-insensitive email and unique login identifiers', async () => {
        const profile = await seedProfile(orgA);
        await app.resolveActor(profile.identity);
        await expect(ops.query(`INSERT INTO public.profiles (organization_id, name, email, role)
            VALUES (NULL, 'Synthetic', 'null-org@example.invalid', 'admin')`)).rejects.toMatchObject({ code: '23502' });
        await expect(ops.query(`INSERT INTO public.profiles (organization_id, name, email, role)
            VALUES ($1, 'Synthetic', 'missing-org@example.invalid', 'admin')`, [randomUUID()])).rejects.toMatchObject({ code: '23503' });
        for (const [column, value] of [['role', 'manager'], ['status', 'pending']] as const) {
            await expect(ops.query(`UPDATE public.profiles SET ${column} = $1 WHERE id = $2`, [value, profile.id]))
                .rejects.toMatchObject({ code: '23514' });
        }
        await expect(seedProfile(orgB, { email: profile.identity.email!.toUpperCase() })).rejects.toMatchObject({ code: '23505' });
        const other = await seedProfile(orgB);
        await expect(ops.query(`UPDATE public.profiles SET auth_user_id = $1, ms_oid = $2 WHERE id = $3`,
            [profile.identity.authUserId, randomUUID(), other.id])).rejects.toMatchObject({ code: '23505' });
        await expect(ops.query(`UPDATE public.profiles SET auth_user_id = $1, ms_oid = $2 WHERE id = $3`,
            [randomUUID(), profile.identity.msOid, other.id])).rejects.toMatchObject({ code: '23505' });
    });

    it('grants only profile administration columns to crm_app and no DELETE of its organization', async () => {
        await expect(app.withActor(adminA, (tx) => tx.execute(sql`DELETE FROM public.organizations WHERE id = ${orgA}::uuid`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
        await expect(app.withActor(adminA, (tx) => tx.execute(sql`DELETE FROM public.profiles WHERE id = ${sellerA.userId}::uuid`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
        await expect(app.withActor(adminA, (tx) => tx.execute(sql`UPDATE public.profiles SET ms_oid = ${randomUUID()}::uuid
            WHERE id = ${sellerA.userId}::uuid`))).rejects.toMatchObject({ cause: { code: '42501' } });
        await expect(app.withActor(adminA, (tx) => tx.execute(sql`UPDATE public.profiles SET organization_id = ${orgB}::uuid
            WHERE id = ${sellerA.userId}::uuid`))).rejects.toMatchObject({ cause: { code: '42501' } });
        const publicPool = database.rolePool('crm_public');
        await expect(publicPool.query('SELECT * FROM public.profiles')).rejects.toMatchObject({ code: '42501' });
        await expect(publicPool.query('SELECT * FROM public.resolve_actor($1, $2, $3, $4)', [randomUUID(), randomUUID(), null, false]))
            .rejects.toMatchObject({ code: '42501' });
        const backupPool = database.rolePool('crm_backup');
        expect((await backupPool.query('SELECT DISTINCT organization_id FROM public.profiles')).rows).toHaveLength(2);
        await expect(backupPool.query(`UPDATE public.profiles SET name = 'Forbidden'`)).rejects.toMatchObject({ code: '42501' });
    });

    it('inventories every SECURITY DEFINER function and proves ownership, fixed search_path and no runtime ownership', async () => {
        const admin = database.rolePool();
        const tables = await admin.query(`SELECT c.relname, pg_get_userbyid(c.relowner) AS owner,
            c.relrowsecurity, c.relforcerowsecurity FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'profiles'`);
        expect(tables.rows).toEqual([{
            relname: 'profiles', owner: 'crm_migrator', relrowsecurity: true, relforcerowsecurity: false,
        }]);
        const functions = await admin.query(`SELECT n.nspname, p.proname, pg_get_userbyid(p.proowner) AS owner,
            p.proconfig, pg_get_function_identity_arguments(p.oid) AS args,
            has_function_privilege('crm_app', p.oid, 'EXECUTE') AS app_execute,
            EXISTS (SELECT 1 FROM aclexplode(p.proacl) acl WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE') AS everyone_execute
            FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema') ORDER BY n.nspname, p.proname`);
        expect(functions.rows).toEqual([{
            nspname: 'public', proname: 'account_has_won_sale', owner: 'crm_migrator', proconfig: ['search_path=""'],
            args: 'p_account uuid, p_exclude uuid', app_execute: true, everyone_execute: false,
        }, {
            nspname: 'public', proname: 'resolve_actor', owner: 'crm_migrator', proconfig: ['search_path=""'],
            args: 'p_auth_user_id text, p_oid uuid, p_email text, p_record_login boolean', app_execute: true, everyone_execute: false,
        }, {
            nspname: 'public', proname: 'transfer_account_seller', owner: 'crm_migrator', proconfig: ['search_path=""'],
            args: 'p_account uuid, p_new_seller uuid', app_execute: true, everyone_execute: false,
        }]);
        expect((await admin.query(`SELECT pg_get_userbyid(relowner) AS owner FROM pg_class
            WHERE relowner IN ('crm_app'::regrole, 'crm_public'::regrole) AND relkind IN ('r', 'p')`)).rows).toEqual([]);
    });
});
