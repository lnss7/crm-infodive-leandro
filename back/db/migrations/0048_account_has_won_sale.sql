CREATE POLICY "deals_won_sale_lookup" ON "deals" AS PERMISSIVE FOR SELECT TO "crm_migrator" USING ("deals"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND "deals"."stage" = 'won');
--> statement-breakpoint
-- FR-9 / FR-27: whether the Account already has a won sale. The Vendedor reads only their own Opportunities, so the
-- question has to be answered for the whole Organization without exposing any other row: it returns only true or false.
CREATE FUNCTION public.account_has_won_sale(p_account uuid, p_exclude uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.deals AS d
        WHERE d.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
          AND d.account_id = p_account AND d.stage = 'won' AND d.cancelled_at IS NULL AND (p_exclude IS NULL OR d.id <> p_exclude)
    );
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.account_has_won_sale(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.account_has_won_sale(uuid, uuid) TO crm_app;
