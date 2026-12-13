import type { DealProduct } from '@crm/back/contracts/deal';
import type { BillingOverride } from '@/hooks/useProposalEditorState';

export interface DistributorBranchLike {
    id: string;
    name: string;
    cnpj?: string | null;
    payment_terms?: string | null;
}

export interface DistributorWithBranches {
    id: string;
    name: string;
    cnpj?: string | null;
    payment_terms?: string | null;
    branches?: DistributorBranchLike[];
    account_branches?: DistributorBranchLike[];
}

export interface ProposalInvestmentConfig {
    showBillingInfo?: boolean;
    isPriceStudy?: boolean;
    priceStudyValidity?: string;
    [key: string]: unknown;
}

export interface InvestmentBillingGroup {
    title: string;
    products: DealProduct[];
    type: 'reseller' | 'direct';
    distributor?: DistributorWithBranches;
    distributorCnpj?: string;
}

const INVISIBLE_SPACES_REGEX = /[\s\u00A0\u1680\u180e\u2000-\u200a\u202f\u205f\u3000\ufeff\u200b]+/g;

export function formatInvestmentCnpj(cnpj?: string | null): string {
    if (!cnpj) return '-';
    const cleaned = cnpj.replace(/\D/g, '');
    if (cleaned.length !== 14) return cnpj;
    return cleaned.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

export function extractUniqueProductNames(
    products: DealProduct[],
    simplifiedProductNames: Record<string, string>,
): string[] {
    const map = products.reduce((acc, product) => {
        const rawName = (simplifiedProductNames[product.name] || product.display_name || product.name || '').toString();
        const clean = rawName.replace(INVISIBLE_SPACES_REGEX, ' ').trim();
        const key = clean.toLowerCase();
        if (clean && !acc.has(key)) {
            acc.set(key, clean);
        }
        return acc;
    }, new Map<string, string>());

    return Array.from(map.values());
}

export function deduplicateProductDisplayNames(productNames: string[]): string[] {
    const seen = new Set<string>();
    return productNames.filter((name) => {
        if (!name) return false;
        const clean = name.toLowerCase().replace(INVISIBLE_SPACES_REGEX, ' ').trim();
        if (seen.has(clean)) return false;
        seen.add(clean);
        return true;
    });
}

export function buildInvestmentBillingGroups(
    mainProducts: DealProduct[],
    distributors: DistributorWithBranches[],
): InvestmentBillingGroup[] {
    const groups: InvestmentBillingGroup[] = [];

    const resellerProducts = mainProducts.filter((p) => p.billing_type === 'direct' || !p.billing_type);
    if (resellerProducts.length > 0) {
        const resellerCnpjOverride = resellerProducts.find(
            (p) => p.distributor_cnpj && p.distributor_cnpj.length > 5,
        )?.distributor_cnpj;

        groups.push({
            title: 'Faturamento Revenda',
            products: resellerProducts,
            type: 'reseller',
            distributorCnpj: resellerCnpjOverride,
        });
    }

    const directProducts = mainProducts.filter((p) => p.billing_type === 'indirect');
    const directGroupKeys = Array.from(
        new Set(directProducts.map((p) => `${p.distributor_id || 'no-dist'}|${p.distributor_cnpj || 'no-cnpj'}`)),
    );

    directGroupKeys.forEach((key) => {
        const [dId, dCnpj] = key.split('|');
        const productsInGroup = directProducts.filter(
            (p) => (p.distributor_id || 'no-dist') === dId && (p.distributor_cnpj || 'no-cnpj') === dCnpj,
        );
        if (productsInGroup.length === 0) return;

        const dist = dId !== 'no-dist' ? distributors.find((d) => d.id === dId) : undefined;
        groups.push({
            title: `Faturamento Direto (${dist?.name || 'Distribuidor'})`,
            products: productsInGroup,
            type: 'direct',
            distributor: dist,
            distributorCnpj: dCnpj !== 'no-cnpj' ? dCnpj : undefined,
        });
    });

    return groups;
}

export function chunkOptionalProducts(
    optionalProducts: DealProduct[],
    isLandscape: boolean,
): DealProduct[][] {
    const topLevelOptionals = optionalProducts.filter(
        (p) => !p.parent_id || !optionalProducts.some((op) => op.id === p.parent_id),
    );
    const optionalsPerPage = isLandscape ? 2 : 3;
    const chunks: DealProduct[][] = [];
    for (let i = 0; i < topLevelOptionals.length; i += optionalsPerPage) {
        chunks.push(topLevelOptionals.slice(i, i + optionalsPerPage));
    }
    return chunks;
}

export function resolveDistributorBillingDisplay(
    distributor: DistributorWithBranches,
    billingOverrides: Record<string, BillingOverride>,
    displayCnpjOverride?: string,
) {
    const override = billingOverrides[distributor.id];
    const displayCnpj = displayCnpjOverride || override?.selectedCnpj || distributor.cnpj;
    const branches = distributor.account_branches ?? distributor.branches ?? [];
    const branch = branches.find((b) => b.cnpj === displayCnpjOverride);
    const displayName = branch?.name || override?.selectedBranchName || distributor.name;
    const displayTerms = override?.paymentTerms ?? branch?.payment_terms ?? distributor.payment_terms;

    return { displayCnpj, displayName, displayTerms };
}
