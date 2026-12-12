import { sql } from 'drizzle-orm';
import { check, index, numeric, pgPolicy, pgRole, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { profiles } from './profiles';
import { salesOrders } from './sales-orders';

const app = pgRole('crm_app').existing();
const org = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;
const user = sql`NULLIF(current_setting('app.user_id', true), '')::uuid`;
const actorHasRole = (roles: string) => sql`EXISTS (SELECT 1 FROM public.profiles actor WHERE actor.id = ${user}
    AND actor.organization_id = ${org} AND actor.status = 'active' AND actor.role IN (${sql.raw(roles)}))`;

/** The amount frozen when a commission was paid. One per Order; the app never changes or removes it. */
export const commissionPayments = pgTable('commission_payments', {
    id: uuid('id').defaultRandom().primaryKey(),
    organization_id: uuid('organization_id').notNull().default(org).references(() => organizations.id, { onDelete: 'restrict' }),
    sales_order_id: uuid('sales_order_id').notNull().references(() => salesOrders.id, { onDelete: 'restrict' }),
    /** The Opportunity owner at the moment of payment. */
    seller_id: uuid('seller_id').notNull().references(() => profiles.id, { onDelete: 'restrict' }),
    /** Negative when the Items were sold below cost. */
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    campaign_bonus_ids: uuid('campaign_bonus_ids').array().notNull().default(sql`'{}'::uuid[]`),
    currency: text('currency').notNull().default('BRL'),
    paid_by: uuid('paid_by').notNull().default(user).references(() => profiles.id, { onDelete: 'restrict' }),
    paid_at: timestamp('paid_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => {
    const tenant = sql`${table.organization_id} = ${org}`;
    return [
        uniqueIndex('commission_payments_sales_order_unique').on(table.sales_order_id),
        index('commission_payments_org_seller_idx').on(table.organization_id, table.seller_id),
        check('commission_payments_currency_check', sql`${table.currency} = 'BRL'`),
        pgPolicy('commission_payments_read', { for: 'select', to: app,
            using: sql`${tenant} AND (${actorHasRole("'admin', 'operacoes'")}
                OR (${actorHasRole("'vendedor'")} AND ${table.seller_id} = ${user}))` }),
        // Story 13.7: Admin or Operations; the first Installment is paid; Distributor-billed Orders wait for the Distributor.
        pgPolicy('commission_payments_operations_insert', { for: 'insert', to: app,
            withCheck: sql`${tenant} AND ${table.paid_by} = ${user} AND ${actorHasRole("'admin', 'operacoes'")}
                AND EXISTS (SELECT 1 FROM public.sales_orders paid_order
                    JOIN public.deals deal ON deal.id = paid_order.deal_id
                    WHERE paid_order.id = ${table.sales_order_id} AND paid_order.organization_id = ${org}
                        AND deal.owner_id = ${table.seller_id} AND paid_order.cancelled_at IS NULL
                        AND ((paid_order.billing_entity = 'distributor' AND paid_order.status = 'distribuidor_pagou')
                            OR (paid_order.billing_entity = 'infodive' AND paid_order.status IN ('cliente_pagou', 'distribuidor_pagou')))
                        AND (SELECT first_installment.status FROM public.sales_order_installments first_installment
                            WHERE first_installment.sales_order_id = paid_order.id AND first_installment.organization_id = ${org}
                            ORDER BY first_installment.due_date, first_installment.id LIMIT 1) = 'paid')` }),
    ];
}).enableRLS();
