
import React, { useState } from 'react';
import { X, AlertCircle } from 'lucide-react';
import { OPPORTUNITY_LOSS_NOTES_LIMIT, OPPORTUNITY_LOSS_REASONS, type OpportunityLossReason } from '@crm/back/contracts/opportunity';
import type { Deal } from '@crm/back/contracts/deal';

interface LostDealModalProps {
    deal: Pick<Deal, 'title'>;
    isOpen: boolean;
    busy?: boolean;
    error?: string;
    onClose: () => void;
    onConfirm: (reason: OpportunityLossReason, notes: string) => void;
}

const REASON_ICONS: Record<OpportunityLossReason, string> = {
    price: '💰', competitor: '⚔️', feature: '⚙️', timing: '⏳', ghosted: '👻', other: '📝',
};

export const LostDealModal: React.FC<LostDealModalProps> = ({ deal, isOpen, busy = false, error, onClose, onConfirm }) => {
    const [selectedReason, setSelectedReason] = useState<OpportunityLossReason | ''>('');
    const [notes, setNotes] = useState('');

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="absolute inset-0 ds-overlay-backdrop backdrop-blur-sm transition-opacity" onClick={onClose} />

            <div role="dialog" aria-modal="true" aria-label="Registrar perda da oportunidade" onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onClose(); }} className="relative bg-card rounded-[var(--radius-panel)] shadow-overlay-ui w-full max-w-md overflow-hidden transform transition-all animate-scale-in border border-border">
                <div className="px-6 py-5 border-b border-border flex justify-between items-center bg-destructive-subtle">
                    <div className="flex items-center gap-2">
                        <div className="bg-destructive-subtle p-2 rounded-[var(--radius-panel)]">
                            <AlertCircle className="h-5 w-5 text-destructive-readable" />
                        </div>
                        <h3 className="text-foreground ds-type-section-title tracking-normal">Marcar como Perdido</h3>
                    </div>
                    <button type="button" autoFocus aria-label="Fechar registro da perda" disabled={busy} onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors">
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <div className="p-6">
                    <p className="ds-type-body text-muted-foreground mb-6">
                        Por que perdemos a oportunidade <span className="text-foreground">{deal.title}</span>?
                        <br />Isso nos ajuda a melhorar nossas vendas.
                    </p>

                    <div className="space-y-4">
                        <label className="ds-type-metadata-emphasis text-muted-foreground ds-case-default tracking-normal block mb-2 ml-1">Motivo Principal</label>
                        <div className="grid grid-cols-2 gap-2">
                            {OPPORTUNITY_LOSS_REASONS.map(reason => (
                                <button
                                    type="button"
                                    key={reason.id}
                                    aria-pressed={selectedReason === reason.id} onClick={() => setSelectedReason(reason.id)}
                                    className={`
                                        flex items-center gap-2 p-3 rounded-[var(--radius-panel)] border ds-type-metadata-emphasis ds-case-default tracking-normal transition-all
                                        ${selectedReason === reason.id
                                            ? 'border-destructive bg-destructive-subtle text-destructive-readable ring-1 ring-destructive shadow-card-ui'
                                            : 'border-border bg-muted/30 hover:border-destructive/30 hover:bg-muted text-muted-foreground'
                                        }
                                    `}
                                >
                                    <span aria-hidden="true">{REASON_ICONS[reason.id]}</span>
                                    <span>{reason.label}</span>
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="mt-8 space-y-2">
                        <label className="ds-type-metadata-emphasis text-muted-foreground ds-case-default tracking-normal block ml-1">Observações Adicionais</label>
                        <textarea
                            aria-label="Observações adicionais da perda"
                            maxLength={OPPORTUNITY_LOSS_NOTES_LIMIT}
                            className="w-full p-4 bg-muted/30 border border-border rounded-[var(--radius-panel)] focus:border-destructive outline-none text-foreground placeholder:text-muted-foreground min-h-[100px] transition-all ds-type-control"
                            placeholder="Descreva detalhes sobre a perda..."
                            value={notes}
                            onChange={e => setNotes(e.target.value)}
                        />
                    </div>

                    {error && <p role="alert" className="mt-4 ds-type-body text-destructive-readable">{error}</p>}

                    <div className="mt-6 flex gap-3">
                        <button
                            type="button"
                            disabled={busy}
                            onClick={onClose}
                            className="flex-1 py-3.5 bg-muted/30 border border-border text-muted-foreground rounded-[var(--radius-panel)] hover:bg-muted/50 transition-all ds-case-default ds-type-metadata-emphasis tracking-normal"
                        >
                            Cancelar
                        </button>
                        <button
                            type="button"
                            onClick={() => { if (selectedReason) onConfirm(selectedReason, notes); }}
                            disabled={!selectedReason || busy}
                            className={`
                                flex-1 py-3.5 rounded-[var(--radius-panel)] shadow-overlay-ui transition-all flex items-center justify-center gap-2 ds-case-default ds-type-metadata-emphasis tracking-normal
                                ${selectedReason
                                    ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90'
                                    : 'bg-muted/50 text-muted-foreground cursor-not-allowed border border-border'
                                }
                            `}
                        >
                            {busy ? 'Salvando...' : 'Confirmar Perda'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};
