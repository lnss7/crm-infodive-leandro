import type { Campaign, CampaignProgress } from '../contracts/campaign';
import type { CampaignCommissionSnapshot } from '../contracts/commission-rules';
import { roundCommissionRatio } from './commission';

export interface WonOpportunity {
    readonly won_at: Date;
    readonly currency: Campaign['currency'];
    readonly value_cents: number;
}

const saoPauloDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function campaignCoversDay(campaign: Pick<Campaign, 'start_date' | 'end_date'>, date: Date) {
    const day = saoPauloDay.format(date);
    return day >= campaign.start_date && day <= campaign.end_date;
}

/** Progress counts Opportunities won inside the period, in the Campaign's currency. */
export function calculateCampaignProgress(
    campaign: Pick<Campaign, 'start_date' | 'end_date' | 'currency' | 'target_cents'>,
    wins: readonly WonOpportunity[],
): CampaignProgress {
    const counted = wins.filter((win) => win.currency === campaign.currency && campaignCoversDay(campaign, win.won_at));
    const achieved = counted.reduce((total, win) => total + BigInt(win.value_cents), BigInt(0));
    return {
        achieved_cents: Number(achieved),
        percent_bps: roundCommissionRatio(achieved * BigInt(10_000), BigInt(campaign.target_cents)),
        opportunity_count: counted.length,
    };
}

/** The wins and previous awards here belong to the owner of the sale being closed. */
export function snapshotCampaignRules(
    campaigns: readonly Campaign[], sale: WonOpportunity, sellerWins: readonly WonOpportunity[],
): CampaignCommissionSnapshot[] {
    const snapshots: CampaignCommissionSnapshot[] = [];
    for (const campaign of campaigns) {
        if (!campaign.active || !campaignCoversDay(campaign, sale.won_at)) continue;
        const { id, name, start_date, end_date, target_cents, currency, rule_type } = campaign;
        const fields = { id, name, start_date, end_date, target_cents, currency };
        if (rule_type === 'extra_percent' && campaign.product_id !== null && campaign.extra_rate_bps !== null) {
            snapshots.push({ ...fields, rule_type, product_id: campaign.product_id, extra_rate_bps: campaign.extra_rate_bps });
        }
        if (rule_type === 'goal_bonus' && campaign.bonus_cents !== null) {
            const eligible_at_close = currency === sale.currency
                && calculateCampaignProgress(campaign, sellerWins).achieved_cents >= target_cents;
            snapshots.push({ ...fields, rule_type, eligible_at_close, bonus_cents: campaign.bonus_cents });
        }
    }
    return snapshots;
}
