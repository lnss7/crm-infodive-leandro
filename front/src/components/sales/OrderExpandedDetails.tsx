'use client';

import { CheckCircle2, DollarSign, FileText, FolderOpen, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { usePermissions } from '@/hooks/usePermissions';
import {
    deleteOpportunityDocument,
    getOpportunityDocumentSignedUrl,
    listOpportunityDocuments,
    uploadOpportunityDocument,
} from '@/api-clients/opportunities';
import { InstallmentPaymentDialog } from '@/components/sales/InstallmentPaymentDialog';
import { DeliveryChecklistSection, type DeliveryPermissions } from '@/components/sales/DeliveryChecklistSection';
import { reverseInstallment } from '@/components/sales/reverse-installment';
import { DocumentsTab } from '@/components/shared/DocumentsTab';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { OrderRecord } from '@/hooks/useSalesOrders';
import { formatCurrency } from '@crm/back/contracts/format';

interface OrderExpandedDetailsProps {
    order: OrderRecord;
    canEdit: boolean;
    deliveryPermissions?: DeliveryPermissions;
    onReload: () => Promise<void>;
}

export function OrderExpandedDetails({
    order,
    canEdit,
    deliveryPermissions,
    onReload,
}: OrderExpandedDetailsProps) {
    const { can } = usePermissions();
    const [payingId, setPayingId] = useState<string | null>(null);
    const sortedInstallments = [...order.installments].sort(
        (a, b) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime(),
    );

    return (
        <tr>
            <td colSpan={6} className="bg-muted/10 p-0 overflow-hidden">
                <div className="p-6 border-y border-border space-y-4 shadow-inner">
                    <div className="flex items-center justify-between">
                        <h4 className="text-metadata-ui font-bold ds-case-default tracking-normal text-primary flex items-center gap-2">
                            <DollarSign className="w-4 h-4" /> Parcelas / Boletos do Pedido
                        </h4>
                    </div>

                    {sortedInstallments.length > 0 ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                            {sortedInstallments.map((inst, index) => (
                                <div
                                    key={inst.id}
                                    className={`p-4 rounded-[var(--radius-panel)] border flex flex-col justify-between space-y-3 transition-colors ${inst.status === 'paid' ? 'bg-success-subtle border-success/20' : 'bg-background border-border hover:border-primary/30'}`}
                                >
                                    <div className="flex justify-between items-start">
                                        <Badge variant="outline" className={`text-metadata-ui font-bold ${inst.status === 'paid' ? 'bg-success-subtle text-success-readable border-none' : 'bg-muted text-muted-foreground'}`}>
                                            PARCELA {index + 1}
                                        </Badge>
                                        <span className={`text-metadata-ui font-mono font-bold ${inst.status === 'paid' ? 'text-success-readable' : 'text-primary'}`}>
                                            {new Date(inst.due_date).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}
                                        </span>
                                    </div>
                                    <div className="text-section-title font-semibold text-foreground">
                                        {formatCurrency(inst.amount_cents / 100)}
                                    </div>
                                    {inst.status === 'partial' && (
                                        <p className="text-metadata-ui text-muted-foreground">
                                            Recebido {formatCurrency(inst.received_cents / 100)} · Saldo {formatCurrency(inst.balance_cents / 100)}
                                        </p>
                                    )}
                                    {canEdit && inst.balance_cents > 0 && (
                                        <Button
                                            size="sm"
                                            className="w-full text-metadata-ui h-8 ds-case-default font-bold tracking-normal"
                                            onClick={() => setPayingId(inst.id)}
                                        >
                                            <CheckCircle2 className="w-3 h-3 mr-1" /> Registrar pagamento
                                        </Button>
                                    )}
                                    {canEdit && inst.received_cents > 0 && order.status !== 'comissao_paga' && (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            className="w-full text-metadata-ui h-8 ds-case-default font-bold tracking-normal text-muted-foreground border-dashed hover:text-warning-readable"
                                            onClick={() => void reverseInstallment(inst.id, onReload)}
                                        >
                                            <RotateCcw className="w-3 h-3 mr-1" /> Reverter para pendente
                                        </Button>
                                    )}
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="p-8 text-center text-muted-foreground rounded-[var(--radius-panel)] border border-dashed border-border flex flex-col items-center">
                            <FileText className="w-8 h-8 opacity-20 mb-2" />
                            <p className="text-body-ui font-medium">Nenhuma parcela cadastrada</p>
                            <p className="text-metadata-ui opacity-70 mt-1">Faça o upload da Nota Fiscal para gerar as parcelas automaticamente.</p>
                        </div>
                    )}

                    <InstallmentPaymentDialog
                        installment={order.installments.find((inst) => inst.id === payingId) ?? null}
                        onClose={() => setPayingId(null)}
                        onSuccess={onReload}
                    />

                    {deliveryPermissions?.read && (
                        <DeliveryChecklistSection key={order.id} orderId={order.id} permissions={deliveryPermissions} />
                    )}

                    {order.deal_id && can('documents:write') && (
                        <div className="mt-4 border-t border-border pt-4">
                            <h4 className="text-metadata-ui font-bold ds-case-default tracking-normal text-muted-foreground flex items-center gap-2 mb-3">
                                <FolderOpen className="w-4 h-4" /> Documentos / Notas Fiscais
                            </h4>
                            <DocumentsTab
                                entityType="deal"
                                entityId={order.deal_id}
                                canDelete={can('files:delete')}
                                fetchDocuments={(id) => listOpportunityDocuments(id)}
                                uploadDocument={(id, fd) => uploadOpportunityDocument(id, fd)}
                                getSignedUrl={(docId) => getOpportunityDocumentSignedUrl(docId)}
                                deleteDocument={async (docId) => {
                                    await deleteOpportunityDocument(docId);
                                    return true;
                                }}
                            />
                        </div>
                    )}
                </div>
            </td>
        </tr>
    );
}
