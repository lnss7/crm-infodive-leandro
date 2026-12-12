import type { AccountClassification, CampaignCommissionSnapshot, CommissionCategory, CommissionRule, CommissionSnapshot } from '../contracts/commission-rules';
import type { OpportunityStage } from '../contracts/opportunity';

export const DEFAULT_COMMISSION_DEDUCTION_BPS = 2100;
export const RESERVE_COMMISSION_RATE_BPS = 1000;
const RATE_SCALE = BigInt(10_000);
const ZERO = BigInt(0);

export interface CommissionItem {
    readonly unitPriceCents: number;
    readonly costCents: number;
    readonly quantity: number;
    readonly category: CommissionCategory;
    readonly pricingModel?: string;
    readonly campaignRateBps?: number;
}

export interface CommissionRate {
    readonly category: CommissionCategory;
    readonly accountClassification: AccountClassification;
    readonly rateBps: number;
}

export interface CommissionInput {
    readonly items: readonly CommissionItem[];
    readonly rules: readonly CommissionRate[];
    readonly accountClassification: AccountClassification;
    readonly deductionBps?: number;
    readonly legacyRateBps?: number;
    readonly fallbackRateBps?: number;
    readonly bonusCents?: number;
}

export interface Ratio {
    readonly numerator: bigint;
    readonly denominator: bigint;
}

export interface ExactCommissionInput {
    readonly items: readonly {
        price: Ratio;
        cost: Ratio;
        quantity: Ratio;
        category: CommissionCategory;
        pricingModel?: string;
        campaignRate?: Ratio;
    }[];
    readonly rules: readonly {
        category: CommissionCategory;
        accountClassification: AccountClassification;
        rate: Ratio;
    }[];
    readonly accountClassification: AccountClassification;
    readonly deduction: Ratio;
    readonly legacyRate: Ratio;
    readonly reserve?: Ratio;
}

export function ratio(numerator: bigint, denominator = BigInt(1)): Ratio {
    let a = numerator < ZERO ? -numerator : numerator;
    let b = denominator;
    while (b !== ZERO) [a, b] = [b, a % b];
    return { numerator: numerator / a, denominator: denominator / a };
}

function add(left: Ratio, right: Ratio): Ratio {
    return ratio(left.numerator * right.denominator + right.numerator * left.denominator,
        left.denominator * right.denominator);
}

export function multiply(left: Ratio, right: Ratio): Ratio {
    return ratio(left.numerator * right.numerator, left.denominator * right.denominator);
}

function integer(value: number, name: string, minimum: number, maximum = Number.MAX_SAFE_INTEGER): bigint {
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
        throw new RangeError(`Invalid ${name}`);
    }
    return BigInt(value);
}

function safeNumber(value: bigint): number {
    const result = Number(value);
    if (!Number.isSafeInteger(result)) throw new RangeError('Commission exceeds safe integer range');
    return result;
}

/** Half up, including negative margins: a midpoint rounds away from zero. */
export function roundCommissionRatio(numerator: bigint, denominator: bigint): number {
    if (denominator <= ZERO) throw new RangeError('Invalid denominator');
    const magnitude = numerator < ZERO ? -numerator : numerator;
    const rounded = (magnitude + denominator / BigInt(2)) / denominator;
    return safeNumber(numerator < ZERO ? -rounded : rounded);
}

function rateFor(input: ExactCommissionInput, category: CommissionCategory): Ratio {
    const selected = input.rules.find((rule) => rule.category === category
        && rule.accountClassification === input.accountClassification)?.rate;
    const base = input.rules.find((rule) => rule.category === category
        && rule.accountClassification === 'base')?.rate;
    return [selected, base, input.legacyRate].find((rate) => rate && rate.numerator > ZERO)
        ?? input.reserve ?? ratio(BigInt(RESERVE_COMMISSION_RATE_BPS), RATE_SCALE);
}

/** Product campaign extra uses the same net item margin as the regular commission. */
export function calculateCampaignExtra(netItemMargin: Ratio, extraRate: Ratio): Ratio {
    return multiply(netItemMargin, extraRate);
}

/** Shared exact core. No intermediate rounding, including between deduction and rate. */
export function calculateExactCommission(input: ExactCommissionInput) {
    let netMargin = ratio(ZERO);
    let commission = ratio(ZERO);
    let appliedRate = ratio(ZERO);
    const retainedMargin = ratio(input.deduction.denominator - input.deduction.numerator,
        input.deduction.denominator);
    for (const item of input.items) {
        const margin = add(item.price, ratio(-item.cost.numerator, item.cost.denominator));
        const quantity = multiply(item.quantity, ratio(BigInt(item.pricingModel === 'monthly' ? 12 : 1)));
        const net = multiply(multiply(margin, quantity), retainedMargin);
        appliedRate = rateFor(input, item.category);
        netMargin = add(netMargin, net);
        commission = add(commission, multiply(net, appliedRate));
        if (item.campaignRate) commission = add(commission, calculateCampaignExtra(net, item.campaignRate));
    }
    return { netMargin, commission, appliedRate };
}

/** New monetary results are safe integer cents; round only the final totals. */
export function calculateCommission(input: CommissionInput) {
    const exact = calculateExactCommission({
        ...input,
        items: input.items.map((item) => ({ ...item,
            price: ratio(integer(item.unitPriceCents, 'price', 0)),
            cost: ratio(integer(item.costCents, 'cost', 0)),
            quantity: ratio(integer(item.quantity, 'quantity', 0)),
            campaignRate: item.campaignRateBps === undefined ? undefined
                : ratio(integer(item.campaignRateBps, 'campaign rate', 0), RATE_SCALE) })),
        rules: input.rules.map((rule) => ({ ...rule, rate: ratio(integer(rule.rateBps, 'rate', 0, 10_000), RATE_SCALE) })),
        deduction: ratio(integer(input.deductionBps ?? DEFAULT_COMMISSION_DEDUCTION_BPS, 'deduction', 0, 10_000), RATE_SCALE),
        reserve: input.fallbackRateBps === undefined ? undefined
            : ratio(integer(input.fallbackRateBps, 'fallback rate', 0, 10_000), RATE_SCALE),
        legacyRate: ratio(integer(input.legacyRateBps ?? 0, 'legacy rate', 0, 10_000), RATE_SCALE),
    });
    return {
        netMarginCents: roundCommissionRatio(exact.netMargin.numerator, exact.netMargin.denominator),
        commissionCents: roundCommissionRatio(exact.commission.numerator, exact.commission.denominator)
            + (input.bonusCents ?? 0),
        appliedRateBps: safeNumber(exact.appliedRate.numerator * RATE_SCALE / exact.appliedRate.denominator),
    };
}

const PRODUCT_CATEGORIES: Readonly<Record<string, CommissionCategory>> = {
    hardware: 'hardware', produto: 'hardware', software: 'software', services: 'services',
    licenciamento: 'software', 'serviço': 'services', 'serviços': 'services',
};

/** The Item takes the category of its catalog Product or the one chosen for it; an unknown text is hardware. */
export function commissionCategoryFor(productCategory: string | null | undefined): CommissionCategory {
    return PRODUCT_CATEGORIES[(productCategory ?? '').toLowerCase()] ?? 'hardware';
}

export type OwnedCommissionItem = Omit<CommissionItem, 'category'> & { readonly productCategory: string | null; readonly productId?: string | null };

/** FR-29 and FR-41: the same calculation for a forecast and an Order, always with the rules of the owner. */
export function calculateOwnerCommission(input: {
    readonly ownerId: string;
    readonly isNewAccount: boolean;
    readonly items: readonly OwnedCommissionItem[];
    readonly rules: readonly CommissionRule[];
}): number {
    return calculateCommission({
        items: input.items.map(({ productCategory, ...item }) => ({ ...item, category: commissionCategoryFor(productCategory) })),
        rules: input.rules.filter((rule) => rule.seller_id === input.ownerId).map((rule) => ({
            category: rule.category, accountClassification: rule.account_classification, rateBps: rule.rate_bps,
        })),
        accountClassification: input.isNewAccount ? 'new' : 'base',
    }).commissionCents;
}

/** The rules of the owner at this moment, ready to be kept on the Order when it is won (Story 13.5). */
export function buildCommissionSnapshot(input: {
    readonly ownerId: string;
    readonly isNewAccount: boolean;
    readonly rules: readonly CommissionRule[];
    readonly campaigns: readonly CampaignCommissionSnapshot[];
}): Extract<CommissionSnapshot, { version: 2 }> {
    return {
        version: 2, owner_id: input.ownerId, account_classification: input.isNewAccount ? 'new' : 'base',
        deduction_bps: DEFAULT_COMMISSION_DEDUCTION_BPS, fallback_rate_bps: RESERVE_COMMISSION_RATE_BPS,
        rates: input.rules.filter((rule) => rule.seller_id === input.ownerId).map((rule) => ({
            category: rule.category, account_classification: rule.account_classification, rate_bps: rule.rate_bps,
        })),
        campaigns: [...input.campaigns],
    };
}

/** Same calculation as `calculateOwnerCommission`, with the rules kept on the Order instead of today's. */
export function calculateSnapshotCommission(items: readonly OwnedCommissionItem[], snapshot: CommissionSnapshot,
    awardedCampaignIds: ReadonlySet<string> = new Set(),
): number {
    const campaigns = snapshot.version === 2 ? snapshot.campaigns : [];
    return calculateCommission({
        items: items.map(({ productCategory, ...item }) => ({
            ...item, category: commissionCategoryFor(productCategory),
            campaignRateBps: campaigns.reduce((rate, rule) =>
                rule.rule_type === 'extra_percent' && rule.product_id === item.productId ? rate + rule.extra_rate_bps : rate, 0),
        })),
        rules: snapshot.rates.map((rate) => ({ category: rate.category, accountClassification: rate.account_classification, rateBps: rate.rate_bps })),
        accountClassification: snapshot.account_classification,
        deductionBps: snapshot.deduction_bps,
        fallbackRateBps: snapshot.fallback_rate_bps,
        bonusCents: campaigns.reduce((amount, rule) => rule.rule_type === 'goal_bonus' && rule.eligible_at_close && awardedCampaignIds.has(rule.id)
            ? amount + rule.bonus_cents : amount, 0),
    }).commissionCents;
}

/** Funnel header: open Opportunities weighted by their stage probability, won ones in full, lost ones out. */
export function totalPredictedCommission(entries: readonly {
    readonly stage: OpportunityStage;
    readonly probability: number;
    readonly commissionCents: number;
}[]) {
    let weighted = ZERO;
    let won = ZERO;
    for (const entry of entries) {
        if (entry.stage === 'won') won += BigInt(entry.commissionCents);
        else if (entry.stage !== 'lost') weighted += BigInt(entry.commissionCents) * BigInt(entry.probability);
    }
    return { projected_cents: roundCommissionRatio(weighted, BigInt(100)), won_cents: safeNumber(won) };
}
