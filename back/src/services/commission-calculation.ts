import type { ActorTransaction } from '../db/actor';
import type { CommissionSnapshot } from '../contracts/commission-rules';
import { calculateOwnerCommission, calculateSnapshotCommission } from '../domain/commission';
import { countedOpportunityItems } from '../domain/opportunity-item';
import {
    listOpportunityCommissionItems, listOrderCommissionItems, type CommissionItemRow,
} from '../repositories/commission-items-repository';
import { listCampaignBonusAwards } from '../repositories/campaigns-repository';
import { listCommissionRules } from '../repositories/commission-rules-repository';

/** An Opportunity or an Order, with the owner and classification read from the database. */
export interface CommissionSubject {
    readonly id: string;
    readonly ownerId: string;
    readonly isNewAccount: boolean;
    /** Rules kept when the Order was won; when present, today's rules are not read for it. */
    readonly snapshot?: CommissionSnapshot | null;
}

export function hasCampaignBonus(snapshot?: CommissionSnapshot | null) {
    return snapshot?.version === 2 && snapshot.campaigns.some((rule) => rule.rule_type === 'goal_bonus' && rule.eligible_at_close);
}

export function calculateOrderBonusAwards(tx: ActorTransaction, subjects: readonly CommissionSubject[]) {
    const owners = new Set(subjects.filter((subject) => hasCampaignBonus(subject.snapshot)).map((subject) => subject.ownerId));
    return owners.size ? listCampaignBonusAwards(tx, [...owners]) : Promise.resolve(new Map<string, Set<string>>());
}

async function calculate(
    tx: ActorTransaction,
    subjects: readonly CommissionSubject[],
    listItems: (tx: ActorTransaction, ids: string[]) => Promise<CommissionItemRow[]>,
    awards?: ReadonlyMap<string, Set<string>>,
): Promise<Map<string, number>> {
    if (!subjects.length) return new Map();
    const items = Map.groupBy(await listItems(tx, subjects.map((subject) => subject.id)), (item) => item.recordId);
    // RLS limits the rules to the ones this actor may calculate with.
    const rules = await listCommissionRules(tx);
    return new Map(subjects.flatMap((subject) => {
        const owned = items.get(subject.id);
        if (!owned) return [];
        if (subject.snapshot) return [[subject.id, calculateSnapshotCommission(owned, subject.snapshot, awards?.get(subject.id))]];
        return [[subject.id, calculateOwnerCommission({
            ownerId: subject.ownerId, isNewAccount: subject.isNewAccount, items: owned, rules,
        })]];
    }));
}

/** Records without Items are left out: there is nothing to forecast. */
/** Only the Items that count toward the sale value are a commission base: optional ones once bought. */
export const calculateOpportunityCommissions = (tx: ActorTransaction, deals: readonly CommissionSubject[]) =>
    calculate(tx, deals, async (transaction, ids) => countedOpportunityItems(await listOpportunityCommissionItems(transaction, ids)));

export async function calculateOrderCommissions(
    tx: ActorTransaction, orders: readonly CommissionSubject[], awards?: ReadonlyMap<string, Set<string>>,
) {
    return calculate(tx, orders, listOrderCommissionItems, awards ?? await calculateOrderBonusAwards(tx, orders));
}
