import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createActorDatabase, ActorUnavailableError, type Actor, type ActorIdentity, type ActorTransaction } from '../../src/db/actor';
import { createAccountsService } from '../../src/services/AccountService';
import { createOpportunitiesService } from '../../src/services/OpportunitiesService';
import { createTeamService } from '../../src/services/TeamService';
import { createTeamApi } from '../../src/api/team';
import { createPortfolioTransfer } from '../../src/services/portfolio-transfer';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('team lifecycle and portfolio transactions (Story 4.4)', () => {
    const database = useFoundationDatabase();
    let ops: Pool; let fixtures: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let service: ReturnType<typeof createTeamService>;
    let org: string; let otherOrg: string;
    let admin: Actor; let seller: Actor; let operations: Actor; let foreignAdmin: Actor;

    async function seedOrganization() {
        const id = randomUUID();
        await ops.query(`INSERT INTO public.organizations (id, name, slug) VALUES ($1, 'Synthetic team', $2)`, [id, id]);
        return id;
    }
    async function seedActor(organizationId: string, role: Actor['role']) {
        const id = randomUUID(); const email = `${id}@example.invalid`;
        await ops.query(`INSERT INTO public.profiles (id, organization_id, name, email, role)
            VALUES ($1, $2, 'Synthetic member', $3, $4)`, [id, organizationId, email, role]);
        const identity: ActorIdentity = { authUserId: randomUUID(), msOid: randomUUID(), email };
        return { actor: await app.resolveActor(identity), identity };
    }
    async function profile(id: string) {
        return (await ops.query(`SELECT * FROM public.profiles WHERE id = $1`, [id])).rows[0];
    }
    async function events(id: string, action: string) {
        return (await fixtures.query(`SELECT * FROM public.audit_events WHERE entity_id = $1 AND action = $2`, [id, action])).rows;
    }
    async function seedMailAccounts(identity: ActorIdentity) {
        await ops.query(`INSERT INTO auth."user" (id, name, email) VALUES ($1, 'Synthetic member', $2)`,
            [identity.authUserId, identity.email]);
        await ops.query(`INSERT INTO auth.account (id, account_id, provider_id, user_id)
            VALUES ($1, $3, 'microsoft', $4), ($2, $3, 'microsoft-mail', $4)`,
            [randomUUID(), randomUUID(), identity.msOid, identity.authUserId]);
    }
    async function accountProviders(identity: ActorIdentity) {
        const { rows } = await ops.query<{ provider_id: string }>(
            `SELECT provider_id FROM auth.account WHERE user_id = $1 ORDER BY provider_id`, [identity.authUserId]);
        return rows.map((row) => row.provider_id);
    }
    const inputFor = async (actor: Actor) => {
        const member = await profile(actor.userId);
        return { id: member.id as string, name: member.name as string, email: member.email as string, role: 'vendedor' as const };
    };
    const request = (op: string, args: unknown[]) => new Request('http://localhost/api/crm/team', { method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' }, body: JSON.stringify({ op, args }) });

    beforeAll(async () => {
        ops = database.rolePool('crm_ops'); fixtures = database.rolePool();
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        org = await seedOrganization(); otherOrg = await seedOrganization();
        admin = (await seedActor(org, 'admin')).actor;
        seller = (await seedActor(org, 'vendedor')).actor;
        operations = (await seedActor(org, 'operacoes')).actor;
        foreignAdmin = (await seedActor(otherOrg, 'admin')).actor;
        service = createTeamService({ runWithActor: app.withActor });
        // Only a disposable fixture: production domains add their real repositories in Stories 5.4/6.1.
        await fixtures.query(`CREATE TABLE public.synthetic_portfolio (
            id uuid PRIMARY KEY, organization_id uuid NOT NULL, kind text NOT NULL,
            owner_id uuid NOT NULL, beneficiary_id uuid NOT NULL, state text NOT NULL);
            ALTER TABLE public.synthetic_portfolio ENABLE ROW LEVEL SECURITY;
            ALTER TABLE public.synthetic_portfolio FORCE ROW LEVEL SECURITY;
            CREATE POLICY synthetic_portfolio_tenant ON public.synthetic_portfolio TO crm_app
                USING (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid)
                WITH CHECK (organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid);
            GRANT SELECT, UPDATE(owner_id) ON public.synthetic_portfolio TO crm_app;`);
    });

    it('creates an unlinked profile and binds the same profile on its first Microsoft identity resolution', async () => {
        const email = `${randomUUID()}@example.invalid`;
        const created = await service.create(admin, { name: 'Pessoa nova sintética', email, role: 'vendedor' });
        expect(created.status).toBe('active'); expect(created.lastLoginAt).toBeNull();
        const unlinked = await profile(created.id);
        expect(unlinked.auth_user_id).toBeNull(); expect(unlinked.ms_oid).toBeNull();
        const actor = await app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email: email.toUpperCase() });
        expect(actor.userId).toBe(created.id); expect(actor.organizationId).toBe(org); expect(actor.role).toBe('vendedor');
        const listed = (await service.list(admin)).find((member) => member.id === created.id)!;
        expect(listed.lastLoginAt).not.toBeNull(); expect(Number.isFinite(Date.parse(listed.lastLoginAt!))).toBe(true);
        expect(Object.keys(listed).sort()).toEqual(['id', 'name', 'email', 'role', 'status', 'lastLoginAt', 'canReceivePortfolio'].sort());
        expect(await events(created.id, 'profile.created')).toHaveLength(1);
        expect(await events(created.id, 'profile.identity_linked')).toHaveLength(1);
    });

    it('isolates team reads and writes from other organizations and rejects duplicate email', async () => {
        expect((await service.list(admin)).map((row) => row.id)).not.toContain(foreignAdmin.userId);
        const foreign = await inputFor(foreignAdmin);
        await expect(service.update(admin, foreign)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(service.archive(admin, { id: foreignAdmin.userId, heirId: seller.userId })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        const member = await profile(seller.userId);
        await expect(service.create(admin, { name: 'Duplicado', email: member.email, role: 'vendedor' })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
    });

    it('changes role and records the exact before/after in the same transaction', async () => {
        const target = (await seedActor(org, 'vendedor')).actor;
        const input = await inputFor(target);
        const updated = await service.update(admin, { ...input, role: 'operacoes' });
        expect(updated.role).toBe('operacoes'); expect(updated.canReceivePortfolio).toBe(false);
        const audit = await events(target.userId, 'profile.role_changed');
        expect(audit).toHaveLength(1); expect(audit[0].before.role).toBe('vendedor'); expect(audit[0].after.role).toBe('operacoes');
        expect(audit[0].actor_id).toBe(admin.userId);
    });

    it('requires an eligible same-organization active heir, including a Portuguese validation for Operations', async () => {
        const target = (await seedActor(org, 'vendedor')).actor;
        const archived = (await seedActor(org, 'vendedor')).actor;
        await ops.query(`UPDATE public.profiles SET status = 'archived' WHERE id = $1`, [archived.userId]);
        for (const heirId of [target.userId, operations.userId, archived.userId, foreignAdmin.userId, randomUUID()]) {
            await expect(service.archive(admin, { id: target.userId, heirId })).rejects.toMatchObject({
                code: 'CRM_VALIDATION', message: 'Escolha um herdeiro ativo da organização com acesso a Leads e Oportunidades.',
            });
        }
        expect((await profile(target.userId)).status).toBe('active');
        expect(await events(target.userId, 'profile.archived')).toEqual([]);
    });

    it('archives with the registered transfer steps and denies the next request and identity resolution of the archived actor', async () => {
        const target = await seedActor(org, 'admin');
        const colleague = await seedActor(org, 'vendedor');
        await seedMailAccounts(target.identity);
        await seedMailAccounts(colleague.identity);
        const result = await service.archive(admin, { id: target.actor.userId, heirId: seller.userId });
        expect(await accountProviders(target.identity)).toEqual(['microsoft']);
        expect(await accountProviders(colleague.identity)).toEqual(['microsoft', 'microsoft-mail']);
        expect(result.member.status).toBe('archived');
        expect(result.transfers).toEqual([{ domain: 'leads', count: 0 }, { domain: 'accounts', count: 0 }, { domain: 'opportunities', count: 0 }]);
        await expect(app.resolveActor(target.identity)).rejects.toBeInstanceOf(ActorUnavailableError);
        const work = vi.fn(); await expect(app.withActor(target.actor, work)).rejects.toBeInstanceOf(ActorUnavailableError);
        expect(work).not.toHaveBeenCalled();
        const response = await createTeamApi({ requestActor: async () => target.actor, service })(request('listMembers', []));
        expect(response.status).toBe(401);
        expect(await response.json()).toMatchObject({ ok: false, error: { code: 'CRM_UNAUTHENTICATED' } });
        const audit = await events(target.actor.userId, 'profile.archived');
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({
            actor_id: admin.userId,
            after: { details: { heir_id: seller.userId, mail_disconnected: true } },
        });
    });

    it('moves owned accounts to a seller heir and keeps closed opportunities with the archived seller', async () => {
        const target = (await seedActor(org, 'vendedor')).actor;
        const accounts = createAccountsService({ runWithActor: app.withActor });
        const opportunities = createOpportunitiesService({ runWithActor: app.withActor });
        const account = await accounts.create(target, { name: 'Conta da carteira arquivada' });
        const createDeal = () => opportunities.create(target, { title: 'Oportunidade sintética', company: account.name, account_id: account.id });
        const open = await createDeal();
        const closed = await createDeal();
        await ops.query("UPDATE deals SET stage='won', won_at=now() WHERE id=$1", [closed.id]);
        const result = await service.archive(admin, { id: target.userId, heirId: seller.userId });
        expect(result.transfers).toContainEqual({ domain: 'accounts', count: 1 });
        expect(await accounts.get(seller, { id: account.id })).toMatchObject({ responsible_seller_id: seller.userId });
        const rows = (await fixtures.query('SELECT id, owner_id FROM deals WHERE account_id=$1', [account.id])).rows;
        expect(rows).toEqual(expect.arrayContaining([
            { id: open.id, owner_id: seller.userId },
            { id: closed.id, owner_id: target.userId },
        ]));
        const events = await fixtures.query('SELECT actor_id, "before", "after" FROM audit_events WHERE entity_id=$1 AND action=$2',
            [account.id, 'account.seller_transferred']);
        expect(events.rows).toEqual([{
            actor_id: admin.userId,
            before: { responsible_seller_id: target.userId },
            after: { responsible_seller_id: seller.userId, open_opportunities_transferred: 1 },
        }]);
    });

    it('keeps an archived seller from receiving an account during a concurrent assignment', async () => {
        const target = (await seedActor(org, 'vendedor')).actor;
        const accounts = createAccountsService({ runWithActor: app.withActor });
        const account = await accounts.create(admin, { name: 'Conta em atribuição simultânea' });
        const [assignment, archive] = await Promise.allSettled([
            accounts.transfer(admin, { id: account.id, revision: account.revision, seller_id: target.userId }),
            service.archive(admin, { id: target.userId, heirId: seller.userId }),
        ]);

        expect(archive).toMatchObject({ status: 'fulfilled', value: { member: { status: 'archived' } } });
        if (assignment.status === 'rejected') {
            expect(assignment.reason).toMatchObject({ code: 'CRM_VALIDATION' });
        }
        expect((await accounts.get(admin, { id: account.id })).responsible_seller_id)
            .toBe(assignment.status === 'fulfilled' ? seller.userId : null);
    });

    it('prevents self-archive and demoting the only active admin', async () => {
        const isolatedOrg = await seedOrganization(); const solo = (await seedActor(isolatedOrg, 'admin')).actor;
        const heir = (await seedActor(isolatedOrg, 'vendedor')).actor;
        await expect(service.archive(solo, { id: solo.userId, heirId: heir.userId })).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        await expect(service.update(solo, await inputFor(solo))).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        expect((await profile(solo.userId)).role).toBe('admin');
    });

    it('serializes concurrent admin demotions so the organization retains an active admin', async () => {
        const isolatedOrg = await seedOrganization();
        const first = (await seedActor(isolatedOrg, 'admin')).actor; const second = (await seedActor(isolatedOrg, 'admin')).actor;
        const outcomes = await Promise.allSettled([service.update(first, await inputFor(first)), service.update(second, await inputFor(second))]);
        expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        const rejected = outcomes.find((result) => result.status === 'rejected');
        expect(rejected?.status === 'rejected' && rejected.reason).toMatchObject({ code: 'CRM_VALIDATION' });
        const remaining = await ops.query(`SELECT id FROM public.profiles WHERE organization_id = $1 AND role = 'admin' AND status = 'active'`, [isolatedOrg]);
        expect(remaining.rows).toHaveLength(1);
    });

    async function seedPortfolio(owner: Actor) {
        const ids: string[] = [];
        for (const [kind, state] of [['lead', 'open'], ['opportunity', 'open'], ['opportunity', 'won'], ['opportunity', 'lost'], ['commission', 'pending']]) {
            const id = randomUUID(); ids.push(id);
            await fixtures.query(`INSERT INTO public.synthetic_portfolio VALUES ($1, $2, $3, $4, $4, $5)`, [id, org, kind, owner.userId, state]);
        }
        return ids;
    }
    async function transferKind(tx: ActorTransaction, kind: string, from: string, to: string) {
        const updated = await tx.execute(sql`UPDATE public.synthetic_portfolio SET owner_id = ${to}::uuid
            WHERE kind = ${kind} AND state = 'open' AND owner_id = ${from}::uuid RETURNING id`);
        return updated.rows.length;
    }
    const transfer = createPortfolioTransfer([
        { domain: 'leads', transferOpenRecords: (tx, owners) => transferKind(tx, 'lead', owners.fromProfileId, owners.toProfileId) },
        { domain: 'opportunities', transferOpenRecords: (tx, owners) => transferKind(tx, 'opportunity', owners.fromProfileId, owners.toProfileId) },
    ]);

    it('transfers only registered open records and preserves won/lost opportunities and commission beneficiaries', async () => {
        const target = (await seedActor(org, 'vendedor')).actor; const ids = await seedPortfolio(target);
        const ported = createTeamService({ runWithActor: app.withActor, transferPortfolio: transfer });
        const result = await ported.archive(admin, { id: target.userId, heirId: seller.userId });
        expect(result.transfers).toEqual([{ domain: 'leads', count: 1 }, { domain: 'opportunities', count: 1 }]);
        const rows = (await fixtures.query(`SELECT * FROM public.synthetic_portfolio WHERE id = ANY($1)`, [ids])).rows;
        for (const row of rows) {
            expect(row.owner_id).toBe(row.state === 'open' ? seller.userId : target.userId);
            expect(row.beneficiary_id).toBe(target.userId);
        }
    });

    it('rolls back profile, portfolio and audit when the real audit insert fails', async () => {
        const { actor: target, identity } = await seedActor(org, 'vendedor');
        const ids = await seedPortfolio(target);
        await seedMailAccounts(identity);
        const ported = createTeamService({ runWithActor: app.withActor, transferPortfolio: transfer });
        await fixtures.query(`ALTER TABLE public.audit_events ADD CONSTRAINT synthetic_team_audit_failure CHECK (action <> 'profile.archived') NOT VALID`);
        try {
            await expect(ported.archive(admin, { id: target.userId, heirId: seller.userId })).rejects.toMatchObject({ cause: { code: '23514' } });
            expect((await profile(target.userId)).status).toBe('active');
            expect(await accountProviders(identity)).toEqual(['microsoft', 'microsoft-mail']);
            expect(await events(target.userId, 'profile.archived')).toEqual([]);
            expect((await fixtures.query(`SELECT DISTINCT owner_id FROM public.synthetic_portfolio WHERE id = ANY($1)`, [ids])).rows)
                .toEqual([{ owner_id: target.userId }]);
        } finally { await fixtures.query(`ALTER TABLE public.audit_events DROP CONSTRAINT synthetic_team_audit_failure`); }
    });

    it('rolls back an earlier registered transfer when a later domain fails', async () => {
        const target = (await seedActor(org, 'vendedor')).actor; const ids = await seedPortfolio(target);
        const transferWithFailure = createPortfolioTransfer([
            { domain: 'leads', transferOpenRecords: (tx, owners) => transferKind(tx, 'lead', owners.fromProfileId, owners.toProfileId) },
            { domain: 'opportunities', transferOpenRecords: async () => { throw new Error('Synthetic portfolio failure'); } },
        ]);
        const ported = createTeamService({ runWithActor: app.withActor, transferPortfolio: transferWithFailure });
        await expect(ported.archive(admin, { id: target.userId, heirId: seller.userId })).rejects.toThrow('Synthetic portfolio failure');
        expect((await profile(target.userId)).status).toBe('active');
        expect((await fixtures.query(`SELECT DISTINCT owner_id FROM public.synthetic_portfolio WHERE id = ANY($1)`, [ids])).rows).toEqual([{ owner_id: target.userId }]);
        expect(await events(target.userId, 'profile.archived')).toEqual([]);
    });

    it.each(['vendedor', 'operacoes'] as const)('returns CRM_FORBIDDEN to %s for each real operation', async (role) => {
        const actor = role === 'vendedor' ? seller : operations;
        const api = createTeamApi({ requestActor: async () => actor, service }); vi.stubEnv('SITE_URL', 'http://localhost');
        try {
            for (const [op, args] of [['listMembers', []], ['createMember', [{ name: 'Sintético', email: 'denied@example.invalid', role: 'vendedor' }]],
                ['updateMember', [await inputFor(actor)]], ['archiveMember', [{ id: admin.userId, heirId: seller.userId }]]] as const) {
                const response = await api(request(op, [...args])); expect(response.status).toBe(403);
                expect(await response.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN' } });
            }
        } finally { vi.unstubAllEnvs(); }
    });
});
