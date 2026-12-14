import type { ProposalDocument } from '../contracts/proposal-document';
import { toProposalProduct } from '../contracts/proposal-view';
import type { ProposalPdfDocumentProps } from '../pdf/ProposalPdfDocument';

/** The single data contract of the three export formats, built from one saved version. */
export type ProposalExportData = ProposalPdfDocumentProps;

export function toProposalExportData(document: ProposalDocument, logoSrc: string): ProposalExportData {
    const { content, brand } = document;
    return {
        dealTitle: document.deal_title, companyName: document.customer_name, proposalNumber: document.number,
        products: document.items.map(item => toProposalProduct(item, document.distributors)),
        exchangeRateNotice: document.exchange_rate_notice,
        activeSections: content.activeSections, editableTexts: content.editableTexts, config: content.config,
        aiSummary: content.aiSummary, objectives: content.objectives,
        simplifiedProductNames: content.simplifiedProductNames,
        softwareHighlights: content.softwareHighlights, benefitTiles: content.benefitTiles,
        distributors: document.distributors,
        brand: { name: brand.name, cnpj: brand.cnpj, logoSrc },
        themePrimary: brand.primary_color ?? undefined, themeAccent: brand.secondary_color ?? undefined,
    };
}
