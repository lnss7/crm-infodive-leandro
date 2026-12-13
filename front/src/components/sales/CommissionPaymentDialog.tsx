'use client';

import React, { useState } from 'react';
import { toast } from 'sonner';
import type { OrderRecord } from '@crm/back/contracts/order';
import { payCommission } from '@/api-clients/sales';
import { formatCurrency } from '@crm/back/contracts/format';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';

interface CommissionPaymentDialogProps {
    /** Order whose commission is being paid; null keeps the dialog closed. */
    order: OrderRecord | null;
    onClose: () => void;
    onSuccess: () => Promise<void>;
}

export function CommissionPaymentDialog({ order, onClose, onSuccess }: CommissionPaymentDialogProps) {
    return (
        <Dialog open={order !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
            {order && (
                <DialogContent>
                    <PaymentConfirmation key={order.id} order={order} onClose={onClose} onSuccess={onSuccess} />
                </DialogContent>
            )}
        </Dialog>
    );
}

function PaymentConfirmation({ order, onClose, onSuccess }: CommissionPaymentDialogProps & { order: OrderRecord }) {
    const [failure, setFailure] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    // One key per opening, so retrying never pays twice.
    const [idempotencyKey] = useState(() => crypto.randomUUID());

    const confirm = async () => {
        setBusy(true);
        setFailure(null);
        try {
            await payCommission(order.id, { revision: order.revision }, idempotencyKey);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : 'Não foi possível registrar o pagamento da comissão.');
            setBusy(false);
            return;
        }
        toast.success('Comissão marcada como paga.');
        onClose();
        await onSuccess();
    };

    return (
        <div className="space-y-4">
            <DialogHeader>
                <DialogTitle>Marcar comissão como paga</DialogTitle>
                <DialogDescription>
                    {order.seller_name ?? 'Sem vendedor'} · {order.deal?.title ?? 'Pedido avulso'}:{' '}
                    {formatCurrency((order.commission_cents ?? 0) / 100)}. O valor é recalculado e fica congelado; esta ação não pode ser desfeita.
                </DialogDescription>
            </DialogHeader>
            {failure && <p role="alert" className="text-body-ui text-destructive-readable">{failure}</p>}
            <DialogFooter>
                <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
                <Button type="button" disabled={busy} onClick={() => void confirm()}>
                    {busy ? 'Salvando...' : 'Confirmar pagamento'}
                </Button>
            </DialogFooter>
        </div>
    );
}
