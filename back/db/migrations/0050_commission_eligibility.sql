ALTER POLICY "commission_payments_operations_insert" ON "commission_payments" TO crm_app WITH CHECK ("commission_payments"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND "commission_payments"."paid_by" = NULLIF(current_setting('app.user_id', true), '')::uuid AND EXISTS (SELECT 1 FROM public.profiles actor WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
    AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND actor.status = 'active' AND actor.role IN ('admin', 'operacoes'))
                AND EXISTS (SELECT 1 FROM public.sales_orders paid_order
                    JOIN public.deals deal ON deal.id = paid_order.deal_id
                    WHERE paid_order.id = "commission_payments"."sales_order_id" AND paid_order.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
                        AND deal.owner_id = "commission_payments"."seller_id" AND paid_order.cancelled_at IS NULL
                        AND ((paid_order.billing_entity = 'distributor' AND paid_order.status = 'distribuidor_pagou')
                            OR (paid_order.billing_entity = 'infodive' AND paid_order.status IN ('cliente_pagou', 'distribuidor_pagou')))
                        AND (SELECT first_installment.status FROM public.sales_order_installments first_installment
                            WHERE first_installment.sales_order_id = paid_order.id AND first_installment.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
                            ORDER BY first_installment.due_date, first_installment.id LIMIT 1) = 'paid'));