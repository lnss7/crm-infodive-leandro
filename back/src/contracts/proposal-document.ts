import { z } from 'zod';
import { itemRecurrenceSchema } from './opportunity-item';
import { organizationSettingsInputSchema } from './organization';

export const PROPOSAL_EXPORT_FORMATS = ['pdf', 'docx', 'pptx'] as const;
export type ProposalExportFormat = typeof PROPOSAL_EXPORT_FORMATS[number];
export const PROPOSAL_STATUSES = ['draft', 'sent', 'viewed', 'signed', 'rejected'] as const;
/** FR-16: the sections the editor offers, in the order the user chooses. */
export const PROPOSAL_SECTION_IDS = ['cover', 'confidentiality', 'overview', 'hardware', 'software', 'custom_notes', 'investment', 'differentials'] as const;

const text = (max: number) => z.string().max(max);
const clientLogo = z.string().max(700_000).regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/);

export const proposalContentSchema = z.strictObject({
    activeSections: z.array(z.enum(PROPOSAL_SECTION_IDS)).min(1).max(PROPOSAL_SECTION_IDS.length)
        .refine(sections => new Set(sections).size === sections.length),
    editableTexts: z.strictObject({
        proposalTitle: z.string().trim().min(1).max(200),
        confidentialityText: text(10_000),
        differentials: z.array(z.strictObject({ title: text(200), description: text(1_000), icon: text(16) })).max(12),
        priceStudyValidity: text(60),
        generalNotes: text(10_000),
        customNotesTitle: text(200),
        customNotesContent: text(20_000),
    }),
    config: z.strictObject({
        template: z.enum(['executivo', 'tecnico', 'detalhado', 'rapido']),
        showBillingInfo: z.boolean(),
        isPriceStudy: z.boolean(),
        allowSignature: z.boolean(),
        includeAISummary: z.boolean(),
        clientLogo: clientLogo.optional(),
        billingOverrides: z.record(z.uuid(), z.strictObject({ selectedCnpj: text(40), selectedBranchName: text(200), paymentTerms: text(500) })),
    }),
    aiSummary: text(10_000).optional(),
    objectives: z.array(z.strictObject({ number: text(10), title: text(200), description: text(1_000), icon: text(16).optional() })).max(12).optional(),
    simplifiedProductNames: z.record(z.string().max(200), text(200)).optional(),
    softwareHighlights: z.array(z.strictObject({ title: text(200), value: text(1_000) })).max(24).optional(),
    benefitTiles: z.array(z.strictObject({ value: text(100), label: text(200) })).max(24).optional(),
});

/** Snapshot of an Opportunity Item as the client may see it: no cost and no margin. */
export const proposalItemSchema = z.strictObject({
    id: z.uuid(),
    parent_id: z.uuid().nullable(),
    distributor_id: z.uuid().nullable(),
    product_id: z.uuid().nullable(),
    name: z.string(),
    sku: z.string().nullable(),
    category: z.string().nullable(),
    subcategory: z.string().nullable(),
    manufacturer: z.string().nullable(),
    description: z.string(),
    show_sku_on_proposal: z.boolean(),
    quantity: z.number().int().positive(),
    pricing_model: itemRecurrenceSchema,
    is_optional: z.boolean(),
    is_bid: z.boolean(),
    is_usd: z.boolean(),
    present_in_usd: z.boolean(),
    exchange_rate: z.string().nullable(),
    unit_price_cents: z.number().int().nonnegative(),
});

export const proposalDistributorSchema = z.strictObject({
    id: z.uuid(),
    name: z.string(),
    cnpj: z.string().nullable(),
    payment_terms: z.string().nullable(),
    account_branches: z.array(z.strictObject({ id: z.uuid(), name: z.string(), cnpj: z.string().nullable() })),
});

/** The Organization identity frozen into each version (Story 4.5 contract). */
export const proposalBrandSchema = organizationSettingsInputSchema.omit({ revision: true });

export const PROPOSAL_EXCHANGE_RATE_NOTICE =
    'Os valores em BRL são estimados pelo câmbio informado na oportunidade. O fornecedor fará a conversão final no faturamento.';

/** Everything a rendering of one Proposal version needs. Exports and the public link read this. */
export const proposalDocumentSchema = z.strictObject({
    number: z.string(),
    version: z.number().int().positive(),
    title: z.string(),
    deal_title: z.string(),
    customer_name: z.string(),
    content: proposalContentSchema,
    items: z.array(proposalItemSchema),
    distributors: z.array(proposalDistributorSchema),
    brand: proposalBrandSchema,
    total_cents: z.number().int().nonnegative(),
    currency: z.enum(['BRL', 'USD']),
    exchange_rate_notice: z.string().optional(),
    created_at: z.iso.datetime({ offset: true }),
});

const revision = z.number().int().positive();
export const saveProposalSchema = z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('create'), deal_id: z.uuid(), content: proposalContentSchema }),
    z.strictObject({ mode: z.literal('new_version'), proposal_id: z.uuid(), revision, content: proposalContentSchema }),
]);
export const changeProposalStatusSchema = z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('sent'), revision }),
    z.strictObject({ status: z.literal('rejected'), revision }),
    /** Manual acceptance by the owner or an Admin. The Evidência de fechamento is always a file (13.1). */
    z.strictObject({ status: z.literal('signed'), revision }),
]);

export const listProposalsArgsSchema = z.tuple([z.uuid()]);
export const getProposalArgsSchema = z.union([z.tuple([z.uuid()]), z.tuple([z.uuid(), z.number().int().positive()])]);
export const proposalEditorArgsSchema = z.tuple([z.strictObject({
    deal_id: z.uuid(), proposal_id: z.uuid().optional(), version: z.number().int().positive().optional(),
})]);
export const saveProposalArgsSchema = z.tuple([saveProposalSchema]);
export const changeProposalStatusArgsSchema = z.tuple([z.uuid(), changeProposalStatusSchema]);
export const deleteProposalArgsSchema = z.tuple([z.uuid(), revision]);

export type ProposalState = typeof PROPOSAL_STATUSES[number];
export type ProposalContent = z.infer<typeof proposalContentSchema>;
export type ProposalItem = z.infer<typeof proposalItemSchema>;
export type ProposalDistributor = z.infer<typeof proposalDistributorSchema>;
export type ProposalBrand = z.infer<typeof proposalBrandSchema>;
export type ProposalDocument = z.infer<typeof proposalDocumentSchema>;
export type SaveProposalInput = z.infer<typeof saveProposalSchema>;
export type ChangeProposalStatusInput = z.infer<typeof changeProposalStatusSchema>;

export interface ProposalSummary {
    id: string;
    deal_id: string;
    number: string;
    status: ProposalState;
    allow_signature: boolean;
    /** 'manual' marks an acceptance recorded by a User, without a client signature. */
    signed_source: 'manual' | 'public_link' | null;
    current_version: number;
    revision: number;
    title: string;
    customer_name: string;
    total_cents: number;
    currency: 'BRL' | 'USD';
    sent_at: string | null;
    signed_at: string | null;
    created_at: string;
    updated_at: string;
}

export interface ProposalVersionSummary {
    version: number;
    title: string;
    total_cents: number;
    currency: 'BRL' | 'USD';
    created_at: string;
}

/** Who signed by the public link. Shown only to Users who can read the Proposal. */
export interface ProposalSigner {
    name: string;
    email: string;
    company: string | null;
    title: string | null;
    signed_at: string;
}

export interface ProposalDetail extends ProposalSummary {
    /** Set when the client signed by the public link. */
    signer: ProposalSigner | null;
    document: ProposalDocument;
    versions: ProposalVersionSummary[];
}

export interface ProposalEditorData {
    deal: { id: string; title: string; company: string; currency: 'BRL' | 'USD'; owner_name: string };
    exchange_rate_notice?: string;
    items: ProposalItem[];
    distributors: ProposalDistributor[];
    brand: ProposalBrand;
    /** Short-lived download URL of the Organization logo, when one is configured. */
    logo_url: string | null;
    /** The Proposal being edited; null when the editor will create a new one. */
    proposal: ProposalSummary | null;
    /** Content to start from: the chosen version, or the latest Proposal of the Opportunity. */
    content: ProposalContent | null;
}
