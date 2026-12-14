import { z } from 'zod';
import { MAX_OPPORTUNITY_CENTS } from './opportunity-item';
import type { SalesAlert } from './sales-alerts';

/** FR-20, in cycle order. */
export const ORDER_STATUSES = [
    'pedido_gerado', 'nf_emitida', 'entregue', 'cliente_pagou', 'distribuidor_pagou', 'comissao_paga',
] as const;
export const orderStatusSchema = z.enum(ORDER_STATUSES);
export type OrderStatus = z.infer<typeof orderStatusSchema>;
export const ORDER_STATUS_LABELS: Readonly<Record<OrderStatus, string>> = {
    pedido_gerado: 'Pedido gerado', nf_emitida: 'NF emitida', entregue: 'Entregue',
    cliente_pagou: 'Cliente pagou', distribuidor_pagou: 'Distribuidor pagou', comissao_paga: 'Comissão paga',
};

export const orderBillingEntitySchema = z.enum(['infodive', 'distributor']);
export type OrderBillingEntity = z.infer<typeof orderBillingEntitySchema>;

const cents = z.number().int().min(0).max(MAX_OPPORTUNITY_CENTS);
const revision = z.number().int().positive();

export const manualOrderSchema = z.strictObject({
    deal_id: z.uuid().nullable(),
    distributor_id: z.uuid().nullable(),
    billing_entity: orderBillingEntitySchema,
    items: z.array(z.strictObject({
        name: z.string().trim().min(1).max(200),
        sku: z.string().trim().min(1).max(300).nullable(),
        quantity: z.number().int().min(1).max(100_000),
        unit_price_cents: cents,
        unit_cost_cents: cents,
    })).min(1).max(500),
});
export type ManualOrderInput = z.infer<typeof manualOrderSchema>;

export const orderStatusChangeSchema = z.strictObject({ revision, status: orderStatusSchema });
export type OrderStatusChange = z.infer<typeof orderStatusChangeSchema>;

export const listOrdersArgsSchema = z.tuple([z.uuid().optional()]);
export const ingramBillingSchema = z.enum(['revenda', 'usuario_final']);
export type IngramBilling = z.infer<typeof ingramBillingSchema>;
export const ingramOrderRequestSchema = z.strictObject({ order_id: z.uuid(), ingram_billing: ingramBillingSchema });
export const createManualOrderArgsSchema = z.tuple([manualOrderSchema]);
export const updateOrderStatusArgsSchema = z.tuple([z.uuid(), orderStatusChangeSchema]);
export const deleteDraftOrderArgsSchema = z.tuple([z.uuid(), revision]);
/** The amount is never sent: the server recalculates it. */
export const commissionPaymentSchema = z.strictObject({ revision });
export const payCommissionArgsSchema = z.tuple([z.uuid(), commissionPaymentSchema]);
export type CommissionPayment = z.infer<typeof commissionPaymentSchema>;

export interface OrderItemRecord {
    id: string;
    sku: string | null;
    name: string;
    quantity: number;
    unit_price_cents: number;
}

export interface OrderInstallmentRecord {
    id: string;
    due_date: string;
    amount_cents: number;
    received_cents: number;
    balance_cents: number;
    status: 'pending' | 'partial' | 'paid';
}

export const installmentPaymentSchema = z.strictObject({
    amount_cents: z.number().int().positive('Informe um valor maior que zero.').max(Number.MAX_SAFE_INTEGER),
});
export type InstallmentPayment = z.infer<typeof installmentPaymentSchema>;
export const registerInstallmentPaymentArgsSchema = z.tuple([z.uuid(), installmentPaymentSchema]);
export const reverseInstallmentPaymentArgsSchema = z.tuple([z.uuid()]);

export interface OrderRecord {
    id: string;
    deal_id: string | null;
    distributor_id: string | null;
    status: OrderStatus;
    cancelled_at: string | null;
    /** Statuses this Order can move to, decided by the back. */
    next_statuses: OrderStatus[];
    billing_entity: OrderBillingEntity;
    total_cents: number;
    currency: 'BRL';
    is_manual: boolean;
    revision: number;
    /** Null until an invoice is attached. */
    invoice_number: string | null;
    billed_at: string | null;
    delivered_at: string | null;
    created_at: string;
    updated_at: string;
    /** Null when the Order has no Opportunity or the actor cannot read it. */
    deal: { title: string; customer: { name: string } } | null;
    seller_name: string | null;
    /** Calculated by the back with the rules of the Opportunity owner. Null without an Opportunity. */
    commission_cents: number | null;
    /** The first Installment is paid (Story 13.7). */
    commission_eligible: boolean;
    /** Eligible and past the customer or Distributor payment the billing entity requires. */
    commission_payable: boolean;
    items: OrderItemRecord[];
    installments: OrderInstallmentRecord[];
    alerts: SalesAlert[];
}
