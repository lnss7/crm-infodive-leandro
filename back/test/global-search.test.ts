import { describe, expect, it, vi } from 'vitest';
import type { Actor, ActorTransaction } from '../src/db/actor';
import { createDashboardService } from '../src/services/DashboardService';

const seller = { role: 'vendedor', userId: 'seller', organizationId: 'org' } as Actor;
const admin = { role: 'admin', userId: 'admin-user', organizationId: 'org' } as Actor;
const operations = { role: 'operacoes', userId: 'operations-user', organizationId: 'org' } as Actor;
const tx = {} as ActorTransaction;
const dealRow = { id: 'deal-1', title: 'Renovação sintética', company: 'Empresa sintética', stage: 'proposal' as const, value_cents: 500000 };
const accountRow = { id: 'account-1', name: 'Conta sintética', segment: 'Geral', status: 'Ativo' };

function setup() {
    const calls: string[] = [];
    const runWithActor = async <T>(_actor: Actor, work: (transaction: ActorTransaction) => Promise<T>) => {
        calls.push('transaction');
        return work(tx);
    };
    const searchDeals = vi.fn(async () => [dealRow]);
    const searchAccounts = vi.fn(async () => [accountRow]);
    const service = createDashboardService({ runWithActor, searchDeals, searchAccounts });
    return { service, calls, searchDeals, searchAccounts };
}

describe('global search (Painel barra de comandos)', () => {
    it('answers an empty result without touching the database for short or oversized terms', async () => {
        const { service, calls, searchDeals, searchAccounts } = setup();

        await expect(service.searchGlobal(seller, ' a ')).resolves.toEqual({ deals: [], customers: [] });
        await expect(service.searchGlobal(seller, 'x'.repeat(101))).resolves.toEqual({ deals: [], customers: [] });

        expect(calls).toHaveLength(0);
        expect(searchDeals).not.toHaveBeenCalled();
        expect(searchAccounts).not.toHaveBeenCalled();
    });

    it('limits a vendedor to their own Negócios and returns every Conta of the Organization', async () => {
        const { service, searchDeals, searchAccounts } = setup();

        const result = await service.searchGlobal(seller, '  renov  ');

        expect(searchDeals).toHaveBeenCalledWith(tx, seller, { term: 'renov', ownerId: 'seller', wonOnly: false });
        expect(searchAccounts).toHaveBeenCalledWith(tx, seller, 'renov');
        expect(result).toEqual({
            deals: [{ ...dealRow, stage_label: 'Proposta' }],
            customers: [accountRow],
        });
    });

    it('searches Negócios of the whole Organization for admin', async () => {
        const { service, searchDeals } = setup();

        await service.searchGlobal(admin, 'sintética');

        expect(searchDeals).toHaveBeenCalledWith(tx, admin, { term: 'sintética', ownerId: undefined, wonOnly: false });
    });

    it('shows the funnel label and limits Operações to won Opportunities', async () => {
        const { service, searchDeals } = setup();

        const result = await service.searchGlobal(operations, 'Proteção');

        expect(searchDeals).toHaveBeenCalledWith(tx, operations, { term: 'Proteção', ownerId: undefined, wonOnly: true });
        expect(result.deals).toEqual([{ ...dealRow, stage_label: 'Proposta' }]);
    });
});
