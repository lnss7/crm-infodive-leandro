'use client';

import React, { useState } from 'react';
import { toast } from 'sonner';
import type { OrderInstallmentRecord } from '@crm/back/contracts/order';
import { registerInstallmentPayment } from '@/api-clients/sales';
import { formatCurrency } from '@crm/back/contracts/format';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';

interface InstallmentPaymentDialogProps {
    /** Installment being paid; null keeps the dialog closed. */
    installment: OrderInstallmentRecord | null;
    onClose: () => void;
    onSuccess: () => Promise<void>;
}

/** Brazilian notation only, so "100.50" is refused instead of read as 10.050. */
function parseAmountCents(value: string): number | null {
    const match = /^(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(value.trim());
    if (!match) return null;
    const cents = Number(match[1].replace(/\./g, '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
    return cents > 0 && Number.isSafeInteger(cents) ? cents : null;
}

export function InstallmentPaymentDialog({ installment, onClose, onSuccess }: InstallmentPaymentDialogProps) {
    return (
        <Dialog open={installment !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
            {installment && (
                <DialogContent>
                    <PaymentForm key={installment.id} installment={installment} onClose={onClose} onSuccess={onSuccess} />
                </DialogContent>
            )}
        </Dialog>
    );
}

function PaymentForm({ installment, onClose, onSuccess }: InstallmentPaymentDialogProps & { installment: OrderInstallmentRecord }) {
    const [value, setValue] = useState(() => (installment.balance_cents / 100).toFixed(2).replace('.', ','));
    const [failure, setFailure] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    // One key per opening: retrying the same payment never counts twice; a new amount gets a new key.
    const [attempt, setAttempt] = useState(() => ({ key: crypto.randomUUID(), cents: 0 }));

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        const cents = parseAmountCents(value);
        if (cents === null) {
            setFailure('Informe um valor como 1.234,56.');
            return;
        }
        const key = attempt.cents === 0 || attempt.cents === cents ? attempt.key : crypto.randomUUID();
        setAttempt({ key, cents });
        setBusy(true);
        setFailure(null);
        try {
            await registerInstallmentPayment(installment.id, { amount_cents: cents }, key);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : 'Não foi possível registrar o pagamento.');
            setBusy(false);
            return;
        }
        toast.success('Pagamento registrado.');
        onClose();
        await onSuccess();
    };

    return (
        <form onSubmit={submit} noValidate className="space-y-4">
            <DialogHeader>
                <DialogTitle>Registrar pagamento</DialogTitle>
                <DialogDescription>
                    Saldo da parcela: {formatCurrency(installment.balance_cents / 100)}. Um valor menor deixa a parcela parcial.
                </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
                <Label htmlFor="installment-payment-amount">Valor recebido (R$)</Label>
                <Input
                    id="installment-payment-amount"
                    inputMode="decimal"
                    value={value}
                    disabled={busy}
                    onChange={(event) => setValue(event.target.value)}
                />
            </div>
            {failure && <p role="alert" className="text-body-ui text-destructive-readable">{failure}</p>}
            <DialogFooter>
                <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
                <Button type="submit" disabled={busy}>{busy ? 'Salvando...' : 'Salvar pagamento'}</Button>
            </DialogFooter>
        </form>
    );
}
