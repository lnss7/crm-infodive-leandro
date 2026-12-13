'use client';

import React, { useState } from 'react';
import { Check, FileText, Loader2, Sparkles, Upload } from 'lucide-react';
import { toast } from 'sonner';
import type { InvoicePreview } from '@crm/back/contracts/invoice';
import type { OrderRecord } from '@crm/back/contracts/order';
import { attachInvoice, uploadInvoice } from '@/api-clients/sales';
import { formatCurrency } from '@crm/back/contracts/format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';

interface InvoiceUploadModalProps {
    /** Order receiving the invoice; null keeps the dialog closed. */
    order: OrderRecord | null;
    onOpenChange: (open: boolean) => void;
    onSuccess: () => Promise<void>;
}

const brazilianDate = (isoDate: string) => isoDate.split('-').reverse().join('/');
const reason = (error: unknown) => error instanceof Error ? error.message : 'Não foi possível processar a nota fiscal.';

export function InvoiceUploadModal({ order, onOpenChange, onSuccess }: InvoiceUploadModalProps) {
    const [busy, setBusy] = useState(false);
    const [file, setFile] = useState<File | null>(null);
    const [preview, setPreview] = useState<InvoicePreview | null>(null);
    const [failure, setFailure] = useState<string | null>(null);

    const clearFile = () => {
        setFile(null);
        setPreview(null);
        setFailure(null);
    };

    const close = () => {
        clearFile();
        onOpenChange(false);
    };

    const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        const selected = event.target.files?.[0];
        if (!selected) return;
        clearFile();
        if (!/\.(xml|pdf)$/i.test(selected.name)) {
            setFailure('Selecione XML de NF-e ou DANFE PDF.');
            return;
        }
        setFile(selected);
    };

    const run = async (work: () => Promise<void>) => {
        setBusy(true);
        setFailure(null);
        try {
            await work();
        } catch (error) {
            setFailure(reason(error));
        } finally {
            setBusy(false);
        }
    };

    const analyze = () => run(async () => {
        if (!order || !file) return;
        setPreview(await uploadInvoice(order.id, file));
    });

    const confirm = () => run(async () => {
        if (!order || !preview) return;
        await attachInvoice(order.id, { revision: order.revision, file_id: preview.file_id });
        toast.success('Nota fiscal salva e pedido atualizado.');
        close();
        await onSuccess();
    });

    return (
        <Dialog open={order !== null} onOpenChange={(open) => { if (!open) close(); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Upload de Nota Fiscal (XML/PDF)</DialogTitle>
                    <DialogDescription>
                        O sistema lê o número e as parcelas da nota. Confira os dados antes de salvar.
                    </DialogDescription>
                </DialogHeader>

                <div className={`py-8 flex flex-col items-center justify-center border-2 border-dashed rounded-[var(--radius-panel)] transition-all relative ${file ? 'border-success/50 bg-success-subtle' : 'border-border bg-muted/20 hover:border-primary/50'}`}>
                    {file ? (
                        <div className="flex flex-col items-center">
                            <div className="bg-success text-primary-foreground p-2 rounded-full mb-2">
                                <Check className="w-5 h-5" />
                            </div>
                            <p className="text-body-ui font-bold text-success-readable">{file.name}</p>
                        </div>
                    ) : (
                        <>
                            <Upload className="w-10 h-10 text-muted-foreground mb-2" />
                            <p className="text-body-ui font-medium">Selecione ou arraste o arquivo da NF</p>
                            <p className="text-metadata-ui text-muted-foreground mt-1 ds-case-default font-bold tracking-normal">Suporta XML e PDF</p>
                        </>
                    )}
                    <input
                        type="file"
                        aria-label="Arquivo da nota fiscal"
                        className="absolute inset-0 opacity-0 cursor-pointer"
                        accept=".xml,.pdf"
                        disabled={busy}
                        onChange={handleFileChange}
                    />
                </div>

                {failure && (
                    <p role="alert" className="text-body-ui text-destructive-readable">{failure}</p>
                )}

                {preview && (
                    <div className="mt-6 border-t pt-6">
                        <div className="rounded-[var(--radius-panel)] border border-primary/20 bg-card p-5 space-y-4 shadow-control-ui ring-1 ring-primary/5">
                            <div className="flex items-center gap-2 text-primary font-bold text-metadata-ui ds-case-default tracking-normal">
                                <Sparkles className="w-3 h-3" />
                                Dados lidos da nota
                            </div>
                            <div className="grid grid-cols-2 gap-y-4 gap-x-6">
                                <div className="space-y-1">
                                    <p className="text-metadata-ui text-muted-foreground ds-case-default font-bold tracking-normal">Número da NF</p>
                                    <p className="text-body-ui font-semibold text-foreground">{preview.number}</p>
                                </div>
                                <div className="space-y-1 text-right">
                                    <p className="text-metadata-ui text-muted-foreground ds-case-default font-bold tracking-normal">Data Emissão</p>
                                    <p className="text-body-ui font-semibold text-foreground">{brazilianDate(preview.issued_on)}</p>
                                </div>
                                <div className="col-span-2 py-2 border-y border-border/50">
                                    <p className="text-metadata-ui text-muted-foreground ds-case-default font-bold tracking-normal mb-1 font-mono">Emitente / Fornecedor</p>
                                    <p className="text-body-ui font-medium text-foreground truncate">{preview.issuer}</p>
                                </div>
                                <div className="col-span-2 bg-muted/30 p-3 rounded-[var(--radius-panel)] flex justify-between items-center">
                                    <p className="text-metadata-ui text-muted-foreground ds-case-default font-bold">Valor Total da NF</p>
                                    <p className="text-section-title font-semibold text-primary">{formatCurrency(preview.total_cents / 100)}</p>
                                </div>
                                <div className="col-span-2 mt-2 border-t pt-4">
                                    <p className="text-metadata-ui text-primary ds-case-default font-bold tracking-normal mb-3 flex items-center gap-2">
                                        <FileText className="w-3 h-3" />
                                        Parcelas ({preview.installments.length})
                                    </p>
                                    {preview.installments.length === 0 && (
                                        <p className="text-body-ui text-muted-foreground">A nota não traz parcelas.</p>
                                    )}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                        {preview.installments.map((installment, index) => (
                                            <div key={index} className="bg-background border border-primary/10 rounded-[var(--radius-panel)] p-3 flex flex-col items-center justify-center text-center shadow-control-ui">
                                                <Badge variant="outline" className="mb-2 text-metadata-ui tracking-normal bg-primary/5 text-primary border-primary/20">PARCELA {index + 1}</Badge>
                                                <span className="text-body-ui font-semibold text-foreground">{formatCurrency(installment.amount_cents / 100)}</span>
                                                <span className="text-metadata-ui text-muted-foreground font-bold font-mono mt-1">Venc: <span className="text-primary">{brazilianDate(installment.due_date)}</span></span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                <DialogFooter className="mt-8">
                    <Button variant="ghost" className="text-muted-foreground" onClick={close}>
                        Cancelar
                    </Button>

                    {file && !preview && (
                        <Button className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold px-6 shadow-overlay-ui shadow-primary/20" disabled={busy} onClick={analyze}>
                            {busy ? (
                                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Analisando documento...</>
                            ) : (
                                <><Sparkles className="w-4 h-4 mr-2" />Analisar XML/PDF</>
                            )}
                        </Button>
                    )}

                    {preview && (
                        <Button className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold px-8 shadow-overlay-ui shadow-primary/20" disabled={busy} onClick={confirm}>
                            {busy ? (
                                <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Gravando...</>
                            ) : (
                                <><Check className="w-4 h-4 mr-2" />Confirmar e salvar NF</>
                            )}
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
