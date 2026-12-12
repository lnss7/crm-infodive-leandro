import { describe, expect, it } from 'vitest';
import fixture from '../../test/fixtures/characterization/commission/commission-calculation.cases.json';
import type { DealProduct } from '../src/contracts/deal';
import { calculateCommission, type CommissionInput } from '../src/domain/commission';
import { calculateDealCommission } from './helpers/legacy-commission';

const input: CommissionInput = {
    items: [{ unitPriceCents: 33_333, costCents: 11_111, quantity: 3, category: 'hardware' }],
    rules: [{ category: 'hardware', accountClassification: 'base', rateBps: 750 }],
    accountClassification: 'base',
};

describe('commission in integer cents and basis points (Story 9.1)', () => {
    it('shows frozen sub-cent parity beside the new rounded cents without changing Story 1.3', () => {
        const sample = fixture.calculateDealCommissionCases.find((entry) => entry.name === 'unrounded-floating-point-precision');
        if (!sample || !('ownerRules' in sample)) throw new Error('Missing characterization case');
        const legacy = calculateDealCommission({ is_new_client: sample.deal.is_new_client,
            deal_products: sample.deal.deal_products as DealProduct[] }, sample.ownerRules, sample.legacyRate);
        expect(legacy.netMargin).toBeCloseTo(sample.expected.netMargin, 8);
        expect(legacy.commission).toBeCloseTo(sample.expected.commission, 8);
        expect({ legacy: { netMargin: legacy.netMargin, commission: legacy.commission }, cents: calculateCommission(input) })
            .toEqual({ legacy: { netMargin: 526.6614, commission: 39.499605 },
                cents: { netMarginCents: 52_666, commissionCents: 3_950, appliedRateBps: 750 } });
    });

    it('defaults to 21% deduction and the 10% reserve when no rule exists', () => {
        expect(calculateCommission({ ...input, items: [{ ...input.items[0], unitPriceCents: 1_000_000, costCents: 500_000, quantity: 1 }], rules: [] }))
            .toEqual({ netMarginCents: 395_000, commissionCents: 39_500, appliedRateBps: 1000 });
    });

    it('uses the new-client rate, then base, then legacy, then reserve without imposing a minimum', () => {
        const base = { ...input, accountClassification: 'new' as const, rules: [
            { category: 'hardware' as const, accountClassification: 'base' as const, rateBps: 100 },
            { category: 'hardware' as const, accountClassification: 'new' as const, rateBps: 300 },
        ] };
        expect(calculateCommission(base).appliedRateBps).toBe(300);
        expect(calculateCommission({ ...base, rules: [base.rules[0]] }).appliedRateBps).toBe(100);
        expect(calculateCommission({ ...base, rules: [], legacyRateBps: 450 }).appliedRateBps).toBe(450);
        expect(calculateCommission({ ...base, rules: [] }).appliedRateBps).toBe(1000);
    });

    it('rounds summed rational totals once, without rounding deductions or each line', () => {
        const tiny = { ...input.items[0], unitPriceCents: 1, costCents: 0, quantity: 1 };
        expect(calculateCommission({ ...input, deductionBps: 0, items: [tiny, tiny],
            rules: [{ ...input.rules[0], rateBps: 2500 }] }))
            .toEqual({ netMarginCents: 2, commissionCents: 1, appliedRateBps: 2500 });
        expect(calculateCommission({ ...input, items: [{ ...tiny, quantity: 10 }] }).commissionCents).toBe(1);
    });

    it('annualizes monthly items and preserves negative margins, with half up away from zero', () => {
        expect(calculateCommission({ ...input, items: [{ ...input.items[0], pricingModel: 'monthly' }] }).commissionCents).toBe(47_400);
        expect(calculateCommission({ ...input, deductionBps: 0,
            items: [{ ...input.items[0], unitPriceCents: 0, costCents: 1, quantity: 1 }],
            rules: [{ ...input.rules[0], rateBps: 5000 }] }))
            .toEqual({ netMarginCents: -1, commissionCents: -1, appliedRateBps: 5000 });
    });

    it('returns zero on empty items and rejects fractional money, rates, and unsafe totals', () => {
        expect(calculateCommission({ ...input, items: [] })).toEqual({ netMarginCents: 0, commissionCents: 0, appliedRateBps: 0 });
        expect(() => calculateCommission({ ...input, deductionBps: 2100.5 })).toThrow(RangeError);
        expect(() => calculateCommission({ ...input, rules: [{ ...input.rules[0], rateBps: 10_001 }] })).toThrow(RangeError);
        expect(() => calculateCommission({ ...input, items: [{ ...input.items[0], unitPriceCents: 1.1 }] })).toThrow(RangeError);
        expect(() => calculateCommission({ ...input, items: [{ ...input.items[0], unitPriceCents: Number.MAX_SAFE_INTEGER, quantity: 12 }] })).toThrow(RangeError);
    });
});
