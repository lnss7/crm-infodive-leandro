import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { createOpportunitiesService } from '../../src/services/OpportunitiesService';
import { createOrganizationSettingsService } from '../../src/services/SettingsService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('sale cancellation (Story 13.9)', () => {
    const database = useFoundationDatabase();
    const clock = new Date('2026-12-12T12:00:00Z');
    const input = { revision: 1, reason: '  Motivo sintético  ' };
    const org = randomUUID();
    let ops: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let service: ReturnType<typeof createOpportunitiesService>;
    let admin: Actor;
    let seller: Actor;

    async function seedActor(organizationId: string, role: Actor['role']) {
        const id = randomUUID();
        const email = `${id}@example.invalid`;
        await ops.query(`INSERT INTO profiles (id, organization_id, name, email, role)
            VALUES ($1, $2, 'Synthetic actor', $3, $4)`, [id, organizationId, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }

    async function seedSale() {
        const deal = await service.create(seller, { title: 'Synthetic project', company: 'Synthetic customer' });
        const fileId = randomUUID();
        await ops.query(`INSERT INTO stored_files (id, organization_id, uploaded_by, entity_type, entity_id, category,
            file_name, object_key, content_type, size_bytes, status)
            VALUES ($1, $2, $3, 'deal', $4, 'ordem_compra', 'synthetic.pdf', $5, 'application/pdf', 10, 'active')`,
        [fileId, org, seller.userId, deal.id, `${org}/deal/${deal.id}/${fileId}-synthetic.pdf`]);
        await ops.query(`UPDATE deals SET stage = 'won', won_at = $2, billing_type = 'direct',
            closing_evidence_file_id = $3 WHERE id = $1`, [deal.id, clock, fileId]);
        const orders = await ops.query<{ id: string }>(`INSERT INTO sales_orders
            (organization_id, deal_id, created_by, billing_entity, total, status, is_manual)
            VALUES ($1, $2, $3, 'infodive', 100, 'pedido_gerado', false),
                   ($1, $2, $3, 'infodive', 100, 'nf_emitida', true)
            RETURNING id`, [org, deal.id, seller.userId]);
        await ops.query(`INSERT INTO sales_order_installments (organization_id, sales_order_id, amount, due_date)
            VALUES ($1, $2, 100, '2026-12-20')`, [org, orders.rows[1].id]);
        return deal.id;
    }

    beforeAll(async () => {
        ops = database.rolePool('crm_ops');
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        service = createOpportunitiesService({ runWithActor: app.withActor, now: () => clock });
        await ops.query(`INSERT INTO organizations (id, name, slug, allow_sale_cancellation)
            VALUES ($1, 'Synthetic organization', $2, true)`, [org, org]);
        admin = await seedActor(org, 'admin');
        seller = await seedActor(org, 'vendedor');
    });

    it('cancels a seller sale and all its unpaid orders as admin, with audit', async () => {
        const dealId = await seedSale();
        await expect(service.cancelSale(admin, dealId, input)).resolves.toMatchObject({
            stage: 'won', cancelled_at: clock.toISOString(), cancel_reason: 'Motivo sintético', revision: 2,
        });
        const { rows: deals } = await ops.query(
            'SELECT cancelled_at, cancelled_by, cancel_reason FROM deals WHERE id = $1', [dealId]);
        expect(deals).toEqual([{ cancelled_at: clock, cancelled_by: admin.userId, cancel_reason: 'Motivo sintético' }]);
        const { rows: orders } = await ops.query('SELECT cancelled_at FROM sales_orders WHERE deal_id = $1', [dealId]);
        expect(orders).toEqual([{ cancelled_at: clock }, { cancelled_at: clock }]);
        const { rows: audit } = await database.rolePool().query(`SELECT organization_id, actor_id, "before", "after"
            FROM audit_events WHERE entity = 'deals' AND entity_id = $1 AND action = 'opportunity.cancelled'`, [dealId]);
        expect(audit).toMatchObject([{ organization_id: org, actor_id: admin.userId,
            before: { revision: 1 }, after: { revision: 2 } }]);
    });

    it('refuses cancellation by the seller who owns the sale', async () => {
        const dealId = await seedSale();
        await expect(service.cancelSale(seller, dealId, input)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        const { rows } = await ops.query('SELECT cancelled_at FROM deals WHERE id = $1', [dealId]);
        expect(rows).toEqual([{ cancelled_at: null }]);
    });

    it('protects cancellation columns from roles that can otherwise update the rows', async () => {
        const dealId = await seedSale();
        const operations = await seedActor(org, 'operacoes');
        const denied = { cause: { code: '42501',
            message: 'Sale cancellation requires an active organization admin and enabled settings' } };
        await expect(app.withActor(seller, (tx) => tx.execute(sql`
            UPDATE deals SET cancelled_at = now(), cancelled_by = ${seller.userId},
                cancel_reason = 'Motivo sintético' WHERE id = ${dealId}
        `))).rejects.toMatchObject(denied);
        await expect(app.withActor(operations, (tx) => tx.execute(sql`
            UPDATE sales_orders SET cancelled_at = now() WHERE deal_id = ${dealId}
        `))).rejects.toMatchObject(denied);
    });

    it('lets the admin enable cancellation only for their organization', async () => {
        const otherOrg = randomUUID();
        await ops.query(`INSERT INTO organizations (id, name, slug)
            VALUES ($1, 'Synthetic organization', $2)`, [otherOrg, otherOrg]);
        const otherAdmin = await seedActor(otherOrg, 'admin');
        const settings = createOrganizationSettingsService({ runWithActor: app.withActor });
        expect(await settings.getOrganization(otherAdmin)).toMatchObject({ allow_sale_cancellation: false });
        expect(await settings.setSaleCancellation(otherAdmin, { enabled: true }))
            .toMatchObject({ allow_sale_cancellation: true });
        await expect(settings.setSaleCancellation(seller, { enabled: false })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        const dealId = await seedSale();
        await expect(service.cancelSale(otherAdmin, dealId, input)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
    });
});
