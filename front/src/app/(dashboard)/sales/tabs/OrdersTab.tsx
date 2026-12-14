'use client';

import React, { useState } from 'react';
import { toast } from 'sonner';
import { getInvoiceDownloadUrl } from '@/api-clients/sales';
import { type OrderRecord, type OrderStatus } from '@/hooks/useSalesOrders';
import { isSaleActive } from '@crm/back/contracts/sale-cancellation';
import { formatCurrency } from '@crm/back/contracts/format';
import {
    CheckCircle2,
    ChevronRight,
    CreditCard,
    DollarSign,
    Coins,
    Eye,
    FileCheck,
    FileDown,
    FileText,
    Search,
    ShoppingBag,
    Truck,
    User,
    XCircle,
    type LucideIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { FilterBar } from '@/components/layout/FilterBar';
import { ThemeInput } from '@/components/ui/theme/ThemeComponents';
import { PremiumEmptyState } from '@/components/ui/PremiumEmptyState';
import { CommissionPaymentDialog } from '@/components/sales/CommissionPaymentDialog';
import { InvoiceUploadModal } from '@/components/sales/InvoiceUploadModal';
import { IngramOrderDialog } from '@/components/sales/IngramOrderDialog';
import { OrderExpandedDetails } from '@/components/sales/OrderExpandedDetails';
import type { DeliveryPermissions } from '@/components/sales/DeliveryChecklistSection';

interface StatusVisualConfig {
    label: string;
    color: string;
    icon: LucideIcon;
}

const CANCELLED_STATUS: StatusVisualConfig = {
    label: 'Cancelado', color: 'bg-destructive-subtle text-destructive-readable', icon: XCircle,
};

const ORDER_STATUS_SEQUENCE: readonly OrderStatus[] = [
    'pedido_gerado',
    'nf_emitida',
    'entregue',
    'cliente_pagou',
    'distribuidor_pagou',
    'comissao_paga',
];

const STATUS_CONFIG: Record<OrderStatus, StatusVisualConfig> = {
    pedido_gerado: { label: 'Pedido Gerado', color: 'bg-primary/10 text-primary', icon: FileText },
    nf_emitida: { label: 'NF Emitida', color: 'bg-info-subtle text-muted-foreground', icon: FileCheck },
    entregue: { label: 'Entregue', color: 'bg-warning-subtle text-warning-readable', icon: Truck },
    cliente_pagou: { label: 'Cliente Pagou', color: 'bg-success-subtle text-success-readable', icon: CreditCard },
    distribuidor_pagou: { label: 'Distr. Pagou', color: 'bg-primary/10 text-primary', icon: DollarSign },
    comissao_paga: { label: 'Comissão Paga', color: 'bg-success-subtle text-success-readable', icon: CheckCircle2 },
};

type OrderFilterStatus = OrderStatus | 'active' | null;

function isOrderStatus(value: string): value is OrderStatus {
    return Object.prototype.hasOwnProperty.call(STATUS_CONFIG, value);
}

function parseInitialFilter(value?: string | null): OrderFilterStatus {
    if (!value) return null;
    if (value === 'active') return 'active';
    return isOrderStatus(value) ? value : null;
}

interface OrdersTabProps {
    orders: OrderRecord[];
    canEdit: boolean;
    onStatusUpdate: (order: OrderRecord, status: OrderStatus) => Promise<void>;
    canEditInstallments: boolean;
    deliveryPermissions?: DeliveryPermissions;
    canPayCommission: boolean;
    onReload: () => Promise<void>;
    initialFilter?: string | null;
}

export function OrdersTab({
    orders,
    canEdit,
    onStatusUpdate,
    canEditInstallments,
    deliveryPermissions,
    canPayCommission,
    onReload,
    initialFilter,
}: OrdersTabProps) {
    const [filterStatus, setFilterStatus] = useState<OrderFilterStatus>(() =>
        parseInitialFilter(initialFilter),
    );
    const [searchTerm, setSearchTerm] = useState('');
    const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
    const [uploadOrderId, setUploadOrderId] = useState<string | null>(null);
    const [payingOrderId, setPayingOrderId] = useState<string | null>(null);
    const [ingramOrderId, setIngramOrderId] = useState<string | null>(null);

    const filteredOrders = orders.filter((order) => {
        const matchesStatus =
            !filterStatus ||
            (isSaleActive(order) && (filterStatus === 'active'
                ? order.status !== 'comissao_paga'
                : order.status === filterStatus));

        const matchesSearch =
            !searchTerm ||
            order.deal?.title?.toLowerCase().includes(searchTerm.toLowerCase()) ||
            order.deal?.customer?.name?.toLowerCase().includes(searchTerm.toLowerCase());

        return matchesStatus && matchesSearch;
    });

    const openInvoice = async (orderId: string) => {
        try {
            window.open(await getInvoiceDownloadUrl(orderId), '_blank', 'noopener');
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Não foi possível abrir a nota fiscal.');
        }
    };

    return (
        <div className="space-y-6">
            {/* Status Lifecycle Filter Cards */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                {ORDER_STATUS_SEQUENCE.map((statusKey) => {
                    const config = STATUS_CONFIG[statusKey];
                    const isSelected = filterStatus === statusKey;
                    const count = orders.filter((o) => isSaleActive(o) && o.status === statusKey).length;

                    return (
                        <div
                            key={statusKey}
                            className={`border transition-all duration-300 cursor-pointer overflow-hidden group rounded-[var(--radius-panel)] p-3 flex flex-col items-center justify-center space-y-1.5 text-center relative ${
                                isSelected
                                    ? 'border-primary ring-2 ring-primary/20 bg-primary/5 shadow-overlay-ui shadow-primary/5'
                                    : 'border-border bg-card hover:border-primary/30 hover:bg-muted/30 shadow-control-ui'
                            }`}
                            onClick={() => setFilterStatus(isSelected ? null : statusKey)}
                        >
                            <div className={`p-1.5 rounded-[var(--radius-panel)] transition-all ${isSelected ? 'bg-primary text-primary-foreground scale-110' : config.color + ' group-hover:scale-110'}`}>
                                <config.icon className="w-3.5 h-3.5" />
                            </div>
                            <div className={`text-section-title font-semibold tracking-normal transition-colors ${isSelected ? 'text-primary' : 'text-foreground'}`}>
                                {count}
                            </div>
                            <div className={`text-metadata-ui ds-case-default font-semibold tracking-normal leading-normal ${isSelected ? 'text-primary' : 'text-muted-foreground'}`}>
                                {config.label}
                            </div>
                        </div>
                    );
                })}
            </div>

            <FilterBar>
                <div className="relative flex-1 max-w-md group">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                    <ThemeInput
                        placeholder="Buscar por pedido ou cliente..."
                        className="pl-11 h-11 bg-muted/30 border-border focus:bg-background transition-all rounded-[var(--radius-panel)]"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                    />
                </div>
            </FilterBar>

            {/* Orders Table */}
            <div className="rounded-[var(--radius-panel)] border border-border bg-card/30 overflow-hidden shadow-control-ui">
                <table className="w-full text-body-ui">
                    <thead>
                        <tr className="bg-muted/50 text-muted-foreground text-left">
                            <th className="px-5 py-3 font-medium ds-case-default tracking-normal text-metadata-ui">Pedido / Deal</th>
                            <th className="px-5 py-3 font-medium ds-case-default tracking-normal text-metadata-ui">Responsável NF</th>
                            <th className="px-5 py-3 font-medium ds-case-default tracking-normal text-metadata-ui">Valor</th>
                            <th className="px-5 py-3 font-medium ds-case-default tracking-normal text-metadata-ui">Status Atual</th>
                            <th className="px-5 py-3 font-medium ds-case-default tracking-normal text-metadata-ui">Próxima Etapa</th>
                            <th className="px-5 py-3"></th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                        {filteredOrders.length > 0 ? (
                            filteredOrders.map((order) => {
                                const active = isSaleActive(order);
                                const canAdvance = canEdit && active;
                                const config = active ? STATUS_CONFIG[order.status] : CANCELLED_STATUS;
                                const nextStatus = canAdvance ? order.next_statuses[0] : undefined;

                                return (
                                    <React.Fragment key={order.id}>
                                        <tr
                                            className={`hover:bg-muted/30 transition-colors group cursor-pointer border-l-2 border-l-transparent hover:border-l-primary ${expandedOrderId === order.id ? 'bg-muted/20 border-l-primary' : ''}`}
                                            onClick={() => setExpandedOrderId((prev) => (prev === order.id ? null : order.id))}
                                        >
                                            <td className="px-5 py-3">
                                                <div className="flex flex-col">
                                                    <span className="text-body-ui font-semibold text-foreground group-hover:text-primary transition-colors flex items-center gap-2">
                                                        {expandedOrderId === order.id ? (
                                                            <ChevronRight className="w-3.5 h-3.5 transition-transform rotate-90 text-primary" />
                                                        ) : (
                                                            <ChevronRight className="w-3.5 h-3.5 transition-transform text-muted-foreground" />
                                                        )}
                                                        {order.deal?.title || 'Pedido S/ N'}
                                                    </span>
                                                    <span className="text-metadata-ui text-muted-foreground flex items-center gap-1 mt-0.5 ml-5 font-bold ds-case-default tracking-normal">
                                                        <User className="w-3 h-3" />
                                                        {order.deal?.customer?.name || 'Cliente final'}
                                                    </span>
                                                    {order.alerts?.map((alert) => (
                                                        <span key={alert.id} className="text-metadata-ui text-warning-readable mt-1 ml-5">
                                                            {alert.message}
                                                        </span>
                                                    ))}
                                                </div>
                                            </td>
                                            <td className="px-5 py-3">
                                                <Badge
                                                    variant="outline"
                                                    onClick={(e) => e.stopPropagation()}
                                                    className={`text-metadata-ui ds-case-default font-semibold ${order.billing_entity === 'infodive' ? 'border-primary/50 text-primary bg-primary/5' : 'border-muted-foreground/30'}`}
                                                >
                                                    {order.billing_entity === 'infodive' ? 'Infodive' : 'Distribuidor'}
                                                </Badge>
                                            </td>
                                            <td className="px-5 py-3 font-semibold text-body-ui tracking-normal">
                                                {formatCurrency(order.total_cents / 100)}
                                            </td>
                                            <td className="px-5 py-3">
                                                <div className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-panel)] text-metadata-ui font-semibold ds-case-default border border-border/50 shadow-control-ui ${config.color}`}>
                                                    <config.icon className="w-3 h-3" />
                                                    {config.label}
                                                </div>
                                            </td>
                                            <td className="px-5 py-3">
                                                {nextStatus ? (
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            if (nextStatus === 'nf_emitida' && !order.invoice_number) {
                                                                setUploadOrderId(order.id);
                                                            } else {
                                                                onStatusUpdate(order, nextStatus);
                                                            }
                                                        }}
                                                        className="text-metadata-ui h-8 bg-primary/5 hover:bg-primary/10 text-primary ds-case-default font-semibold tracking-normal gap-1.5 rounded-[var(--radius-panel)] border border-primary/10"
                                                    >
                                                        Mudar para {STATUS_CONFIG[nextStatus].label}
                                                        <ChevronRight className="w-3 h-3" />
                                                    </Button>
                                                ) : active && order.status === 'comissao_paga' ? (
                                                    <span className="text-metadata-ui text-muted-foreground ds-case-default font-semibold tracking-normal">Finalizado</span>
                                                ) : null}
                                            </td>
                                            <td className="px-5 py-3 text-right">
                                                <RowActionsMenu
                                                    label={`Ações do pedido ${order.deal?.title || order.id}`}
                                                    actions={[
                                                        {
                                                            label: 'Ver Parcelas/Detalhes',
                                                            icon: Eye,
                                                            onAction: () => setExpandedOrderId((prev) => (prev === order.id ? null : order.id)),
                                                        },
                                                        canEdit && {
                                                            label: 'Baixar formulário Ingram',
                                                            icon: FileDown,
                                                            onAction: () => setIngramOrderId(order.id),
                                                        },
                                                        order.invoice_number !== null && {
                                                            label: 'Ver nota fiscal',
                                                            icon: FileDown,
                                                            onAction: () => void openInvoice(order.id),
                                                        },
                                                        canAdvance && order.invoice_number === null && {
                                                            label: 'Upload de NF',
                                                            icon: FileCheck,
                                                            onAction: () => setUploadOrderId(order.id),
                                                        },
                                                        canPayCommission && order.commission_payable && order.commission_cents !== null && {
                                                            label: 'Marcar comissão como paga',
                                                            icon: Coins,
                                                            onAction: () => setPayingOrderId(order.id),
                                                        },
                                                        ...(canAdvance
                                                            ? [
                                                                  ...order.next_statuses.map((statusOption, index) => ({
                                                                      label: STATUS_CONFIG[statusOption].label,
                                                                      icon: STATUS_CONFIG[statusOption].icon,
                                                                      separatorBefore: index === 0,
                                                                      onAction: () => void onStatusUpdate(order, statusOption),
                                                                  })),
                                                              ]
                                                            : []),
                                                    ]}
                                                />
                                            </td>
                                        </tr>

                                        {expandedOrderId === order.id && (
                                            <OrderExpandedDetails
                                                order={order}
                                                canEdit={active && canEditInstallments}
                                                deliveryPermissions={deliveryPermissions}
                                                onReload={onReload}
                                            />
                                        )}
                                    </React.Fragment>
                                );
                            })
                        ) : (
                            <tr>
                                <td colSpan={6} className="px-6 py-12">
                                    <PremiumEmptyState
                                        icon={ShoppingBag}
                                        title="Nenhum pedido encontrado"
                                        description={
                                            filterStatus || searchTerm
                                                ? 'Não encontramos pedidos com os filtros aplicados.'
                                                : 'Ainda não há pedidos registrados no sistema.'
                                        }
                                        actionLabel={filterStatus || searchTerm ? 'Limpar Filtros' : undefined}
                                        onAction={
                                            filterStatus || searchTerm
                                                ? () => {
                                                      setFilterStatus(null);
                                                      setSearchTerm('');
                                                  }
                                                : undefined
                                        }
                                        variant="compact"
                                    />
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            <CommissionPaymentDialog
                order={orders.find((order) => order.id === payingOrderId) ?? null}
                onClose={() => setPayingOrderId(null)}
                onSuccess={onReload}
            />

            <InvoiceUploadModal
                order={orders.find((order) => order.id === uploadOrderId) ?? null}
                onOpenChange={(open) => { if (!open) setUploadOrderId(null); }}
                onSuccess={onReload}
            />
            {ingramOrderId && <IngramOrderDialog orderId={ingramOrderId} onClose={() => setIngramOrderId(null)} />}
        </div>
    );
}
