import { describe, expect, it, vi } from 'vitest';
import { createPipelineApi } from '../src/api/pipeline';
import type { Actor, ActorTransaction } from '../src/db/actor';
import { canTransitionOpportunity } from '../src/domain/opportunity';
import { buildClosingOrders, missingClosingRequirements } from '../src/domain/opportunity-closing';
import { createOpportunitiesService } from '../src/services/OpportunitiesService';
import fixture from '../../test/fixtures/characterization/closing/deal-closing-cases.json';

const ID = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const actor = (role: Actor['role']) => ({ userId: ID, organizationId: ORG, role }) as Actor;
/** Any database access would throw: these cases must be refused before it. */
const noDatabase = {} as ActorTransaction;

describe('closing orders (Story 6.5)', () => {
    // Same expectations the Story 1.2 characterization froze for crm_close_deal_atomic.
    // Story 6.8 changed the Order total of these four cases (optional not bought, monthly x12): asserted below.
    const valueRuleChanged = fixture.cases.filter(testCase => testCase.id.startsWith('p2-divergence'));
    it.each(fixture.cases.filter(testCase => !valueRuleChanged.includes(testCase)))('keeps the characterized orders for $id', testCase => {
        const orders = buildClosingOrders(testCase.products.map(product => ({
            id: product.key, parent_id: product.parent_key, is_optional: product.is_optional, purchased: false,
            pricing_model: product.pricing_model,
            distributor_id: product.distributor_key,
            quantity: product.quantity,
            unit_price_cents: Math.round(product.unit_price * 100),
        })), testCase.billingType as 'direct' | 'indirect');
        const summary = orders.map(order => ({
            distributorKey: order.distributor_id, billingEntity: order.billing_entity,
            status: 'pedido_gerado', totalValue: order.total_cents / 100, itemCount: order.items.length,
        }));
        const byDistributor = (a: { distributorKey: string | null }, b: { distributorKey: string | null }) =>
            (a.distributorKey ?? '').localeCompare(b.distributorKey ?? '');
        expect(summary.sort(byDistributor)).toEqual([...testCase.expectedOrders].sort(byDistributor));
    });

    describe('single sale value (Story 6.8)', () => {
        const closing = (id: string) => fixture.cases.find(testCase => testCase.id === id)!;
        const orders = (id: string, purchasedKeys: string[] = []) => buildClosingOrders(closing(id).products.map(product => ({
            id: product.key, parent_id: product.parent_key, is_optional: product.is_optional,
            purchased: purchasedKeys.includes(product.key), pricing_model: product.pricing_model,
            distributor_id: product.distributor_key, quantity: product.quantity, unit_price_cents: Math.round(product.unit_price * 100),
        })), closing(id).billingType as 'direct' | 'indirect').map(order => [order.distributor_id, order.total_cents / 100]);

        it('leaves an optional Item out of the Order until it is bought', () => {
            const id = 'p2-divergence-optional-items-included-in-order-total';
            expect(orders(id)).toEqual([['dist-alpha', 2000]]);
            expect(orders(id, ['optional-item'])).toEqual([['dist-alpha', 7000]]);
        });

        it('counts a monthly Item as 12 months in the Order total', () => {
            expect(orders('p2-divergence-monthly-recurrence-not-multiplied-by-12-in-order')).toEqual([['dist-alpha', 13000]]);
        });

        it('keeps the funnel value and the Order totals equal for the combined case, with a bought optional package', () => {
            const id = 'p2-divergence-combined-distributors-optional-monthly-hierarchy';
            expect(orders(id)).toEqual([['dist-alpha', 5600]]);
            expect(orders(id, ['beta-optional-monthly'])).toEqual([['dist-alpha', 5600], ['dist-beta', 9600]]);
        });

        it('creates no Order when every Item is an optional one that was not bought', () => {
            expect(orders('p2-divergence-all-optional-roots-max-scenario-vs-all-orders')).toEqual([]);
            expect(orders('p2-divergence-all-optional-roots-max-scenario-vs-all-orders', ['opt-alpha', 'opt-beta']))
                .toEqual([['dist-alpha', 3000], ['dist-beta', 2000]]);
        });
    });

    it('asks to mark a bought optional Item when the only Items are optional and none was bought', () => {
        const evidence = { entity_type: 'deal', entity_id: ID, status: 'active', category: 'ordem_compra' };
        expect(missingClosingRequirements(ID, evidence, 0, 2)).toEqual(['marcar ao menos um Item opcional comprado']);
        expect(missingClosingRequirements(ID, evidence, 0, 0)).toEqual(['cadastrar ao menos um Item']);
        expect(missingClosingRequirements(ID, evidence, 1, 2)).toEqual([]);
    });

    it('refuses a total above the stored limit', () => {
        expect(() => buildClosingOrders([{ id: 'a', parent_id: null, is_optional: false, purchased: false, pricing_model: 'one_time', distributor_id: null, quantity: 100_000, unit_price_cents: 99_999_999_999 }], 'direct'))
            .toThrow('excede o limite');
    });

    it.each(['email_confirmacao', 'ordem_compra', 'proposta_assinada'])('accepts %s as closing evidence', category => {
        const evidence = { entity_type: 'deal', entity_id: ID, status: 'active', category };
        expect(missingClosingRequirements(ID, evidence, 1)).toEqual([]);
    });

    it.each([
        null,
        { entity_type: 'deal', entity_id: ID, status: 'pending', category: 'ordem_compra' },
        { entity_type: 'deal', entity_id: ID, status: 'deleted', category: 'ordem_compra' },
        { entity_type: 'deal', entity_id: ID, status: 'active', category: 'outro' },
        { entity_type: 'deal', entity_id: ORG, status: 'active', category: 'ordem_compra' },
        { entity_type: 'account', entity_id: ID, status: 'active', category: 'ordem_compra' },
    ])('says the evidence is missing for %o', evidence => {
        expect(missingClosingRequirements(ID, evidence, 1)).toEqual([expect.stringContaining('Evidência de fechamento')]);
    });

    it('does not take a signed Proposal as evidence: the Evidência is an attached file (13.1)', () => {
        expect(missingClosingRequirements(ID, null, 1)).toEqual([expect.stringContaining('Evidência de fechamento')]);
    });

    it('lists everything that is missing', () => {
        expect(missingClosingRequirements(ID, null, 0)).toHaveLength(2);
    });

    it.each(['qualification', 'proposal', 'negotiation'] as const)('lets an open opportunity in %s be won', stage => {
        expect(canTransitionOpportunity(stage, 'won')).toBe(true);
    });

    it.each(['won', 'lost'] as const)('never wins from %s', stage => {
        expect(canTransitionOpportunity(stage, 'won')).toBe(false);
    });
});

describe('winning an opportunity: validation and permission', () => {
    const service = createOpportunitiesService();

    it('refuses Operations', async () => {
        await expect(service.win(actor('operacoes'), noDatabase, ID, { revision: 1, billing_type: 'direct' }))
            .rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
    });

    it.each([
        { revision: 1 },
        { revision: 1, billing_type: 'reseller' },
        { revision: 1, billing_type: 'direct', total_cents: 1 },
    ])('refuses invalid or server-owned fields: %o', async input => {
        await expect(service.win(actor('vendedor'), noDatabase, ID, input)).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
    });

    it('requires an Idempotency-Key at the API, before any transaction', async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        try {
            const runWithActor = vi.fn();
            const response = await createPipelineApi({ requestActor: async () => actor('vendedor'), runWithActor })(
                new Request('http://localhost/api/crm/pipeline', {
                    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
                    body: JSON.stringify({ op: 'winOpportunity', args: [ID, { revision: 1, billing_type: 'direct' }] }),
                }));
            expect(response.status).toBe(400);
            expect(runWithActor).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllEnvs();
        }
    });
});
