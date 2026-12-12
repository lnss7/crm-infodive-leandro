import type { OrderBillingEntity, OrderStatus } from '../contracts/order';
import { provesCustomerPaid } from './order';

/**
 * Story 13.7 (FR-29): the commission becomes eligible once the first Installment of the Order is paid.
 * `installments` come ordered by due date. If the owner decides it needs the whole invoice, only this function changes.
 */
export function isCommissionEligible(installments: readonly { status: string }[]): boolean {
    return installments[0]?.status === 'paid';
}

/**
 * D1: the Seller gets the whole commission once the Distributor pays Infodive, whatever is still open with the customer.
 * When Infodive bills directly there is no Distributor transfer, so the customer payment is enough.
 */
export function isCommissionPayable(
    order: { status: OrderStatus; billing_entity: OrderBillingEntity; cancelled_at?: Date | string | null },
    installments: readonly { status: string }[],
): boolean {
    if (order.cancelled_at || order.status === 'comissao_paga' || !isCommissionEligible(installments)) return false;
    return order.billing_entity === 'distributor' ? order.status === 'distribuidor_pagou' : provesCustomerPaid(order.status);
}
