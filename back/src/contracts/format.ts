export interface FormatCurrencyOptions {
    compact?: boolean;
    significantDigits?: number;
    showSymbol?: boolean;
    currency?: 'BRL' | 'USD';
}

export function formatCurrency(value: number | string | undefined | null, options: FormatCurrencyOptions = {}): string {
    if (value === undefined || value === null || value === '') return 'R$ 0,00';
    
    const num = typeof value === 'string' ? parseFloat(value) : value;
    if (isNaN(num)) return 'R$ 0,00';

    const { compact = false, showSymbol = true, currency = 'BRL' } = options;

    return new Intl.NumberFormat('pt-BR', {
        style: showSymbol ? 'currency' : 'decimal',
        currency,
        notation: compact ? 'compact' : 'standard',
        maximumFractionDigits: compact ? 1 : 2,
        minimumFractionDigits: compact ? 0 : 2,
    }).format(num);
}

/**
 * Converts a formatted currency string or raw numeric string to a number.
 * Useful for masks and inputs.
 */
export function parseCurrencyValue(value: string | number | undefined | null): number {
    if (value === undefined || value === null || value === '') return 0;
    if (typeof value === 'number') return value;

    // Remove R$, spaces, and dots (thousands separator)
    // Keep comma and minus sign
    const cleanValue = value
        .replace(/[R\$\s\.]/g, '')
        .replace(',', '.');
    
    const num = parseFloat(cleanValue);
    return isNaN(num) ? 0 : num;
}

export function formatDate(dateStr: string | undefined | null): string {
    if (!dateStr) return '-';
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    if (match) return `${match[3]}/${match[2]}/${match[1]}`;
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return '-';
    return new Intl.DateTimeFormat('pt-BR', {
        day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo',
    }).format(date);
}
