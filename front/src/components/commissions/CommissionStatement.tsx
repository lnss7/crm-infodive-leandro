'use client';

import { useCallback, useEffect, useState } from 'react';
import type { CommissionStatement as Statement, CommissionStatementStatus } from '@crm/back/contracts/commission-statement';
import { getCommissionStatement } from '@/api-clients/sales';
import { FilterBar, FilterControls, FilterSelect } from '@/components/layout/FilterBar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ThemeInput } from '@/components/ui/theme/ThemeComponents';
import { formatCurrency, formatDate } from '@crm/back/contracts/format';

const STATUS: Record<CommissionStatementStatus, { label: string; total: string; badge: string }> = {
    predicted: { label: 'Prevista', total: 'Total previsto', badge: 'bg-info-subtle text-muted-foreground border-border' },
    pending: { label: 'Pendente', total: 'Total pendente', badge: 'bg-warning-subtle text-warning-readable border-warning/20' },
    eligible: { label: 'Elegível', total: 'Total elegível', badge: 'bg-primary/10 text-primary border-primary/20' },
    paid: { label: 'Paga', total: 'Total pago', badge: 'bg-success-subtle text-success-readable border-success/20' },
};

/** A date without time is shown as written, so the time zone cannot move it to the day before. */
const showDate = (date: string | null) => date?.length === 10 ? date.split('-').reverse().join('/') : formatDate(date);

/** The back decides which commissions this actor sees and what each is worth. */
export function CommissionStatement() {
    const [statement, setStatement] = useState<Statement | null>(null);
    const [error, setError] = useState('');
    const [seller, setSeller] = useState('all');
    const [status, setStatus] = useState<CommissionStatementStatus | 'all'>('all');
    const [month, setMonth] = useState('');

    const load = useCallback(() => getCommissionStatement().then(
        (loaded) => { setError(''); setStatement(loaded); },
        (failure: unknown) => setError(failure instanceof Error ? failure.message : 'Não foi possível carregar o extrato.'),
    ), []);
    useEffect(() => { void load(); }, [load]);

    if (error) {
        return (
            <div className="flex flex-wrap items-center gap-2">
                <p role="alert" className="ds-type-body text-destructive-readable">{error}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => void load()}>Tentar novamente</Button>
            </div>
        );
    }
    if (!statement) return <LoadingSpinner />;

    const sellerOf = (name: string | null) => name ?? 'Sem vendedor';
    const sellers = [...new Set(statement.entries.map((entry) => sellerOf(entry.seller_name)))].sort();
    const rows = statement.entries.filter((entry) => (seller === 'all' || sellerOf(entry.seller_name) === seller)
        && (status === 'all' || entry.status === status)
        && (!month || entry.date?.startsWith(month)));
    const totalCents = (wanted: CommissionStatementStatus) =>
        rows.reduce((sum, entry) => entry.status === wanted ? sum + entry.amount_cents : sum, 0);

    return (
        <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
                {statement.statuses.map((key) => (
                    <div key={key} role="group" aria-label={STATUS[key].total} className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                        <p className="ds-type-label text-muted-foreground">{STATUS[key].total}</p>
                        <p className="ds-type-emphasis tabular-nums text-foreground">{formatCurrency(totalCents(key) / 100)}</p>
                    </div>
                ))}
            </div>

            <FilterBar>
                <FilterControls>
                    <FilterSelect aria-label="Filtrar comissões por vendedor" value={seller} onChange={(event) => setSeller(event.target.value)}>
                        <option value="all">Todos os Vendedores</option>
                        {sellers.map((name) => <option key={name} value={name}>{name}</option>)}
                    </FilterSelect>
                    <FilterSelect aria-label="Filtrar comissões por status" value={status} onChange={(event) => setStatus(event.target.value as CommissionStatementStatus | 'all')}>
                        <option value="all">Todos os Status</option>
                        {statement.statuses.map((key) => <option key={key} value={key}>{STATUS[key].label}</option>)}
                    </FilterSelect>
                    <ThemeInput type="month" aria-label="Filtrar comissões por mês" value={month} onChange={(event) => setMonth(event.target.value)} />
                </FilterControls>
            </FilterBar>

            <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-card" tabIndex={0} role="region" aria-label="Tabela de comissões, rolável horizontalmente">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>Negócio</TableHead>
                            <TableHead>Vendedor</TableHead>
                            <TableHead>Data</TableHead>
                            <TableHead className="text-right">Total do Pedido</TableHead>
                            <TableHead className="text-right">Comissão</TableHead>
                            <TableHead>Status</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {rows.length === 0 && (
                            <TableRow>
                                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">Nenhuma comissão encontrada para os filtros selecionados.</TableCell>
                            </TableRow>
                        )}
                        {rows.map((entry) => (
                            <TableRow key={`${entry.status}-${entry.id}`}>
                                <TableCell>
                                    <p className="ds-type-emphasis text-foreground">{entry.title ?? 'Pedido avulso'}</p>
                                    <p className="ds-type-metadata text-muted-foreground">{entry.customer_name ?? 'Cliente não informado'}</p>
                                </TableCell>
                                <TableCell>{sellerOf(entry.seller_name)}</TableCell>
                                <TableCell>{showDate(entry.date)}</TableCell>
                                <TableCell className="text-right tabular-nums">
                                    {entry.order_total_cents === null ? '-' : formatCurrency(entry.order_total_cents / 100)}
                                </TableCell>
                                <TableCell className="text-right tabular-nums ds-type-emphasis">{formatCurrency(entry.amount_cents / 100)}</TableCell>
                                <TableCell>
                                    <Badge variant="outline" className={STATUS[entry.status].badge}>{STATUS[entry.status].label}</Badge>
                                    {entry.status === 'eligible' && entry.payable_reason && (
                                        <p className="mt-1 max-w-56 ds-type-metadata text-muted-foreground">{entry.payable_reason}</p>
                                    )}
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </div>
        </div>
    );
}
