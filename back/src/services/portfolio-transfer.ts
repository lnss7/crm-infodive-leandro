import { CrmApiError } from '../contracts/api-rpc';
import type { ActorTransaction } from '../db/actor';
import { transferOwnedAccounts } from '../repositories/accounts-repository';
import { transferOpenLeads } from '../repositories/leads-repository';
import { transferOpenOpportunities } from '../repositories/opportunities-repository';

export interface PortfolioOwners {
    readonly fromProfileId: string;
    readonly toProfileId: string;
}
export interface PortfolioTransferRegistration {
    readonly domain: 'leads' | 'opportunities' | 'accounts';
    readonly transferOpenRecords: (tx: ActorTransaction, owners: PortfolioOwners) => Promise<number>;
}

// Accounts move before the remaining open Opportunities so both paths lock
// the Account first. Closed Opportunities and commissions retain their owner.
const registrations: readonly PortfolioTransferRegistration[] = [
    { domain: 'leads', transferOpenRecords: transferOpenLeads },
    { domain: 'accounts', transferOpenRecords: transferOwnedAccounts },
    { domain: 'opportunities', transferOpenRecords: transferOpenOpportunities },
];

export const REGISTERED_PORTFOLIO_DOMAINS: readonly PortfolioTransferRegistration['domain'][] =
    Object.freeze(registrations.map((step) => step.domain));

export function createPortfolioTransfer(steps: readonly PortfolioTransferRegistration[] = registrations) {
    if (new Set(steps.map((step) => step.domain)).size !== steps.length) {
        throw new Error('Domínio de transferência de carteira registrado mais de uma vez.');
    }
    const registered = [...steps];
    return async (tx: ActorTransaction, owners: PortfolioOwners) => {
        const transfers: Array<{ domain: PortfolioTransferRegistration['domain']; count: number }> = [];
        for (const step of registered) {
            const count = await step.transferOpenRecords(tx, owners);
            if (!Number.isSafeInteger(count) || count < 0) throw new CrmApiError('CRM_INTERNAL');
            transfers.push({ domain: step.domain, count });
        }
        return transfers;
    };
}

export const transferPortfolio = createPortfolioTransfer();
