'use client';

import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import React from 'react';
import type { OrderRecord } from '@/hooks/useSalesOrders';
import type { OrderInstallmentRecord } from '@crm/back/contracts/order';
import { registerInstallmentPayment } from '@/api-clients/sales';
import { InstallmentPaymentDialog } from '@/components/sales/InstallmentPaymentDialog';
import { reverseInstallment } from '@/components/sales/reverse-installment';
import { formatCurrency } from '@crm/back/contracts/format';
import { toast } from 'sonner';
import {
    CheckCircle2,
    Calendar,
    AlertTriangle,
    Clock,
    Search,
    Undo2,
    CreditCard
} from 'lucide-react';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { PremiumEmptyState } from '@/components/ui/PremiumEmptyState';
import { FilterBar } from '@/components/layout/FilterBar';
import { ThemeInput } from '@/components/ui/theme/ThemeComponents';

interface InstallmentItem extends OrderInstallmentRecord {
    amount: number;
    orderId: string;
    /** A paid commission closes the Order to reversals. */
    reversible: boolean;
    customerName: string;
    dealTitle?: string;
}

interface InstallmentsTabProps {
    orders: OrderRecord[];
    canEdit: boolean;
    onReload: () => Promise<void>;
}

export function InstallmentsTab({ orders, canEdit, onReload }: InstallmentsTabProps) {
    const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
    const [payingId, setPayingId] = React.useState<string | null>(null);
    const [paying, setPaying] = React.useState(false);
    const [filter, setFilter] = React.useState<'all' | 'pending' | 'paid' | 'overdue'>('all');
    const [searchTerm, setSearchTerm] = React.useState('');

    const now = new Date();

    const allInstallments: InstallmentItem[] = React.useMemo(() =>
        orders.flatMap(o => (o.installments || []).map(i => ({
            ...i,
            amount: i.amount_cents / 100,
            orderId: o.id,
            reversible: o.status !== 'comissao_paga',
            customerName: o.deal?.customer?.name || 'Cliente Desconhecido',
            dealTitle: o.deal?.title
        }))), [orders]);

    const filtered = React.useMemo(() => {
        const referenceNow = new Date();
        return allInstallments.filter(i => {
            const isOverdue = i.status !== 'paid' && new Date(i.due_date) < referenceNow;

            const matchesFilter =
                filter === 'all' ||
                (filter === 'pending' && i.status !== 'paid') ||
                (filter === 'paid' && i.status === 'paid') ||
                (filter === 'overdue' && isOverdue);

            const matchesSearch = i.customerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
                i.dealTitle?.toLowerCase().includes(searchTerm.toLowerCase());

            return matchesFilter && matchesSearch;
        }).sort((a, b) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime());
    }, [allInstallments, filter, searchTerm]);

    const selectedInstallments = allInstallments.filter(i => selectedIds.includes(i.id));
    const totalSelectedValue = selectedInstallments.reduce((sum, i) => sum + i.balance_cents, 0) / 100;

    const toggleSelect = (id: string) => {
        setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
    };

    const toggleSelectAll = () => {
        const canBeSelected = filtered.filter(f => f.status !== 'paid');
        if (selectedIds.length === canBeSelected.length && canBeSelected.length > 0) {
            setSelectedIds([]);
        } else {
            setSelectedIds(canBeSelected.map(i => i.id));
        }
    };

    const handleBatchPay = async () => {
        setPaying(true);
        const results = await Promise.allSettled(selectedInstallments.map(i =>
            registerInstallmentPayment(i.id, { amount_cents: i.balance_cents }, crypto.randomUUID())));
        const failures = results.filter(result => result.status === 'rejected');
        if (failures.length) {
            const reason = failures[0].reason instanceof Error ? failures[0].reason.message : 'erro desconhecido';
            toast.error(`${failures.length} de ${results.length} pagamentos não foram registrados: ${reason}`);
        } else {
            toast.success('Pagamentos registrados.');
        }
        setSelectedIds([]);
        await onReload();
        setPaying(false);
    };

    const sumCents = (items: InstallmentItem[], field: 'balance_cents' | 'received_cents') =>
        items.reduce((sum, i) => sum + i[field], 0) / 100;
    const totalPending = sumCents(allInstallments, 'balance_cents');
    const totalPaid = sumCents(allInstallments, 'received_cents');
    const totalOverdue = sumCents(allInstallments.filter(i => new Date(i.due_date) < now), 'balance_cents');

    return (
        <div className="space-y-6">
            {/* Summary Cards */}
            <div className="grid gap-4 md:grid-cols-3">
                <div className="rounded-[var(--radius-panel)] border border-border bg-card/50 p-5 group hover:border-warning/30 transition-all">
                    <div className="flex items-center gap-2 mb-3">
                        <div className="p-2 rounded-[var(--radius-panel)] bg-warning-subtle group-hover:scale-110 transition-transform"><Clock className="w-4 h-4 text-warning-readable" /></div>
                        <span className="text-metadata-ui font-semibold ds-case-default tracking-normal text-muted-foreground">A Receber</span>
                    </div>
                    <div className="text-metric-ui font-semibold text-foreground">{formatCurrency(totalPending)}</div>
                </div>
                <div className="rounded-[var(--radius-panel)] border border-border bg-card/50 p-5 group hover:border-destructive/30 transition-all">
                    <div className="flex items-center gap-2 mb-3">
                        <div className="p-2 rounded-[var(--radius-panel)] bg-destructive-subtle group-hover:scale-110 transition-transform"><AlertTriangle className="w-4 h-4 text-destructive-readable" /></div>
                        <span className="text-metadata-ui font-semibold ds-case-default tracking-normal text-muted-foreground">Vencidas</span>
                    </div>
                    <div className={`text-metric-ui font-semibold ${totalOverdue > 0 ? 'text-destructive-readable' : 'text-foreground'}`}>{formatCurrency(totalOverdue)}</div>
                </div>
                <div className="rounded-[var(--radius-panel)] border border-border bg-card/50 p-5 group hover:border-success/30 transition-all">
                    <div className="flex items-center gap-2 mb-3">
                        <div className="p-2 rounded-[var(--radius-panel)] bg-success-subtle group-hover:scale-110 transition-transform"><CheckCircle2 className="w-4 h-4 text-success-readable" /></div>
                        <span className="text-metadata-ui font-semibold ds-case-default tracking-normal text-muted-foreground">Recebido</span>
                    </div>
                    <div className="text-metric-ui font-semibold text-success-readable">{formatCurrency(totalPaid)}</div>
                </div>
            </div>

            {/* Filter Bar */}
            <FilterBar>
                <div className="relative flex-1 max-w-md group">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                    <ThemeInput
                        placeholder="Buscar por cliente ou negócio..."
                        className="pl-11 bg-background/50 border-border focus:bg-background transition-all"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                    />
                </div>

                <div className="flex bg-muted/50 p-1 rounded-[var(--radius-panel)] border border-border overflow-hidden">
                    {(['all', 'pending', 'paid', 'overdue'] as const).map((f) => (
                        <button
                            key={f}
                            onClick={() => setFilter(f)}
                            className={`px-4 py-1.5 rounded-[var(--radius-panel)] text-metadata-ui font-semibold ds-case-default tracking-normal transition-all ${filter === f
                                ? 'bg-background text-primary shadow-control-ui border border-border'
                                : 'text-muted-foreground hover:text-foreground hover:bg-white/5'
                                }`}
                        >
                            {f === 'all' ? 'Tudo' : f === 'pending' ? 'Pendentes' : f === 'paid' ? 'Pagos' : 'Atrasados'}
                        </button>
                    ))}
                </div>
            </FilterBar>

            {/* Table */}
            <div className="border border-border rounded-[var(--radius-panel)] bg-card/30 overflow-hidden shadow-control-ui">
                <Table>
                    <TableHeader className="bg-muted/50">
                        <TableRow className="border-border hover:bg-transparent">
                            <TableHead className="w-12 py-5">
                                {canEdit && (
                                    <Checkbox
                                        aria-label="Selecionar todas as parcelas em aberto"
                                        checked={selectedIds.length > 0 && selectedIds.length === filtered.filter(f => f.status !== 'paid').length}
                                        onCheckedChange={toggleSelectAll}
                                        className="border-muted-foreground/30 data-[state=checked]:bg-primary rounded-[var(--radius-control)]"
                                    />
                                )}
                            </TableHead>
                            <TableHead className="text-metadata-ui font-semibold ds-case-default tracking-normal text-muted-foreground py-5">Status</TableHead>
                            <TableHead className="text-metadata-ui font-semibold ds-case-default tracking-normal text-muted-foreground py-5">Cliente / Origem</TableHead>
                            <TableHead className="text-metadata-ui font-semibold ds-case-default tracking-normal text-muted-foreground py-5 text-right">Valor</TableHead>
                            <TableHead className="text-metadata-ui font-semibold ds-case-default tracking-normal text-muted-foreground py-5">Vencimento</TableHead>
                            <TableHead className="text-metadata-ui font-semibold ds-case-default tracking-normal text-muted-foreground py-5 text-right">Ações</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {filtered.length === 0 ? (
                            <TableRow>
                                <TableCell colSpan={6} className="py-20">
                                    <PremiumEmptyState
                                        icon={CreditCard}
                                        title="Nenhuma parcela encontrada"
                                        description={searchTerm || filter !== 'all'
                                            ? "Não encontramos parcelas com os filtros aplicados."
                                            : "Não há parcelas registradas para os pedidos atuais."
                                        }
                                        variant="compact"
                                    />
                                </TableCell>
                            </TableRow>
                        ) : (
                            filtered.map((i) => {
                                const isOverdue = i.status !== 'paid' && new Date(i.due_date) < now;
                                return (
                                    <TableRow key={i.id} className="border-border/50 hover:bg-primary/[0.02] transition-colors group">
                                        <TableCell className="py-5">
                                            {i.status !== 'paid' ? canEdit && (
                                                <Checkbox
                                                    aria-label={`Selecionar parcela ${i.dealTitle || i.customerName}`}
                                                    checked={selectedIds.includes(i.id)}
                                                    onCheckedChange={() => toggleSelect(i.id)}
                                                    className="border-muted-foreground/30 data-[state=checked]:bg-primary rounded-[var(--radius-control)]"
                                                />
                                            ) : (
                                                <div className="w-4 h-4 flex items-center justify-center opacity-40">
                                                    <CheckCircle2 className="w-4 h-4 text-success-readable" />
                                                </div>
                                            )}
                                        </TableCell>
                                        <TableCell className="py-5">
                                            <Badge
                                                variant="outline"
                                                className={`text-metadata-ui font-semibold px-3 py-1 rounded-full ds-case-default tracking-normal ${
                                                    i.status === 'paid' ? 'bg-success-subtle text-success-readable border-success/20' :
                                                    isOverdue ? 'bg-destructive-subtle text-destructive-readable border-destructive/20' :
                                                    'bg-warning-subtle text-warning-readable border-warning/20'
                                                }`}
                                            >
                                                {i.status === 'paid' ? 'Pago' : isOverdue ? 'Vencido' : i.status === 'partial' ? 'Parcial' : 'Pendente'}
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="py-5">
                                            <div className="flex flex-col">
                                                <span className="text-body-ui font-semibold text-foreground tracking-normal group-hover:text-primary transition-colors">{i.customerName}</span>
                                                <span className="text-metadata-ui text-muted-foreground font-semibold ds-case-default mt-0.5">{i.dealTitle}</span>
                                            </div>
                                        </TableCell>
                                        <TableCell className="py-5 text-right">
                                            <span className="text-body-ui font-semibold text-foreground tracking-normal">{formatCurrency(i.amount)}</span>
                                            {i.status === 'partial' && (
                                                <span className="block text-metadata-ui text-muted-foreground">
                                                    Recebido {formatCurrency(i.received_cents / 100)} · Saldo {formatCurrency(i.balance_cents / 100)}
                                                </span>
                                            )}
                                        </TableCell>
                                        <TableCell className="py-5">
                                            <div className={`flex items-center gap-2 text-metadata-ui font-semibold tracking-normal ds-case-default ${isOverdue ? 'text-destructive-readable' : 'text-muted-foreground'}`}>
                                                <Calendar className="w-4 h-4 opacity-50" />
                                                {new Date(i.due_date).toLocaleDateString()}
                                            </div>
                                        </TableCell>
                                        <TableCell className="py-5 text-right">
                                            {canEdit && (i.balance_cents > 0 || i.reversible) && (
                                                <RowActionsMenu label={`Ações da parcela ${i.dealTitle || i.customerName}`} actions={[
                                                    i.balance_cents > 0 && {label:'Registrar pagamento', icon:CheckCircle2, onAction:()=>setPayingId(i.id)},
                                                    i.received_cents > 0 && i.reversible && {label:'Reverter para pendente', icon:Undo2, onAction:()=>void reverseInstallment(i.id, onReload)},
                                                ]} />
                                            )}
                                        </TableCell>
                                    </TableRow>
                                );
                            })
                        )}
                    </TableBody>
                </Table>
            </div>

            <InstallmentPaymentDialog
                installment={allInstallments.find(i => i.id === payingId) ?? null}
                onClose={() => setPayingId(null)}
                onSuccess={onReload}
            />

            {/* Batch Action Bar */}
            {selectedIds.length > 0 && (
                <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 animate-in slide-in-from-bottom-8 duration-500">
                    <div className="bg-foreground text-background px-8 py-5 rounded-[var(--radius-panel)] shadow-overlay-ui flex items-center gap-10 border border-border/20 ring-8 ring-background/10 backdrop-blur-3xl">
                        <div className="flex flex-col">
                            <span className="text-metadata-ui font-semibold ds-case-default tracking-normal opacity-40">Selecionados</span>
                            <span className="text-body-ui font-semibold">{selectedIds.length} parcelas</span>
                        </div>
                        <div className="h-10 w-px bg-white/10" />
                        <div className="flex flex-col">
                            <span className="text-metadata-ui font-semibold ds-case-default tracking-normal opacity-40">Valor Total</span>
                            <span className="text-section-title font-semibold tracking-normal text-success-readable">{formatCurrency(totalSelectedValue)}</span>
                        </div>
                        <Button
                            onClick={handleBatchPay}
                            disabled={paying}
                            className="bg-success hover:bg-success text-primary-foreground font-semibold ds-case-default tracking-normal text-metadata-ui px-10 h-14 rounded-[var(--radius-panel)] shadow-overlay-ui shadow-success/30 hover:scale-105 active:scale-95 transition-all"
                        >
                            Confirmar Pagamento
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}
