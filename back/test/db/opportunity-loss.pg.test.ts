import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { createPipelineApi } from '../../src/api/pipeline';
import { createOpportunitiesService } from '../../src/services/OpportunitiesService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('losing an opportunity: reason, real date, owner, revision and audit (Story 6.6)', () => {
    const database = useFoundationDatabase();
    let ops: Pool;
    let fixtures: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let service: ReturnType<typeof createOpportunitiesService>;
    let org: string;
    let admin: Actor;
    let seller: Actor;
    let otherSeller: Actor;
    // 1 April 02:59 UTC is still 31 March in São Paulo.
    const clock = new Date('2026-04-01T02:59:00Z');
    async function seedActor(role: Actor['role']) {
        const id = randomUUID(); const email = `${id}@example.invalid`;
        await ops.query(`INSERT INTO profiles (id, organization_id, name, email, role) VALUES ($1,$2,'Synthetic actor',$3,$4)`, [id, org, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }
    const create = (actor: Actor) => service.create(actor, { title: 'Synthetic project', company: 'Synthetic company' });
    async function lose(actor: Actor, id: string, input: object, key: string = randomUUID()) {
        const api = createPipelineApi({ requestActor: async () => actor, service, runWithActor: app.withActor });
        const response = await api(new Request('http://localhost/api/crm/pipeline', { method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', 'Idempotency-Key': key },
            body: JSON.stringify({ op: 'loseOpportunity', args: [id, input] }) }));
        return { status: response.status, body: await response.json() };
    }
    const stored = async (id: string) => (await ops.query(`SELECT stage,lost_at,loss_reason,loss_notes,revision FROM deals WHERE id=$1`, [id])).rows[0];
    const lossAudits = async (id: string) => (await fixtures.query(`SELECT actor_id,"before","after" FROM audit_events WHERE entity_id=$1 AND action='opportunity.lost'`, [id])).rows;
    beforeAll(async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        vi.stubEnv('CRM_REQUEST_HASH_SECRET', 'synthetic-loss-request-hash-secret-for-tests');
        ops = database.rolePool('crm_ops'); fixtures = database.rolePool();
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        org = randomUUID();
        await ops.query(`INSERT INTO organizations(id,name,slug) VALUES ($1,'Synthetic losses',$2)`, [org, org]);
        admin = await seedActor('admin'); seller = await seedActor('vendedor'); otherSeller = await seedActor('vendedor');
        service = createOpportunitiesService({ runWithActor: app.withActor, now: () => clock });
    });
    afterAll(() => vi.unstubAllEnvs());

    it('requires a reason and changes nothing without it', async () => {
        const deal = await create(seller);
        const result = await lose(seller, deal.id, { revision: 1 });
        expect(result).toMatchObject({ status: 400, body: { error: { code: 'CRM_VALIDATION', message: 'Informe o motivo da perda.' } } });
        expect(await stored(deal.id)).toMatchObject({ stage: 'qualification', lost_at: null, loss_reason: null, revision: 1 });
    });
    it('records reason, notes and the real date, audits once and replays the same key without writing again', async () => {
        const deal = await create(seller);
        const key = randomUUID();
        const input = { revision: 1, reason: 'competitor', notes: '  Synthetic note  ' };
        const first = await lose(seller, deal.id, input, key);
        expect(first).toMatchObject({ status: 200, body: { data: {
            stage: 'lost', probability: 0, lost_at: clock.toISOString(), loss_reason: 'competitor', loss_notes: 'Synthetic note', revision: 2,
        } } });
        expect(await lose(seller, deal.id, input, key)).toEqual(first);
        expect(await stored(deal.id)).toMatchObject({ stage: 'lost', loss_reason: 'competitor', revision: 2 });
        const audit = await lossAudits(deal.id);
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({ actor_id: seller.userId, before: { stage: 'qualification' }, after: { stage: 'lost', loss_reason: 'competitor' } });
        // The business period follows São Paulo, not UTC.
        expect((await service.list(seller, { quarters: ['2026-Q1'] })).deals.map((row) => row.id)).toContain(deal.id);
    });
    it('lets the Admin lose a seller opportunity and hides it from another seller', async () => {
        const deal = await create(seller);
        expect(await lose(otherSeller, deal.id, { revision: 1, reason: 'price' })).toMatchObject({ status: 404 });
        expect(await lose(admin, deal.id, { revision: 1, reason: 'price' })).toMatchObject({ status: 200 });
    });
    it('rejects a stale revision', async () => {
        const deal = await create(seller);
        await service.update(seller, deal.id, { revision: 1, title: 'Renamed project' });
        expect(await lose(seller, deal.id, { revision: 1, reason: 'price' })).toMatchObject({ status: 409, body: { error: { code: 'CRM_CONFLICT' } } });
        expect(await stored(deal.id)).toMatchObject({ stage: 'qualification', revision: 2 });
    });
    it('loses only open opportunities and never returns a lost one to the funnel', async () => {
        const deal = await create(seller);
        await lose(seller, deal.id, { revision: 1, reason: 'timing' });
        expect(await lose(seller, deal.id, { revision: 2, reason: 'price' })).toMatchObject({ status: 409 });
        await expect(service.update(seller, deal.id, { revision: 2, stage: 'qualification' })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        const won = await create(seller);
        await ops.query(`UPDATE deals SET stage='won',won_at=now() WHERE id=$1`, [won.id]);
        expect(await lose(seller, won.id, { revision: 1, reason: 'price' })).toMatchObject({ status: 409 });
        expect(await lossAudits(deal.id)).toHaveLength(1);
    });
    it('does not let the database keep a lost record without a reason, nor a reason on an open one', async () => {
        const deal = await create(seller);
        await expect(ops.query(`UPDATE deals SET stage='lost',lost_at=now() WHERE id=$1`, [deal.id])).rejects.toMatchObject({ code: '23514' });
        await expect(ops.query(`UPDATE deals SET loss_reason='price' WHERE id=$1`, [deal.id])).rejects.toMatchObject({ code: '23514' });
    });
});
