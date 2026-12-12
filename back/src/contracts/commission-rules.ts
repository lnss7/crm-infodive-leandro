import { z } from 'zod';

export const commissionCategorySchema = z.enum(['hardware', 'software', 'services']);
// Classification belongs to the calculation, without coupling rules to an Account row (Story 5.1).
export const accountClassificationSchema = z.enum(['new', 'base']);
export const commissionRateSchema = z.number().int().min(0).max(10_000);

export const commissionRuleCreateSchema = z.strictObject({
    seller_id: z.uuid(),
    category: commissionCategorySchema,
    account_classification: accountClassificationSchema,
    rate_bps: commissionRateSchema,
});
export const commissionRuleUpdateSchema = z.strictObject({
    rate_bps: commissionRateSchema,
    revision: z.number().int().nonnegative(),
});
export const commissionRuleSchema = commissionRuleCreateSchema.extend({
    id: z.uuid(),
    revision: z.number().int().nonnegative(),
});
export const commissionRulesListArgsSchema = z.tuple([z.strictObject({ seller_id: z.uuid().optional() })]);
export const commissionRulesCreateArgsSchema = z.tuple([commissionRuleCreateSchema]);
export const commissionRulesUpdateArgsSchema = z.tuple([z.uuid(), commissionRuleUpdateSchema]);
export const commissionRulesDeleteArgsSchema = z.tuple([z.uuid(), z.number().int().nonnegative()]);

const campaignSnapshotFields = {
    id: z.uuid(), name: z.string(), start_date: z.string(), end_date: z.string(),
    target_cents: z.number().int().min(0), currency: z.string(),
};
const campaignCommissionSnapshot = z.discriminatedUnion('rule_type', [
    z.strictObject({ ...campaignSnapshotFields, rule_type: z.literal('extra_percent'),
        product_id: z.uuid(), extra_rate_bps: commissionRateSchema.min(1) }),
    z.strictObject({ ...campaignSnapshotFields, rule_type: z.literal('goal_bonus'),
        bonus_cents: z.number().int().positive(), eligible_at_close: z.boolean() }),
]);
export type CampaignCommissionSnapshot = z.infer<typeof campaignCommissionSnapshot>;

const snapshotFields = {
    owner_id: z.uuid(),
    account_classification: accountClassificationSchema,
    deduction_bps: commissionRateSchema,
    fallback_rate_bps: commissionRateSchema,
    rates: z.array(z.strictObject({ category: commissionCategorySchema,
        account_classification: accountClassificationSchema, rate_bps: commissionRateSchema })),
};

/** Rules kept on the Order on the day of the sale. Version 1 has no payable Campaign rules. */
export const commissionSnapshotSchema = z.discriminatedUnion('version', [
    z.strictObject({ ...snapshotFields, version: z.literal(1), campaigns: z.array(z.strictObject(campaignSnapshotFields)) }),
    z.strictObject({ ...snapshotFields, version: z.literal(2), campaigns: z.array(campaignCommissionSnapshot) }),
]);
export type CommissionSnapshot = z.infer<typeof commissionSnapshotSchema>;
export type CommissionCategory = z.infer<typeof commissionCategorySchema>;
export type AccountClassification = z.infer<typeof accountClassificationSchema>;
export type CommissionRule = z.infer<typeof commissionRuleSchema>;
export type CommissionRuleCreate = z.infer<typeof commissionRuleCreateSchema>;
export type CommissionRuleUpdate = z.infer<typeof commissionRuleUpdateSchema>;
