import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { createPipelineApi } from '../../src/api/pipeline';
import { createOpportunitiesService } from '../../src/services/OpportunitiesService';
import { createTeamService } from '../../src/services/TeamService';
import type { OpportunityItemInput } from '../../src/contracts/opportunity-item';
import { canAccessPermission } from '../../src/domain/permission-matrix';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('opportunities: strict API, RLS parity, revision, audit and portfolio (Story 6.1)', () => {
    const database = useFoundationDatabase();
    let ops: Pool;
    let fixtures: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let service: ReturnType<typeof createOpportunitiesService>;
    let org: string;
    let foreignOrg: string;
    let admin: Actor;
    let seller: Actor;
    let otherSeller: Actor;
    let operations: Actor;
    let foreign: Actor;
    let clock = new Date('2026-12-10T12:00:00Z');
    async function seedActor(organizationId: string, role: Actor['role']) {
        const id = randomUUID(); const email = `${id}@example.invalid`;
        await ops.query(`INSERT INTO profiles (id, organization_id, name, email, role) VALUES ($1,$2,'Synthetic actor',$3,$4)`, [id, organizationId, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }
    const create = (actor: Actor, title = 'Synthetic project') => service.create(actor, { title, company: 'Synthetic company', estimated_value: '1234.56' });
    beforeAll(async () => {
        ops = database.rolePool('crm_ops'); fixtures = database.rolePool();
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        org = randomUUID(); foreignOrg = randomUUID();
        await ops.query(`INSERT INTO organizations(id,name,slug) VALUES ($1,'Synthetic opportunities',$3),($2,'Synthetic foreign',$4)`, [org, foreignOrg, org, foreignOrg]);
        admin = await seedActor(org, 'admin'); seller = await seedActor(org, 'vendedor');
        otherSeller = await seedActor(org, 'vendedor'); operations = await seedActor(org, 'operacoes'); foreign = await seedActor(foreignOrg, 'admin');
        service = createOpportunitiesService({ runWithActor: app.withActor, now: () => clock });
    });
    it('rejects unknown fields in the HTTP contract before persisting anything', async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        try {
            const api = createPipelineApi({ requestActor: async () => seller, service });
            const response = await api(new Request('http://localhost/api/crm/pipeline', { method: 'POST',
                headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
                body: JSON.stringify({ op: 'createOpportunity', args: [{ title: 'Rejected synthetic', company: 'Synthetic', organization_id: foreignOrg }] }) }));
            expect(response.status).toBe(400);
            expect(await response.json()).toMatchObject({ error: { code: 'CRM_VALIDATION' } });
            expect((await ops.query(`SELECT id FROM deals WHERE title='Rejected synthetic'`)).rows).toHaveLength(0);
        } finally { vi.unstubAllEnvs(); }
    });
    it('preserves optional Account and manual estimate, derives owner and probability, and isolates tenants', async () => {
        const own = await create(seller); const other = await create(otherSeller); const outside = await create(foreign);
        expect(own).toMatchObject({ owner_id: seller.userId, organization_id: org, account_id: null, value_cents: 123456, probability: 30, revision: 1 });
        const sellerIds = (await service.list(seller)).deals.map((row) => row.id);
        expect(sellerIds).toContain(own.id); expect(sellerIds).not.toContain(other.id); expect(sellerIds).not.toContain(outside.id);
        const searched = await service.list(seller, { search: 'no synthetic match' });
        expect(searched).toMatchObject({ deals: [], open_totals: [], total_count: sellerIds.length });
        const adminIds = (await service.list(admin)).deals.map((row) => row.id);
        expect(adminIds).toEqual(expect.arrayContaining([own.id, other.id])); expect(adminIds).not.toContain(outside.id);
        await expect(service.update(seller, other.id, { revision: 1, title: 'Denied' })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        const audit = await fixtures.query(`SELECT actor_id, "after" FROM audit_events WHERE entity_id=$1 AND action='opportunity.created'`, [own.id]);
        expect(audit.rows).toHaveLength(1); expect(audit.rows[0].actor_id).toBe(seller.userId);
    });
    it('keeps matrix and actual RLS in parity for Admin, seller and Operations on open and won opportunities', async () => {
        const own = await create(seller); const other = await create(otherSeller); const won = await create(otherSeller);
        await ops.query(`UPDATE deals SET stage='won',won_at='2026-04-01T02:59:59Z' WHERE id=$1`, [won.id]);
        for (const actor of [admin, seller, operations]) {
            const visible = await app.withActor(actor, (tx) => tx.execute(sql`SELECT id FROM deals WHERE id IN (${own.id}::uuid,${other.id}::uuid,${won.id}::uuid)`));
            const ids = visible.rows.map((row) => row.id);
            for (const [deal, stage] of [[own, 'qualification'], [other, 'qualification'], [won, 'won']] as const) {
                expect(ids.includes(deal.id)).toBe(canAccessPermission(actor, 'deals:read', { organizationId: org, ownerId: deal.owner_id, opportunityStatus: stage }));
            }
            const read = (await service.list(actor)).deals.map((deal) => deal.id);
            for (const id of [own.id, other.id, won.id]) expect(read.includes(id)).toBe(ids.includes(id));
        }
        await expect(create(operations)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(service.update(operations, won.id, { revision: 1, title: 'Denied' })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        const filtered = await service.list(operations, { quarters: ['2026-Q1'] });
        expect(filtered.deals.map((row) => row.id)).toContain(won.id);
    });
    it('resets stage time only on an actual stage change, rejects stale revisions and cannot reopen closed records', async () => {
        const deal = await create(seller);
        const firstStageAt = deal.stage_changed_at;
        const renamed = await service.update(seller, deal.id, { revision: deal.revision, title: 'Renamed project' });
        expect(renamed.stage_changed_at).toBe(firstStageAt);
        clock = new Date('2026-12-11T12:00:00Z');
        const moved = await service.update(seller, deal.id, { revision: renamed.revision, stage: 'proposal' });
        expect(moved).toMatchObject({ revision: 3, probability: 50, stage_changed_at: clock.toISOString(), is_stagnant: false });
        await expect(service.update(seller, deal.id, { revision: 1, title: 'Stale' })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        await ops.query(`UPDATE deals SET stage='lost',lost_at=now(),loss_reason='other' WHERE id=$1`, [deal.id]);
        await expect(service.update(seller, deal.id, { revision: 3, stage: 'qualification' })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        await expect(service.delete(admin, deal.id, 3)).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
    });
    it('requires a same-tenant Account and prevents deleting the referenced Account without changing accounts code', async () => {
        const account = randomUUID(); const outsideAccount = randomUUID();
        await ops.query(`INSERT INTO accounts (id,organization_id,name) VALUES ($1,$3,'Synthetic customer'),($2,$4,'Synthetic foreign customer')`, [account, outsideAccount, org, foreignOrg]);
        const deal = await service.create(seller, { title: 'Linked project', account_id: account });
        expect(deal.company).toBe('Synthetic Customer');
        await expect(service.create(seller, { title: 'Foreign', account_id: outsideAccount })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        // PostgreSQL 18 reports ON DELETE RESTRICT as restrict_violation.
        await expect(ops.query(`DELETE FROM accounts WHERE id=$1`, [account])).rejects.toMatchObject({ code: '23001' });
    });
    it('refuses deletion when Activities, Proposals or Orders are linked', async () => {
        const activityDeal = await create(seller);
        await ops.query(`INSERT INTO activities (organization_id, owner_id, deal_id, title, type)
            VALUES ($1,$2,$3,'Synthetic activity','task')`, [org, seller.userId, activityDeal.id]);
        await expect(service.delete(admin, activityDeal.id, activityDeal.revision))
            .rejects.toMatchObject({ code: 'CRM_CONFLICT', message: expect.stringContaining('vínculos') });

        const proposalDeal = await create(seller);
        await ops.query(`INSERT INTO proposals (organization_id, deal_id, number, created_by)
            VALUES ($1,$2,$3,$4)`, [org, proposalDeal.id, `PROP-${randomUUID()}`, seller.userId]);
        await expect(service.delete(admin, proposalDeal.id, proposalDeal.revision))
            .rejects.toMatchObject({ code: 'CRM_CONFLICT', message: expect.stringContaining('vínculos') });

        const orderDeal = await create(seller);
        await ops.query(`INSERT INTO sales_orders (organization_id, deal_id, billing_entity, total, created_by, is_manual)
            VALUES ($1,$2,'infodive','100.00',$3,true)`, [org, orderDeal.id, seller.userId]);
        await expect(service.delete(admin, orderDeal.id, orderDeal.revision))
            .rejects.toMatchObject({ code: 'CRM_CONFLICT', message: expect.stringContaining('vínculos') });

        const cleanDeal = await create(seller);
        await ops.query(`DELETE FROM activities WHERE organization_id=$1 AND deal_id=$2`, [org, cleanDeal.id]);
        await expect(service.delete(admin, cleanDeal.id, cleanDeal.revision)).resolves.toEqual({ id: cleanDeal.id });
    });
    describe('opportunity items', () => {
        const item: OpportunityItemInput = {
            name: 'Synthetic item', quantity: 2, cost_cents: 40_000, margin_bps: 2_000,
            explicit_price_cents: null, parent_id: null, distributor_id: null,
            is_optional: false, category: 'hardware', pricing_model: 'monthly', is_bid: false, is_usd: false, present_in_usd: false,
            usd_cost_cents: null, exchange_rate: null,
        };

        it('reports and refuses deletion with a linked item', async () => {
            const deal = await create(seller);
            await service.mutateItems(seller, deal.id, { action: 'add', revision: deal.revision, item });
            const listed = (await service.list(seller)).deals.find(row => row.id === deal.id);
            expect(listed).toMatchObject({ has_items: true, has_links: true });
            await expect(service.delete(admin, deal.id, 2))
                .rejects.toMatchObject({ code: 'CRM_CONFLICT', message: expect.stringContaining('vínculos') });
        });

        it('serializes item mutations by deal revision, audits price, and unlocks manual value when empty', async () => {
            const deal = await create(seller);
            const add = { action: 'add', revision: deal.revision, item };
            const results = await Promise.allSettled([service.mutateItems(seller, deal.id, add), service.mutateItems(seller, deal.id, add)]);
            expect(results).toEqual(expect.arrayContaining([
                expect.objectContaining({ status: 'fulfilled' }),
                expect.objectContaining({ status: 'rejected', reason: expect.objectContaining({ code: 'CRM_CONFLICT' }) }),
            ]));
            const current = await service.listItems(seller, deal.id);
            expect(current).toMatchObject({ revision: 2, value_cents: 1_200_000, items: [{ unit_price_cents: 50_000 }] });
            expect(current.items).toHaveLength(1);
            const [root] = current.items;
            const funnel = await service.list(seller);
            expect(funnel.deals.find(row => row.id === deal.id)).toMatchObject({ has_items: true, value_cents: 1_200_000 });
            await expect(service.update(seller, deal.id, { revision: 2, estimated_value: '20' })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
            await expect(service.update(seller, deal.id, { revision: 2, currency: 'USD' })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });

            const edited = await service.mutateItems(seller, deal.id, { action: 'edit', revision: 2, id: root.id,
                item: { ...item, pricing_model: 'one_time', margin_bps: null, explicit_price_cents: 42_000 } });
            expect(edited).toMatchObject({ revision: 3, value_cents: 84_000 });
            const removed = await service.mutateItems(seller, deal.id, { action: 'remove', revision: 3, id: root.id });
            expect(removed).toMatchObject({ revision: 4, value_cents: 0, items: [] });
            expect(await service.update(seller, deal.id, { revision: 4, estimated_value: '20' }))
                .toMatchObject({ has_items: false, value_cents: 2000, revision: 5 });

            const audit = (await fixtures.query("SELECT action FROM audit_events WHERE entity_id = $1 AND entity = 'opportunity_items'", [root.id])).rows;
            expect(audit.map(row => row.action).sort()).toEqual(['opportunity_item.created', 'opportunity_item.deleted', 'opportunity_item.updated']);
        });

        it('enforces the API inputs, role, tenant and distributor scope', async () => {
            const deal = await create(seller);
            const distributor = randomUUID();
            const foreignDistributor = randomUUID();
            await ops.query("INSERT INTO accounts (id, organization_id, name, relationship_type) VALUES ($1, $2, 'Synthetic distributor', 'Distribuidor'), ($3, $4, 'Synthetic foreign distributor', 'Distribuidor')",
                [distributor, org, foreignDistributor, foreignOrg]);
            const add = { action: 'add', revision: 1, item };
            await expect(service.mutateItems(otherSeller, deal.id, add)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
            await expect(service.mutateItems(operations, deal.id, add)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
            await expect(service.mutateItems(foreign, deal.id, add)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
            await expect(service.mutateItems(seller, deal.id, { ...add, item: { ...item, distributor_id: foreignDistributor } }))
                .rejects.toMatchObject({ code: 'CRM_VALIDATION' });

            vi.stubEnv('SITE_URL', 'http://localhost');
            try {
                const api = createPipelineApi({ requestActor: async () => seller, service });
                const request = (args: unknown[]) => api(new Request('http://localhost/api/crm/pipeline', {
                    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
                    body: JSON.stringify({ op: 'mutateOpportunityItems', args }),
                }));
                expect((await request([deal.id, { ...add, item: { ...item, unit_price_cents: 1 } }])).status).toBe(400);
                expect((await request([deal.id, { ...add, item: { ...item, margin_bps: 10_000 } }])).status).toBe(400);
                const saved = await request([deal.id, { ...add, item: { ...item, distributor_id: distributor } }]);
                expect(saved.status).toBe(200);
                expect(await saved.json()).toMatchObject({ data: { items: [{ distributor_id: distributor }] } });
            } finally { vi.unstubAllEnvs(); }
            const hidden = await app.withActor(otherSeller, tx => tx.execute(sql`SELECT id FROM opportunity_items WHERE deal_id = ${deal.id}`));
            expect(hidden.rows).toHaveLength(0);
            await expect(service.listItems(operations, deal.id)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
            await ops.query("UPDATE deals SET stage='won', won_at=now() WHERE id=$1", [deal.id]);
            expect(await service.listItems(operations, deal.id)).toMatchObject({ items: [{ distributor_id: distributor }] });
            await expect(service.mutateItems(seller, deal.id, { ...add, revision: 2 })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        });

        it('rejects cycles atomically, detaches children of a removed package and rolls back on audit failure', async () => {
            const deal = await create(seller);
            const oneTime = { ...item, quantity: 1, pricing_model: 'one_time' };
            const first = await service.mutateItems(seller, deal.id, { action: 'add', revision: 1, item: oneTime });
            const [parent] = first.items;
            const second = await service.mutateItems(seller, deal.id, { action: 'add', revision: 2,
                item: { ...oneTime, name: 'Child', parent_id: parent.id, is_optional: true } });
            const child = second.items.find(row => row.parent_id === parent.id)!;
            expect(second.value_cents).toBe(100_000);
            await expect(service.mutateItems(seller, deal.id, { action: 'edit', revision: 3, id: parent.id,
                item: { ...oneTime, parent_id: child.id } })).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
            expect(await service.listItems(seller, deal.id)).toEqual(second);
            await fixtures.query("ALTER TABLE audit_events ADD CONSTRAINT synthetic_items_audit_fail CHECK(action <> 'opportunity.updated') NOT VALID");
            try {
                await expect(service.mutateItems(seller, deal.id, { action: 'remove', revision: 3, id: parent.id }))
                    .rejects.toMatchObject({ cause: { code: '23514' } });
                expect(await service.listItems(seller, deal.id)).toEqual(second);
            } finally {
                await fixtures.query('ALTER TABLE audit_events DROP CONSTRAINT synthetic_items_audit_fail');
            }
            const removed = await service.mutateItems(seller, deal.id, { action: 'remove', revision: 3, id: parent.id });
            // Story 6.8: the detached child is an optional root that was not bought, so it no longer counts (was 50_000).
            expect(removed).toMatchObject({ revision: 4, value_cents: 0, items: [{ id: child.id, parent_id: null }] });
        });

        const quoteRow = { sku: '', name: '', quantity: '1', cost: '', margin: '', price: '', exchange_rate: '', category: '' };

        it('imports valid rows in spreadsheet order, links the Product by SKU and reports the invalid ones', async () => {
            const deal = await create(seller);
            const product = randomUUID();
            const foreignProduct = randomUUID();
            await ops.query(`INSERT INTO products (id, organization_id, name, sku, brand, category)
                VALUES ($1, $2, 'Synthetic catalog router', 'SYN-Router', 'Synthetic', 'Hardware'),
                       ($3, $4, 'Synthetic foreign product', 'SYN-Foreign', 'Synthetic', 'Hardware')`,
                [product, org, foreignProduct, foreignOrg]);
            const report = await service.importItems(seller, deal.id, { revision: 1, rows: [
                { ...quoteRow, line: 2, sku: 'syn-router', quantity: '2', cost: '400,00', margin: '20' },
                { ...quoteRow, line: 3, name: 'Broken row', cost: 'a combinar', margin: '20' },
                { ...quoteRow, line: 5, sku: 'SYN-Foreign', name: 'Loose item', price: '10', category: 'Software' },
                { ...quoteRow, line: 6, sku: 'SYN-NEW', price: '5', category: 'hardware' },
                { ...quoteRow, line: 7, name: 'No category', price: '5' },
            ] });
            expect(report.imported).toBe(3);
            expect(report.rejected).toEqual([{ line: 3, reason: 'Custo unitário inválido.' },
                { line: 7, reason: 'Informe a categoria do Item: hardware, software ou serviços.' }]);
            expect(report.snapshot).toMatchObject({ revision: 2, value_cents: 101_500 });
            expect(report.snapshot.items.map(row => [row.name, row.sku, row.product_id, row.category])).toEqual([
                ['Synthetic catalog router', 'syn-router', product, null],
                ['Loose item', 'SYN-Foreign', undefined, 'software'],
                ['SYN-NEW', 'SYN-NEW', undefined, 'hardware'],
            ]);
            expect((await ops.query('SELECT count(*)::int AS total FROM products WHERE organization_id = $1', [org])).rows[0].total).toBe(1);
            const audit = await fixtures.query("SELECT 1 FROM audit_events WHERE action = 'opportunity_item.created' AND \"after\"->>'deal_id' = $1", [deal.id]);
            expect(audit.rows).toHaveLength(3);
            await expect(ops.query('DELETE FROM products WHERE id = $1', [product]))
                .rejects.toMatchObject({ code: expect.stringMatching(/^(23001|23503)$/) });
        });

        it('refuses an Item outside the catalog without a category, on add and on edit, before the database (Story 13.4)', async () => {
            const deal = await create(seller);
            await expect(service.mutateItems(seller, deal.id, { action: 'add', revision: 1, item: { ...item, category: null } }))
                .rejects.toMatchObject({ code: 'CRM_VALIDATION' });
            const added = await service.mutateItems(seller, deal.id, { action: 'add', revision: 1, item });
            await expect(service.mutateItems(seller, deal.id, { action: 'edit', revision: added.revision, id: added.items[0].id,
                item: { ...item, category: null } })).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
            expect(await service.listItems(seller, deal.id)).toMatchObject({ items: [{ category: 'hardware' }] });
        });

        it('refuses imports from other actors, stale revisions and closed opportunities without writing', async () => {
            const deal = await create(seller);
            const input = { revision: 1, rows: [{ ...quoteRow, line: 2, name: 'Synthetic', price: '5' }] };
            await expect(service.importItems(otherSeller, deal.id, input)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
            await expect(service.importItems(operations, deal.id, input)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
            await expect(service.importItems(foreign, deal.id, input)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
            await expect(service.importItems(seller, deal.id, { ...input, revision: 9 })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
            const nothingValid = await service.importItems(seller, deal.id, { revision: 1, rows: [{ ...quoteRow, line: 2 }] });
            expect(nothingValid).toMatchObject({ imported: 0, rejected: [{ line: 2 }], snapshot: { revision: 1, items: [] } });
            await ops.query("UPDATE deals SET stage='lost', lost_at=now(), loss_reason='other' WHERE id=$1", [deal.id]);
            await expect(service.importItems(admin, deal.id, input)).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
            expect((await ops.query('SELECT id FROM opportunity_items WHERE deal_id = $1', [deal.id])).rows).toHaveLength(0);
        });
    });

    it('rolls back data and audit together if the audit write fails', async () => {
        const deal = await create(seller);
        await fixtures.query(`ALTER TABLE audit_events ADD CONSTRAINT synthetic_opportunity_audit_fail CHECK(action <> 'opportunity.updated') NOT VALID`);
        try {
            await expect(service.update(seller, deal.id, { revision: 1, title: 'Not committed' })).rejects.toMatchObject({ cause: { code: '23514' } });
            const row = (await ops.query(`SELECT title,revision FROM deals WHERE id=$1`, [deal.id])).rows[0];
            expect(row).toMatchObject({ title: deal.title, revision: 1 });
        } finally { await fixtures.query(`ALTER TABLE audit_events DROP CONSTRAINT synthetic_opportunity_audit_fail`); }
    });
    it('archives the owner and transfers only open opportunities, preserving won/lost owners and transaction audit', async () => {
        const leaving = await seedActor(org, 'vendedor'); const heir = await seedActor(org, 'vendedor');
        const open = await create(leaving); const won = await create(leaving); const lost = await create(leaving);
        await ops.query(`UPDATE deals SET stage='won',won_at=now() WHERE id=$1`, [won.id]);
        await ops.query(`UPDATE deals SET stage='lost',lost_at=now(),loss_reason='other' WHERE id=$1`, [lost.id]);
        const team = createTeamService({ runWithActor: app.withActor });
        const result = await team.archive(admin, { id: leaving.userId, heirId: heir.userId });
        expect(result.transfers).toContainEqual({ domain: 'opportunities', count: 1 });
        const rows = (await ops.query(`SELECT id,owner_id FROM deals WHERE id=ANY($1::uuid[])`, [[open.id, won.id, lost.id]])).rows;
        expect(rows.find((row) => row.id === open.id)?.owner_id).toBe(heir.userId);
        expect(rows.find((row) => row.id === won.id)?.owner_id).toBe(leaving.userId);
        expect(rows.find((row) => row.id === lost.id)?.owner_id).toBe(leaving.userId);
        const audit = (await fixtures.query(`SELECT "after" FROM audit_events WHERE entity_id=$1 AND action='profile.archived'`, [leaving.userId])).rows[0];
        expect(audit.after.details.transfers).toContainEqual({ domain: 'opportunities', count: 1 });
    });
    it('denies direct app writes without actor context and denies seller delete in RLS', async () => {
        const raw = database.rolePool('crm_app');
        await expect(raw.query(`INSERT INTO deals (title,company) VALUES ('No actor','Synthetic')`)).rejects.toMatchObject({ code: '42501' });
        const deal = await create(seller);
        const deleted = await app.withActor(seller, (tx) => tx.execute(sql`DELETE FROM deals WHERE id=${deal.id}::uuid RETURNING id`));
        expect(deleted.rows).toHaveLength(0);
        await expect(service.delete(seller, deal.id, 1)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
    });
});
