import React from 'react';
import { Document, Page, Text } from '@react-pdf/renderer';
import type { SectionId, EditableTexts, EditorConfig, ObjectiveItem } from '../contracts/proposal-editor';
import type { DealProduct } from '../contracts/deal';
import { PdfCoverPage } from './PdfCoverPage';
import { PdfConfidentialityPage } from './PdfConfidentialityPage';
import { PdfOverviewPage } from './PdfOverviewPage';
import { PdfHardwarePage } from './PdfHardwarePage';
import { PdfSoftwarePage } from './PdfSoftwarePage';
import { PdfInvestmentPage } from './PdfInvestmentPage';
import { PdfDifferentialsPage } from './PdfDifferentialsPage';
import { PdfCustomNotesPage } from './PdfCustomNotesPage';
import { sortProductsHierarchically } from '../contracts/productSorting';
import type { PdfBrand } from './pdfBrand';
import { proposalDate } from '../exports/proposal-rules';
import { getPdfColors, getPdfStyles, type PdfDistributor } from './pdfStyles';

export interface ProposalPdfDocumentProps {
    // Deal data
    dealTitle: string;
    companyName: string;
    products: Array<DealProduct | Record<string, unknown>>;
    proposalNumber?: string;
    exchangeRateNotice?: string;

    // Editor state
    activeSections: SectionId[];
    editableTexts: EditableTexts;
    config: EditorConfig;
    aiSummary?: string;
    objectives?: ObjectiveItem[];
    simplifiedProductNames?: Record<string, string>;

    // AI content
    softwareHighlights?: Array<{ title: string; value: string }>;
    benefitTiles?: Array<{ value: string; label: string }>;

    // Billing
    distributors?: PdfDistributor[];

    // Organization identity
    brand: PdfBrand;

    // Theme
    themePrimary?: string;
    themeAccent?: string;
}

export function ProposalPdfDocument({
    dealTitle,
    companyName,
    products,
    proposalNumber,
    exchangeRateNotice,
    activeSections,
    editableTexts,
    config,
    aiSummary,
    softwareHighlights,
    benefitTiles,
    distributors,
    brand,
    themePrimary,
    themeAccent,
    objectives,
    simplifiedProductNames,
}: ProposalPdfDocumentProps) {
    const today = proposalDate();

    const pdfColors = getPdfColors(themePrimary, themeAccent);
    const pdfStyles = getPdfStyles(pdfColors);

    const sortedProducts = sortProductsHierarchically(products as DealProduct[]);

    const sectionComponents: Record<SectionId, React.ReactNode> = {
        cover: (
            <PdfCoverPage
                brand={brand}
                dealTitle={dealTitle}
                companyName={companyName}
                date={today}
                proposalTitle={editableTexts.proposalTitle}
                proposalNumber={proposalNumber}
                clientLogo={config.clientLogo}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        confidentiality: (
            <PdfConfidentialityPage
                brand={brand}
                confidentialityText={editableTexts.confidentialityText}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        overview: (
            <PdfOverviewPage
                brand={brand}
                dealTitle={dealTitle}
                aiSummary={config.includeAISummary ? aiSummary : undefined}
                objectives={objectives}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        hardware: (
            <PdfHardwarePage
                brand={brand}
                products={sortedProducts}
                simplifiedProductNames={simplifiedProductNames}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        software: (
            <PdfSoftwarePage
                brand={brand}
                products={sortedProducts}
                simplifiedProductNames={simplifiedProductNames}
                softwareHighlights={softwareHighlights}
                benefitTiles={benefitTiles}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        investment: (
            <PdfInvestmentPage
                brand={brand}
                products={sortedProducts}
                simplifiedProductNames={simplifiedProductNames}
                showBillingInfo={config.showBillingInfo}
                isPriceStudy={config.isPriceStudy}
                exchangeRateNotice={exchangeRateNotice}
                priceStudyValidity={editableTexts.priceStudyValidity}
                distributors={distributors}
                billingOverrides={config.billingOverrides || {}}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        differentials: (
            <PdfDifferentialsPage
                brand={brand}
                differentials={editableTexts.differentials}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        custom_notes: (
            <PdfCustomNotesPage
                title={editableTexts.customNotesTitle}
                content={editableTexts.customNotesContent}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
    };

    return (
        <Document>
            {activeSections.map(sectionId => (
                <React.Fragment key={sectionId}>
                    {sectionComponents[sectionId]}
                </React.Fragment>
            ))}
            {exchangeRateNotice && !activeSections.includes('investment') && (
                <Page size="A4" style={pdfStyles.page}>
                    <Text style={pdfStyles.sectionTitle}>Condições de câmbio</Text>
                    <Text>{exchangeRateNotice}</Text>
                </Page>
            )}
        </Document>
    );
}
