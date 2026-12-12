import { describe, expect, it, vi } from 'vitest';
import type { Actor, ActorTransaction } from '../src/db/actor';
import { createPipelineApi } from '../src/api/pipeline';
import { createOpportunitiesService } from '../src/services/OpportunitiesService';
import { canTransitionOpportunity } from '../src/domain/opportunity';

const ID = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const actor = (role: Actor['role']) => ({ userId: ID, organizationId: ORG, role }) as Actor;
/** Any database access would throw: these cases must be refused before it. */
const noDatabase = {} as ActorTransaction;

describe('opportunity state machine (Story 6.6)', () => {
    it.each(['qualification', 'proposal', 'negotiation'] as const)('lets an open opportunity in %s be lost', (stage) => {
        expect(canTransitionOpportunity(stage, 'lost')).toBe(true);
    });
    it.each([
        ['won', 'lost'], ['lost', 'lost'],
        ['lost', 'qualification'], ['lost', 'proposal'], ['lost', 'negotiation'], ['lost', 'won'], ['won', 'negotiation'],
    ] as const)('never leaves a closed stage: %s to %s', (from, to) => {
        expect(canTransitionOpportunity(from, to)).toBe(false);
    });
});

describe('losing an opportunity: validation and permission', () => {
    const service = createOpportunitiesService();
    it.each([{ revision: 1 }, { revision: 1, reason: '' }, { revision: 1, reason: 'reason outside the list' }])(
        'refuses %o asking for the reason in Portuguese', async (input) => {
            await expect(service.lose(actor('vendedor'), noDatabase, ID, input))
                .rejects.toMatchObject({ code: 'CRM_VALIDATION', message: 'Informe o motivo da perda.' });
        });
    it.each([
        { reason: 'price' },
        { reason: 'price', revision: 1, notes: 'x'.repeat(2001) },
        { reason: 'price', revision: 1, lost_at: '2020-01-01T00:00:00Z' },
    ])('refuses invalid or server-owned fields: %#', async (input) => {
        await expect(service.lose(actor('vendedor'), noDatabase, ID, input)).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
    });
    it('refuses Operations', async () => {
        await expect(service.lose(actor('operacoes'), noDatabase, ID, { reason: 'price', revision: 1 }))
            .rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
    });
    it('refuses Operations and a request without Idempotency-Key at the API, before any transaction', async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        try {
            const runWithActor = vi.fn();
            const call = (role: Actor['role'], headers: Record<string, string>) =>
                createPipelineApi({ requestActor: async () => actor(role), runWithActor })(new Request('http://localhost/api/crm/pipeline', {
                    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', ...headers },
                    body: JSON.stringify({ op: 'loseOpportunity', args: [ID, { reason: 'price', revision: 1 }] }),
                }));
            expect((await call('operacoes', { 'Idempotency-Key': 'synthetic-loss-key-0001' })).status).toBe(403);
            expect((await call('vendedor', {})).status).toBe(400);
            expect(runWithActor).not.toHaveBeenCalled();
        } finally { vi.unstubAllEnvs(); }
    });
});
