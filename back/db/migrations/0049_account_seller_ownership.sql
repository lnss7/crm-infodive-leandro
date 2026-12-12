ALTER TABLE "accounts" ADD COLUMN "responsible_seller_id" uuid;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_responsible_seller_id_profiles_id_fk" FOREIGN KEY ("responsible_seller_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_org_seller_idx" ON "accounts" USING btree ("organization_id","responsible_seller_id");--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_client_seller_check" CHECK ("accounts"."responsible_seller_id" IS NULL OR "accounts"."relationship_type" = 'Cliente');--> statement-breakpoint
CREATE POLICY "accounts_seller_transfer_read" ON "accounts" AS PERMISSIVE FOR SELECT TO "crm_migrator" USING ("accounts"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "accounts_seller_transfer_update" ON "accounts" AS PERMISSIVE FOR UPDATE TO "crm_migrator" USING ("accounts"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid) WITH CHECK ("accounts"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "deals_account_transfer_read" ON "deals" AS PERMISSIVE FOR SELECT TO "crm_migrator" USING ("deals"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "deals_account_transfer_update" ON "deals" AS PERMISSIVE FOR UPDATE TO "crm_migrator" USING ("deals"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND "deals"."stage" IN ('qualification','proposal','negotiation')) WITH CHECK ("deals"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND "deals"."stage" IN ('qualification','proposal','negotiation'));--> statement-breakpoint
ALTER POLICY "account_branches_commercial_insert" ON "account_branches" TO crm_app WITH CHECK ("account_branches"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid
                AND EXISTS (
                    SELECT 1 FROM public.accounts AS parent
                    WHERE parent.id = "account_branches"."account_id"
                      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
                )
                AND EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "account_branches"."account_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
));--> statement-breakpoint
ALTER POLICY "account_branches_actor_update" ON "account_branches" TO crm_app USING ("account_branches"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "account_branches"."account_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
) OR EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('operacoes')
))) WITH CHECK ("account_branches"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid
                AND EXISTS (
                    SELECT 1 FROM public.accounts AS parent
                    WHERE parent.id = "account_branches"."account_id"
                      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
                )
                AND (EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "account_branches"."account_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
) OR EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('operacoes')
)));--> statement-breakpoint
ALTER POLICY "account_branches_commercial_delete" ON "account_branches" TO crm_app USING ("account_branches"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "account_branches"."account_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
));--> statement-breakpoint
ALTER POLICY "account_documents_commercial_insert" ON "account_documents" TO crm_app WITH CHECK ("account_documents"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid
                AND "account_documents"."uploaded_by" = NULLIF(current_setting('app.user_id', true), '')::uuid
                AND "account_documents"."deleted_at" IS NULL
                AND "account_documents"."deleted_by" IS NULL
                AND EXISTS (
                    SELECT 1 FROM public.accounts AS parent
                    WHERE parent.id = "account_documents"."account_id"
                      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
                )
                AND EXISTS (
                    SELECT 1 FROM public.stored_files AS sf
                    WHERE sf.id = "account_documents"."stored_file_id"
                      AND sf.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
                      AND sf.entity_type = 'account' AND sf.entity_id = "account_documents"."account_id"
                      AND sf.status = 'active'
                )
                AND EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "account_documents"."account_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
));--> statement-breakpoint
ALTER POLICY "account_documents_admin_update" ON "account_documents" TO crm_app USING ("account_documents"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "account_documents"."account_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
)) WITH CHECK ("account_documents"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid
                AND ("account_documents"."deleted_by" IS NULL OR "account_documents"."deleted_by" = NULLIF(current_setting('app.user_id', true), '')::uuid)
                AND EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "account_documents"."account_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
));--> statement-breakpoint
ALTER POLICY "accounts_commercial_insert" ON "accounts" TO crm_app WITH CHECK ("accounts"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (
                (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) AND "accounts"."responsible_seller_id" IS NULL) OR
                (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND "accounts"."responsible_seller_id" IS NOT DISTINCT FROM
                    CASE WHEN "accounts"."relationship_type" = 'Cliente' THEN NULLIF(current_setting('app.user_id', true), '')::uuid END)
            ));--> statement-breakpoint
ALTER POLICY "accounts_actor_update" ON "accounts" TO crm_app USING ("accounts"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND ((EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND "accounts"."responsible_seller_id" = NULLIF(current_setting('app.user_id', true), '')::uuid)) OR EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('operacoes')
))) WITH CHECK ("accounts"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('operacoes')
) OR EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
)));--> statement-breakpoint
ALTER POLICY "contacts_commercial_insert" ON "contacts" TO crm_app WITH CHECK ("contacts"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "contacts"."account_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
));--> statement-breakpoint
ALTER POLICY "contacts_commercial_update" ON "contacts" TO crm_app USING ("contacts"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "contacts"."account_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
)) WITH CHECK ("contacts"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid AND EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "contacts"."account_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
));--> statement-breakpoint
ALTER POLICY "stored_files_actor_insert" ON "stored_files" TO crm_app WITH CHECK ("stored_files"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid
                AND ("stored_files"."entity_type" <> 'account' OR EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "stored_files"."entity_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
))
                AND "stored_files"."uploaded_by" = NULLIF(current_setting('app.user_id', true), '')::uuid
                AND "stored_files"."status" = 'pending'
                AND "stored_files"."deleted_at" IS NULL
                AND "stored_files"."deleted_by" IS NULL
                AND EXISTS (
                    SELECT 1 FROM public.profiles AS actor
                    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
                      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
                      AND actor.status = 'active'
                ));--> statement-breakpoint
ALTER POLICY "stored_files_actor_update" ON "stored_files" TO crm_app USING ("stored_files"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid
                AND ("stored_files"."entity_type" <> 'account' OR EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "stored_files"."entity_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
))
                AND EXISTS (
                    SELECT 1 FROM public.profiles AS actor
                    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
                      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
                      AND actor.status = 'active'
                )) WITH CHECK ("stored_files"."organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid
                AND ("stored_files"."entity_type" <> 'account' OR EXISTS (
    SELECT 1 FROM public.accounts parent WHERE parent.id = "stored_files"."entity_id"
      AND parent.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid AND (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('admin')
) OR (EXISTS (
    SELECT 1 FROM public.profiles AS actor
    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
      AND actor.status = 'active'
      AND actor.role IN ('vendedor')
) AND parent.responsible_seller_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
))
                AND ("stored_files"."deleted_by" IS NULL OR "stored_files"."deleted_by" = NULLIF(current_setting('app.user_id', true), '')::uuid)
                AND ("stored_files"."status" <> 'deleted' OR "stored_files"."entity_type" = 'account' OR EXISTS (
                    SELECT 1 FROM public.profiles AS actor
                    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
                      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
                      AND actor.status = 'active' AND actor.role = 'admin'
                ))
                AND EXISTS (
                    SELECT 1 FROM public.profiles AS actor
                    WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
                      AND actor.organization_id = NULLIF(current_setting('app.organization_id', true), '')::uuid
                      AND actor.status = 'active'
                ));
--> statement-breakpoint
GRANT UPDATE (responsible_seller_id) ON public.accounts TO crm_app;
--> statement-breakpoint
CREATE FUNCTION public.assign_account_seller_on_create() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF current_user = 'crm_app' AND NEW.relationship_type = 'Cliente'
        AND NEW.responsible_seller_id IS NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(
            'account-seller:' || NEW.organization_id::text || ':' || current_setting('app.user_id'), 0
        ));
        SELECT actor.id INTO NEW.responsible_seller_id
        FROM public.profiles actor
        WHERE actor.id = NULLIF(current_setting('app.user_id', true), '')::uuid
          AND actor.organization_id = NEW.organization_id
          AND actor.role = 'vendedor' AND actor.status = 'active';
    END IF;
    RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.assign_account_seller_on_create() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER accounts_initial_seller BEFORE INSERT ON public.accounts
    FOR EACH ROW EXECUTE FUNCTION public.assign_account_seller_on_create();
--> statement-breakpoint
CREATE FUNCTION public.validate_account_seller_change() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    actor_id uuid := NULLIF(current_setting('app.user_id', true), '')::uuid;
    actor_role text;
BEGIN
    IF current_user <> 'crm_app' OR NEW.responsible_seller_id IS NOT DISTINCT FROM OLD.responsible_seller_id THEN
        RETURN NEW;
    END IF;

    SELECT role INTO actor_role FROM public.profiles
    WHERE id = actor_id AND organization_id = OLD.organization_id AND status = 'active';
    IF actor_role IS DISTINCT FROM 'admin'
        AND NOT (actor_role IS NOT DISTINCT FROM 'vendedor' AND OLD.responsible_seller_id IS NOT DISTINCT FROM actor_id) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'CRM_FORBIDDEN';
    END IF;
    -- A profile cannot be archived or change role while becoming responsible.
    PERFORM pg_advisory_xact_lock(hashtextextended(
        'account-seller:' || OLD.organization_id::text || ':' || NEW.responsible_seller_id::text, 0
    ));
    IF NEW.relationship_type <> 'Cliente' OR NOT EXISTS (
        SELECT 1 FROM public.profiles seller WHERE seller.id = NEW.responsible_seller_id
          AND seller.organization_id = OLD.organization_id AND seller.role = 'vendedor' AND seller.status = 'active'
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'CRM_VALIDATION';
    END IF;

    NEW.revision := OLD.revision + 1;
    NEW.updated_at := now();

    RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.validate_account_seller_change() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER accounts_transfer_seller BEFORE UPDATE OF responsible_seller_id ON public.accounts
    FOR EACH ROW EXECUTE FUNCTION public.validate_account_seller_change();
--> statement-breakpoint
-- AD-5 / NFR-20: the only door to a seller transfer. SECURITY DEFINER, owned by crm_migrator, fixed search_path.
-- It checks the session actor itself (Admin, or the Account's current responsible seller), changes only the
-- responsible seller and the open Opportunities the previous seller owned, and returns their ids for the audit.
CREATE FUNCTION public.transfer_account_seller(p_account uuid, p_new_seller uuid)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid := NULLIF(current_setting('app.user_id', true), '')::uuid;
    v_org uuid := NULLIF(current_setting('app.organization_id', true), '')::uuid;
    v_role text;
    v_old uuid;
    v_type text;
    v_moved uuid[] := '{}';
BEGIN
    IF v_user IS NULL OR v_org IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'permission denied for function transfer_account_seller';
    END IF;
    SELECT actor.role INTO v_role FROM public.profiles AS actor
    WHERE actor.id = v_user AND actor.organization_id = v_org AND actor.status = 'active';
    SELECT account.responsible_seller_id, account.relationship_type INTO v_old, v_type
    FROM public.accounts AS account WHERE account.id = p_account AND account.organization_id = v_org FOR UPDATE;
    IF NOT FOUND OR v_role IS NULL OR NOT (v_role = 'admin' OR (v_role = 'vendedor' AND v_old IS NOT DISTINCT FROM v_user)) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'permission denied for function transfer_account_seller';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('account-seller:' || v_org::text || ':' || p_new_seller::text, 0));
    IF v_type <> 'Cliente' OR NOT EXISTS (
        SELECT 1 FROM public.profiles AS seller WHERE seller.id = p_new_seller
          AND seller.organization_id = v_org AND seller.role = 'vendedor' AND seller.status = 'active'
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'CRM_VALIDATION';
    END IF;
    IF v_old IS NOT DISTINCT FROM p_new_seller THEN
        RETURN v_moved;
    END IF;

    UPDATE public.accounts SET responsible_seller_id = p_new_seller, revision = revision + 1, updated_at = now()
    WHERE id = p_account AND organization_id = v_org;
    IF v_old IS NOT NULL THEN
        WITH moved AS (
            UPDATE public.deals SET owner_id = p_new_seller, revision = revision + 1, updated_at = now()
            WHERE organization_id = v_org AND account_id = p_account AND owner_id = v_old
              AND stage IN ('qualification', 'proposal', 'negotiation')
            RETURNING id
        )
        SELECT COALESCE(array_agg(id), '{}') INTO v_moved FROM moved;
    END IF;
    RETURN v_moved;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_account_seller(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.transfer_account_seller(uuid, uuid) TO crm_app;
