import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDashboardExportApi } from '../../src/api/dashboard-export';
import { parsePriceListCsv } from '../../src/contracts/price-list-import';
import { createActorDatabase, type Actor } from '../../src/db/actor';
import { createDashboardService } from '../../src/services/DashboardService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('unified dashboard with tenant and owner RLS', () => {
    const database = useFoundationDatabase();
    let ops: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let service: ReturnType<typeof createDashboardService>;
    let admin: Actor;
    let seller: Actor;
    let operations: Actor;
    const period = { quarters: ['2027-Q1'] };

    async function seedOrganization() {
        const id = randomUUID();
        await ops.query("INSERT INTO organizations (id, name, slug) VALUES ($1, 'CRM sintético', $2)", [id, id]);
        return id;
    }

    async function seedActor(organizationId: string, name: string, role: Actor['role']) {
        const email = `${randomUUID()}@example.invalid`;
        await ops.query('INSERT INTO profiles (organization_id, name, email, role) VALUES ($1, $2, $3, $4)',
            [organizationId, name, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }

    async function seedRows(actor: Actor, value: string, currency: 'BRL' | 'USD') {
        const org = actor.organizationId;
        const deal = randomUUID();
        const order = randomUUID();
        await ops.query(`INSERT INTO deals (id, organization_id, owner_id, title, company, value, currency, stage, won_at)
            VALUES ($1, $2, $3, 'Venda sintética', 'Empresa sintética', $4, $5, 'won', '2027-04-01T02:00:00Z')`,
        [deal, org, actor.userId, value, currency]);
        await ops.query(`INSERT INTO sales_orders (id, organization_id, deal_id, billing_entity, total, created_by, created_at)
            VALUES ($1, $2, $3, 'infodive', $4, $5, '2027-04-01T02:00:00Z')`, [order, org, deal, value, actor.userId]);
        await ops.query(`INSERT INTO sales_order_installments (organization_id, sales_order_id, amount, due_date)
            VALUES ($1, $2, $3, '2027-04-01')`, [org, order, value]);
        await ops.query(`INSERT INTO activities (organization_id, owner_id, title, due_date, type)
            VALUES ($1, $2, $3, '2027-03-30', 'task')`, [org, actor.userId, `Tarefa ${value}`]);
    }

    beforeAll(async () => {
        ops = database.rolePool('crm_ops');
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        service = createDashboardService({ runWithActor: app.withActor });
        const org = await seedOrganization();
        admin = await seedActor(org, 'Admin', 'admin');
        seller = await seedActor(org, 'Vendedor A', 'vendedor');
        operations = await seedActor(org, 'Operações', 'operacoes');
        await seedRows(seller, '10.11', 'BRL');
        await seedRows(await seedActor(org, 'Vendedor B', 'vendedor'), '20.22', 'USD');
        await seedRows(await seedActor(await seedOrganization(), 'Outro Vendedor', 'vendedor'), '999.99', 'BRL');
    });

    it('gives Admin team totals and Vendedor only their own deals, orders and tasks', async () => {
        const team = await service.workspace(admin, period);
        expect(team.commercial).toMatchObject({ count: 2, won: 2,
            revenue: [{ currency: 'BRL', total_cents: 1011 }, { currency: 'USD', total_cents: 2022 }] });
        expect(team.commercial?.tasks.map((row) => row.title).sort()).toEqual(['Tarefa 10.11', 'Tarefa 20.22']);
        const own = await service.workspace(seller, period);
        expect(own.commercial).toMatchObject({ count: 1, won: 1, sellers: [{ name: 'Vendedor A' }],
            tasks: [{ title: 'Tarefa 10.11' }] });
        expect(own.operations.orders).toEqual([{ status: 'pedido_gerado', currency: 'BRL', total_cents: 1011, count: 1 }]);
    });

    it('gives Operações only orders and installments from their organization and respective dates', async () => {
        const orders = await service.workspace(operations, period);
        expect(orders.commercial).toBeNull();
        expect(orders.operations).toEqual({
            orders: [{ status: 'pedido_gerado', currency: 'BRL', total_cents: 3033, count: 2 }],
            installments: [],
        });
        const installments = await service.workspace(operations, { quarters: ['2027-Q2'] });
        expect(installments.operations).toEqual({
            orders: [], installments: [{ status: 'pending', currency: 'BRL', total_cents: 3033, count: 2 }],
        });
    });

    it('returns won Opportunities in global search for Operações within the organization', async () => {
        const result = await service.searchGlobal(operations, 'Venda sintética');

        expect(result.deals).toHaveLength(2);
        expect(result.deals.map((deal) => deal.stage_label)).toEqual(['Ganho', 'Ganho']);
        expect(result.deals.every((deal) => deal.stage === 'won')).toBe(true);
    });

    it('exports each role’s records with the same tenant, owner, and period filters as the dashboard', async () => {
        async function csv(actor: Actor, quarters: string[]) {
            const api = createDashboardExportApi({ requestActor: async () => actor, service });
            const response = await api(new Request('http://localhost/api/crm/dashboard/export', {
                method: 'POST', body: JSON.stringify({ quarters }),
            }));
            expect(response.status).toBe(200);
            return parsePriceListCsv(await response.text(), ';').slice(1);
        }

        const team = await csv(admin, period.quarters);
        const own = await csv(seller, period.quarters);
        const operational = await csv(operations, period.quarters);
        const operationalNext = await csv(operations, ['2027-Q2']);
        expect(team.filter(([kind]) => kind === 'Oportunidade').map((row) => row[5]).sort())
            .toEqual(['Vendedor A', 'Vendedor B']);
        expect(own.filter(([kind]) => kind === 'Oportunidade').map((row) => row[5])).toEqual(['Vendedor A']);
        expect(own.filter(([kind]) => kind === 'Tarefa').map((row) => row[3])).toEqual(['Tarefa 10.11']);
        expect(own.filter(([kind]) => kind === 'Pedido').map((row) => row[9])).toEqual(['10,11']);
        expect(operational.map((row) => [row[0], row[7], row[9]]).sort()).toEqual([
            ['Pedido', '2027-03-31', '10,11'], ['Pedido', '2027-03-31', '20,22'],
        ]);
        expect(operationalNext.map((row) => [row[0], row[7], row[9]]).sort()).toEqual([
            ['Parcela', '2027-04-01', '10,11'], ['Parcela', '2027-04-01', '20,22'],
        ]);
    });
});
