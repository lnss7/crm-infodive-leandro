import type { AlertThresholds } from '../contracts/alert-thresholds';
import { CrmApiError } from '../contracts/api-rpc';
import { ORDER_STATUS_LABELS, type CommissionPayment, type InstallmentPayment, type ManualOrderInput, type OrderRecord, type OrderStatusChange } from '../contracts/order';
import { isSaleActive } from '../contracts/sale-cancellation';
import { requireActiveOrder } from '../domain/sale-cancellation';
import type { SalesAlert } from '../contracts/sales-alerts';
import { ActorUnavailableError, withActor, type Actor, type ActorTransaction } from '../db/actor';
import type { SalesOrderRow } from '../db/schema';
import { installmentStatus } from '../domain/installment';
import { canCreateManualOrder, canTransitionOrder, isDraftOrder, nextOrderStatuses, orderStepRefusal, totalOrderItems } from '../domain/order';
import { isCommissionEligible, isCommissionPayable } from '../domain/commission-eligibility';
import { permissionScope } from '../domain/permission-matrix';
import { calculateSalesAlerts } from '../domain/sales-alerts';
import { hasDatabaseErrorCode } from '../lib/database-error';
import { requireActorPermission } from '../lib/server-authorization';
import { findDeliveryChecklist } from '../repositories/delivery-checklists-repository';
import { lockCampaignSeller } from '../repositories/campaigns-repository';
import { insertCommissionPayment, listCommissionPayments } from '../repositories/commission-payments-repository';
import { findAlertThresholds } from '../repositories/organizations-repository';
import { lockOpportunity } from '../repositories/opportunities-repository';
import { isDistributor } from '../repositories/opportunity-items-repository';
import { numericToCents } from '../repositories/money';
import * as orderRepository from '../repositories/sales-orders-repository';
import { calculateOrderBonusAwards, calculateOrderCommissions, hasCampaignBonus } from './commission-calculation';

export function createOrdersService(deps: { runWithActor?: typeof withActor; now?: () => Date } = {}) {
    const now = deps.now ?? (() => new Date());

    async function run<T>(actor: Actor, work: (tx: ActorTransaction) => Promise<T>): Promise<T> {
        try { return await (deps.runWithActor ?? withActor)(actor, work); }
        catch (error) {
            if (error instanceof ActorUnavailableError) throw new CrmApiError('CRM_UNAUTHENTICATED');
            if (hasDatabaseErrorCode(error, '23503') || hasDatabaseErrorCode(error, '23001')) {
                throw new CrmApiError('CRM_CONFLICT', 'Existem vínculos que impedem esta operação.');
            }
            throw error;
        }
    }

    /** An Order without an Opportunity has no owner, so no commission. */
    function commissionSubjects(rows: orderRepository.StoredOrder[]) {
        return rows.flatMap(row => row.owner_id && isSaleActive(row)
            ? [{ id: row.id, ownerId: row.owner_id, isNewAccount: row.is_new_client === true, snapshot: row.commission_snapshot }] : []);
    }

    /** A paid commission shows the frozen amount and is never recalculated. */
    async function projectAll(tx: ActorTransaction, rows: orderRepository.StoredOrder[]): Promise<OrderRecord[]> {
        const isPaid = (row: orderRepository.StoredOrder) => row.status === 'comissao_paga';
        const commissions = new Map([
            ...await calculateOrderCommissions(tx, commissionSubjects(rows.filter(row => !isPaid(row)))),
            ...await listCommissionPayments(tx, rows.filter(isPaid).map(row => row.id)),
        ]);
        if (rows.length === 0) return [];
        const thresholds = await findAlertThresholds(tx);
        const instant = now();
        return rows.map(row => project(row, commissions.get(row.id) ?? null, thresholds, instant));
    }

    function project(row: orderRepository.StoredOrder, commissionCents: number | null, thresholds: AlertThresholds, instant: Date): OrderRecord {
        const active = isSaleActive(row);
        const deal = row.deal_title === null ? null : { title: row.deal_title, customer: { name: row.customer_name ?? '' } };
        const createdAt = new Date(row.created_at).toISOString();
        const updatedAt = new Date(row.updated_at).toISOString();
        return {
            id: row.id, deal_id: row.deal_id, distributor_id: row.distributor_id, status: row.status,
            cancelled_at: row.cancelled_at ? new Date(row.cancelled_at).toISOString() : null,
            next_statuses: active ? nextOrderStatuses(row.status) : [], billing_entity: row.billing_entity,
            commission_eligible: active && isCommissionEligible(row.installments),
            commission_payable: isCommissionPayable(row, row.installments),
            total_cents: numericToCents(row.total), currency: 'BRL', is_manual: row.is_manual, revision: row.revision,
            invoice_number: row.invoice_number ?? null,
            billed_at: row.billed_at ? new Date(row.billed_at).toISOString() : null,
            delivered_at: row.delivered_at ? new Date(row.delivered_at).toISOString() : null,
            created_at: createdAt, updated_at: updatedAt, deal, seller_name: row.seller_name,
            items: row.items, installments: row.installments, commission_cents: commissionCents,
            alerts: !active || row.status === 'comissao_paga' ? [] : calculateSalesAlerts([{
                id: row.id, status: row.status, created_at: createdAt, updated_at: updatedAt,
                billing_entity: row.billing_entity, installments: row.installments, deal,
            }], instant, thresholds),
        };
    }

    async function read(tx: ActorTransaction, id: string): Promise<OrderRecord> {
        const [row] = await orderRepository.listOrders(tx, { id });
        if (!row) throw new CrmApiError('CRM_NOT_FOUND', 'Pedido não encontrado.');
        const [order] = await projectAll(tx, [row]);
        return order;
    }

    async function lockCurrent(tx: ActorTransaction, id: string, revision: number): Promise<SalesOrderRow> {
        const order = await orderRepository.lockOrder(tx, id);
        if (!order) throw new CrmApiError('CRM_NOT_FOUND', 'Pedido não encontrado.');
        requireActiveOrder(order);
        if (order.revision !== revision) throw new CrmApiError('CRM_CONFLICT');
        return order;
    }

    async function lockInstallment(tx: ActorTransaction, id: string) {
        const locked = await orderRepository.lockInstallment(tx, id);
        if (!locked) throw new CrmApiError('CRM_NOT_FOUND', 'Parcela não encontrada.');
        requireActiveOrder(locked.order);
        return locked;
    }

    async function saveReceived(
        tx: ActorTransaction,
        { order, installment }: orderRepository.LockedInstallment,
        receivedCents: number,
        action: orderRepository.InstallmentPaymentAction,
    ): Promise<OrderRecord> {
        const saved = await orderRepository.saveInstallmentPayment(tx, {
            orderId: order.id, installment, received_cents: receivedCents,
            status: installmentStatus(installment.amount_cents, receivedCents), action, now: now(),
        });
        if (!saved) throw new CrmApiError('CRM_CONFLICT');
        return read(tx, order.id);
    }

    async function list(actor: Actor, dealId?: string): Promise<OrderRecord[]> {
        if (!permissionScope(actor.role, 'orders:read')) throw new CrmApiError('CRM_FORBIDDEN');
        return run(actor, async tx => projectAll(tx, await orderRepository.listOrders(tx, { dealId })));
    }

    return {
        list,
        async get(actor: Actor, id: string): Promise<OrderRecord> {
            if (!permissionScope(actor.role, 'orders:read')) throw new CrmApiError('CRM_FORBIDDEN');
            return run(actor, tx => read(tx, id));
        },
        async alerts(actor: Actor): Promise<SalesAlert[]> {
            return (await list(actor)).flatMap(order => order.alerts);
        },
        /** Runs inside the idempotent transaction opened by the controller (AD-19). */
        async createManual(actor: Actor, tx: ActorTransaction, input: ManualOrderInput): Promise<OrderRecord> {
            if (!canCreateManualOrder(actor.role)) throw new CrmApiError('CRM_FORBIDDEN');
            requireActorPermission(actor, 'orders:create', { organizationId: actor.organizationId });
            if (input.distributor_id && !await isDistributor(tx, input.distributor_id)) {
                throw new CrmApiError('CRM_VALIDATION', 'Selecione um Distribuidor da organização.');
            }
            if (input.deal_id) {
                const deal = await lockOpportunity(tx, input.deal_id);
                if (!deal) throw new CrmApiError('CRM_VALIDATION', 'Oportunidade não encontrada.');
                if (!isSaleActive(deal)) throw new CrmApiError('CRM_INVALID_STATE', 'A venda desta Oportunidade foi cancelada.');
            }
            return read(tx, await orderRepository.insertManualOrder(tx, input, totalOrderItems(input.items)));
        },
        async updateStatus(actor: Actor, id: string, { revision, status }: OrderStatusChange): Promise<OrderRecord> {
            requireActorPermission(actor, 'orders:edit', { organizationId: actor.organizationId });
            return run(actor, async tx => {
                const order = await lockCurrent(tx, id, revision);
                if (status === 'comissao_paga') {
                    throw new CrmApiError('CRM_CONFLICT', 'A Comissão paga é registrada pelo pagamento de comissão, não pela mudança de status.');
                }
                if (order.status === status) {
                    throw new CrmApiError('CRM_CONFLICT', `O Pedido já está em "${ORDER_STATUS_LABELS[status]}".`);
                }
                if (!canTransitionOrder(order.status, status)) throw new CrmApiError('CRM_CONFLICT', orderStepRefusal(order.status));
                if (!await orderRepository.updateOrderStatus(tx, order, status, now())) throw new CrmApiError('CRM_CONFLICT');
                return read(tx, id);
            });
        },
        /** Runs inside the idempotent transaction, so a repeated request never counts twice (AD-19). */
        async registerPayment(actor: Actor, tx: ActorTransaction, id: string, { amount_cents }: InstallmentPayment): Promise<OrderRecord> {
            requireActorPermission(actor, 'installments:edit', { organizationId: actor.organizationId });
            const locked = await lockInstallment(tx, id);
            const balance = locked.installment.amount_cents - locked.installment.received_cents;
            if (balance === 0) throw new CrmApiError('CRM_CONFLICT', 'A Parcela já está paga.');
            if (amount_cents > balance) {
                const left = (balance / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
                throw new CrmApiError('CRM_VALIDATION', `O pagamento passa do saldo da Parcela (R$ ${left}).`);
            }
            return saveReceived(tx, locked, locked.installment.received_cents + amount_cents, 'installment.payment_registered');
        },
        /** Runs inside the idempotent transaction: the Order is locked, recalculated, frozen and audited together. */
        async payCommission(actor: Actor, tx: ActorTransaction, id: string, { revision }: CommissionPayment): Promise<OrderRecord> {
            if (!permissionScope(actor.role, 'commissions:pay')) throw new CrmApiError('CRM_FORBIDDEN');
            const [candidate] = await orderRepository.listOrders(tx, { id });
            if (candidate?.owner_id && hasCampaignBonus(candidate.commission_snapshot)) {
                await lockCampaignSeller(tx, candidate.owner_id);
            }
            const order = await orderRepository.lockOrder(tx, id);
            if (!order) throw new CrmApiError('CRM_NOT_FOUND', 'Pedido não encontrado.');
            const [row] = await orderRepository.listOrders(tx, { id });
            if (!row) throw new CrmApiError('CRM_NOT_FOUND', 'Pedido não encontrado.');
            if (order.cancelled_at) throw new CrmApiError('CRM_INVALID_STATE', 'A venda deste Pedido foi cancelada; não há comissão a pagar.');
            if (order.status === 'comissao_paga') throw new CrmApiError('CRM_INVALID_STATE', 'A comissão deste Pedido já foi paga.');
            if (!isCommissionEligible(row.installments)) {
                throw new CrmApiError('CRM_INVALID_STATE', 'A comissão fica elegível quando a primeira Parcela do Pedido é paga pelo cliente.');
            }
            if (!isCommissionPayable(order, row.installments)) {
                throw new CrmApiError('CRM_INVALID_STATE', order.billing_entity === 'distributor'
                    ? `A comissão só é paga depois que o Distribuidor paga a Infodive. Situação atual: "${ORDER_STATUS_LABELS[order.status]}".`
                    : `A comissão só é paga depois que o cliente paga o Pedido. Situação atual: "${ORDER_STATUS_LABELS[order.status]}".`);
            }
            requireActorPermission(actor, 'commissions:pay', { organizationId: actor.organizationId, commissionPayable: true });
            if (order.revision !== revision) throw new CrmApiError('CRM_CONFLICT');
            const subjects = commissionSubjects([row]);
            const awards = await calculateOrderBonusAwards(tx, subjects);
            const amountCents = (await calculateOrderCommissions(tx, subjects, awards)).get(id);
            if (!row?.owner_id || amountCents === undefined) {
                throw new CrmApiError('CRM_INVALID_STATE', 'Este Pedido não tem comissão: falta a Oportunidade ou os Itens.');
            }
            const campaignBonusIds = awards.get(id);
            await insertCommissionPayment(tx, { orderId: id, sellerId: row.owner_id, amountCents,
                ...(campaignBonusIds?.size ? { campaignBonusIds: [...campaignBonusIds] } : {}) });
            if (!await orderRepository.updateOrderStatus(tx, order, 'comissao_paga', now())) throw new CrmApiError('CRM_CONFLICT');
            return read(tx, id);
        },
        /** Takes back everything received on the installment. */
        async reversePayment(actor: Actor, id: string): Promise<OrderRecord> {
            requireActorPermission(actor, 'installments:edit', { organizationId: actor.organizationId });
            return run(actor, async tx => {
                const locked = await lockInstallment(tx, id);
                if (locked.order.status === 'comissao_paga') {
                    throw new CrmApiError('CRM_CONFLICT', 'A comissão deste Pedido já foi paga; o estorno não é permitido.');
                }
                if (locked.installment.received_cents === 0) {
                    throw new CrmApiError('CRM_CONFLICT', 'A Parcela não tem pagamento para estornar.');
                }
                return saveReceived(tx, locked, 0, 'installment.payment_reversed');
            });
        },
        async deleteDraft(actor: Actor, id: string, revision: number): Promise<{ id: string }> {
            requireActorPermission(actor, 'orders:delete', { organizationId: actor.organizationId, hasLinks: false });
            return run(actor, async tx => {
                const order = await lockCurrent(tx, id, revision);
                if (!order.is_manual) throw new CrmApiError('CRM_CONFLICT', 'Pedido gerado no fechamento não pode ser excluído.');
                if (!isDraftOrder(order)) throw new CrmApiError('CRM_CONFLICT', 'Só rascunho pode ser excluído: este Pedido já avançou.');
                if (await findDeliveryChecklist(tx, id)) throw new CrmApiError('CRM_CONFLICT', 'Este Pedido possui checklist de entrega.');
                if (!await orderRepository.deleteOrder(tx, order)) throw new CrmApiError('CRM_CONFLICT');
                return { id };
            });
        },
    };
}
