import type { DealProduct, ProductTechDetail } from '@crm/back/contracts/deal';
import type { Profile } from '@crm/back/contracts/profile';
import type { Account, AccountBranch } from '@crm/back/contracts/account';
import { normalizePresentInUsdState } from '@/components/pipeline/product-row/presentInUsd';

export interface ProductFinancialMetrics {
    totalCost: number;
    grossMargin: number;
    totalSales: number;
}

export type DealOwnerLike = Profile | string | { full_name?: string | null; name?: string | null; commission_rules?: Profile['commission_rules']; commission_rate?: number } | null | undefined;

export interface DistributorAccountLike extends Partial<Account> {
    id: string;
    name: string;
    cnpj?: string;
    account_branches?: AccountBranch[];
}

export interface ProductSubItem {
    sku: string;
    description: string;
    quantity: number;
    unit_price: number;
}

export function formatBrlCurrency(val: number): string {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
}

export function computeProductFinancialMetrics(product: {
    cost?: number;
    unit_price?: number;
    quantity?: number;
}): ProductFinancialMetrics {
    const costValue = product.cost || 0;
    const priceValue = product.unit_price || 0;
    const qtyValue = product.quantity || 0;

    return {
        totalCost: costValue * qtyValue,
        grossMargin: (priceValue - costValue) * qtyValue,
        totalSales: priceValue * qtyValue,
    };
}

export function calculateSalesPriceFromCost(cost: number, margin: number): number {
    const denominator = 1 - margin / 100;
    return denominator > 0.001 ? cost / denominator : cost * 1.5;
}

export function calculateCostFromSalesPrice(price: number, margin: number): number {
    return price * (1 - margin / 100);
}

export function calculateDealOverallMarginPercent(totalCost: number, totalSales: number): number {
    if (totalSales === 0) return 0;
    return ((totalSales - totalCost) / totalSales) * 100;
}

export function getOwnerFirstName(owner: DealOwnerLike): string {
    if (!owner) return 'Vendedor';
    const nameStr =
        typeof owner === 'string'
            ? owner
            : ('full_name' in owner && owner.full_name) || ('name' in owner && owner.name) || '';
    if (!nameStr) return 'Vendedor';
    const parts = nameStr.split(' ');
    return parts[0] || 'Vendedor';
}

export function buildDistributorCnpjOptions(
    distributor?: DistributorAccountLike,
): Array<{ label: string; value: string }> {
    if (!distributor) return [];
    const options: Array<{ label: string; value: string }> = [];
    if (distributor.cnpj) {
        options.push({ label: `Matriz - ${distributor.cnpj}`, value: distributor.cnpj });
    }
    const branches = distributor.account_branches ?? distributor.branches ?? [];
    branches.forEach((branch) => {
        if (branch.cnpj) {
            options.push({ label: `${branch.name} - ${branch.cnpj}`, value: branch.cnpj });
        }
    });
    return options;
}

export function parseBundleSubItems(jsonString: string): ProductSubItem[] | null {
    try {
        const parsed = JSON.parse(jsonString);
        return Array.isArray(parsed) ? (parsed as ProductSubItem[]) : null;
    } catch {
        return null;
    }
}

export function sumBundleSubItemsCost(jsonString: string): number {
    const items = parseBundleSubItems(jsonString);
    if (!items) return 0;
    return items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unit_price), 0);
}

export function parseProductDetailsList(product: {
    id?: string;
    sku?: string;
    description?: string;
    quantity: number;
    unit_price: number;
    cost?: number;
    details?: ProductTechDetail[];
}): ProductTechDetail[] {
    let parsed: Partial<ProductTechDetail>[] = [];
    if (product.details && Array.isArray(product.details)) {
        parsed = product.details;
    } else if (product.description && typeof product.description === 'string') {
        const trimmed = product.description.trim();
        if (trimmed.startsWith('[')) {
            try {
                const raw = JSON.parse(product.description);
                if (Array.isArray(raw)) parsed = raw as Partial<ProductTechDetail>[];
            } catch {
                // Invalid JSON falls back to empty
            }
        } else if (trimmed.length > 0) {
            parsed = [{
                sku: product.sku,
                description: product.description,
                quantity: product.quantity,
                unit_price: product.unit_price || product.cost || 0,
            }];
        }
    }

    return parsed.map((item, idx) => ({
        id: item.id || `legacy-${product.id || 'new'}-${idx}`,
        sku: item.sku,
        description: item.description || '',
        quantity: item.quantity ?? 1,
        unit_price: item.unit_price ?? 0,
        unit_cost: item.unit_cost,
        is_visible_on_proposal: item.is_visible_on_proposal,
        is_highlighted_on_grid: item.is_highlighted_on_grid,
        grid_label: item.grid_label,
    }));
}

export function applyDealProductFieldUpdate(
    current: DealProduct,
    field: string,
    value: unknown,
): DealProduct {
    const updated: DealProduct = { ...current };

    if (field === 'description') {
        try {
            const rawDetails = JSON.parse(String(value));
            if (Array.isArray(rawDetails)) {
                const details = rawDetails as Array<{ quantity?: number; unit_price?: number }>;
                const hasPrices = details.some((item) => (Number(item.unit_price) || 0) > 0);
                const totalSum = details.reduce(
                    (acc, item) => acc + (Number(item.quantity) || 0) * (Number(item.unit_price) || 0),
                    0,
                );
                updated.description = String(value);

                if (hasPrices && totalSum > 0) {
                    if (updated.is_bid) {
                        updated.unit_price = parseFloat(totalSum.toFixed(2));
                        const margin = updated.margin || 0;
                        updated.cost = parseFloat((updated.unit_price * (1 - margin / 100)).toFixed(2));
                    } else {
                        updated.cost = parseFloat(totalSum.toFixed(2));
                        const marginToUse = typeof updated.margin === 'number' ? updated.margin : 20;
                        updated.unit_price = parseFloat(((updated.cost || 0) / (1 - marginToUse / 100)).toFixed(2));
                    }
                }
            } else {
                updated.description = value as string | undefined;
            }
        } catch {
            updated.description = value as string | undefined;
        }
    } else {
        (updated as Record<string, unknown>)[field] = value;
    }

    const isBidActive = field === 'is_bid' ? Boolean(value) : Boolean(updated.is_bid);
    if (isBidActive) {
        if (field === 'unit_price') {
            updated.cost = parseFloat((Number(value) * (1 - (updated.margin || 0) / 100)).toFixed(2));
        } else if (field === 'margin') {
            updated.cost = parseFloat(((updated.unit_price || 0) * (1 - Number(value) / 100)).toFixed(2));
        } else if (field === 'cost') {
            if (updated.unit_price) {
                updated.margin = parseFloat(((1 - Number(value) / updated.unit_price) * 100).toFixed(2));
            }
        }
    } else if (field === 'cost' || field === 'margin') {
        const marginToUse = typeof updated.margin === 'number' ? updated.margin : 20;
        updated.unit_price = parseFloat(((updated.cost || 0) / (1 - marginToUse / 100)).toFixed(2));
    }

    return normalizePresentInUsdState(updated);
}
