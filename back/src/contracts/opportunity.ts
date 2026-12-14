import { z } from 'zod';
import type { OrderBillingEntity, OrderStatus } from './order';
import { authorizeFileUploadInputSchema } from './stored-file';

export const opportunityStageSchema = z.enum(['qualification', 'proposal', 'negotiation', 'won', 'lost']);
export const openOpportunityStageSchema = z.enum(['qualification', 'proposal', 'negotiation']);
export type OpportunityStage = z.infer<typeof opportunityStageSchema>;
export type OpenOpportunityStage = z.infer<typeof openOpportunityStageSchema>;
/** Reasons offered when an opportunity is lost; the Dashboard groups losses by them. */
export const OPPORTUNITY_LOSS_REASONS = [
    { id: 'price', label: 'Preço / Orçamento' },
    { id: 'competitor', label: 'Concorrência' },
    { id: 'feature', label: 'Feature / Requisito Técnico' },
    { id: 'timing', label: 'Timing / Projeto Adiado' },
    { id: 'ghosted', label: 'Sem Resposta (Ghosting)' },
    { id: 'other', label: 'Outro Motivo' },
] as const;
export const opportunityLossReasonSchema = z.enum(OPPORTUNITY_LOSS_REASONS.map((reason) => reason.id));
export type OpportunityLossReason = z.infer<typeof opportunityLossReasonSchema>;
export const OPPORTUNITY_LOSS_NOTES_LIMIT = 2000;
export const opportunityPeriodSchema = z.strictObject({
    quarters: z.array(z.string().regex(/^\d{4}-Q[1-4]$/)).max(40).default([]),
    search: z.string().trim().max(200).default(''),
});
const fields = {
    title: z.string().trim().min(1).max(200),
    company: z.string().trim().max(200).optional(),
    account_id: z.uuid().nullable().optional(),
    description: z.string().trim().max(5000),
    estimated_value: z.string().regex(/^\d{1,12}(?:[.,]\d{1,2})?$/),
    currency: z.enum(['BRL', 'USD']),
    expected_close_date: z.iso.date().nullable().optional(),
    stage: openOpportunityStageSchema,
};
export const createOpportunitySchema = z.strictObject({ ...fields,
    description: fields.description.default(''), estimated_value: fields.estimated_value.default('0'),
    currency: fields.currency.default('BRL'), stage: fields.stage.default('qualification'),
});
export const updateOpportunitySchema = z.strictObject({ ...z.object(fields).partial().shape,
    revision: z.number().int().positive(),
}).refine((input) => Object.keys(input).length > 1, 'Informe um campo para alterar.');
export const moveOpportunitySchema = z.strictObject({ stage: openOpportunityStageSchema, revision: z.number().int().positive() });
export const loseOpportunitySchema = z.strictObject({
    reason: opportunityLossReasonSchema,
    notes: z.string().trim().max(OPPORTUNITY_LOSS_NOTES_LIMIT).default(''),
    revision: z.number().int().positive(),
});
export type LoseOpportunityInput = z.input<typeof loseOpportunitySchema>;
export type CreateOpportunityInput = z.infer<typeof createOpportunitySchema>;
export type UpdateOpportunityInput = z.infer<typeof updateOpportunitySchema>;
export const listOpportunitiesArgsSchema = z.tuple([opportunityPeriodSchema]);
export const opportunityStagesArgsSchema = z.tuple([]);
export const createOpportunityArgsSchema = z.tuple([createOpportunitySchema]);
/** FR-44 (13.10): only a won or lost Opportunity can be cloned; the server checks the stage. */
export const cloneOpportunityArgsSchema = z.tuple([z.uuid()]);
export const updateOpportunityArgsSchema = z.tuple([z.uuid(), updateOpportunitySchema]);
export const deleteOpportunityArgsSchema = z.tuple([z.uuid(), z.number().int().positive()]);

/** The reason is checked by the service, which answers a missing one with its own message. */
/** FR-43 (D2): cancels a won sale. The reason is required; the rule that refuses it lives in domain/sale-cancellation. */
export const cancelOpportunitySchema = z.strictObject({
    revision: z.number().int().positive(),
    reason: z.string().max(500),
});
export const cancelOpportunityArgsSchema = z.tuple([z.uuid(), cancelOpportunitySchema]);
export type CancelOpportunityInput = z.input<typeof cancelOpportunitySchema>;
export const loseOpportunityArgsSchema = z.tuple([z.uuid(), loseOpportunitySchema.extend({ reason: z.string().max(40).optional() })]);

/** Same categories crm_close_deal_atomic accepts (20261129171349_crm_commercial_transactions.sql). */
export const CLOSING_EVIDENCE_CATEGORIES = [
    { id: 'email_confirmacao', label: 'E-mail de "De Acordo"' },
    { id: 'ordem_compra', label: 'Ordem de Compra (PO)' },
    { id: 'proposta_assinada', label: 'Proposta Assinada' },
] as const;
export const closingEvidenceCategorySchema = z.enum(CLOSING_EVIDENCE_CATEGORIES.map((category) => category.id));
export type ClosingEvidenceCategory = z.infer<typeof closingEvidenceCategorySchema>;

/** "direct": Infodive bills the customer; "indirect": the Distributor does. */
export const billingTypeSchema = z.enum(['direct', 'indirect']);
export type BillingType = z.infer<typeof billingTypeSchema>;

export const winOpportunitySchema = z.strictObject({
    revision: z.number().int().positive(),
    billing_type: billingTypeSchema,
    /** Optional so the server can answer everything that is missing at once. */
    evidence_file_id: z.uuid().optional(),
    /** Top-level optional Items the customer bought; a bought package brings its children. */
    purchased_optional_item_ids: z.array(z.uuid()).max(500).default([]),
});
export type WinOpportunityInput = z.input<typeof winOpportunitySchema>;
export const winOpportunityArgsSchema = z.tuple([z.uuid(), winOpportunitySchema]);

const evidenceFile = authorizeFileUploadInputSchema.pick({ file_name: true, content_type: true, size_bytes: true });
export const closingEvidenceUploadSchema = evidenceFile.extend({ category: closingEvidenceCategorySchema });
export type ClosingEvidenceUploadInput = z.input<typeof closingEvidenceUploadSchema>;
export const requestClosingEvidenceUploadArgsSchema = z.tuple([z.uuid(), closingEvidenceUploadSchema]);
export const confirmClosingEvidenceUploadArgsSchema = z.tuple([z.uuid(), z.uuid()]);

export interface WonOpportunity {
    opportunity: OpportunityRecord;
    orders: Array<{
        id: string;
        distributor_id: string | null;
        billing_entity: OrderBillingEntity;
        status: OrderStatus;
        total_cents: number;
        item_count: number;
    }>;
}

export interface OpportunityRecord {
    id: string;
    organization_id: string;
    owner_id: string;
    owner_name: string;
    account_id: string | null;
    title: string;
    company: string;
    description: string;
    stage: OpportunityStage;
    probability: number;
    value_cents: number;
    has_items: boolean;
    has_links?: boolean;
    currency: 'BRL' | 'USD';
    is_new_client: boolean;
    expected_close_date: string | null;
    won_at: string | null;
    lost_at: string | null;
    loss_reason: OpportunityLossReason | null;
    loss_notes: string;
    /** Set when an Admin cancels a won sale (FR-43); the record stays. */
    cancelled_at: string | null;
    cancel_reason: string | null;
    stage_changed_at: string;
    days_in_stage: number;
    is_stagnant: boolean;
    revision: number;
    created_at: string;
    updated_at: string;
}
export interface OpportunityStageDefinition { id: OpportunityStage; label: string; probability: number }
/** Amounts in different currencies are never added together. */
export interface OpportunityTotals { currency: 'BRL' | 'USD'; total_cents: number; weighted_cents: number }
/** FR-41: forecast with the rules of each owner. Always BRL, like the Item prices. */
export interface CommissionForecast {
    /** Only Opportunities with Items that are not lost. */
    by_opportunity: Record<string, number>;
    /** Open ones, weighted by stage probability. */
    projected_cents: number;
    won_cents: number;
}
export interface OpportunitySnapshot {
    commission: CommissionForecast;
    deals: Array<OpportunityRecord & { proposal_access: 'editor' | 'read' | null }>;
    stages: readonly OpportunityStageDefinition[];
    /** Records the actor can see before search and period filters. */
    total_count: number;
    open_totals: OpportunityTotals[];
    stage_counts: Record<OpportunityStage, number>;
    stage_totals: Record<OpportunityStage, OpportunityTotals[]>;
}
