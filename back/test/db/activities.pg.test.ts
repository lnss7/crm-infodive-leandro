import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createActivitiesApi } from '../../src/api/activities';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { canAccessPermission } from '../../src/domain/permission-matrix';
import { createActivityService } from '../../src/services/ActivityService';
import { createLeadsService } from '../../src/services/LeadService';
import { createOpportunitiesService } from '../../src/services/OpportunitiesService';
import { createOrganizationSettingsService } from '../../src/services/SettingsService';
import { createTeamService } from '../../src/services/TeamService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('activities, reminders and role parity (Story 10.3)', () => {
    const database = useFoundationDatabase();
    let ops: Pool;
    let fixtures: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let service: ReturnType<typeof createActivityService>;
    let admin: Actor;
    let seller: Actor;
    let colleague: Actor;
    let operations: Actor;
    let outsider: Actor;
    let now: Date;
    const manual = { title: 'Contato sintético', type: 'call' as const };
    const request = (op: string, args: unknown[], origin = 'http://localhost') =>
        new Request('http://localhost/api/crm/activities', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
            body: JSON.stringify({ op, args }),
        });

    async function seedOrganization() {
        const id = randomUUID();
        await ops.query("INSERT INTO organizations(id, name, slug) VALUES ($1, 'Equipe sintética', $2)", [id, id]);
        return id;
    }

    async function seedActor(organization: string, role: Actor['role']) {
        const id = randomUUID();
        const email = `${id}@example.invalid`;
        await ops.query("INSERT INTO profiles(id, organization_id, name, email, role) VALUES ($1, $2, 'Pessoa sintética', $3, $4)",
            [id, organization, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }

    async function seedDeal(actor: Actor, close = '2026-12-08', changedAt = '2026-12-10T00:00:00Z') {
        const id = randomUUID();
        await ops.query(`INSERT INTO deals(id, organization_id, owner_id, title, company, expected_close_date, stage_changed_at)
            VALUES ($1, $2, $3, 'Projeto sintético', 'Empresa sintética', $4, $5)`,
            [id, actor.organizationId, actor.userId, close, changedAt]);
        return id;
    }

    async function seedLead(actor: Actor) {
        const id = randomUUID();
        await ops.query(`INSERT INTO leads(id, organization_id, owner_id, company, contact_name, email)
            VALUES ($1, $2, $3, 'Lead sintético', 'Contato sintético', $4)`, [id, actor.organizationId, actor.userId, `${id}@example.invalid`]);
        return id;
    }

    beforeAll(async () => {
        ops = database.rolePool('crm_ops');
        fixtures = database.rolePool();
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        const org = await seedOrganization();
        const otherOrg = await seedOrganization();
        admin = await seedActor(org, 'admin');
        seller = await seedActor(org, 'vendedor');
        colleague = await seedActor(org, 'vendedor');
        operations = await seedActor(org, 'operacoes');
        outsider = await seedActor(otherOrg, 'admin');
        service = createActivityService({ runWithActor: app.withActor, now: () => now });
    });

    beforeEach(() => { now = new Date('2026-12-10T01:30:00Z'); });

    it('enforces strict inputs, origin, and denies Operations through the real API', async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        try {
            const api = createActivitiesApi({ requestActor: async () => seller, service });
            const deniedOrigin = await api(request('createActivity', [manual], 'https://foreign.example.invalid'));
            expect(deniedOrigin.status).toBe(403);
            const forged = await api(request('createActivity', [{ ...manual, owner_id: colleague.userId }]));
            expect(await forged.json()).toMatchObject({ error: { code: 'CRM_VALIDATION' } });
            const deniedApi = createActivitiesApi({ requestActor: async () => operations, service });
            for (const [operation, args] of [
                ['getActivities', []], ['getActivityLinks', []], ['createActivity', [manual]],
                ['updateActivity', [randomUUID(), manual]], ['deleteActivity', [randomUUID()]],
                ['getSuggestions', []], ['refreshSuggestions', []], ['acceptSuggestion', [randomUUID()]],
                ['dismissSuggestion', [randomUUID()]],
            ] as const) {
                const response = await deniedApi(request(operation, [...args]));
                expect(response.status).toBe(403);
                expect(await response.json()).toMatchObject({ error: { code: 'CRM_FORBIDDEN' } });
            }
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('matches the permission matrix in direct reads and deletes across roles, ownership, and tenants', async () => {
        const dealId = await seedDeal(seller);
        for (const actor of [admin, seller, operations, outsider]) {
            const created = await Promise.all([
                service.create(seller, { ...manual, dealId }), service.create(colleague, manual), service.create(outsider, manual),
            ]);
            const ids = created.map(({ id }) => id);
            const visible = await app.withActor(actor, (tx) => tx.execute(sql`SELECT id FROM activities WHERE id=ANY(${sql.param(ids)}::uuid[])`));
            for (const [row, owner] of [[created[0], seller], [created[1], colleague], [created[2], outsider]] as const) {
                const target = { organizationId: owner.organizationId, ownerId: owner.userId, hasLinks: Boolean(row.dealId) };
                expect(visible.rows.some(({ id }) => id === row.id)).toBe(canAccessPermission(actor, 'activities:read', target));
                const deleted = await app.withActor(actor, (tx) => tx.execute(sql`DELETE FROM activities WHERE id=${row.id}::uuid RETURNING id`));
                expect(deleted.rows.length === 1).toBe(canAccessPermission(actor, 'activities:delete', target));
            }
        }
        const foreign = await service.create(colleague, manual);
        await expect(service.remove(seller, foreign.id)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        const own = await service.create(seller, { ...manual, dealId });
        const listed = await service.list(seller, { dealId });
        expect(listed).toEqual(expect.arrayContaining([expect.objectContaining({ id: own.id, assignedTo: seller.userId })]));
        expect(listed.some(({ id }) => id === foreign.id)).toBe(false);
        await service.remove(seller, own.id);
        const audit = await fixtures.query("SELECT actor_id FROM audit_events WHERE entity_id = $1 AND action = 'activity.deleted'", [own.id]);
        expect(audit.rows).toEqual([{ actor_id: seller.userId }]);
    });

    it('preserves standalone tasks, scopes both link types, and restricts parent deletion', async () => {
        const leadId = await seedLead(seller);
        const dealId = await seedDeal(seller);
        const outside = await seedLead(outsider);
        const otherDeal = await seedDeal(colleague);
        const links = await service.links(seller);
        expect(links.leads.map(({ id }) => id)).toContain(leadId);
        expect(links.leads.map(({ id }) => id)).not.toContain(outside);
        expect(links.opportunities.map(({ id }) => id)).not.toContain(otherDeal);
        const standalone = await service.create(seller, manual);
        const linked = await service.update(seller, standalone.id, { leadId });
        expect(linked).toMatchObject({ leadId, assignedTo: seller.userId });
        await expect(service.update(seller, linked.id, { dealId })).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        await expect(service.create(seller, { ...manual, leadId: outside })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(service.create(seller, { ...manual, dealId: otherDeal })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(app.withActor(seller, (tx) => tx.execute(sql`INSERT INTO activities(title, type, lead_id, deal_id)
            VALUES ('Invalid links', 'call', ${leadId}, ${dealId})`))).rejects.toMatchObject({ cause: { code: '23514' } });
        await expect(createLeadsService({ runWithActor: app.withActor }).delete(admin, leadId)).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        await service.update(seller, linked.id, { leadId: null, dealId, status: 'completed' });
        expect((await service.list(seller, { dealId }))[0]).toMatchObject({ id: linked.id, completedAt: now.toISOString() });
        await expect(createOpportunitiesService({ runWithActor: app.withActor }).delete(admin, dealId, 1)).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
    });

    it('accepts once even concurrently and keeps the activity with the original owner on archive', async () => {
        const leaving = await seedActor(seller.organizationId, 'vendedor');
        const dealId = await seedDeal(leaving);
        const result = await service.reminders(leaving, dealId, true);
        expect(result.created).toBe(1);
        const [reminder] = result.suggestions;
        expect(reminder).toMatchObject({ title: 'Revisar previsão de fechamento', expiresAt: '2026-12-11T01:30:00.000Z' });
        const receipts = await Promise.all([
            service.decide(leaving, reminder.id, 'accepted'), service.decide(leaving, reminder.id, 'accepted'),
        ]);
        expect(receipts.map(({ replayed }) => replayed).sort()).toEqual([false, true]);
        expect(receipts[0].activityId).toBe(receipts[1].activityId);
        const [activity] = await service.list(leaving, { dealId });
        expect(activity).toMatchObject({ id: receipts[0].activityId, source: 'reminder', assignedTo: leaving.userId });
        expect((await service.reminders(leaving, dealId)).suggestions).toEqual([]);
        const audit = await fixtures.query("SELECT action FROM audit_events WHERE (entity_id = $1 OR entity_id = $2) ORDER BY action",
            [reminder.id, activity.id]);
        expect(audit.rows.map(({ action }) => action)).toEqual(['activity.created', 'activity_reminder.accepted', 'activity_reminder.created']);

        await createTeamService({ runWithActor: app.withActor }).archive(admin, { id: leaving.userId, heirId: seller.userId });
        expect(await service.list(seller, { dealId })).toEqual([]);
        expect(await service.list(admin, { dealId })).toEqual([expect.objectContaining({ assignedTo: leaving.userId })]);
    });

    it('expires at 24 hours, rechecks rules and keeps dismissal idempotent', async () => {
        const expiredDeal = await seedDeal(seller, '2026-12-20', '2026-11-25T00:00:00Z');
        const [expired] = (await service.reminders(seller, expiredDeal, true)).suggestions;
        expect(expired.title).toBe('Revisar oportunidade parada');
        now = new Date(expired.expiresAt);
        expect((await service.reminders(seller, expiredDeal)).suggestions).toEqual([]);
        await expect(service.decide(seller, expired.id, 'accepted')).rejects.toMatchObject({ code: 'CRM_CONFLICT' });

        const changedDeal = await seedDeal(seller);
        const [changed] = (await service.reminders(seller, changedDeal, true)).suggestions;
        await ops.query("UPDATE deals SET stage = 'won', won_at = now() WHERE id = $1", [changedDeal]);
        await expect(service.decide(seller, changed.id, 'accepted')).rejects.toMatchObject({ code: 'CRM_CONFLICT' });

        const dismissedDeal = await seedDeal(seller);
        const [dismissed] = (await service.reminders(seller, dismissedDeal, true)).suggestions;
        await expect(service.decide(seller, dismissed.id, 'dismissed')).resolves.toMatchObject({ replayed: false, activityId: null });
        await expect(service.decide(seller, dismissed.id, 'dismissed')).resolves.toMatchObject({ replayed: true });
        expect((await service.reminders(seller, dismissedDeal, true)).suggestions).toEqual([]);
    });

    it('rolls back the activity and reminder decision when the audit insert fails', async () => {
        const dealId = await seedDeal(seller);
        const [reminder] = (await service.reminders(seller, dealId, true)).suggestions;
        await fixtures.query("ALTER TABLE audit_events ADD CONSTRAINT synthetic_reminder_audit_fail CHECK (action <> 'activity_reminder.accepted') NOT VALID");
        try {
            await expect(service.decide(seller, reminder.id, 'accepted')).rejects.toMatchObject({ cause: { code: '23514' } });
            expect(await service.list(seller, { dealId })).toEqual([]);
            expect((await service.reminders(seller, dealId)).suggestions).toEqual([reminder]);
        } finally {
            await fixtures.query('ALTER TABLE audit_events DROP CONSTRAINT synthetic_reminder_audit_fail');
        }
    });
    it("uses the Admin configuration for opportunity stagnation and activity reminders", async () => {
        const dealId = await seedDeal(seller, "2026-12-31", "2026-12-05T01:30:00Z");
        const opportunities = createOpportunitiesService({ runWithActor: app.withActor, now: () => now });
        const pipelineRecord = async () => (await opportunities.list(seller)).deals.find(({ id }) => id === dealId);
        const settings = createOrganizationSettingsService({ runWithActor: app.withActor });
        const current = await settings.getOrganization(admin);
        const saveThreshold = (revision: number, days: number) => settings.saveOrganization(admin, {
            name: current.name, revision, opportunity_stagnation_days: days,
        });

        expect(await pipelineRecord()).toMatchObject({ is_stagnant: false, days_in_stage: 5 });
        expect((await service.reminders(seller, dealId, true)).suggestions).toEqual([]);

        const lowered = await saveThreshold(current.revision, 4);
        expect(await pipelineRecord()).toMatchObject({ is_stagnant: true, days_in_stage: 5 });
        const [reminder] = (await service.reminders(seller, dealId, true)).suggestions;
        expect(reminder).toMatchObject({ dealId, title: "Revisar oportunidade parada" });

        await saveThreshold(lowered.revision, 5);
        expect(await pipelineRecord()).toMatchObject({ is_stagnant: false, days_in_stage: 5 });
        expect((await service.reminders(seller, dealId)).suggestions).toEqual([]);
        await expect(service.decide(seller, reminder.id, "accepted")).rejects.toMatchObject({ code: "CRM_CONFLICT" });
    });

    it('keeps personal reminders private, completable only by the owner, and linked to exactly one record', async () => {
        const dealId = await seedDeal(seller);
        const accountId = randomUUID();
        await ops.query("INSERT INTO accounts (id, organization_id, name) VALUES ($1, $2, 'Conta sintética')", [accountId, seller.organizationId]);
        const reminder = { title: 'Ligar de volta', type: 'task' as const, dueDate: '2026-12-15', personalReminder: true };

        const onDeal = await service.create(seller, { ...reminder, dealId });
        const onAccount = await service.create(seller, { ...reminder, accountId });
        expect(onDeal).toMatchObject({ source: 'personal_reminder', dealId });
        expect(onAccount).toMatchObject({ accountId });
        await expect(service.create(seller, { ...reminder, dealId, accountId })).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        await expect(service.create(seller, { ...reminder, dueDate: undefined, dealId })).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        await expect(service.create(seller, reminder)).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        await expect(service.create(admin, { ...reminder, dealId })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });

        expect((await service.list(colleague)).map(({ id }) => id)).not.toContain(onDeal.id);
        expect((await service.list(admin)).map(({ id }) => id)).toContain(onDeal.id);
        await expect(service.update(colleague, onDeal.id, { title: 'Invasão' })).rejects.toBeDefined();
        await expect(service.update(admin, onDeal.id, { title: 'Invasão' })).rejects.toBeDefined();
        await expect(service.remove(seller, onDeal.id)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });

        await expect(service.update(seller, onDeal.id, { status: 'in_progress' })).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        await service.update(seller, onDeal.id, { status: 'completed' });
        await expect(service.update(seller, onDeal.id, { title: 'Depois de concluir' })).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
    });

    it('alerts only the Admin who created the rule when a Vendedor leaves an Opportunity idle past the limit', async () => {
        const idle = await seedDeal(seller, '2026-12-30', '2026-11-20T12:00:00Z');
        await ops.query("UPDATE deals SET updated_at = '2026-11-20T12:00:00Z' WHERE id = $1", [idle]);
        const moved = await seedDeal(seller, '2026-12-30', '2026-11-20T12:00:00Z');
        await ops.query("UPDATE deals SET updated_at = '2026-11-20T12:00:00Z' WHERE id = $1", [moved]);
        const done = await service.create(seller, { title: 'Contato feito', type: 'call', dealId: moved });
        await service.update(seller, done.id, { status: 'completed' });

        await expect(service.createMonitoring(seller, { sellerId: seller.userId, inactivityDays: 7 })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(service.createMonitoring(admin, { sellerId: seller.userId, inactivityDays: 0 })).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        await expect(service.createMonitoring(admin, { sellerId: operations.userId, inactivityDays: 7 })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await service.createMonitoring(admin, { sellerId: seller.userId, inactivityDays: 7 });
        await expect(service.createMonitoring(admin, { sellerId: seller.userId, inactivityDays: 7 })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });

        const { alerts } = await service.monitoring(admin);
        expect(alerts.map(({ dealId }) => dealId)).toContain(idle);
        expect(alerts.map(({ dealId }) => dealId)).not.toContain(moved);
        await expect(service.monitoring(seller)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
    });

    it('lets only the owning Admin change and remove a monitoring rule', async () => {
        const org = await seedOrganization();
        const owner = await seedActor(org, 'admin');
        const otherAdmin = await seedActor(org, 'admin');
        const sellerInOrg = await seedActor(org, 'vendedor');
        const foreign = await seedActor(await seedOrganization(), 'admin');
        const { id } = await service.createMonitoring(owner, { sellerId: sellerInOrg.userId, inactivityDays: 7 });

        for (const actor of [otherAdmin, foreign]) {
            await expect(service.updateMonitoring(actor, id, { inactivityDays: 3 })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
            await expect(service.deleteMonitoring(actor, id)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        }
        await expect(service.updateMonitoring(sellerInOrg, id, { inactivityDays: 3 })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(service.deleteMonitoring(sellerInOrg, id)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        expect((await service.monitoring(otherAdmin)).rules).toEqual([]);
        expect((await service.monitoring(foreign)).rules).toEqual([]);

        await expect(service.updateMonitoring(owner, id, { inactivityDays: 0 })).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        await service.updateMonitoring(owner, id, { inactivityDays: 3 });
        expect((await service.monitoring(owner)).rules).toMatchObject([{ id, inactivityDays: 3 }]);
        await service.deleteMonitoring(owner, id);
        expect((await service.monitoring(owner)).rules).toEqual([]);
    });
});
