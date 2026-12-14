import { CrmApiError } from '../contracts/api-rpc';
import { isSaleActive } from '../contracts/sale-cancellation';
import type { OrderStatus } from '../contracts/order';

/** Orders the customer has already paid, in whole or in part: a sale with any of them cannot be cancelled (FR-43, D2). */
const CUSTOMER_PAID_STATUSES: readonly OrderStatus[] = ['cliente_pagou', 'distribuidor_pagou', 'comissao_paga'];

export function requireActiveOrder(order: { cancelled_at: Date | null }) {
    if (!isSaleActive(order)) throw new CrmApiError('CRM_INVALID_STATE', 'Este Pedido foi cancelado.');
}

export const SALE_CANCELLATION_REASON_MAX = 500;

export interface SaleCancellationCheck {
    readonly enabledByOrganization: boolean;
    readonly isAdmin: boolean;
    readonly stage: string;
    readonly alreadyCancelled: boolean;
    readonly reason: string;
    readonly orderStatuses: readonly OrderStatus[];
    /** Amount already received on each Installment, in cents; any value above zero counts as paid. */
    readonly receivedCents: readonly number[];
}

export type SaleCancellationRefusal =
    | { code: 'CRM_FORBIDDEN'; message: string }
    | { code: 'CRM_VALIDATION'; message: string }
    | { code: 'CRM_CONFLICT'; message: string };

/** Returns why the sale cannot be cancelled, or null when it can. Pure: the service reads the facts and applies the answer. */
export function saleCancellationRefusal(check: SaleCancellationCheck): SaleCancellationRefusal | null {
    if (!check.isAdmin) return { code: 'CRM_FORBIDDEN', message: 'Só o Admin pode cancelar venda.' };
    if (!check.enabledByOrganization) {
        return { code: 'CRM_FORBIDDEN', message: 'O cancelamento de venda está desligado nas Configurações.' };
    }
    const reason = check.reason.trim();
    if (!reason || reason.length > SALE_CANCELLATION_REASON_MAX) {
        return { code: 'CRM_VALIDATION', message: `Informe o motivo do cancelamento (até ${SALE_CANCELLATION_REASON_MAX} caracteres).` };
    }
    if (check.stage !== 'won' || check.alreadyCancelled) {
        return { code: 'CRM_CONFLICT', message: 'Só venda ganha e ainda não cancelada pode ser cancelada.' };
    }
    const paid = check.orderStatuses.some((status) => CUSTOMER_PAID_STATUSES.includes(status))
        || check.receivedCents.some((cents) => cents > 0);
    if (paid) return { code: 'CRM_CONFLICT', message: 'Venda que o cliente já pagou, mesmo em parte, não pode ser cancelada.' };
    return null;
}
