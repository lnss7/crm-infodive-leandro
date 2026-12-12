import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool, PoolClient, PoolConfig } from 'pg';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import type { auditEvents } from '../../src/db/schema';
import { auditEventSchema, type AuditEventInput } from '../../src/contracts/audit-event';
import { appendAuditEvent, listAuditEvents } from '../../src/repositories/audit-events-repository';
import { createProfile, updateProfile } from '../../src/repositories/profiles-repository';
import { pgDsn, useFoundationDatabase } from './pg-harness';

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

async function withSettings<T>(pool: Pool, userId: string | null, organizationId: string | null,
    work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('app.user_id', $1, true), set_config('app.organization_id', $2, true)`,
            [userId ?? '', organizationId ?? '']);
        const result = await work(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

describe.skipIf(!pgDsn)('transactional audit (PostgreSQL 18.7, Story 3.4)', () => {
    const database = useFoundationDatabase();
    database.onCleanup(async () => { for (const pool of createdPools) database.registerPool(pool); });
    const orgA = randomUUID();
    const orgB = randomUUID();
    let ops: Pool;
    let admin: Pool;
    let rawApp: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let actorA: Actor;
    let actorB: Actor;
    let sellerA: Actor;
    const profileFields = { name: 'Synthetic Profile', email: 'profile@example.invalid', role: 'vendedor', status: 'active' } as const;

    async function seedProfile(org: string, role: 'admin' | 'vendedor' | 'operacoes' = 'vendedor', status = 'active') {
        const id = randomUUID();
        const email = `synthetic-${id}@example.invalid`;
        await ops.query(`INSERT INTO public.profiles (id, organization_id, name, email, role, status)
            VALUES ($1, $2, 'Synthetic Profile', $3, $4, $5)`, [id, org, email, role, status]);
        return { id, identity: { authUserId: randomUUID(), msOid: randomUUID(), email } };
    }

    async function eventsFor(id: string) {
        const result = await ops.query<typeof auditEvents.$inferSelect>(`SELECT * FROM public.audit_events WHERE entity_id = $1 ORDER BY occurred_at, id`, [id]);
        return result.rows;
    }

    beforeAll(async () => {
        ops = database.rolePool('crm_ops'); admin = database.rolePool(); rawApp = database.rolePool('crm_app');
        await ops.query(`INSERT INTO public.organizations (id, name, slug)
            VALUES ($1, 'Synthetic A', $2), ($3, 'Synthetic B', $4)`, [orgA, orgA, orgB, orgB]);
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(app.close);
        const first = await seedProfile(orgA, 'admin');
        const second = await seedProfile(orgB, 'admin');
        const seller = await seedProfile(orgA);
        actorA = await app.resolveActor(first.identity);
        actorB = await app.resolveActor(second.identity);
        sellerA = await app.resolveActor(seller.identity);
    });

    it('creates and edits a real profile with its audit events in the service transaction', async () => {
        const created = await app.withActor(actorA, async (tx) => {
            const profile = await createProfile(tx, profileFields);
            const events = (await listAuditEvents(tx)).filter((event) => event.entity_id === profile.id);
            expect(events).toHaveLength(1);
            expect(auditEventSchema.safeParse(events[0]).success).toBe(true);
            expect(events[0]).toMatchObject({ action: 'profile.created', organization_id: orgA, actor_id: actorA.userId,
                before: null, after: { role: 'vendedor', status: 'active', email: profileFields.email } });
            return profile;
        });
        const updated = await app.withActor(actorA, (tx) => updateProfile(tx, created.id, {
            ...profileFields, name: 'Changed Synthetic', email: 'changed@example.invalid', role: 'operacoes', status: 'archived',
        }));
        expect(updated.role).toBe('operacoes');
        const events = await eventsFor(created.id);
        expect(events).toHaveLength(2);
        const edit = events.find((event) => event.action === 'profile.updated');
        expect(edit).toMatchObject({ actor_id: actorA.userId, organization_id: orgA,
            before: { role: 'vendedor', status: 'active', email: profileFields.email },
            after: { role: 'operacoes', status: 'archived', email: 'changed@example.invalid',
                changed_fields: ['name', 'email', 'role', 'status'] } });
        for (const event of events) {
            expect(event.before ?? {}).not.toHaveProperty('name'); expect(event.after).not.toHaveProperty('name');
            expect(event.after).not.toHaveProperty('auth_user_id'); expect(event.after).not.toHaveProperty('ms_oid');
            expect(event.occurred_at).toBeInstanceOf(Date);
        }
    });

    it('omits unchanged email from both update snapshots while recording the changed field names', async () => {
        const target = await seedProfile(orgA);
        await app.withActor(actorA, (tx) => updateProfile(tx, target.id, { ...profileFields, email: target.identity.email, name: 'New Synthetic Name' }));
        const [event] = await eventsFor(target.id);
        expect(event.before).not.toHaveProperty('email'); expect(event.after).not.toHaveProperty('email');
        expect(event.after?.changed_fields).toEqual(['name']);
    });

    it('rolls back the action and its already-inserted audit if a service fails afterwards', async () => {
        let id = '';
        const failure = new Error('Synthetic service failure');
        await expect(app.withActor(actorA, async (tx) => {
            const profile = await createProfile(tx, { ...profileFields, email: 'rollback@example.invalid' });
            id = profile.id;
            expect((await listAuditEvents(tx)).filter((event) => event.entity_id === id)).toHaveLength(1);
            throw failure;
        })).rejects.toBe(failure);
        expect(id).not.toBe('');
        expect((await ops.query('SELECT id FROM public.profiles WHERE id = $1', [id])).rows).toEqual([]);
        expect(await eventsFor(id)).toEqual([]);
    });

    it.each(['create', 'update'] as const)('rolls back profile %s when the real audit INSERT fails', async (operation) => {
        const target = await seedProfile(orgA);
        await admin.query(`ALTER TABLE public.audit_events ADD CONSTRAINT synthetic_audit_failure
            CHECK (action NOT IN ('profile.created', 'profile.updated')) NOT VALID`);
        try {
            await expect(app.withActor(actorA, (tx) => operation === 'create'
                ? createProfile(tx, { ...profileFields, email: 'failed-audit@example.invalid' })
                : updateProfile(tx, target.id, { ...profileFields, email: 'failed-update@example.invalid', name: 'Changed' })))
                .rejects.toMatchObject({ cause: { code: '23514' } });
            expect((await ops.query(`SELECT id FROM public.profiles WHERE email IN
                ('failed-audit@example.invalid', 'failed-update@example.invalid')`)).rows).toEqual([]);
            const original = await ops.query('SELECT email, name FROM public.profiles WHERE id = $1', [target.id]);
            expect(original.rows).toEqual([{ email: target.identity.email, name: 'Synthetic Profile' }]);
            expect(await eventsFor(target.id)).toEqual([]);
        } finally {
            await admin.query('ALTER TABLE public.audit_events DROP CONSTRAINT synthetic_audit_failure');
        }
    });

    it('records self-archiving and self-demotion without requiring the actor to remain an active admin after its change', async () => {
        for (const change of [{ status: 'archived', role: 'admin' }, { status: 'active', role: 'vendedor' }] as const) {
            const target = await seedProfile(orgA, 'admin');
            const self = await app.resolveActor(target.identity);
            await app.withActor(self, (tx) => updateProfile(tx, self.userId, { ...profileFields, email: target.identity.email, ...change }));
            expect((await eventsFor(self.userId)).filter((event) => event.action === 'profile.updated')).toHaveLength(1);
        }
    });

    it('derives actor and organization from context, refusing both API-input and SQL-column forgery', async () => {
        const input: AuditEventInput = { action: 'profile.checked', entity: 'profiles', entity_id: actorA.userId, before: null, after: null };
        for (const forged of [{ ...input, actor_id: actorB.userId }, { ...input, organization_id: orgB }]) {
            await expect(app.withActor(actorA, (tx) => appendAuditEvent(tx, forged))).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        }
        await app.withActor(actorA, (tx) => appendAuditEvent(tx, input));
        const [record] = (await eventsFor(actorA.userId)).filter((event) => event.action === input.action);
        expect(record).toMatchObject({ actor_id: actorA.userId, organization_id: orgA });
        await expect(app.withActor(actorA, (tx) => tx.execute(sql`INSERT INTO public.audit_events
            (actor_id, organization_id, action, entity, entity_id) VALUES
            (${actorB.userId}::uuid, ${orgB}::uuid, 'profile.forged', 'profiles', ${actorA.userId}::uuid)`)))
            .rejects.toMatchObject({ cause: { code: '42501' } });
    });

    it('isolates audit by organization, requires Admin for reading, and hides every row without context', async () => {
        const a = await app.withActor(actorA, listAuditEvents);
        const b = await app.withActor(actorB, listAuditEvents);
        expect(a.length).toBeGreaterThan(0); expect(b.length).toBeGreaterThan(0);
        expect(a.every((event) => event.organization_id === orgA)).toBe(true);
        expect(b.every((event) => event.organization_id === orgB)).toBe(true);
        await expect(app.withActor(sellerA, listAuditEvents)).resolves.toEqual([]);
        expect((await rawApp.query('SELECT id FROM public.audit_events')).rows).toEqual([]);
        const publicPool = database.rolePool('crm_public');
        await expect(publicPool.query('SELECT id FROM public.audit_events')).rejects.toMatchObject({ code: '42501' });
    });

    it.each(['UPDATE public.audit_events SET action = \'forbidden\'', 'DELETE FROM public.audit_events', 'TRUNCATE public.audit_events'])
        ('refuses crm_app mutation of persisted audit: %s', async (statement) => {
            await expect(withSettings(rawApp, actorA.userId, orgA, (client) => client.query(statement)))
                .rejects.toMatchObject({ code: '42501' });
        });

    it.each(['UPDATE public.audit_events SET action = \'forbidden\'', 'DELETE FROM public.audit_events', 'TRUNCATE public.audit_events'])
        ('also preserves audit immutability against crm_ops: %s', async (statement) => {
            await expect(ops.query(statement)).rejects.toMatchObject({ code: '42501' });
        });

    it('binds an identity exactly once, including concurrent first logins, without provider identifiers in snapshots', async () => {
        const target = await seedProfile(orgA);
        const actors = await Promise.all([app.resolveActor(target.identity), app.resolveActor(target.identity)]);
        expect(actors.map((actor) => actor.userId)).toEqual([target.id, target.id]);
        await app.resolveActor({ ...target.identity, email: 'different@example.invalid' });
        const events = await eventsFor(target.id);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ action: 'profile.identity_linked', entity: 'profiles', entity_id: target.id,
            actor_id: target.id, organization_id: orgA,
            before: { auth_linked: false, microsoft_linked: false }, after: { auth_linked: true, microsoft_linked: true } });
        expect(Object.keys(events[0].before ?? {}).sort()).toEqual(['auth_linked', 'microsoft_linked']);
        expect(Object.keys(events[0].after ?? {}).sort()).toEqual(['auth_linked', 'microsoft_linked']);
    });

    it('writes no identity event for rejected login attempts', async () => {
        const archived = await seedProfile(orgA, 'vendedor', 'archived');
        await expect(app.resolveActor(archived.identity)).rejects.toThrow();
        expect(await eventsFor(archived.id)).toEqual([]);
        const linked = await seedProfile(orgA);
        await app.resolveActor(linked.identity);
        await expect(app.resolveActor({ ...linked.identity, msOid: randomUUID() })).rejects.toThrow();
        await expect(app.resolveActor({ ...linked.identity, authUserId: randomUUID() })).rejects.toThrow();
        const unlinked = await seedProfile(orgB);
        await expect(app.resolveActor({ ...unlinked.identity, authUserId: linked.identity.authUserId })).rejects.toThrow();
        await expect(app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email: 'absent@example.invalid' })).rejects.toThrow();
        expect(await eventsFor(linked.id)).toHaveLength(1);
        expect(await eventsFor(unlinked.id)).toEqual([]);
    });

    it('rolls back the first identity binding if inserting its audit fails', async () => {
        const target = await seedProfile(orgA);
        await admin.query(`ALTER TABLE public.audit_events ADD CONSTRAINT synthetic_link_failure
            CHECK (action <> 'profile.identity_linked') NOT VALID`);
        try {
            await expect(app.resolveActor(target.identity)).rejects.toMatchObject({ cause: { code: '23514' } });
            expect((await ops.query('SELECT auth_user_id, ms_oid FROM public.profiles WHERE id = $1', [target.id])).rows)
                .toEqual([{ auth_user_id: null, ms_oid: null }]);
            expect(await eventsFor(target.id)).toEqual([]);
        } finally {
            await admin.query('ALTER TABLE public.audit_events DROP CONSTRAINT synthetic_link_failure');
        }
    });

    it('forces RLS on audit and restricts the owner exception to self-link flags, with only inventoried definers', async () => {
        const catalog = await admin.query(`SELECT pg_get_userbyid(relowner) AS owner, relrowsecurity, relforcerowsecurity
            FROM pg_class WHERE oid = 'public.audit_events'::regclass`);
        expect(catalog.rows).toEqual([{ owner: 'crm_migrator', relrowsecurity: true, relforcerowsecurity: true }]);
        const functions = await admin.query(`SELECT proname, pg_get_userbyid(proowner) AS owner, proconfig FROM pg_proc
            WHERE prosecdef AND pronamespace = 'public'::regnamespace ORDER BY proname`);
        expect(functions.rows).toEqual(['account_has_won_sale', 'resolve_actor', 'transfer_account_seller']
            .map(proname => ({ proname, owner: 'crm_migrator', proconfig: ['search_path=""'] })));
        const migrator = database.rolePool('crm_migrator');
        await expect(migrator.query(`INSERT INTO public.audit_events
            (organization_id, actor_id, action, entity, entity_id) VALUES ($1, $2, 'profile.forged', 'profiles', $2)`, [orgA, actorA.userId]))
            .rejects.toMatchObject({ code: '42501' });
        await expect(migrator.query(`INSERT INTO public.audit_events
            (organization_id, actor_id, action, entity, entity_id, "before", "after") VALUES
            ($1, $2, 'profile.identity_linked', 'profiles', $2,
                '{"auth_linked":false,"microsoft_linked":false,"auth_user_id":"synthetic"}',
                '{"auth_linked":true,"microsoft_linked":true}')`, [orgA, actorA.userId]))
            .rejects.toMatchObject({ code: '42501' });
        const backup = database.rolePool('crm_backup');
        expect((await backup.query('SELECT id FROM public.audit_events')).rowCount).toBeGreaterThan(0);
        await expect(backup.query(`INSERT INTO public.audit_events (action, entity, entity_id) VALUES ('profile.checked', 'profiles', $1)`, [actorA.userId]))
            .rejects.toMatchObject({ code: '42501' });
    });

    it.each(['profiles', 'organizations'] as const)('guards INSERT, UPDATE and DELETE of %s without context, independent of RLS', async (table) => {
        const target = await seedProfile(orgA);
        const insert = table === 'profiles'
            ? { text: `INSERT INTO public.profiles (organization_id, name, email, role) VALUES ($1, 'No Context', $2, 'vendedor')`, values: [orgA, `missing-${randomUUID()}@example.invalid`] }
            : { text: `INSERT INTO public.organizations (name, slug) VALUES ('No Context', $1)`, values: [randomUUID()] };
        const id = table === 'profiles' ? target.id : orgA;
        const statements = [insert, { text: `UPDATE public.${table} SET name = 'No Context' WHERE id = $1`, values: [id] },
            { text: `DELETE FROM public.${table} WHERE id = $1`, values: [id] }];
        // The disposable superuser bypasses RLS but is not a trigger exception.
        for (const statement of statements) {
            await expect(withSettings(admin, null, null, (client) => client.query(statement)))
                .rejects.toMatchObject({ code: '42501', message: 'CRM_ACTOR_CONTEXT_REQUIRED' });
        }
    });

    it.each(['none', 'user-only', 'organization-only', 'foreign-organization'] as const)
        ('rejects profile insertion and prevents organization changes with %s context', async (context) => {
            const user = context === 'none' || context === 'organization-only' ? null : actorA.userId;
            const org = context === 'foreign-organization' ? orgB
                : context === 'none' || context === 'user-only' ? null : orgA;
            await expect(withSettings(rawApp, user, org, (client) => client.query(`INSERT INTO public.profiles
                (organization_id, name, email, role) VALUES ($1, 'Forbidden', $2, 'vendedor')`,
            [orgA, `forbidden-${randomUUID()}@example.invalid`]))).rejects.toMatchObject({ code: '42501' });
            if (org) {
                const before = await ops.query('SELECT name FROM public.organizations WHERE id = $1', [org]);
                const result = await withSettings(rawApp, user, org, (client) => client.query(
                    `UPDATE public.organizations SET name = 'Forbidden' WHERE id = $1 RETURNING id`, [org]));
                expect(result.rows).toEqual([]);
                expect((await ops.query('SELECT name FROM public.organizations WHERE id = $1', [org])).rows).toEqual(before.rows);
            }
        });

    it('refuses a mismatched row organization even with two valid actor settings', async () => {
        await expect(withSettings(rawApp, actorA.userId, orgA, (client) => client.query(`INSERT INTO public.profiles
            (organization_id, name, email, role) VALUES ($1, 'Forbidden', 'foreign-row@example.invalid', 'vendedor')`, [orgB])))
            .rejects.toMatchObject({ code: '42501', message: 'CRM_ACTOR_ORGANIZATION_MISMATCH' });
    });

    it('permits a valid context for all profile mutations and organization edits', async () => {
        const target = randomUUID();
        await withSettings(admin, actorA.userId, orgA, async (client) => {
            await client.query(`INSERT INTO public.profiles (id, organization_id, name, email, role)
                VALUES ($1, $2, 'Synthetic Guard', $3, 'vendedor')`, [target, orgA, `guard-${target}@example.invalid`]);
            expect((await client.query(`UPDATE public.profiles SET name = 'Guard Updated' WHERE id = $1`, [target])).rowCount).toBe(1);
            expect((await client.query('DELETE FROM public.profiles WHERE id = $1', [target])).rowCount).toBe(1);
        });
        const edit = await app.withActor(actorA, (tx) => tx.execute(sql`UPDATE public.organizations SET name = 'Synthetic A Edited'
            WHERE id = ${orgA}::uuid`));
        expect(edit.rowCount).toBe(1);
    });

    it('allows human-only ops bootstrap and migrator profile maintenance without inventing an actor', async () => {
        const org = randomUUID();
        await ops.query(`INSERT INTO public.organizations (id, name, slug) VALUES ($1, 'Synthetic Seed', $2)`, [org, org]);
        const migrator = database.rolePool('crm_migrator');
        const id = randomUUID();
        await migrator.query(`INSERT INTO public.profiles (id, organization_id, name, email, role)
            VALUES ($1, $2, 'Synthetic Migration', $3, 'admin')`, [id, org, `migration-${id}@example.invalid`]);
        expect((await migrator.query(`UPDATE public.profiles SET name = 'Migration Updated' WHERE id = $1`, [id])).rowCount).toBe(1);
        expect((await migrator.query('DELETE FROM public.profiles WHERE id = $1', [id])).rowCount).toBe(1);
        expect((await ops.query('DELETE FROM public.organizations WHERE id = $1', [org])).rowCount).toBe(1);
    });
});
