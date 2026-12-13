'use client';

import React from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { PROPOSAL_STATUS } from '@crm/back/contracts/constants';
import { Zap, Download, Send, FileText, Loader2 } from 'lucide-react';
import type { Proposal } from '@crm/back/contracts/proposal';
import type { ChangeProposalStatusInput, ProposalExportFormat } from '@crm/back/contracts/proposal-document';

interface StatusInfo {
    label: string;
    color: string;
}

interface ViewProposalActionsTabProps {
    proposal: Proposal;
    /** Format being generated, if any. */
    exporting: ProposalExportFormat | null;
    onNewVersion: () => void;
    onSend: () => void;
    onExport: (format: ProposalExportFormat) => void;
    onUpdateStatus: (id: string, change: ChangeProposalStatusInput) => Promise<void>;
    getStatusInfo: (status: string) => StatusInfo;
}

export const ViewProposalActionsTab: React.FC<ViewProposalActionsTabProps> = ({
    proposal,
    exporting,
    onNewVersion,
    onSend,
    onExport,
    onUpdateStatus,
    getStatusInfo,
}) => {
    const isExporting = exporting !== null;
    const isSigned = proposal.status === PROPOSAL_STATUS.SIGNED;
    const wasSent = proposal.status === PROPOSAL_STATUS.SENT || proposal.status === PROPOSAL_STATUS.VIEWED;
    const acceptance = proposal.signed_source === 'manual' ? 'Aceite manual' : 'Assinada';
    const { signer } = proposal;

    const changeStatus = async (status: 'rejected' | 'signed') => {
        try {
            await onUpdateStatus(proposal.id, { status, revision: proposal.revision ?? 0 });
            toast.success(status === 'signed' ? 'Aceite manual registrado.' : 'Proposta marcada como recusada.');
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Erro ao atualizar proposta');
        }
    };

    return (
        <div className="max-w-2xl mx-auto space-y-6">
            {/* Release to the client */}
            <div className="bg-card p-6 rounded-[var(--radius-panel)] border border-border shadow-control-ui">
                <div className="flex items-start gap-4 mb-4">
                    <div className="h-10 w-10 shrink-0 rounded-[var(--radius-panel)] bg-primary/10 text-primary flex items-center justify-center">
                        <Send aria-hidden="true" className="h-5 w-5" />
                    </div>
                    <div>
                        <h3 className="text-body-ui font-bold text-foreground">Envio ao cliente</h3>
                        <p className="text-body-ui text-muted-foreground mt-1">Libere a proposta para o cliente. A Evidência de fechamento é sempre um arquivo anexado.</p>
                    </div>
                </div>
                <div className="flex flex-col md:flex-row gap-2">
                    <Button onClick={onSend} className="flex-1" disabled={proposal.status !== PROPOSAL_STATUS.DRAFT}>
                        <Send aria-hidden="true" className="w-4 h-4 mr-2" />
                        Liberar para o Cliente
                    </Button>
                    {!isSigned && (
                        <Button onClick={onNewVersion} variant="outline" className="flex-1">
                            <FileText aria-hidden="true" className="w-4 h-4 mr-2" />
                            Editar (nova versão)
                        </Button>
                    )}
                </div>
            </div>

            {/* Download Actions */}
            <div className="bg-white p-6 rounded-[var(--radius-panel)] border border-border shadow-control-ui">
                <div className="flex items-center gap-4 mb-6">
                    <div className="h-10 w-10 shrink-0 rounded-[var(--radius-panel)] bg-stage-proposal/10 text-stage-proposal flex items-center justify-center">
                        <Download className="h-5 w-5" />
                    </div>
                    <div>
                        <h3 className="text-body-ui font-bold text-foreground font-semibold ds-case-default tracking-normal">Documentos Estáticos</h3>
                        <p className="text-metadata-ui text-muted-foreground ds-case-default font-bold">Exportar versão para apresentação ou impressão.</p>
                    </div>
                </div>

                <div className="flex flex-col md:flex-row gap-2 w-full">
                    <Button
                        onClick={() => onExport('pdf')}
                        disabled={isExporting}
                        variant="outline"
                        className="flex-1 border-primary/20 text-primary hover:bg-primary/5 font-bold tracking-normal h-10 rounded-[var(--radius-panel)] text-metadata-ui"
                    >
                        {exporting === 'pdf' ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> PDF...</> : <><Download className="mr-2 h-4 w-4" /> PDF</>}
                    </Button>

                    <Button
                        onClick={() => onExport('docx')}
                        disabled={isExporting}
                        variant="outline"
                        className="flex-1 border-primary/20 text-primary hover:bg-primary/10 font-bold tracking-normal h-10 rounded-[var(--radius-panel)] text-metadata-ui"
                    >
                        {exporting === 'docx' ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> DOCX...</> : <><FileText className="mr-2 h-4 w-4" /> DOCX</>}
                    </Button>

                    <Button
                        onClick={() => onExport('pptx')}
                        disabled={isExporting}
                        variant="outline"
                        className="flex-1 border-stage-proposal/20 text-stage-proposal hover:bg-stage-proposal/5 font-bold tracking-normal h-10 rounded-[var(--radius-panel)] text-metadata-ui"
                    >
                        {exporting === 'pptx' ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> PPT...</> : <><Zap className="mr-2 h-4 w-4" /> PPT</>}
                    </Button>
                </div>
            </div>

            {/* Status Control */}
            <div className="bg-card p-6 rounded-[var(--radius-panel)] border border-border shadow-control-ui space-y-3">
                <h3 className="text-body-ui font-bold text-foreground">Situação: {isSigned ? acceptance : getStatusInfo(proposal.status).label}</h3>
                {isSigned && signer && (
                    <p className="text-body-ui text-foreground break-words">
                        Assinada pelo link por {[signer.name, signer.title, signer.company].filter(Boolean).join(', ')} ({signer.email}) em{' '}
                        {new Date(signer.signed_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.
                    </p>
                )}
                {isSigned ? (
                    <p className="text-body-ui text-muted-foreground">Proposta assinada não pode ser alterada. Para renegociar, crie uma nova proposta.</p>
                ) : proposal.status !== PROPOSAL_STATUS.REJECTED && (
                    <>
                        <p className="text-body-ui text-muted-foreground">O aceite manual registra seu usuário e bloqueia novas alterações.</p>
                        <div className="flex flex-col md:flex-row gap-2">
                            <Button onClick={() => changeStatus('signed')} variant="outline" className="flex-1">Registrar aceite manual</Button>
                            {wasSent && (
                                <Button onClick={() => changeStatus('rejected')} variant="outline" className="flex-1">Marcar como recusada</Button>
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};
