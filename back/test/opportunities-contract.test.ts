import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/db/actor';
import { createPipelineApi } from '../src/api/pipeline';
import { handleSettingsApi } from '../src/api/settings';
import { createOpportunitiesService } from '../src/services/OpportunitiesService';
import { createOpportunitySchema, updateOpportunitySchema } from '../src/contracts/opportunity';
import { decimalInputToCents, matchesOpportunityPeriod, opportunityQuarter, opportunityStagnation, totalOpportunities, OPPORTUNITY_STAGES } from '../src/domain/opportunity';

const ID = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const input = { title: 'Projeto Sintético', company: 'Empresa Sintética', estimated_value: '1234,56' };
const request = (op: string, args: unknown[], origin = 'http://localhost') => new Request('http://localhost/api/crm/pipeline', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ op, args }),
});
describe('opportunity domain: fixed stages, cents, stagnation and business period', () => {
    it('fixes order and probabilities in the domain', () => {
        expect(OPPORTUNITY_STAGES.map(({ id, probability }) => [id, probability])).toEqual([
            ['qualification', 30], ['proposal', 50], ['negotiation', 75], ['won', 100], ['lost', 0],
        ]);
        expect(decimalInputToCents('1234,56')).toBe(123456);
        expect(decimalInputToCents('0.01')).toBe(1);
        expect(() => decimalInputToCents('12.345')).toThrow();
    });
    it('totals per currency in cents, weighting by stage probability with one half-up rounding of the sum', () => {
        expect(totalOpportunities([
            { stage: 'qualification', currency: 'BRL', value_cents: 5 },
            { stage: 'proposal', currency: 'BRL', value_cents: 10 },
            { stage: 'negotiation', currency: 'USD', value_cents: 1000 },
        ])).toEqual([
            { currency: 'BRL', total_cents: 15, weighted_cents: 7 },
            { currency: 'USD', total_cents: 1000, weighted_cents: 750 },
        ]);
        expect(totalOpportunities([])).toEqual([]);
    });
    it('marks only open opportunities strictly above fourteen days in the same stage', () => {
        const start = new Date('2026-01-01T12:00:00Z');
        expect(opportunityStagnation('proposal', start, new Date('2026-01-15T12:00:00Z'))).toEqual({ days_in_stage: 14, is_stagnant: false });
        expect(opportunityStagnation('proposal', start, new Date('2026-01-15T12:00:00.001Z')).is_stagnant).toBe(true);
        expect(opportunityStagnation('won', start, new Date('2026-02-01T12:00:00Z')).is_stagnant).toBe(false);
        expect(opportunityStagnation('lost', start, new Date('2026-02-01T12:00:00Z')).is_stagnant).toBe(false);
    });
    it('uses real closing instants for closed deals and calendar forecasts for open ones', () => {
        const base = { expected_close_date: '2026-07-01', won_at: '2026-04-01T02:59:59Z', lost_at: '2026-10-01T02:59:59Z' };
        expect(opportunityQuarter({ ...base, stage: 'won' })).toBe('2026-Q1');
        expect(opportunityQuarter({ ...base, stage: 'lost' })).toBe('2026-Q3');
        expect(opportunityQuarter({ ...base, stage: 'qualification' })).toBe('2026-Q3');
        expect(opportunityQuarter({ ...base, stage: 'won', won_at: '2026-04-01T03:00:00Z' })).toBe('2026-Q2');
        expect(opportunityQuarter({ ...base, stage: 'won', won_at: null })).toBeNull();
        expect(matchesOpportunityPeriod({ ...base, stage: 'won' }, ['2026-Q1'])).toBe(true);
        expect(matchesOpportunityPeriod({ ...base, stage: 'won' }, ['2026-Q3'])).toBe(false);
    });
});
describe('strict opportunity API boundaries', () => {
    it('does not expose a writable stage ordering operation', async () => {
        const response = await handleSettingsApi(request('savePipelineStages', [['proposal', 'qualification']]));
        expect(response.status).toBe(404);
    });
    it.each(['organization_id', 'owner_id', 'probability', 'value', 'won_at', 'stage_changed_at', 'extra'])('rejects field %s on create and update', (field) => {
        expect(createOpportunitySchema.safeParse({ ...input, [field]: ID }).success).toBe(false);
        expect(updateOpportunitySchema.safeParse({ revision: 1, title: 'Novo', [field]: ID }).success).toBe(false);
    });
    it('rejects manual closure, invalid dates and empty changes', () => {
        expect(createOpportunitySchema.safeParse({ ...input, stage: 'won' }).success).toBe(false);
        expect(updateOpportunitySchema.safeParse({ revision: 1, stage: 'lost' }).success).toBe(false);
        expect(createOpportunitySchema.safeParse({ ...input, expected_close_date: '2026-02-30' }).success).toBe(false);
        expect(updateOpportunitySchema.safeParse({ revision: 1 }).success).toBe(false);
        expect(updateOpportunitySchema.parse({ revision: 1, title: 'Novo' })).toEqual({ revision: 1, title: 'Novo' });
    });
    it('rejects injection, foreign Origin and Operations writes before opening a transaction', async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        try {
            const runWithActor = vi.fn();
            const actor = { userId: ID, organizationId: ORG, role: 'operacoes' } as Actor;
            const api = createPipelineApi({ requestActor: async () => actor, service: createOpportunitiesService({ runWithActor }) });
            const invalid = await api(request('createOpportunity', [{ ...input, owner_id: ID }]));
            expect(invalid.status).toBe(400);
            expect(await invalid.json()).toMatchObject({ error: { code: 'CRM_VALIDATION' } });
            const denied = await api(request('createOpportunity', [input]));
            expect(denied.status).toBe(403);
            expect(await denied.json()).toMatchObject({ error: { code: 'CRM_FORBIDDEN' } });
            expect((await api(request('createOpportunity', [input], 'https://foreign.example.invalid'))).status).toBe(403);
            expect(runWithActor).not.toHaveBeenCalled();
        } finally { vi.unstubAllEnvs(); }
    });
});
