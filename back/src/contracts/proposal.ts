import type { ProposalSigner } from './proposal-document';
import type { DealProduct } from './deal';
import type { ProposalBrand } from './proposal-document';
import type { EditableTexts, EditorConfig, ObjectiveItem } from './proposal-editor';

export type ProposalStatus = 'draft' | 'sent' | 'viewed' | 'signed' | 'rejected';

export interface ProposalProduct {
    id: string;
    name: string;
    description: string;
    quantity: number;
    unitPrice: number;
    total: number;
}

export interface ProposalSection {
    id: string;
    title: string;
    content: string;
    order: number;
}

export interface Proposal {
    id: string;
    deal_id: string;
    title: string;
    status: ProposalStatus;
    number: string;
    template: string;
    version: number;

    // Frontend friendly camelCase mapping
    dealId: string;
    accountId?: string;
    leadId?: string;
    customerId?: string;

    // Metadata / Content
    content: {
        aiSummary?: string;
        config?: Partial<EditorConfig> & {
            customTitle?: string;
            includeCover?: boolean;
            includeConfidentiality?: boolean;
            includeOverview?: boolean;
            includeDifferentials?: boolean;
            includeHardware?: boolean;
            includeSoftware?: boolean;
            includeInvestment?: boolean;
            [key: string]: unknown;
        };
        editableTexts?: Partial<EditableTexts>;
        objectives?: ObjectiveItem[];
        simplifiedProductNames?: Record<string, string>;
        softwareHighlights?: Array<{ title: string; value: string }>;
        benefitTiles?: Array<{ value: string; label: string }>;
        activeSections?: string[];
        products?: DealProduct[];
        generatedAt?: string;
        [key: string]: unknown;
    };

    // Financials (often denormalized or computed)
    currency?: 'BRL' | 'USD';
    exchange_rate_notice?: string;
    subtotal: number;
    discount: number;
    discountPercentage?: number;
    tax?: number;
    taxPercentage?: number;
    total: number;

    // Dates
    createdAt: string;
    updatedAt?: string;
    validUntil?: string; // Optional, might be in content or separate column
    sentAt?: string;
    viewedAt?: string;
    signedAt?: string;

    // Auth
    createdBy?: string;

    /** Optimistic lock of the saved Proposal. */
    revision?: number;
    signed_source?: 'manual' | 'public_link' | null;
    signer?: ProposalSigner | null;
    brand?: ProposalBrand;

    // Config
    includeTerms?: boolean;
    includeLogo?: boolean;
    includeSignature?: boolean;
    terms?: string;
    versions?: Array<Record<string, unknown>>;

    // Digital Signature fields
    public_token?: string;
    allow_signature?: boolean;
    signature_required?: boolean;

    // Derived or Joined fields (if any)
    customerName?: string;
    customerEmail?: string;

    // If the backend stores products/sections in JSON or separate tables, adjust here
    // For now assuming we might hydrate these from the 'content' or separate fetch
    products?: ProposalProduct[];
    products_json?: DealProduct[];
    sections?: ProposalSection[];
    company_name?: string;
}
