import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { createActivityService } from '../../src/services/ActivityService';
import { createOpportunitiesService } from '../../src/services/OpportunitiesService';
import { createLeadsService } from '../../src/services/LeadService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('automatic follow-up activity in the opportunity transaction (Story 6.7)', () => {
    const database = useFoundationDatabase();
    let ops: Pool;
    let fixtures: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let opportunities: ReturnType<typeof createOpportunitiesService>;
    let activities: ReturnType<typeof createActivityService>;
    let org: string;
    let admin: Actor;
    let seller: Actor;
    const now = new Date('2026-12-10T12:00:00Z');
    async function seedActor(role: Actor['role']) {
        const id = randomUUID(); const email = `${id}@example.invalid`;
        await ops.query(`INSERT INTO profiles (id, organization_id, name, email, role) VALUES ($1,$2,'Synthetic actor',$3,$4)`, [id, org, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }
    const create = (actor: Actor) => opportunities.create(actor, { title: 'Synthetic project', company: 'Synthetic company' });
    const tasks = async (dealId: string) => (await ops.query(
        `SELECT id,owner_id,title,status,source,priority,due_date::text AS due_date,dedup_key FROM activities WHERE deal_id=$1 ORDER BY created_at,id`, [dealId])).rows;
    const audits = async (entityId: string, action: string) => (await fixtures.query(
        `SELECT actor_id FROM audit_events WHERE entity_id=$1 AND action=$2`, [entityId, action])).rows;
    beforeAll(async () => {
        ops = database.rolePool('crm_ops'); fixtures = database.rolePool();
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        org = randomUUID();
        await ops.query(`INSERT INTO organizations(id,name,slug) VALUES ($1,'Synthetic follow-ups',$2)`, [org, org]);
        admin = await seedActor('admin'); seller = await seedActor('vendedor');
        opportunities = createOpportunitiesService({ runWithActor: app.withActor, now: () => now });
        activities = createActivityService({ runWithActor: app.withActor, now: () => now });
    });

    it('creates one audited task with the opportunity', async () => {
        const deal = await create(seller);
        const rows = await tasks(deal.id);
        expect(rows).toMatchObject([{ owner_id: seller.userId, title: 'Primeiro contato', status: 'pending',
            source: 'automation', priority: 'medium', due_date: '2026-12-10' }]);
        expect(await audits(rows[0].id, 'activity.created')).toEqual([{ actor_id: seller.userId }]);
    });
    it('creates one task per new stage and none when an edit keeps the stage or returns to a visited one', async () => {
        const deal = await create(seller);
        const renamed = await opportunities.update(seller, deal.id, { revision: 1, title: 'Renamed project' });
        expect(await tasks(deal.id)).toHaveLength(1);
        const moved = await opportunities.update(seller, deal.id, { revision: renamed.revision, stage: 'proposal' });
        const back = await opportunities.update(seller, deal.id, { revision: moved.revision, stage: 'qualification' });
        await opportunities.update(seller, deal.id, { revision: back.revision, stage: 'proposal' });
        expect((await tasks(deal.id)).map((row) => row.title)).toEqual(['Primeiro contato', 'Revisar mudança de etapa']);
    });
    it('gives the task to the owner when the Admin moves a seller opportunity', async () => {
        const deal = await create(seller);
        await opportunities.update(admin, deal.id, { revision: 1, stage: 'negotiation' });
        expect((await tasks(deal.id)).map((row) => row.owner_id)).toEqual([seller.userId, seller.userId]);
    });
    it('creates the task when the opportunity comes from a converted lead', async () => {
        const leads = createLeadsService({ runWithActor: app.withActor });
        const lead = await leads.create(seller, { company: 'Synthetic lead company', contact_name: 'Synthetic contact', email: `${randomUUID()}@example.invalid` });
        const receipt = await app.withActor(seller, (tx) => leads.convert(seller, tx, lead.id, { cnpj: '11222333000181', zip: '01001000' }));
        expect(await tasks(receipt.deal_id)).toMatchObject([{ owner_id: seller.userId, title: 'Primeiro contato' }]);
    });
    it('saves neither the opportunity nor the task if the task audit fails', async () => {
        await fixtures.query(`ALTER TABLE audit_events ADD CONSTRAINT synthetic_follow_up_audit_fail CHECK(action <> 'activity.created') NOT VALID`);
        try {
            await expect(opportunities.create(seller, { title: 'Not committed follow-up', company: 'Synthetic company' }))
                .rejects.toMatchObject({ cause: { code: '23514' } });
            expect((await ops.query(`SELECT id FROM deals WHERE title ILIKE 'Not committed follow-up'`)).rows).toHaveLength(0);
        } finally { await fixtures.query(`ALTER TABLE audit_events DROP CONSTRAINT synthetic_follow_up_audit_fail`); }
    });
    it('deletes the untouched automatic tasks, with audit, together with the opportunity', async () => {
        const deal = await create(seller);
        await opportunities.update(seller, deal.id, { revision: 1, stage: 'proposal' });
        const before = await tasks(deal.id);
        await opportunities.delete(admin, deal.id, 2);
        expect(await tasks(deal.id)).toHaveLength(0);
        for (const task of before) expect(await audits(task.id, 'activity.deleted')).toEqual([{ actor_id: admin.userId }]);
        expect((await ops.query(`SELECT id FROM deals WHERE id=$1`, [deal.id])).rows).toHaveLength(0);
    });
    it.each([
        ['a manual task', async (dealId: string) => { await activities.create(seller, { title: 'Synthetic manual task', type: 'task', dealId }); }],
        ['an automatic task already in progress', async (dealId: string) => {
            await activities.update(seller, (await tasks(dealId))[0].id, { status: 'in_progress' });
        }],
    ])('refuses to delete an opportunity with %s, says why and removes nothing', async (_case, touch) => {
        const deal = await create(seller);
        await touch(deal.id);
        const before = await tasks(deal.id);
        await expect(opportunities.delete(admin, deal.id, 1)).rejects.toMatchObject({
            code: 'CRM_CONFLICT', message: expect.stringMatching(/^Não é possível excluir: a Oportunidade tem Atividades/),
        });
        expect(await tasks(deal.id)).toEqual(before);
        expect((await ops.query(`SELECT id FROM deals WHERE id=$1`, [deal.id])).rows).toHaveLength(1);
    });
});
