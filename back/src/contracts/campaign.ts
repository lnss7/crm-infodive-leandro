import { z } from 'zod';
import { goalCurrencySchema } from './seller-goals';

const revisionSchema = z.number().int().min(0).max(2_147_483_646);

export const campaignRuleFields = {
    rule_type: z.enum(['none', 'extra_percent', 'goal_bonus']).default('none'),
    product_id: z.uuid().nullable().default(null),
    extra_rate_bps: z.number().int().min(1).max(10_000).nullable().default(null),
    bonus_cents: z.number().int().min(1).max(99_999_999_999_999).nullable().default(null),
};

export function validCampaignRule(rule: z.output<z.ZodObject<typeof campaignRuleFields>>) {
    switch (rule.rule_type) {
        case 'extra_percent': return rule.product_id !== null && rule.extra_rate_bps !== null && rule.bonus_cents === null;
        case 'goal_bonus': return rule.product_id === null && rule.extra_rate_bps === null && rule.bonus_cents !== null;
        case 'none': return rule.product_id === null && rule.extra_rate_bps === null && rule.bonus_cents === null;
    }
}

const campaignFieldsSchema = z.strictObject({
    ...campaignRuleFields,
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2000),
    /** Calendar dates in America/Sao_Paulo; both days belong to the Campaign. */
    start_date: z.iso.date(),
    end_date: z.iso.date(),
    target_cents: z.number().int().min(1).max(99_999_999_999_999),
    currency: goalCurrencySchema,
    active: z.boolean(),
});

const validPeriod = (campaign: { start_date: string; end_date: string }) => campaign.end_date >= campaign.start_date;
const periodError = { message: 'A data final não pode ser anterior à inicial.', path: ['end_date'] };

const ruleError = { message: 'Preencha os campos da regra de comissão selecionada.', path: ['rule_type'] };

export const campaignCreateSchema = campaignFieldsSchema.refine(validPeriod, periodError).refine(validCampaignRule, ruleError);
export const campaignUpdateSchema = campaignFieldsSchema.extend({ revision: revisionSchema }).refine(validPeriod, periodError).refine(validCampaignRule, ruleError);
export const campaignSchema = campaignFieldsSchema.extend({ id: z.uuid(), revision: revisionSchema });

export const campaignProgressSchema = z.strictObject({
    achieved_cents: z.number().int().min(0),
    /** Achieved over target in basis points; may exceed 10000. */
    percent_bps: z.number().int().min(0),
    opportunity_count: z.number().int().min(0),
});
export const campaignListSchema = z.strictObject({
    /** `team`: every Opportunity of the Organization. `own`: only the Seller's contribution. */
    scope: z.enum(['team', 'own']),
    campaigns: z.array(campaignSchema.extend({ progress: campaignProgressSchema })),
});

export const listCampaignsArgsSchema = z.tuple([]);
export const createCampaignArgsSchema = z.tuple([campaignCreateSchema]);
export const updateCampaignArgsSchema = z.tuple([z.uuid(), campaignUpdateSchema]);
export const deleteCampaignArgsSchema = z.tuple([z.uuid(), revisionSchema]);

export type Campaign = z.infer<typeof campaignSchema>;
export type CampaignCreate = z.input<typeof campaignCreateSchema>;
export type CampaignUpdate = z.input<typeof campaignUpdateSchema>;
export type CampaignProgress = z.infer<typeof campaignProgressSchema>;
export type CampaignList = z.infer<typeof campaignListSchema>;
