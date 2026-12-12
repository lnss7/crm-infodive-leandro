import { describe, expect, it } from 'vitest';
import type { Actor } from '../src/db/actor';
import { cloneOpportunityValues } from '../src/domain/opportunity';
import { createOpportunitiesService } from '../src/services/OpportunitiesService';

const ID = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const actor = (role: Actor['role']) => ({ userId: ID, organizationId: ORG, role }) as Actor;

const source = {
    title: 'Renovação', company: 'Cliente Sintético', account_id: '33333333-3333-4333-8333-333333333333',
    description: 'Descrição sintética', value_cents: 150_000, currency: 'BRL' as const,
    expected_close_date: '2027-03-01', is_new_client: false,
};

describe('cloning a closed Opportunity (FR-44, 13.10)', () => {
    it('opens the copy in the first stage, whatever stage the source was closed in', () => {
        expect(cloneOpportunityValues(source).stage).toBe('qualification');
    });

    it('keeps the Conta and the commercial fields of the source', () => {
        expect(cloneOpportunityValues(source)).toEqual({
            title: 'Renovação', company: 'Cliente Sintético', account_id: '33333333-3333-4333-8333-333333333333',
            description: 'Descrição sintética', stage: 'qualification', value_cents: 150_000, currency: 'BRL',
            expected_close_date: '2027-03-01', is_new_client: false,
        });
    });

    it('carries no Evidência, Pedido, Comissão or Proposta', () => {
        const copy = cloneOpportunityValues({ ...source });
        for (const key of ['closing_evidence_file_id', 'closing_evidence_proposal_id', 'billing_type', 'won_at', 'lost_at', 'loss_reason', 'orders', 'commission', 'proposals']) {
            expect(copy).not.toHaveProperty(key);
        }
    });

    it('refuses Operations before any transaction', async () => {
        await expect(createOpportunitiesService().clone(actor('operacoes'), ID)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
    });

    it('refuses a malformed id before any transaction', async () => {
        await expect(createOpportunitiesService().clone(actor('admin'), 'not-a-uuid')).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
    });
});
