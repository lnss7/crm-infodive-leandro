import { CrmApiError } from '../contracts/api-rpc';
import type { CommissionStatement, CommissionStatementEntry } from '../contracts/commission-statement';
import { ActorUnavailableError, withActor, type Actor, type ActorTransaction } from '../db/actor';
import { isCommissionEligible, isCommissionPayable } from '../domain/commission-eligibility';
import { OPEN_OPPORTUNITY_STAGES } from '../domain/opportunity';
import { permissionScope } from '../domain/permission-matrix';
import { listStatementPayments } from '../repositories/commission-payments-repository';
import { numericToCents } from '../repositories/money';
import { listOpportunities } from '../repositories/opportunities-repository';
import { listOrders } from '../repositories/sales-orders-repository';
import { calculateOpportunityCommissions, calculateOrderCommissions } from './commission-calculation';

/** `ownerId` limits the lines to one Seller; RLS enforces the same limit underneath. */
async function predictedEntries(tx: ActorTransaction, ownerId?: string): Promise<CommissionStatementEntry[]> {
    const open = (await listOpportunities(tx, { ownerId, activeOnly: true })).flatMap((deal) => deal.owner_id
        && (!ownerId || deal.owner_id === ownerId) && OPEN_OPPORTUNITY_STAGES.some((stage) => stage === deal.stage)
        ? [{ ...deal, ownerId: deal.owner_id }] : []);
    const commissions = await calculateOpportunityCommissions(tx,
        open.map((deal) => ({ id: deal.id, ownerId: deal.ownerId, isNewAccount: deal.is_new_client })));
    return open.flatMap((deal) => {
        const amount = commissions.get(deal.id);
        return amount === undefined ? [] : [{
            id: deal.id, status: 'predicted' as const, seller_name: deal.owner_name, title: deal.title,
            customer_name: deal.company, date: deal.expected_close_date, order_total_cents: null, amount_cents: amount,
        }];
    });
}

async function pendingEntries(tx: ActorTransaction, ownerId?: string): Promise<CommissionStatementEntry[]> {
    const unpaid = (await listOrders(tx, { activeOnly: true })).flatMap((order) => order.owner_id
        && (!ownerId || order.owner_id === ownerId) && order.status !== 'comissao_paga'
        ? [{ ...order, ownerId: order.owner_id }] : []);
    const commissions = await calculateOrderCommissions(tx,
        unpaid.map((order) => ({ id: order.id, ownerId: order.ownerId, isNewAccount: order.is_new_client === true, snapshot: order.commission_snapshot })));
    return unpaid.flatMap((order) => {
        const amount = commissions.get(order.id);
        const eligible = isCommissionEligible(order.installments);
        const payable = isCommissionPayable(order, order.installments);
        const payableReason = !eligible
            ? 'Aguardando o pagamento da primeira parcela.'
            : payable
                ? 'Pode ser paga agora.'
                : order.billing_entity === 'distributor'
                    ? 'Aguardando o pagamento do distribuidor.'
                    : 'Aguardando o pagamento do cliente.';
        return amount === undefined ? [] : [{
            id: order.id, status: isCommissionEligible(order.installments) ? 'eligible' as const : 'pending' as const, seller_name: order.seller_name, title: order.deal_title,
            customer_name: order.customer_name, date: new Date(order.created_at).toISOString(),
            order_total_cents: numericToCents(order.total), amount_cents: amount, payable_reason: payableReason,
        }];
    });
}

async function paidEntries(tx: ActorTransaction, sellerId?: string): Promise<CommissionStatementEntry[]> {
    return (await listStatementPayments(tx, { sellerId })).map((payment) => ({
        id: payment.orderId, status: 'paid', seller_name: payment.sellerName, title: payment.title,
        customer_name: payment.customerName, date: payment.paidAt.toISOString(),
        order_total_cents: payment.orderTotalCents, amount_cents: payment.amountCents,
    }));
}

export function createCommissionStatementService(deps: { runWithActor?: typeof withActor } = {}) {
    return {
        async get(actor: Actor): Promise<CommissionStatement> {
            const scope = permissionScope(actor.role, 'commissions:read');
            if (!scope) throw new CrmApiError('CRM_FORBIDDEN');
            const ownerId = scope === 'own' ? actor.userId : undefined;
            // Who only reads won Opportunities (Operations) gets nothing about the open ones.
            const seesOpen = permissionScope(actor.role, 'deals:read') !== 'won';
            try {
                return await (deps.runWithActor ?? withActor)(actor, async (tx) => ({
                    statuses: seesOpen ? ['predicted', 'pending', 'eligible', 'paid'] : ['pending', 'eligible', 'paid'],
                    entries: [
                        ...(seesOpen ? await predictedEntries(tx, ownerId) : []),
                        ...await pendingEntries(tx, ownerId),
                        ...await paidEntries(tx, ownerId),
                    ],
                }));
            } catch (error) {
                if (error instanceof ActorUnavailableError) throw new CrmApiError('CRM_UNAUTHENTICATED');
                throw error;
            }
        },
    };
}
