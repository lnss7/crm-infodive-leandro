import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCampaignsApi } from '../src/api/campaigns';
import { campaignCreateSchema, campaignUpdateSchema } from '../src/contracts/campaign';
import type { Actor, ActorTransaction } from '../src/db/actor';
import { createCampaignService } from '../src/services/CampaignService';

const ID = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const actor = (role: Actor['role']) => ({ userId: ID, organizationId: ORG, role }) as Actor;
const fields = {
    name: 'Campanha sintética', description: '', start_date: '2027-03-01', end_date: '2027-03-31',
    target_cents: 150_000, currency: 'BRL', active: true,
};
const writes = [
    ['createCampaign', [fields]], ['updateCampaign', [ID, { ...fields, revision: 0 }]], ['deleteCampaign', [ID, 0]],
] as const;
const request = (op: string, args: unknown[], origin = 'http://localhost') => new Request('http://localhost/api/crm/campaigns', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ op, args }),
});

describe('campaigns contract and permission matrix (Story 9.6)', () => {
    const runWithActor = vi.fn(async (_actor: Actor, _work: (tx: ActorTransaction) => Promise<unknown>): Promise<never> => {
        void _actor; void _work;
        throw new Error('Unauthorized request reached the database');
    });
    const apiFor = (role: Actor['role']) => createCampaignsApi({
        requestActor: async () => actor(role), service: createCampaignService({ runWithActor }),
    });
    beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('SITE_URL', 'http://localhost'); });
    afterEach(() => { vi.unstubAllEnvs(); });

    it.each([
        ['operacoes', [['listCampaigns', []], ...writes]],
        ['vendedor', writes],
    ] as const)('denies %s before opening a transaction', async (role, operations) => {
        const api = apiFor(role);
        for (const [op, args] of operations) {
            const response = await api(request(op, [...args]));
            expect(response.status, op).toBe(403);
            expect(await response.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN' } });
        }
        expect(runWithActor).not.toHaveBeenCalled();
    });

    it.each([
        { organization_id: ORG }, { commission_percent: 5 }, { commission_absolute: 100 }, { revision: 1 },
        { rule_type: 'goal_bonus' }, { rule_type: 'goal_bonus', bonus_cents: 0 },
        { rule_type: 'extra_percent', product_id: ID }, { rule_type: 'extra_percent', product_id: ID, extra_rate_bps: 10_001 },
        { rule_type: 'extra_percent', product_id: ID, extra_rate_bps: 500, bonus_cents: 500 },
        { name: '  ' }, { target_cents: 0 }, { target_cents: 10.5 }, { currency: 'EUR' },
        { start_date: '2027-02-30' }, { end_date: '2027-02-28' },
    ])('rejects forged or invalid create fields %j', (extra) => {
        expect(campaignCreateSchema.safeParse({ ...fields, ...extra }).success).toBe(false);
    });

    it('accepts a one-day campaign and requires the revision that was read to update it', () => {
        expect(campaignCreateSchema.safeParse({ ...fields, end_date: fields.start_date }).success).toBe(true);
        expect(campaignUpdateSchema.safeParse({ ...fields, revision: 0 }).success).toBe(true);
        expect(campaignUpdateSchema.safeParse(fields).success).toBe(false);
    });

    it('validates an individual bonus in the service before opening a transaction', async () => {
        const api = apiFor('admin');
        const response = await api(request('createCampaign', [{ ...fields, rule_type: 'goal_bonus', bonus_cents: null }]));
        expect(response.status).toBe(400);
        expect(runWithActor).not.toHaveBeenCalled();
        expect(campaignCreateSchema.parse({ ...fields, rule_type: 'goal_bonus', bonus_cents: 1000 })).toMatchObject({
            rule_type: 'goal_bonus', bonus_cents: 1000, product_id: null, extra_rate_bps: null,
        });
    });

    it('refuses writes from another origin', async () => {
        const response = await apiFor('admin')(request('createCampaign', [fields], 'https://evil.example.invalid'));
        expect(await response.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN_ORIGIN' } });
        expect(runWithActor).not.toHaveBeenCalled();
    });
});
