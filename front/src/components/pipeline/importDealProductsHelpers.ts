import {
    LEGACY_XLS_UNSUPPORTED_ERROR,
    parseExcel,
    parseCSV,
    detectColumns,
    applyMapping,
    findHeaderRow,
    type ColumnMapping,
} from '@/utils/excelParser';
import { parseXML } from '@/utils/xmlParser';
import type { Product } from '@crm/back/contracts/product';
import { normalizePricingModel, type PricingModel } from './product-row/pricingModel';

export interface ProductItem {
    id: string;
    sku?: string;
    name: string;
    description?: string;
    quantity: number;
    unit_price: number;
    cost: number;
    margin: number;
    is_bid?: boolean;
    external_id?: string;
    is_usd?: boolean;
    usd_cost?: number;
    exchange_rate?: number;
    category?: string;
    subcategory?: string;
    pricing_model?: PricingModel;
}

export type SpreadsheetCell = string | number | boolean | null | undefined;
export type SpreadsheetRow = SpreadsheetCell[];

export interface ParsedImportFileResult {
    headers: string[];
    rows: SpreadsheetRow[];
    mapping: ColumnMapping;
}

interface ProductDetailEntry {
    sku?: string;
    description: string;
    quantity: number;
    unit_price: number;
}

export function safeParseFloat(value: unknown): number {
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
        const clean = value.trim();
        if (!clean) return 0;
        if (clean.includes(',') && !clean.endsWith('.')) {
            const normalized = clean.replace(/\./g, '').replace(',', '.');
            return parseFloat(normalized) || 0;
        }
        return parseFloat(clean) || 0;
    }
    return 0;
}

export async function parseImportFile(
    selectedFile: File,
    onStartAsyncExtraction: () => void,
): Promise<ParsedImportFileResult> {
    const isImage = selectedFile.type.startsWith('image/');
    const isPdf = selectedFile.type === 'application/pdf' || selectedFile.name.toLowerCase().endsWith('.pdf');

    if (isImage || isPdf) {
        throw new Error('Importação de imagens e PDFs foi desativada. Utilize arquivos .xlsx, .csv ou .xml.');
    }

    if (selectedFile.name.toLowerCase().endsWith('.xml')) {
        onStartAsyncExtraction();
        const products = await parseXML(selectedFile);

        return {
            headers: ['sku', 'name', 'quantity', 'unit_price', 'total', 'ncm', 'cfop'],
            rows: products.map((p) => [
                p.sku || '', p.name || '', p.quantity || 0, p.cost || 0, p.total || 0, p.ncm || '', p.cfop || '',
            ]),
            mapping: { sku: 'sku', name: 'name', quantity: 'quantity', cost: 'unit_price' },
        };
    }

    let parsedRows: SpreadsheetRow[] = [];
    if (/\.csv$/i.test(selectedFile.name)) {
        parsedRows = await parseCSV(selectedFile);
    } else if (/\.xlsx$/i.test(selectedFile.name)) {
        parsedRows = await parseExcel(selectedFile);
    } else if (/\.xls$/i.test(selectedFile.name)) {
        throw new Error(LEGACY_XLS_UNSUPPORTED_ERROR);
    } else {
        throw new Error('Formato não suportado. Use arquivos .xlsx, .csv ou .xml.');
    }

    if (parsedRows.length === 0) {
        throw new Error('Arquivo vazio ou formato inválido');
    }

    const { headerRow, index } = findHeaderRow(parsedRows);
    const fileHeaders = headerRow.map((h) => String(h));
    const dataRows = parsedRows.slice(index + 1);
    const detectedMapping = detectColumns(fileHeaders);

    return { headers: fileHeaders, rows: dataRows, mapping: detectedMapping };
}

export function buildImportPreviewAndPayload(params: {
    rows: SpreadsheetRow[];
    mapping: ColumnMapping;
    headers: string[];
    importPrices: boolean;
    importAsSingleUnit: boolean;
    isBundle: boolean;
    targetProduct?: ProductItem;
    selectedBundleProduct: Product | null;
}): { previewProducts: ProductItem[]; importPayload: ProductItem[] } {
    const {
        rows, mapping, headers, importPrices, importAsSingleUnit,
        isBundle, targetProduct, selectedBundleProduct,
    } = params;

    const parsedProducts = applyMapping(rows, mapping, headers);
    if (parsedProducts.length === 0) {
        throw new Error('Nenhum produto válido encontrado. Verifique o mapeamento das colunas.');
    }

    const now = Date.now();
    const fullList: ProductItem[] = parsedProducts.map((p, index) => {
        let effectiveCost = importPrices ? p.cost : 0;
        let effectiveQuantity = p.quantity;

        if (importAsSingleUnit && !targetProduct && !isBundle) {
            effectiveCost = effectiveCost * effectiveQuantity;
            effectiveQuantity = 1;
        }

        return {
            id: `imp-${now}-${index}`,
            sku: p.sku || 'IMP-SKU',
            name: p.name,
            cost: effectiveCost,
            margin: 20,
            unit_price: effectiveCost / 0.8,
            quantity: effectiveQuantity,
            category: p.category || '',
            subcategory: p.subcategory || '',
            is_bid: false,
            pricing_model: 'one_time',
        };
    });

    if (targetProduct) {
        const totalCost = parsedProducts.reduce((sum, p) => sum + (importPrices ? p.cost : 0) * p.quantity, 0);
        const newDetails: ProductDetailEntry[] = parsedProducts.map((p) => ({
            sku: p.sku || '',
            description: p.name,
            quantity: p.quantity,
            unit_price: importPrices ? p.cost || 0 : 0,
        }));

        let existingDetails: ProductDetailEntry[] = [];
        if (targetProduct.description) {
            try {
                const parsed = JSON.parse(targetProduct.description);
                existingDetails = Array.isArray(parsed) ? (parsed as ProductDetailEntry[]) : [];
            } catch {
                existingDetails = [{
                    description: targetProduct.description,
                    quantity: 1,
                    unit_price: targetProduct.cost / targetProduct.quantity,
                }];
            }
        }
        const existingCost = safeParseFloat(targetProduct.cost);
        const finalDetails = [...existingDetails, ...newDetails];
        const finalCost = existingCost + totalCost;

        const isBidMode = Boolean(targetProduct.is_bid);
        let updatedProduct: ProductItem;

        if (isBidMode) {
            const newTotalPrice = safeParseFloat(targetProduct.unit_price) + totalCost;
            updatedProduct = {
                ...targetProduct,
                cost: newTotalPrice,
                margin: 0,
                unit_price: newTotalPrice,
                description: JSON.stringify(finalDetails),
                pricing_model: normalizePricingModel(targetProduct.pricing_model),
            };
        } else {
            const marginToUse = typeof targetProduct.margin === 'number' ? targetProduct.margin : 20;
            const divisor = 1 - marginToUse / 100;
            updatedProduct = {
                ...targetProduct,
                cost: finalCost,
                margin: marginToUse,
                unit_price: divisor > 0 ? finalCost / divisor : finalCost,
                description: JSON.stringify(finalDetails),
                pricing_model: normalizePricingModel(targetProduct.pricing_model),
            };
        }

        return { previewProducts: fullList, importPayload: [updatedProduct] };
    }

    if (isBundle) {
        if (!selectedBundleProduct) {
            throw new Error('Por favor, selecione um produto do catálogo.');
        }

        const totalCost = parsedProducts.reduce((sum, p) => sum + (importPrices ? p.cost : 0) * p.quantity, 0);
        const details: ProductDetailEntry[] = parsedProducts.map((p) => ({
            sku: p.sku || '',
            description: p.name,
            quantity: p.quantity,
            unit_price: importPrices ? p.cost || 0 : 0,
        }));

        const bundleMargin = typeof selectedBundleProduct.margin === 'number' ? selectedBundleProduct.margin : 20;
        const bundleDivisor = 1 - bundleMargin / 100;

        const bundleItem: ProductItem = {
            id: `imp-bundle-${now}`,
            sku: selectedBundleProduct.sku || 'BUNDLE',
            name: selectedBundleProduct.name,
            cost: totalCost,
            margin: bundleMargin,
            unit_price: bundleDivisor > 0 ? totalCost / bundleDivisor : totalCost,
            quantity: 1,
            description: JSON.stringify(details),
            is_bid: false,
            category: selectedBundleProduct.category || '',
            subcategory: selectedBundleProduct.subcategory || '',
            external_id: selectedBundleProduct.id,
            pricing_model: 'one_time',
        };

        return { previewProducts: fullList, importPayload: [bundleItem] };
    }

    return { previewProducts: fullList, importPayload: fullList };
}
