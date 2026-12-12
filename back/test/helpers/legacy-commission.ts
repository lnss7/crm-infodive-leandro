/**
 * Reads the record shape that Story 1.3 froze (currency numbers, fractional quantities, percentages)
 * and runs it through the exact core of the domain, so the frozen values keep proving the formula.
 * Test only: the application calculates in integer cents.
 */
import type { CommissionCategory } from '../../src/contracts/commission-rules';
import type { Deal } from '../../src/contracts/deal';
import type { Profile } from '../../src/contracts/profile';
import { calculateExactCommission, multiply, ratio, type Ratio } from '../../src/domain/commission';

/** Parse the decimal representation, including scientific notation, without quantizing units. */
function decimalRatio(value: number): Ratio {
    const [mantissa, exponent = '0'] = value.toString().split('e');
    const [whole, fraction = ''] = mantissa.split('.');
    const scale = fraction.length - Number(exponent);
    const numerator = BigInt(whole + fraction);
    return scale >= 0 ? ratio(numerator, BigInt(10) ** BigInt(scale))
        : ratio(numerator * BigInt(10) ** BigInt(-scale));
}

function parseRules(rules: Profile['commission_rules'] | string | null): Profile['commission_rules'] {
    if (typeof rules !== 'string') return rules || undefined;
    try {
        return JSON.parse(rules);
    } catch {
        return undefined;
    }
}

const CATEGORIES: Record<string, CommissionCategory> = {
    hardware: 'hardware', produto: 'hardware', software: 'software',
    licenciamento: 'software', 'serviço': 'services', 'serviços': 'services',
};

export function calculateDealCommission(deal: Partial<Deal>, ownerRules: Profile['commission_rules'] | string | null, legacyRate = 0) {
    const rules = parseRules(ownerRules);
    const products = deal.deal_products || [];
    const percent = ratio(BigInt(1), BigInt(100));
    const asPercent = (value: unknown) => multiply(decimalRatio(Number(value) > 0 ? Number(value) : 0), percent);
    const exact = calculateExactCommission({
        items: products.map((product) => ({
            price: decimalRatio(product.unit_price || 0),
            cost: decimalRatio(product.cost || 0),
            quantity: decimalRatio(product.quantity || 0),
            category: CATEGORIES[(product.category || 'Hardware').toLowerCase()] || 'hardware',
            pricingModel: product.pricing_model,
        })),
        rules: (['hardware', 'software', 'services'] as const).flatMap((category) => [
            { category, accountClassification: 'new' as const, rate: asPercent(rules?.[category]?.new) },
            { category, accountClassification: 'base' as const, rate: asPercent(rules?.[category]?.base) },
        ]),
        accountClassification: deal.is_new_client ? 'new' : 'base',
        deduction: multiply(decimalRatio(deal.commission_deduction ?? 21), percent),
        legacyRate: asPercent(legacyRate),
        reserve: asPercent(2),
    });
    const asNumber = (value: Ratio) => Number(value.numerator) / Number(value.denominator);
    return {
        netMargin: asNumber(exact.netMargin),
        commission: asNumber(exact.commission),
        appliedRate: asNumber(multiply(exact.appliedRate, ratio(BigInt(100)))),
        debug: {
            deduction: (deal.commission_deduction ?? 21) / 100,
            productsCount: products.length,
            hasRules: !!rules,
        },
    };
}
