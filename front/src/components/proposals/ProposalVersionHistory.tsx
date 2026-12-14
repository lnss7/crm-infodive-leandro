import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, History, Copy, FileText } from 'lucide-react';
import { toast } from 'sonner';
import type { ProposalVersionSummary } from '@crm/back/contracts/proposal-document';
import { formatProposalDisplayCurrency } from '@crm/back/contracts/proposalDisplayValues';
import { getProposal } from '@/api-clients/proposals';
import type { Proposal } from '@crm/back/contracts/proposal';
import { Button } from '@/components/ui/button';

export function ProposalVersionHistory({ proposal, canRestore = true }: { proposal: Proposal; canRestore?: boolean }) {
    const [versions, setVersions] = useState<ProposalVersionSummary[] | null>(null);
    const router = useRouter();

    useEffect(() => {
        let active = true;
        getProposal(proposal.id)
            .then((detail) => { if (active) setVersions([...detail.versions].reverse()); })
            .catch(() => {
                toast.error('Erro ao carregar histórico de versões.');
                if (active) setVersions([]);
            });
        return () => { active = false; };
    }, [proposal.id]);

    if (!versions) {
        return (
            <div role="status" className="flex justify-center items-center py-12">
                <Loader2 aria-hidden="true" className="h-6 w-6 animate-spin text-muted-foreground mr-2" />
                <span className="text-body-ui text-muted-foreground">Carregando histórico...</span>
            </div>
        );
    }

    return (
        <div className="bg-card rounded-[var(--radius-panel)] border border-border shadow-control-ui p-4">
            <h3 className="text-metadata-ui font-semibold text-foreground mb-4 flex items-center gap-2">
                <History aria-hidden="true" className="h-3.5 w-3.5 text-info" />
                Histórico de Versões
            </h3>
            <ol className="space-y-3">
                {versions.map((version) => {
                    const isCurrent = version.version === proposal.version;
                    return (
                        <li key={version.version} className={`rounded-[var(--radius-panel)] border p-3.5 ${isCurrent ? 'bg-info-subtle border-info' : 'bg-card border-border'}`}>
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5">
                                    <FileText aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
                                    <div>
                                        <h4 className="text-body-ui font-bold">
                                            Versão {version.version}{isCurrent ? ' (atual)' : ''}
                                        </h4>
                                        <p className="text-metadata-ui text-muted-foreground">
                                            {new Date(version.created_at).toLocaleString('pt-BR')} • {version.title}
                                        </p>
                                    </div>
                                </div>
                                <p className="text-body-ui font-semibold">
                                    {formatProposalDisplayCurrency(version.total_cents / 100, version.currency)}
                                </p>
                            </div>
                            {canRestore && !isCurrent && proposal.status !== 'signed' && (
                                <div className="mt-2.5 pt-2.5 border-t border-border flex justify-end">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => router.push(`/pipeline/proposals/editor/${proposal.deal_id}?proposalId=${proposal.id}&version=${version.version}`)}
                                    >
                                        <Copy aria-hidden="true" className="h-3 w-3 mr-1.5" />
                                        Restaurar Versão
                                    </Button>
                                </div>
                            )}
                        </li>
                    );
                })}
            </ol>
        </div>
    );
}
