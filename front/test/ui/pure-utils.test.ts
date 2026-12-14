import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { DealProduct, ProductTechDetail } from '@crm/back/contracts/deal';
import { detectColumns } from '@crm/back/contracts/excel';
import { formatCurrency, formatDate, parseCurrencyValue } from '@crm/back/contracts/format';
import {
    formatProductDescription,
    getSmartProductDescription,
    renderSpecList,
} from '@crm/back/contracts/formatProductDescription';
import {
    getClassificationLabel,
    isHardware,
    isService,
    isSoftware,
    isSupport,
} from '@crm/back/contracts/productClassification';
import { sortProductsHierarchically } from '@crm/back/contracts/productSorting';
import {
    LEGACY_XLS_UNSUPPORTED_ERROR,
    applyMapping,
    findHeaderRow,
    parseCSV,
    parseExcel,
    validateMapping,
} from '@/utils/excelParser';
import {
    applyDealProductFieldUpdate,
    buildDistributorCnpjOptions,
    calculateCostFromSalesPrice,
    calculateDealOverallMarginPercent,
    calculateSalesPriceFromCost,
    computeProductFinancialMetrics,
    formatBrlCurrency,
    getOwnerFirstName,
    parseBundleSubItems,
    parseProductDetailsList,
    sumBundleSubItemsCost,
} from '@/utils/productFinancialCalculations';
import { extractNFeMetadata, isValidNFeXML, parseXML } from '@/utils/xmlParser';

const normalizeSpaces = (value: string): string => value.replace(/\u00a0/g, ' ');

function makeDealProduct(overrides: Partial<DealProduct> = {}): DealProduct {
    return {
        id: 'prod-1',
        organization_id: 'org-1',
        deal_id: 'deal-1',
        name: 'Lenovo ThinkSystem SR650',
        quantity: 1,
        unit_price: 10000,
        cost: 8000,
        margin: 20,
        ...overrides,
    };
}

describe('contracts/format', () => {
    it('formats BRL currency values, compact mode, symbol toggle, and empty/invalid fallbacks', () => {
        expect(formatCurrency(undefined)).toBe('R$ 0,00');
        expect(formatCurrency(null)).toBe('R$ 0,00');
        expect(formatCurrency('')).toBe('R$ 0,00');
        expect(formatCurrency('not-a-number')).toBe('R$ 0,00');

        expect(normalizeSpaces(formatCurrency(1234.5))).toBe('R$ 1.234,50');
        expect(normalizeSpaces(formatCurrency('9876.54'))).toBe('R$ 9.876,54');
        expect(normalizeSpaces(formatCurrency(-250.75))).toBe('-R$ 250,75');
        expect(normalizeSpaces(formatCurrency(1500, { showSymbol: false }))).toBe('1.500,00');

        const compactFormatted = normalizeSpaces(formatCurrency(1_500_000, { compact: true }));
        expect(compactFormatted).toContain('R$');
        expect(compactFormatted).toMatch(/1,5/);
    });

    it('parses formatted BRL currency strings, numbers, negatives, and invalid inputs', () => {
        expect(parseCurrencyValue(undefined)).toBe(0);
        expect(parseCurrencyValue(null)).toBe(0);
        expect(parseCurrencyValue('')).toBe(0);
        expect(parseCurrencyValue(42.5)).toBe(42.5);
        expect(parseCurrencyValue('R$ 1.234,56')).toBe(1234.56);
        expect(parseCurrencyValue('-R$ 500,25')).toBe(-500.25);
        expect(parseCurrencyValue('abc')).toBe(0);
    });

    it('formats dates in pt-BR and returns dash for empty input', () => {
        expect(formatDate(undefined)).toBe('-');
        expect(formatDate(null)).toBe('-');
        expect(formatDate('')).toBe('-');
        expect(formatDate('2026-06-15T12:00:00Z')).toBe('15/06/2026');
        expect(formatDate('2026-06-15T02:00:00Z')).toBe('14/06/2026');
        expect(formatDate('2026-12-14')).toBe('14/12/2026');
        expect(formatDate('2026-12-14T23:30:00-03:00')).toBe('14/12/2026');
    });
});

describe('contracts/formatProductDescription', () => {
    const sampleDetails: ProductTechDetail[] = [
        {
            id: 'd1',
            sku: 'PWR-1',
            description: 'Power Supply 1100W Cabo AC',
            quantity: 4,
            unit_price: 500,
            is_visible_on_proposal: true,
        },
        {
            id: 'd2',
            sku: 'ENC-1',
            description: 'FlashSystem 5200 Control Enclosure',
            quantity: 2,
            unit_price: 25000,
            is_visible_on_proposal: true,
        },
        {
            id: 'd3',
            sku: 'SSD-1',
            description: '3.84TB NVMe FlashCore Module',
            quantity: 8,
            unit_price: 4000,
            is_visible_on_proposal: true,
        },
        {
            id: 'd4',
            sku: 'BOOT-1',
            description: '480GB M.2 Boot Drive',
            quantity: 4,
            unit_price: 800,
            is_visible_on_proposal: true,
        },
        {
            id: 'd5',
            sku: 'FC-1',
            description: '32Gb Fibre Channel Adapter',
            quantity: 4,
            unit_price: 2200,
            is_visible_on_proposal: true,
        },
        {
            id: 'd6',
            sku: 'CPU-1',
            description: 'Intel Xeon Processor 24C',
            quantity: 4,
            unit_price: 6000,
            is_visible_on_proposal: true,
        },
        {
            id: 'd7',
            sku: 'RAIL-1',
            description: 'Toolless Slide Rail Kit',
            quantity: 2,
            unit_price: 300,
            is_visible_on_proposal: true,
        },
        {
            id: 'd8',
            sku: 'HIDDEN-1',
            description: 'Internal Packaging Material',
            quantity: 2,
            unit_price: 0,
            is_visible_on_proposal: false,
        },
    ];

    it('detects structured JSON arrays and filters to proposal-visible entries', () => {
        expect(formatProductDescription(null)).toEqual({ isStructured: false, text: '' });
        expect(formatProductDescription(undefined)).toEqual({ isStructured: false, text: '' });
        expect(formatProductDescription('Plain description text')).toEqual({
            isStructured: false,
            text: 'Plain description text',
        });
        expect(formatProductDescription('{invalid json')).toEqual({
            isStructured: false,
            text: '{invalid json',
        });
        expect(formatProductDescription(JSON.stringify({ sku: 'X' }))).toEqual({
            isStructured: false,
            text: JSON.stringify({ sku: 'X' }),
        });

        const legacyJson = JSON.stringify([
            ...sampleDetails,
            {
                id: 'd9',
                sku: 'STR-BOOL',
                description: 'Extra Memory 64GB',
                quantity: 2,
                unit_price: 900,
                is_visible_on_proposal: 'true',
            },
        ]);

        const structured = formatProductDescription(legacyJson);
        expect(structured.isStructured).toBe(true);
        expect(structured.items).toHaveLength(8);
        expect(structured.items?.some((item) => item.sku === 'HIDDEN-1')).toBe(false);
        expect(structured.items?.some((item) => item.sku === 'STR-BOOL')).toBe(true);
    });

    it('normalizes quantities per server and sorts specs by hardware priority then alphabetically', () => {
        const specs = getSmartProductDescription(sampleDetails, 2);

        expect(specs.map((item) => item.sku)).toEqual([
            'ENC-1',
            'SSD-1',
            'BOOT-1',
            'FC-1',
            'CPU-1',
            'RAIL-1',
            'PWR-1',
        ]);
        expect(specs.map((item) => item.qty)).toEqual([1, 4, 2, 2, 2, 1, 2]);
    });

    it('renders bullet list omitting unit suffix when quantity is 1', () => {
        const rendered = renderSpecList([
            {
                id: 'a',
                description: 'Server Chassis 2U',
                quantity: 1,
                unit_price: 1000,
                is_visible_on_proposal: true,
            },
            {
                id: 'b',
                description: '7.68TB NVMe SSD',
                quantity: 4,
                unit_price: 2000,
                is_visible_on_proposal: true,
            },
        ]);

        expect(rendered).toBe('• Server Chassis 2U\n• 7.68TB NVMe SSD (4 un.)');
    });
});

describe('contracts/productClassification', () => {
    it('classifies software, services, support, and hardware with precedence rules', () => {
        const swLicense = makeDealProduct({ category: 'Software', name: 'Veeam Backup' });
        const swSpectrum = makeDealProduct({ category: 'Geral', name: 'IBM Spectrum Control' });
        const controlEnclosure = makeDealProduct({
            category: 'Storage',
            name: 'FlashSystem Control Enclosure',
        });
        const serviceInstall = makeDealProduct({
            category: 'Serviços',
            name: 'Serviço Instalação Storage',
        });
        const serverHardware = makeDealProduct({
            category: 'Servidores',
            name: 'Servidor Rack 2U',
        });
        const supportWarranty = makeDealProduct({
            category: 'Suporte',
            name: 'Garantia 24x7 Server Care',
        });
        const storageSoftware = makeDealProduct({
            category: 'Storage',
            subcategory: 'Software',
            name: 'Storage Virtualize License',
        });

        expect(isSoftware(swLicense)).toBe(true);
        expect(isSoftware(swSpectrum)).toBe(true);
        expect(isSoftware(controlEnclosure)).toBe(false);

        expect(isService(serviceInstall)).toBe(true);
        expect(isService(serverHardware)).toBe(false);

        expect(isSupport(supportWarranty)).toBe(true);
        expect(isSupport(serverHardware)).toBe(false);

        expect(isHardware(serviceInstall)).toBe(false);
        expect(isHardware(supportWarranty)).toBe(false);
        expect(isHardware(serverHardware)).toBe(true);
        expect(isHardware(controlEnclosure)).toBe(true);
        expect(isHardware(storageSoftware)).toBe(true);
        expect(isHardware(swLicense)).toBe(false);

        expect(getClassificationLabel(swLicense)).toBe('Software & Licenças');
        expect(getClassificationLabel(serviceInstall)).toBe('Serviços');
        expect(getClassificationLabel(supportWarranty)).toBe('Suporte & Garantia');
        expect(getClassificationLabel(serverHardware)).toBe('Hardware & Infraestrutura');
    });
});

describe('contracts/productSorting', () => {
    it('sorts roots and nested descendants by display_order and appends orphans', () => {
        const products: DealProduct[] = [
            makeDealProduct({ id: 'root-b', display_order: 2 }),
            makeDealProduct({ id: 'orphan-2', parent_id: 'missing', display_order: 5 }),
            makeDealProduct({ id: 'child-a2', parent_id: 'root-a', display_order: 2 }),
            makeDealProduct({ id: 'root-a', display_order: 1 }),
            makeDealProduct({ id: 'grandchild-a1', parent_id: 'child-a1', display_order: 1 }),
            makeDealProduct({ id: 'child-a1', parent_id: 'root-a', display_order: 1 }),
            makeDealProduct({ id: 'orphan-1', parent_id: 'missing', display_order: 1 }),
        ];

        const sorted = sortProductsHierarchically(products);
        expect(sorted.map((item) => item.id)).toEqual([
            'root-a',
            'child-a1',
            'grandchild-a1',
            'child-a2',
            'root-b',
            'orphan-1',
            'orphan-2',
        ]);
    });
});

describe('contracts/excel and utils/excelParser', () => {
    it('detects Portuguese and English column headers accurately', () => {
        const ptMapping = detectColumns([
            'Código SKU',
            'Nome do Produto',
            'Custo Unitário',
            'Observações Técnicas',
            'Categoria',
            'Qtd',
        ]);
        expect(ptMapping).toEqual({
            sku: 'Código SKU',
            name: 'Nome do Produto',
            cost: 'Custo Unitário',
            description: 'Observações Técnicas',
            category: 'Categoria',
            quantity: 'Qtd',
        });

        const enMapping = detectColumns(['PN', 'Product', 'Price USD', 'Family', 'Qty']);
        expect(enMapping).toEqual({
            sku: 'PN',
            name: 'Product',
            cost: 'Price USD',
            category: 'Family',
            quantity: 'Qty',
        });
    });

    it('finds the best header row below banner rows and falls back to row 0 when unmatched', () => {
        const rows = [
            ['Infodive Price List 2026'],
            ['Generated at 2026-12-01'],
            ['Part Number', 'Product Description', 'Unit Price', 'Qty'],
            ['PN-100', 'Switch 48p', '1500.00', '2'],
        ];

        const found = findHeaderRow(rows);
        expect(found.index).toBe(2);
        expect(found.headerRow).toEqual(['Part Number', 'Product Description', 'Unit Price', 'Qty']);

        const fallback = findHeaderRow([
            ['ColA', 'ColB'],
            ['Val1', 'Val2'],
        ]);
        expect(fallback.index).toBe(0);
        expect(fallback.headerRow).toEqual(['ColA', 'ColB']);
    });

    it('applies column mapping with BR/US currency formats, min quantity 1, and row filtering', () => {
        const headers = ['SKU', 'Produto', 'Custo', 'Obs', 'Categoria', 'Qtd'];
        const mapping = detectColumns(headers);
        const rows = [
            ['SRV-01', 'ThinkSystem SR650', 'R$ 12.345,67', 'Rack 2U', 'Hardware', '2'],
            ['LIC-02', 'Veeam Enterprise', '$1,250.50', 'Anual', 'Software', '0'],
            ['CAB-03', 'Cabo DAC 3m', '450,25', '', 'Acessórios', '3.6'],
            ['', '', '0', '', '', ''],
            ['', 'Sem SKU e custo zero', '0', '', '', '1'],
        ];

        const parsed = applyMapping(rows, mapping, headers);
        expect(parsed).toEqual([
            {
                sku: 'SRV-01',
                name: 'ThinkSystem SR650',
                cost: 12345.67,
                description: 'Rack 2U',
                category: 'Hardware',
                quantity: 2,
            },
            {
                sku: 'LIC-02',
                name: 'Veeam Enterprise',
                cost: 1250.5,
                description: 'Anual',
                category: 'Software',
                quantity: 1,
            },
            {
                sku: 'CAB-03',
                name: 'Cabo DAC 3m',
                cost: 450.25,
                description: '',
                category: 'Acessórios',
                quantity: 4,
            },
        ]);
    });

    it('validates required column mappings', () => {
        expect(validateMapping({ sku: 'SKU', name: 'Name', cost: 'Cost' })).toEqual({
            valid: true,
            errors: [],
        });

        const invalid = validateMapping({ description: 'Desc' });
        expect(invalid.valid).toBe(false);
        expect(invalid.errors).toEqual([
            'SKU column is required',
            'Product name column is required',
            'Cost/Price column is required',
        ]);
    });

    it('parses CSV and real XLSX File inputs into 2D arrays and rejects legacy XLS', async () => {
        const csvFile = new File(
            ['"SKU","Produto","Preço"\n"PN-1","Switch Core","5000"\n"PN-2","Firewall","8200"'],
            'lista.csv',
            { type: 'text/csv' },
        );
        const csvRows = await parseCSV(csvFile);
        expect(csvRows).toEqual([
            ['SKU', 'Produto', 'Preço'],
            ['PN-1', 'Switch Core', '5000'],
            ['PN-2', 'Firewall', '8200'],
        ]);

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Tabela');
        worksheet.addRow(['SKU', 'Produto', 'Custo']);
        worksheet.addRow(['XLS-1', 'Storage Array', 42000]);
        worksheet.addRow(['XLS-2', { richText: [{ text: 'Rack ' }, { text: '42U' }] }, { formula: '6000+500', result: 6500 }]);
        const xlsxBuffer = await workbook.xlsx.writeBuffer();
        const xlsxFile = new File([xlsxBuffer], 'lista.xlsx', {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        });

        const excelRows = await parseExcel(xlsxFile);
        expect(excelRows).toEqual([
            ['SKU', 'Produto', 'Custo'],
            ['XLS-1', 'Storage Array', 42000],
            ['XLS-2', 'Rack 42U', 6500],
        ]);

        const legacyXlsFile = new File(['legacy-biff-bytes'], 'lista.xls', {
            type: 'application/vnd.ms-excel',
        });
        await expect(parseExcel(legacyXlsFile)).rejects.toThrow(LEGACY_XLS_UNSUPPORTED_ERROR);
    });
});

function createXmlFile(content: string, name: string): File {
    const file = new File([content], name, { type: 'text/xml' });
    if (typeof file.text !== 'function') {
        Object.defineProperty(file, 'text', {
            value: async () => content,
        });
    }
    return file;
}

describe('utils/xmlParser', () => {
    const validNFeXml = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe35260112345678000199550010000012341000001234">
      <ide>
        <nNF>1234</nNF>
        <serie>1</serie>
        <dhEmi>2026-03-10T14:30:00-03:00</dhEmi>
      </ide>
      <emit>
        <CNPJ>12345678000199</CNPJ>
        <xNome>Distribuidora Tech LTDA</xNome>
      </emit>
      <dest>
        <CNPJ>98765432000111</CNPJ>
        <xNome>Cliente Enterprise SA</xNome>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>SRV-650</cProd>
          <xProd>Servidor ThinkSystem SR650</xProd>
          <NCM>84715010</NCM>
          <CFOP>5102</CFOP>
          <uCom>UN</uCom>
          <qCom>2.0000</qCom>
          <vUnCom>15000.50</vUnCom>
          <vProd>30001.00</vProd>
        </prod>
      </det>
      <det nItem="2">
        <prod>
          <xProd>Cabo Patch Cat6</xProd>
          <qCom>5</qCom>
          <vUnCom>25,50</vUnCom>
          <vProd>127,50</vProd>
        </prod>
      </det>
      <det nItem="3">
        <prod>
          <cProd>ZERO-QTY</cProd>
          <xProd>Item Ignorado</xProd>
          <qCom>0</qCom>
          <vUnCom>100</vUnCom>
          <vProd>0</vProd>
        </prod>
      </det>
      <total>
        <ICMSTot>
          <vNF>30128.50</vNF>
        </ICMSTot>
      </total>
    </infNFe>
  </NFe>
</nfeProc>`;

    it('parses valid NFe XML files and extracts products and metadata', async () => {
        const xmlFile = createXmlFile(validNFeXml, 'nfe-1234.xml');
        const products = await parseXML(xmlFile);

        expect(products).toEqual([
            {
                sku: 'SRV-650',
                name: 'Servidor ThinkSystem SR650',
                quantity: 2,
                cost: 15000.5,
                total: 30001,
                ncm: '84715010',
                cfop: '5102',
                unit: 'UN',
            },
            {
                sku: 'NFE-2',
                name: 'Cabo Patch Cat6',
                quantity: 5,
                cost: 25.5,
                total: 127.5,
                ncm: undefined,
                cfop: undefined,
                unit: 'UN',
            },
        ]);

        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(validNFeXml, 'text/xml');
        expect(isValidNFeXML(xmlDoc)).toBe(true);
        expect(extractNFeMetadata(xmlDoc)).toEqual({
            number: '1234',
            series: '1',
            issueDate: '2026-03-10T14:30:00-03:00',
            supplier: { cnpj: '12345678000199', name: 'Distribuidora Tech LTDA' },
            customer: { cnpj: '98765432000111', name: 'Cliente Enterprise SA' },
            totalValue: 30128.5,
        });
    });

    it('rejects malformed XML, non-NFe XML without <det>, and XML with no valid products', async () => {
        const malformed = createXmlFile('<nfeProc><NFe><unclosed></nfeProc>', 'bad.xml');
        await expect(parseXML(malformed)).rejects.toThrow(
            'Erro ao processar XML: XML inválido ou malformado',
        );

        const emptyNfe = createXmlFile('<root><info>Sem itens</info></root>', 'empty.xml');
        await expect(parseXML(emptyNfe)).rejects.toThrow(
            'Nenhum produto encontrado no XML',
        );

        const zeroQtyNfe = createXmlFile(
            '<NFe><det><prod><xProd>Sem qtd</xProd><qCom>0</qCom></prod></det></NFe>',
            'zero.xml',
        );
        await expect(parseXML(zeroQtyNfe)).rejects.toThrow('Nenhum produto válido encontrado');

        const nonNfeDoc = new DOMParser().parseFromString('<catalog><item /></catalog>', 'text/xml');
        expect(isValidNFeXML(nonNfeDoc)).toBe(false);
    });
});

describe('utils/productFinancialCalculations', () => {
    it('computes financial metrics, price/cost conversions, margin, owner name, and distributor options', () => {
        expect(normalizeSpaces(formatBrlCurrency(2500))).toBe('R$ 2.500,00');

        expect(
            computeProductFinancialMetrics({ cost: 800, unit_price: 1000, quantity: 3 }),
        ).toEqual({
            totalCost: 2400,
            grossMargin: 600,
            totalSales: 3000,
        });
        expect(computeProductFinancialMetrics({})).toEqual({
            totalCost: 0,
            grossMargin: 0,
            totalSales: 0,
        });

        expect(calculateSalesPriceFromCost(800, 20)).toBe(1000);
        expect(calculateSalesPriceFromCost(800, 100)).toBe(1200);
        expect(calculateCostFromSalesPrice(1000, 20)).toBe(800);

        expect(calculateDealOverallMarginPercent(7500, 10000)).toBe(25);
        expect(calculateDealOverallMarginPercent(500, 0)).toBe(0);

        expect(getOwnerFirstName(null)).toBe('Vendedor');
        expect(getOwnerFirstName('Carlos Silva')).toBe('Carlos');
        expect(getOwnerFirstName({ full_name: 'Maria Clara' })).toBe('Maria');
        expect(getOwnerFirstName({ name: 'Joao Pedro' })).toBe('Joao');
        expect(getOwnerFirstName({ full_name: '' })).toBe('Vendedor');

        expect(buildDistributorCnpjOptions(undefined)).toEqual([]);
        expect(
            buildDistributorCnpjOptions({
                id: 'dist-1',
                name: 'Ingram Micro',
                cnpj: '01.234.567/0001-89',
                account_branches: [
                    {
                        id: 'b1',
                        account_id: 'dist-1',
                        name: 'Filial ES',
                        cnpj: '01.234.567/0002-70',
                    },
                    {
                        id: 'b2',
                        account_id: 'dist-1',
                        name: 'Filial Sem CNPJ',
                        cnpj: '',
                    },
                ],
            }),
        ).toEqual([
            { label: 'Matriz - 01.234.567/0001-89', value: '01.234.567/0001-89' },
            { label: 'Filial ES - 01.234.567/0002-70', value: '01.234.567/0002-70' },
        ]);
    });

    it('parses bundle sub-items and product details lists cleanly', () => {
        const bundleJson = JSON.stringify([
            { sku: 'A1', description: 'CPU', quantity: 2, unit_price: 1500 },
            { sku: 'A2', description: 'RAM', quantity: 4, unit_price: 500 },
        ]);

        expect(parseBundleSubItems(bundleJson)).toHaveLength(2);
        expect(sumBundleSubItemsCost(bundleJson)).toBe(5000);
        expect(parseBundleSubItems('{"not":"array"}')).toBeNull();
        expect(sumBundleSubItemsCost('invalid-json')).toBe(0);

        const fromJson = parseProductDetailsList({
            id: 'p1',
            description: bundleJson,
            quantity: 1,
            unit_price: 5000,
        });
        expect(fromJson).toHaveLength(2);
        expect(fromJson[0].id).toBe('legacy-p1-0');

        const fromPlainText = parseProductDetailsList({
            id: 'p2',
            sku: 'SKU-2',
            description: 'Standalone Server',
            quantity: 2,
            unit_price: 9000,
        });
        expect(fromPlainText).toEqual([
            {
                id: 'legacy-p2-0',
                sku: 'SKU-2',
                description: 'Standalone Server',
                quantity: 2,
                unit_price: 9000,
                unit_cost: undefined,
                is_visible_on_proposal: undefined,
                is_highlighted_on_grid: undefined,
                grid_label: undefined,
            },
        ]);
    });

    it('recalculates cost, unit_price, margin, BID mode, and present_in_usd normalization', () => {
        const standard = makeDealProduct({
            cost: 800,
            margin: 20,
            unit_price: 1000,
            is_bid: false,
            is_usd: true,
            exchange_rate: 5.5,
            present_in_usd: true,
        });

        // Standard mode: changing cost updates unit_price and keeps valid present_in_usd
        const costUpdated = applyDealProductFieldUpdate(standard, 'cost', 1600);
        expect(costUpdated.unit_price).toBe(2000);
        expect(costUpdated.present_in_usd).toBe(true);

        // Standard mode: structured description updates cost from bundle sum and recomputes unit_price
        const bundleUpdate = applyDealProductFieldUpdate(
            standard,
            'description',
            JSON.stringify([{ quantity: 2, unit_price: 400 }]),
        );
        expect(bundleUpdate.cost).toBe(800);
        expect(bundleUpdate.unit_price).toBe(1000);

        // BID mode: changing unit_price recalculates cost; changing cost recalculates margin
        const bidProduct = makeDealProduct({
            cost: 800,
            margin: 20,
            unit_price: 1000,
            is_bid: true,
        });
        const bidPriceUpdated = applyDealProductFieldUpdate(bidProduct, 'unit_price', 2000);
        expect(bidPriceUpdated.cost).toBe(1600);

        const bidMarginUpdated = applyDealProductFieldUpdate(bidProduct, 'margin', 25);
        expect(bidMarginUpdated.cost).toBe(750);

        const bidCostUpdated = applyDealProductFieldUpdate(bidProduct, 'cost', 700);
        expect(bidCostUpdated.margin).toBe(30);

        const bidBundleUpdate = applyDealProductFieldUpdate(
            bidProduct,
            'description',
            JSON.stringify([{ quantity: 2, unit_price: 1500 }]),
        );
        expect(bidBundleUpdate.unit_price).toBe(3000);
        expect(bidBundleUpdate.cost).toBe(2400);

        // Invalid exchange rate resets present_in_usd to false
        const clearedUsd = applyDealProductFieldUpdate(standard, 'exchange_rate', 0);
        expect(clearedUsd.present_in_usd).toBe(false);
    });
});
