/** The Proposal as headings, texts and tables, for the flowing formats (DOCX and PPTX). */
import type { DealProduct } from '../contracts/deal';
import { getClassificationLabel } from '../contracts/productClassification';
import { sortProductsHierarchically } from '../contracts/productSorting';
import {
    buildProposalDisplayGroups, buildProposalDisplayItem, formatProposalDisplayCurrency, getProposalPricingLabels,
} from '../contracts/proposalDisplayValues';
import type { SectionId } from '../contracts/proposal-editor';
import type { ProposalExportData } from './proposal-export-data';
import {
    billingGroups, CONFIDENTIALITY_QUOTE, DEFAULT_CONFIDENTIALITY_TEXT, DEFAULT_NOTES_TITLE, DEFAULT_PROPOSAL_TITLE,
    DIFFERENTIALS_BANNER, HARDWARE_GROUP_TITLES, hardwareContent, licenseSpecLines, productName, proposalDate,
    showsSku, softwareContent, specLines,
} from './proposal-rules';

export type OutlineBlock =
    | { kind: 'heading'; text: string }
    | { kind: 'text'; text: string }
    | { kind: 'bullets'; items: string[] }
    | { kind: 'table'; header?: string[]; rows: string[][] };

export interface OutlineSection {
    id: SectionId;
    title: string;
    blocks: OutlineBlock[];
}

const heading = (text: string): OutlineBlock => ({ kind: 'heading', text });
const text = (value: string): OutlineBlock => ({ kind: 'text', text: value });

const validity = (product: DealProduct) =>
    product.duration && product.duration_unit ? ` (Válido por ${product.duration} ${product.duration_unit})` : '';

function coverSection(data: ProposalExportData): OutlineSection {
    return {
        id: 'cover',
        title: data.editableTexts.proposalTitle || DEFAULT_PROPOSAL_TITLE,
        blocks: [
            heading(data.brand.name),
            {
                kind: 'table', rows: [
                    ['Projeto', data.dealTitle], ['Cliente', data.companyName], ['Responsável', data.brand.name],
                    ['Data', proposalDate()], ...(data.proposalNumber ? [['Nº Proposta', data.proposalNumber]] : []),
                ],
            },
        ],
    };
}

function confidentialitySection(data: ProposalExportData): OutlineSection {
    return {
        id: 'confidentiality', title: 'Termos de Confidencialidade',
        blocks: [text(data.editableTexts.confidentialityText || DEFAULT_CONFIDENTIALITY_TEXT), text(`"${CONFIDENTIALITY_QUOTE}"`)],
    };
}

function overviewSection(data: ProposalExportData): OutlineSection {
    const blocks = [heading(data.dealTitle)];
    if (data.config.includeAISummary && data.aiSummary) blocks.push(text(data.aiSummary));
    (data.objectives ?? []).forEach((objective, index) => {
        blocks.push(heading(`${objective.number || `0${index + 1}`} ${objective.title}`), text(objective.description));
    });
    return { id: 'overview', title: 'Visão Geral do Projeto', blocks };
}

function hardwareSection(data: ProposalExportData, products: DealProduct[]): OutlineSection | null {
    const content = hardwareContent(products);
    if (!content) return null;
    const blocks: OutlineBlock[] = [];
    for (const key of ['hardware', 'support', 'services'] as const) {
        const items = content[key];
        if (items.length === 0) continue;
        blocks.push(heading(HARDWARE_GROUP_TITLES[key]));
        if (key === 'hardware' && content.highlighted.length > 0) {
            blocks.push({ kind: 'table', rows: content.highlighted.map(spec => [spec.label, spec.value]) });
        }
        const sku = showsSku(items);
        blocks.push({
            kind: 'table',
            header: ['Descrição', ...(sku ? ['SKU'] : []), 'Qtd'],
            rows: items.map(product => [
                [`${productName(product, data.simplifiedProductNames)}${validity(product)}`,
                    ...specLines(product).map(spec => `• ${spec.description}`)].join('\n'),
                ...(sku ? [product.show_sku_on_proposal !== false ? product.sku || '-' : ''] : []),
                String(product.quantity || 1),
            ]),
        });
    }
    return { id: 'hardware', title: 'Infraestrutura & Hardware', blocks };
}

function softwareSection(data: ProposalExportData, products: DealProduct[]): OutlineSection | null {
    const content = softwareContent(products, data.softwareHighlights, data.benefitTiles);
    if (!content) return null;
    const blocks: OutlineBlock[] = [heading(productName(content.main, data.simplifiedProductNames))];
    for (const highlight of content.highlights) blocks.push(heading(`${highlight.title}:`), text(highlight.value));
    if (content.mainSpecs.length > 0) {
        blocks.push(heading('Especificações Técnicas:'), {
            kind: 'bullets', items: content.mainSpecs.map(spec => spec.qty > 1 ? `${spec.qty}x ${spec.description}` : spec.description),
        });
    }
    blocks.push({ kind: 'table', rows: content.tiles.map(tile => [tile.value, tile.label]) });
    if (content.items.length > 1) {
        blocks.push(heading('Itens de Licenciamento Adicional'), {
            kind: 'table',
            header: ['Descrição', 'Qtd'],
            rows: content.items.map(product => [
                [productName(product, data.simplifiedProductNames),
                    ...licenseSpecLines(product).map(spec => `${spec.qty}x ${spec.description}`)].join('\n'),
                String(product.quantity || 1),
            ]),
        });
    }
    return { id: 'software', title: 'Software & Licenciamento', blocks };
}

function categoryLabel(product: DealProduct): string {
    const label = product.category || getClassificationLabel(product);
    return product.subcategory && !label.includes(product.subcategory) ? `${label} - ${product.subcategory}` : label;
}

function investmentSection(data: ProposalExportData, products: DealProduct[]): OutlineSection {
    const main = products.filter(product => !product.is_optional);
    const optional = products.filter(product => product.is_optional && product.is_visible_on_proposal !== false);
    const groups = buildProposalDisplayGroups(main);
    const sku = showsSku(main);
    const blocks: OutlineBlock[] = [];

    for (const group of groups) {
        blocks.push(heading(group.title), {
            kind: 'table',
            header: ['Categoria', 'Descrição', ...(sku ? ['SKU'] : []), 'Qtd', 'Unitário', 'Investimento'],
            rows: group.items.map(({ product, quantity, unitPrice, subtotal, currency }) => [
                categoryLabel(product),
                `${productName(product, data.simplifiedProductNames)}${validity(product)}`,
                ...(sku ? [product.show_sku_on_proposal !== false ? product.sku || '-' : ''] : []),
                String(quantity),
                formatProposalDisplayCurrency(unitPrice, currency),
                formatProposalDisplayCurrency(subtotal, currency),
            ]),
        });
        for (const total of group.totals) {
            blocks.push(heading(`${total.totalLabel}: ${formatProposalDisplayCurrency(total.subtotal, total.currency)}`));
        }
    }
    if (groups.length === 0) blocks.push(text('Consulte as opções alternativas abaixo.'));

    if (optional.length > 0) {
        blocks.push(heading('Opções Adicionais / Alternativas'), {
            kind: 'table',
            header: ['Descrição', 'Categoria', 'Cobrança', 'Qtd', 'Investimento'],
            rows: optional.map((product) => {
                const item = buildProposalDisplayItem(product);
                return [
                    productName(product, data.simplifiedProductNames), product.category || 'Opcional',
                    getProposalPricingLabels(product.pricing_model).title, String(item.quantity),
                    formatProposalDisplayCurrency(item.subtotal, item.currency),
                ];
            }),
        });
    }

    if (data.config.isPriceStudy) {
        blocks.push(heading(`Estudo de Preços válido até: ${data.editableTexts.priceStudyValidity}`));
    } else if (data.config.showBillingInfo) {
        blocks.push(heading('Informações de Faturamento'));
        for (const group of billingGroups({
            products: main, brand: data.brand, distributors: data.distributors ?? [],
            overrides: data.config.billingOverrides ?? {}, simplifiedProductNames: data.simplifiedProductNames ?? {},
        })) {
            blocks.push(heading(`${group.title}: ${group.name}`), text(`CNPJ: ${group.cnpj}   IE: Isento`),
                text(`Produtos neste faturamento: ${group.productNames}`));
            if (group.paymentTerms.length > 0) {
                blocks.push(heading('Condições e Prazos de Pagamento'), { kind: 'bullets', items: group.paymentTerms });
            }
        }
    }
    return { id: 'investment', title: 'Estrutura de Investimento', blocks };
}

function differentialsSection(data: ProposalExportData): OutlineSection {
    return {
        id: 'differentials', title: 'Diferenciais da Solução',
        blocks: [
            heading(`Por que escolher a ${data.brand.name} como parceira estratégica`),
            ...data.editableTexts.differentials.flatMap(item => [heading(item.title), text(item.description)]),
            text(`${DIFFERENTIALS_BANNER.highlight} ${DIFFERENTIALS_BANNER.text}`),
        ],
    };
}

function notesSection(data: ProposalExportData): OutlineSection | null {
    const { customNotesTitle, customNotesContent } = data.editableTexts;
    if (!customNotesContent?.trim()) return null;
    return {
        id: 'custom_notes', title: customNotesTitle || DEFAULT_NOTES_TITLE,
        blocks: customNotesContent.split('\n').filter(line => line.trim()).map(text),
    };
}

/** The active sections, in the order the Seller chose. A section with nothing to show is left out. */
export function buildProposalOutline(data: ProposalExportData): OutlineSection[] {
    const products = sortProductsHierarchically(data.products as DealProduct[]);
    const builders: Record<SectionId, () => OutlineSection | null> = {
        cover: () => coverSection(data),
        confidentiality: () => confidentialitySection(data),
        overview: () => overviewSection(data),
        hardware: () => hardwareSection(data, products),
        software: () => softwareSection(data, products),
        investment: () => investmentSection(data, products),
        differentials: () => differentialsSection(data),
        custom_notes: () => notesSection(data),
    };
    const sections = data.activeSections.flatMap(id => builders[id]() ?? []);
    if (data.exchangeRateNotice) {
        const investment = sections.find(({ id }) => id === 'investment');
        if (investment) investment.blocks.unshift(text(data.exchangeRateNotice));
        else sections.push({ id: 'investment', title: 'Condições de câmbio', blocks: [text(data.exchangeRateNotice)] });
    }
    return sections;
}
