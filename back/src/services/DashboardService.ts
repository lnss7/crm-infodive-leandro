import { CrmApiError } from "../contracts/api-rpc";
import type { DashboardPeriod, DashboardWorkspace, GlobalSearchResult } from "../contracts/dashboard";
import { ActorUnavailableError, withActor, type Actor } from "../db/actor";
import { summarizeDashboardCommercial, summarizeDashboardOperations } from "../domain/dashboard";
import { renderDashboardCsv } from "../domain/dashboard-csv";
import { businessQuarter, matchesOpportunityPeriod, OPPORTUNITY_STAGES, opportunityQuarter } from "../domain/opportunity";
import { canAccessPermission, permissionScope } from "../domain/permission-matrix";
import {
    readDashboardCommercial,
    readDashboardOperations,
    searchAccountsForGlobalSearch,
    searchOpportunitiesForGlobalSearch,
} from "../repositories/dashboard-repository";


export function createDashboardService(deps: {
    runWithActor?: typeof withActor;
    readCommercial?: typeof readDashboardCommercial;
    readOperations?: typeof readDashboardOperations;
    now?: () => Date;
    searchDeals?: typeof searchOpportunitiesForGlobalSearch;
    searchAccounts?: typeof searchAccountsForGlobalSearch;
} = {}) {
    async function readRows(actor: Actor, period: DashboardPeriod, permission: "dashboard:read" | "reports:export") {
        const scope = permissionScope(actor.role, permission);
        if (scope !== "all" && scope !== "own" && scope !== "orders") throw new CrmApiError("CRM_FORBIDDEN");
        const ownerId = scope === "own" ? actor.userId : undefined;
        try {
            return await (deps.runWithActor ?? withActor)(actor, async (tx) => {
                const commercial = scope === "orders" ? null
                    : await (deps.readCommercial ?? readDashboardCommercial)(tx, actor, ownerId);
                const operations = await (deps.readOperations ?? readDashboardOperations)(tx, actor, ownerId);
                const available = new Set(period.quarters);
                for (const deal of commercial?.deals ?? []) {
                    const quarter = opportunityQuarter(deal);
                    if (quarter) available.add(quarter);
                }
                for (const row of [...operations.orders, ...operations.installments]) {
                    const quarter = businessQuarter(row.date);
                    if (quarter) available.add(quarter);
                }
                const deals = commercial?.deals.filter((deal) => matchesOpportunityPeriod(deal, period.quarters)) ?? [];
                const ids = new Set(deals.map((deal) => deal.id));
                const inPeriod = ({ date }: { date: string }) =>
                    period.quarters.length === 0 || period.quarters.includes(businessQuarter(date) ?? "");
                return {
                    quarters: [...available].sort().reverse(),
                    commercial: commercial && { deals, products: commercial.products.filter((product) => ids.has(product.dealId)),
                        tasks: commercial.tasks },
                    orders: operations.orders.filter(inPeriod),
                    installments: operations.installments.filter(inPeriod),
                };
            });
        } catch (error) {
            if (error instanceof ActorUnavailableError) throw new CrmApiError("CRM_UNAUTHENTICATED");
            throw error;
        }
    }

    return {
        async exportCsv(actor: Actor, period: DashboardPeriod) {
            return renderDashboardCsv(await readRows(actor, period, "reports:export"));
        },
        /** Pesquisa rápida: Negócios (dono só vê os seus, salvo admin/gestor) e Contas, sempre na Organização do ator. */
        async searchGlobal(actor: Actor, query: string): Promise<GlobalSearchResult> {
            const term = query.trim();
            if (term.length < 2 || term.length > 100) return { deals: [], customers: [] };
            const dealScope = permissionScope(actor.role, "deals:read");
            const canSeeDeals = dealScope === "all" || dealScope === "own" || dealScope === "won";
            const canSeeCustomers = canAccessPermission(actor, "clients:read", { organizationId: actor.organizationId });
            if (!canSeeDeals && !canSeeCustomers) throw new CrmApiError("CRM_FORBIDDEN");
            const ownerId = dealScope === "own" ? actor.userId : undefined;
            try {
                return await (deps.runWithActor ?? withActor)(actor, async (tx) => {
                    const deals = canSeeDeals
                        ? await (deps.searchDeals ?? searchOpportunitiesForGlobalSearch)(tx, actor, {
                            term,
                            ownerId,
                            wonOnly: dealScope === "won",
                        }) : [];
                    const customers = canSeeCustomers
                        ? await (deps.searchAccounts ?? searchAccountsForGlobalSearch)(tx, actor, term) : [];
                    return {
                        deals: deals.map((deal) => ({
                            ...deal,
                            stage_label: OPPORTUNITY_STAGES.find((stage) => stage.id === deal.stage)?.label ?? deal.stage,
                        })),
                        customers,
                    };
                });
            } catch (error) {
                if (error instanceof ActorUnavailableError) throw new CrmApiError("CRM_UNAUTHENTICATED");
                throw error;
            }
        },
        async workspace(actor: Actor, period: DashboardPeriod): Promise<DashboardWorkspace> {
            const { quarters, commercial, orders, installments } = await readRows(actor, period, "dashboard:read");
            return {
                quarters,
                commercial: commercial && summarizeDashboardCommercial(commercial.deals, commercial.products,
                    commercial.tasks, (deps.now ?? (() => new Date()))()),
                operations: { orders: summarizeDashboardOperations(orders), installments: summarizeDashboardOperations(installments) },
            };
        },
    };
}
