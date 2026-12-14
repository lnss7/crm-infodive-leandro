import { describe, expect, it, vi } from 'vitest';
import { createDashboardExportApi } from '../src/api/dashboard-export';
import { parsePriceListCsv } from '../src/contracts/price-list-import';
import type { Actor, ActorTransaction } from '../src/db/actor';
import type { DashboardDeal } from '../src/domain/dashboard';
import { createDashboardService } from '../src/services/DashboardService';

const actor = { role: 'vendedor', userId: 'seller', organizationId: 'org' } as Actor;
const tx = {} as ActorTransaction;
const runWithActor = async <T>(_actor: Actor, work: (transaction: ActorTransaction) => Promise<T>) => work(tx);
const deal: DashboardDeal = {
    id: 'deal', title: 'Venda sintética', company: 'Empresa sintética', ownerId: 'seller', owner: 'Vendedor',
    stage: 'won', currency: 'USD', value_cents: 1234, won_at: '2027-04-01T02:59:00Z', lost_at: null,
    expected_close_date: '2027-05-01', loss_reason: null,
};
const readOperations = async () => ({ orders: [], installments: [] });

function request(body: unknown) {
    return new Request('http://localhost/api/crm/dashboard/export', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
}

describe('dashboard CSV download', () => {
    it('exports order and installment status in Portuguese with deal and company names', async () => {
        const readOperations = vi.fn().mockResolvedValue({
            orders: [
                { id: 'order-1', date: '2026-12-14T12:00:00Z', status: 'nf_emitida', currency: 'BRL',
                    value_cents: 1_550_772, title: 'Proteção de Endpoints', company: 'Plenóxia Energia' },
            ],
            installments: [
                { id: 'part-1', orderId: 'order-1', date: '2026-12-14', status: 'pending', currency: 'BRL',
                    value_cents: 775_386, title: 'Proteção de Endpoints', company: 'Plenóxia Energia' },
                { id: 'part-2', orderId: 'order-1', date: '2027-01-14', status: 'paid', currency: 'BRL',
                    value_cents: 775_386, title: 'Proteção de Endpoints', company: 'Plenóxia Energia' },
            ],
        });
        const service = createDashboardService({
            runWithActor,
            readCommercial: async () => ({ deals: [], products: [], tasks: [] }),
            readOperations,
        });
        const api = createDashboardExportApi({ requestActor: async () => actor, service });
        const response = await api(request({ quarters: [] }));
        const bytes = new TextDecoder().decode(await response.arrayBuffer());
        const [, ...records] = parsePriceListCsv(bytes, ';');
        expect(records.find(([type]) => type === 'Pedido')).toEqual([
            'Pedido', 'order-1', '', 'Proteção de Endpoints', 'Plenóxia Energia', '', 'NF emitida',
            '2026-12-14', 'BRL', '15507,72', '', '', '',
        ]);
        expect(records.find(([type]) => type === 'Parcela')).toEqual([
            'Parcela', 'part-1', 'order-1', 'Proteção de Endpoints', 'Plenóxia Energia', '', 'Pendente',
            '2026-12-14', 'BRL', '7753,86', '', '', '',
        ]);
        expect(records.find(([, id]) => id === 'part-2')).toEqual([
            'Parcela', 'part-2', 'order-1', 'Proteção de Endpoints', 'Plenóxia Energia', '', 'Paga',
            '2027-01-14', 'BRL', '7753,86', '', '', '',
        ]);
    });

    it('quotes fields and neutralizes all formula prefixes in exported cells', async () => {
        const dangerous = ['=texto', '+texto', '-texto', '@texto', '\ttexto', '\rtexto', '  =texto'];
        const readCommercial = vi.fn().mockResolvedValue({
            deals: dangerous.map((title, index) => ({ ...deal, title, id: String(index), company: 'Empresa; "QA"' })),
            products: [{ id: 'item', dealId: '0', name: '@Produto', productId: null, quantity: 2,
                unitPriceCents: 1000, currency: 'USD', exchangeRate: '5.00' }],
            tasks: [{ id: 'task', title: '=Tarefa', dueDate: null, owner: '+Vendedor' }],
        });
        const service = createDashboardService({ runWithActor, readCommercial, readOperations });
        const api = createDashboardExportApi({ requestActor: async () => actor, service });
        const response = await api(request({ quarters: ['2027-Q1'] }));
        expect(response.status).toBe(200);
        expect(response.headers.get('content-disposition')).toBe('attachment; filename="painel.csv"');
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
        const bytes = new Uint8Array(await response.arrayBuffer());
        expect([...bytes.slice(0, 3)]).toEqual([239, 187, 191]);
        const [, ...records] = parsePriceListCsv(new TextDecoder().decode(bytes), ';');
        expect(records.filter(([type]) => type === 'Oportunidade').map((row) => row.slice(3, 5)))
            .toEqual(dangerous.map((value) => ["'" + value, 'Empresa; "QA"']));
        expect(records.find(([type]) => type === 'Oportunidade')?.slice(7, 10)).toEqual(['2027-03-31', 'USD', '12,34']);
        expect(records.find(([type]) => type === 'Item ganho')).toEqual([
            'Item ganho', 'item', '0', "'@Produto", '', '', '', '', 'USD', '', '2', '2,00', '',
        ]);
        expect(records.find(([type]) => type === 'Tarefa')?.slice(3, 6)).toEqual(["'=Tarefa", '', "'+Vendedor"]);
        expect(readCommercial).toHaveBeenCalledWith(tx, actor, actor.userId);
    });

    it('rejects payloads that try to override the scope or use an invalid quarter', async () => {
        const exportCsv = vi.fn();
        const api = createDashboardExportApi({ requestActor: async () => actor, service: { exportCsv } });
        for (const body of [{ quarters: [], userId: 'other', role: 'admin' }, { quarters: ['2027-Q5'] }]) {
            const response = await api(request(body));
            expect(response.status).toBe(400);
            expect(await response.json()).toMatchObject({ ok: false, error: { code: 'CRM_VALIDATION' } });
        }
        expect(exportCsv).not.toHaveBeenCalled();
    });

    it('returns the CRM forbidden envelope for a role outside the matrix', async () => {
        const readOperations = vi.fn();
        const service = createDashboardService({ runWithActor, readOperations });
        const api = createDashboardExportApi({
            requestActor: async () => ({ ...actor, role: 'support' }) as unknown as Actor, service,
        });
        const response = await api(request({ quarters: [] }));
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN' } });
        expect(readOperations).not.toHaveBeenCalled();
    });
});
