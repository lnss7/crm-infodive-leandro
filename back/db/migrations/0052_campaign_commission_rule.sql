ALTER TABLE "campaigns" ADD COLUMN "rule_type" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "product_id" uuid;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "extra_rate_bps" integer;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "bonus" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_organization_id_product_id_products_organization_id_id_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "public"."products"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campaigns_org_product_idx" ON "campaigns" USING btree ("organization_id","product_id");--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_rule_check" CHECK (("campaigns"."rule_type" = 'none' AND "campaigns"."product_id" IS NULL
        AND "campaigns"."extra_rate_bps" IS NULL AND "campaigns"."bonus" IS NULL)
        OR ("campaigns"."rule_type" = 'extra_percent' AND "campaigns"."product_id" IS NOT NULL
        AND "campaigns"."extra_rate_bps" IS NOT NULL AND "campaigns"."extra_rate_bps" BETWEEN 1 AND 10000 AND "campaigns"."bonus" IS NULL)
        OR ("campaigns"."rule_type" = 'goal_bonus' AND "campaigns"."product_id" IS NULL AND "campaigns"."extra_rate_bps" IS NULL
        AND "campaigns"."bonus" IS NOT NULL AND "campaigns"."bonus" > 0));--> statement-breakpoint
GRANT INSERT (rule_type, product_id, extra_rate_bps, bonus),
    UPDATE (rule_type, product_id, extra_rate_bps, bonus) ON TABLE public.campaigns TO crm_app;--> statement-breakpoint
ALTER TABLE "commission_payments" ADD COLUMN "campaign_bonus_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
GRANT INSERT (campaign_bonus_ids) ON TABLE public.commission_payments TO crm_app;
