/** Cancellation keeps the record for history and removes it from sales totals. */
export function isSaleActive(sale: { cancelled_at: Date | string | null }): boolean {
    return !sale.cancelled_at;
}
