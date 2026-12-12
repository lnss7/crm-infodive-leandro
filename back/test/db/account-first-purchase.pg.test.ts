import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { createAccountsService } from '../../src/services/AccountService';
import { createOpportunitiesService } from '../../src/services/OpportunitiesService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('first purchase of an Account sees the whole Organization, not only the own sales (Story 13.3)', () => {
    const database = useFoundationDatabase();
    const orgA = randomUUID();
    const orgB = randomUUID();
    let ops: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let accounts: ReturnType<typeof createAccountsService>;
    let opportunities: ReturnType<typeof createOpportunitiesService>;
    let admin: Actor; let ana: Actor; let bruno: Actor; let adminB: Actor;

    async function seedActor(org: string, role: Actor['role']) {
        const id = randomUUID(); const email = `${id}@example.invalid`;
        await ops.query(`INSERT INTO public.profiles (id, organization_id, name, email, role) VALUES ($1, $2, 'Synthetic Actor', $3, $4)`,
            [id, org, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }
    async function asOps(org: string, userId: string, query: string, values: unknown[]) {
        const client = await ops.connect();
        try {
            await client.query('BEGIN');
            await client.query(`SELECT set_config('app.organization_id', $1, true), set_config('app.user_id', $2, true)`, [org, userId]);
            await client.query(query, values);
            await client.query('COMMIT');
        } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    }
    const wonSale = (org: string, userId: string, accountId: string, ownerId: string) => asOps(org, userId,
        `INSERT INTO public.deals (id, title, company, account_id, stage, won_at, owner_id) VALUES ($1, 'Synthetic won sale', 'Synthetic', $2, 'won', now(), $3)`,
        [randomUUID(), accountId, ownerId]);
    const hasWonSale = (actor: Actor, account: string, exclude: string | null) => app.withActor(actor, async (tx) =>
        (await tx.execute<{ has: boolean }>(sql`SELECT public.account_has_won_sale(${account}::uuid, ${exclude}::uuid) AS has`)).rows[0]!.has);
    const account = (actor: Actor, cnpj: string) => accounts.create(actor, { name: 'Synthetic customer ' + cnpj, cnpj, relationship_type: 'Parceiro' });

    beforeAll(async () => {
        ops = database.rolePool('crm_ops');
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(app.close);
        for (const org of [orgA, orgB]) await ops.query(`INSERT INTO public.organizations (id, name, slug) VALUES ($1, 'Synthetic org', $2)`, [org, org]);
        admin = await seedActor(orgA, 'admin'); ana = await seedActor(orgA, 'vendedor'); bruno = await seedActor(orgA, 'vendedor');
        adminB = await seedActor(orgB, 'admin');
        accounts = createAccountsService({ runWithActor: app.withActor });
        opportunities = createOpportunitiesService({ runWithActor: app.withActor });
    });

    it('classifies the sale of Bruno as base when Ana already won on the same Account, which Bruno cannot read', async () => {
        const shared = await account(admin, '11444777000161');
        await wonSale(orgA, admin.userId, shared.id, ana.userId);
        const own = await opportunities.create(bruno, { title: 'Synthetic second sale', company: shared.name, account_id: shared.id });
        expect(own.is_new_client).toBe(false);
        const listed = (await opportunities.list(bruno)).deals;
        expect(listed.map((row) => row.id)).toEqual([own.id]);
        expect(listed[0]!.is_new_client).toBe(false);
        expect(await hasWonSale(bruno, shared.id, own.id)).toBe(true);
    });

    it('does not count a cancelled sale as a purchase: the next sale of the Account is new again', async () => {
        const cancelled = await account(admin, '60746948000112');
        const saleId = randomUUID();
        await asOps(orgA, admin.userId,
            `INSERT INTO public.deals (id, title, company, account_id, stage, won_at, owner_id, cancelled_at, cancelled_by, cancel_reason)
             VALUES ($1, 'Synthetic cancelled sale', 'Synthetic', $2, 'won', now(), $3, now(), $4, 'Cancelamento sintético')`,
            [saleId, cancelled.id, ana.userId, admin.userId]);
        const own = await opportunities.create(bruno, { title: 'Synthetic sale after a cancelled one', company: cancelled.name, account_id: cancelled.id });
        expect(own.is_new_client).toBe(true);
        expect(await hasWonSale(bruno, cancelled.id, own.id)).toBe(false);
        await wonSale(orgA, admin.userId, cancelled.id, ana.userId);
        expect(await hasWonSale(bruno, cancelled.id, own.id)).toBe(true);
    });

    it('keeps the first sale of an Account new, and does not count the sale being classified', async () => {
        const fresh = await account(admin, '45723174000110');
        const first = await opportunities.create(ana, { title: 'Synthetic first sale', company: fresh.name, account_id: fresh.id });
        expect(first.is_new_client).toBe(true);
        await wonSale(orgA, admin.userId, fresh.id, ana.userId);
        expect(await hasWonSale(bruno, fresh.id, null)).toBe(true);
        const [won] = (await app.withActor(admin, (tx) => tx.execute<{ id: string }>(sql`SELECT id FROM public.deals WHERE account_id = ${fresh.id} AND stage = 'won'`))).rows;
        expect(await hasWonSale(admin, fresh.id, won!.id)).toBe(false);
    });

    it('does not let a won sale of another Organization interfere', async () => {
        const other = await account(adminB, '11222333000181');
        await wonSale(orgB, adminB.userId, other.id, adminB.userId);
        expect(await hasWonSale(adminB, other.id, null)).toBe(true);
        expect(await hasWonSale(admin, other.id, null)).toBe(false);
    });

    it('answers false without an Organization in the session', async () => {
        const shared = await account(admin, '34028316000103');
        await wonSale(orgA, admin.userId, shared.id, ana.userId);
        const pool = database.rolePool('crm_app');
        const result = await pool.query('SELECT public.account_has_won_sale($1::uuid, NULL) AS has', [shared.id]);
        expect(result.rows[0].has).toBe(false);
    });
});
