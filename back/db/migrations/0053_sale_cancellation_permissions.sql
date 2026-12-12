-- The existing tenant RLS permits ordinary edits by sellers (deals) and
-- operations (orders). Guard changes to cancellation fields separately.
CREATE FUNCTION public.require_sale_cancellation_admin() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles AS actor
        JOIN public.organizations AS org ON org.id = actor.organization_id
        WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
          AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
          AND actor.organization_id = OLD.organization_id
          AND actor.status = 'active' AND actor.role = 'admin'
          AND org.allow_sale_cancellation
    ) THEN
        RAISE EXCEPTION 'Sale cancellation requires an active organization admin and enabled settings'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.require_sale_cancellation_admin() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER deals_cancellation_admin
    BEFORE UPDATE OF cancelled_at, cancelled_by, cancel_reason ON public.deals
    FOR EACH ROW WHEN (CURRENT_USER = 'crm_app' AND (
        OLD.cancelled_at IS DISTINCT FROM NEW.cancelled_at OR
        OLD.cancelled_by IS DISTINCT FROM NEW.cancelled_by OR
        OLD.cancel_reason IS DISTINCT FROM NEW.cancel_reason
    ))
    EXECUTE FUNCTION public.require_sale_cancellation_admin();
--> statement-breakpoint
CREATE TRIGGER sales_orders_cancellation_admin
    BEFORE UPDATE OF cancelled_at ON public.sales_orders
    FOR EACH ROW WHEN (CURRENT_USER = 'crm_app' AND OLD.cancelled_at IS DISTINCT FROM NEW.cancelled_at)
    EXECUTE FUNCTION public.require_sale_cancellation_admin();
--> statement-breakpoint
GRANT UPDATE (cancelled_at, cancelled_by, cancel_reason) ON public.deals TO crm_app;
--> statement-breakpoint
GRANT UPDATE (cancelled_at) ON public.sales_orders TO crm_app;
--> statement-breakpoint
GRANT UPDATE (allow_sale_cancellation) ON public.organizations TO crm_app;
