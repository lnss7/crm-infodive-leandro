import { z } from 'zod';

export const getCommissionStatementArgsSchema = z.tuple([]);

/** Predicted: open Opportunity. Pending: no Installment paid yet. Eligible: first Installment paid, to be paid to the Seller. Paid: the frozen amount. */
export type CommissionStatementStatus = 'predicted' | 'pending' | 'eligible' | 'paid';

export interface CommissionStatementEntry {
    /** Opportunity id when predicted, Order id otherwise. */
    id: string;
    status: CommissionStatementStatus;
    seller_name: string | null;
    title: string | null;
    customer_name: string | null;
    /** Expected closing when predicted, Order creation when pending, payment when paid. */
    date: string | null;
    order_total_cents: number | null;
    amount_cents: number;
    payable_reason?: string | null;
}

export interface CommissionStatement {
    /** The statuses this actor may see. */
    statuses: CommissionStatementStatus[];
    entries: CommissionStatementEntry[];
}
