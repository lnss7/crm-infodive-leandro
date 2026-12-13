import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { ProposalProductsTable } from './ProposalProductsTable';
import { ProposalVersionHistory } from './ProposalVersionHistory';
import { ViewProposalActionsTab } from './ViewProposalActionsTab';
import { downloadProposalExport } from '@/api-clients/proposals';
import { ProposalBrandProvider } from './ProposalBrandContext';
import { formatCurrency } from '@crm/back/contracts/analytics';
import { PROPOSAL_STATUS } from '@crm/back/contracts/constants';
import { ShieldCheck, Send, History, FileText, TrendingUp, User, Calendar } from 'lucide-react';
import type { Proposal } from '@crm/back/contracts/proposal';
import type { Deal } from '@crm/back/contracts/deal';
import type { ChangeProposalStatusInput, ProposalExportFormat } from '@crm/back/contracts/proposal-document';

interface ViewProposalModalProps {
    proposal: Proposal;
    isOpen: boolean;
    onClose: () => void;
    onDelete: (id: string) => void;
    onUpdateStatus: (id: string, change: ChangeProposalStatusInput) => Promise<void>;
}

function getProposalStatusInfo(status: string) {
    switch (status) {
        case PROPOSAL_STATUS.SIGNED: return { label: 'Assinada', color: 'bg-success/10 text-success border-success/20', icon: ShieldCheck };
        case PROPOSAL_STATUS.SENT: return { label: 'Enviada', color: 'bg-primary/10 text-primary border-primary/20', icon: Send };
        case PROPOSAL_STATUS.VIEWED: return { label: 'Visualizada', color: 'bg-stage-proposal/10 text-stage-proposal border-stage-proposal/20', icon: User };
        case PROPOSAL_STATUS.DRAFT: return { label: 'Rascunho', color: 'bg-muted/50 text-muted-foreground border-border', icon: FileText };
        default: return { label: status, color: 'bg-muted/50 text-muted-foreground border-border', icon: FileText };
    }
}

export const ViewProposalModal: React.FC<ViewProposalModalProps> = ({
    proposal,
    isOpen,
    onClose,
    onUpdateStatus,
}) => {
    const router = useRouter();
    const [exporting, setExporting] = useState<ProposalExportFormat | null>(null);

    const handleExport = async (format: ProposalExportFormat) => {
        setExporting(format);
        try {
            await downloadProposalExport(proposal.id, proposal.version, format, proposal.number);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Não foi possível exportar a proposta.');
        } finally {
            setExporting(null);
        }
    };

    const handleSend = async () => {
        try {
            await onUpdateStatus(proposal.id, { status: 'sent', revision: proposal.revision ?? 0 });
            toast.success(`Proposta ${proposal.number} liberada com sucesso!`);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Erro ao enviar proposta');
        }
    };

    const statusInfo = getProposalStatusInfo(proposal.status);
    const StatusIcon = statusInfo.icon;
    const aiSummary = proposal.content?.aiSummary;

    const propRecord = proposal as unknown as Record<string, unknown>;
    const pseudoDeal = {
        id: proposal.deal_id || proposal.id,
        title: (propRecord.dealTitle as string) || proposal.title,
        company: proposal.company_name || (propRecord.company as string) || (propRecord.customer_name as string) || 'Cliente',
        value: proposal.total,
        stage: 'proposal',
        deal_products: (propRecord.products_json as Array<Record<string, unknown>>) || proposal.products || proposal.content?.products || [],
    } as unknown as Deal;

    const productsList = pseudoDeal.deal_products;
    const expirationDate = proposal.validUntil || (proposal.createdAt ? new Date(new Date(proposal.createdAt).getTime() + 15 * 24 * 60 * 60 * 1000).toLocaleDateString() : 'N/A');

    if (!isOpen) return null;

    return (
        <ProposalBrandProvider brand={proposal.brand}>
        <Dialog open={isOpen} onOpenChange={onClose}>
            <DialogContent className="max-w-5xl w-[95vw] h-[85vh] max-h-[92vh] flex flex-col p-0 gap-0 overflow-hidden shadow-overlay-ui">
                {/* Header */}
                <div className="p-6 md:p-8 border-b border-border flex justify-between items-center relative overflow-hidden ds-gradient-context from-primary/5 to-transparent flex-shrink-0">
                    <div className="flex items-center gap-6 relative z-10 w-full">
                        <div className="h-12 w-12 rounded-[var(--radius-panel)] bg-primary text-white flex items-center justify-center shadow-overlay-ui shadow-primary/20 flex-shrink-0">
                            <FileText className="h-6 w-6" />
                        </div>
                        <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-3 flex-wrap">
                                <DialogTitle className="text-metric-ui font-semibold text-foreground ds-case-default tracking-normal leading-normal truncate">
                                    {proposal.title}
                                </DialogTitle>
                                <span className={`flex items-center gap-2 px-2.5 py-0.5 rounded-full text-metadata-ui font-semibold ds-case-default border tracking-normal ${statusInfo.color}`}>
                                    <StatusIcon className="h-2.5 w-2.5" /> {statusInfo.label}
                                </span>
                            </div>
                            <div className="flex items-center gap-4 mt-2 text-metadata-ui font-bold ds-case-default tracking-normal text-muted-foreground">
                                <span className="flex items-center gap-1.5 bg-background/50 px-2 py-1 rounded-[var(--radius-control)] border border-border/50">
                                    <User className="h-3 w-3 text-primary" />
                                    <span className="truncate max-w-[200px]">{pseudoDeal.company}</span>
                                </span>
                                <span className="flex items-center gap-1.5 bg-background/50 px-2 py-1 rounded-[var(--radius-control)] border border-border/50">
                                    <Calendar className="h-3 w-3 text-success" />
                                    Expira: {expirationDate}
                                </span>
                                <span className="hidden md:inline-block opacity-40">|</span>
                                <span className="hidden md:inline-block opacity-60">Asset #{proposal.number}</span>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-y-auto custom-scrollbar bg-muted/30">
                    <Tabs defaultValue="resume" className="w-full h-full flex flex-col">
                        <div className="sticky top-0 z-20 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 border-b border-border px-6 md:px-8 py-2">
                            <TabsList className="bg-muted w-full md:w-auto overflow-x-auto justify-start flex-nowrap hide-scrollbar">
                                <TabsTrigger value="resume" className="min-w-[100px] gap-2"><FileText className="w-3.5 h-3.5" />Resumo</TabsTrigger>
                                <TabsTrigger value="products" className="min-w-[100px] gap-2"><ShieldCheck className="w-3.5 h-3.5" />Produtos</TabsTrigger>
                                <TabsTrigger value="financial" className="min-w-[100px] gap-2"><TrendingUp className="w-3.5 h-3.5" />Financeiro</TabsTrigger>
                                <TabsTrigger value="actions" className="min-w-[100px] gap-2"><Send className="w-3.5 h-3.5" />Ações</TabsTrigger>
                                <TabsTrigger value="history" className="min-w-[100px] gap-2"><History className="w-3.5 h-3.5" />Histórico</TabsTrigger>
                            </TabsList>
                        </div>

                        <div className="p-6 md:p-8 flex-1">
                            <TabsContent value="resume" className="mt-0 h-full">
                                <div className="space-y-6 max-w-4xl mx-auto">
                                    {aiSummary ? (
                                        <div className="ds-gradient-context from-stage-proposal/5 to-primary/5 p-8 rounded-[var(--radius-panel)] border border-stage-proposal/10 shadow-control-ui relative overflow-hidden">
                                            <div className="absolute top-0 right-0 w-32 h-32 bg-stage-proposal/10 rounded-full blur-3xl -mr-10 -mt-10" />
                                            <div className="absolute bottom-0 left-0 w-32 h-32 bg-primary/10 rounded-full blur-3xl -ml-10 -mb-10" />
                                            <div className="relative">
                                                <div className="flex items-center gap-3 mb-4">
                                                    <div className="h-8 w-8 rounded-[var(--radius-panel)] bg-stage-proposal text-white flex items-center justify-center shadow-overlay-ui shadow-stage-proposal/20">
                                                        <TrendingUp className="h-4 w-4" />
                                                    </div>
                                                    <h4 className="text-body-ui font-semibold ds-case-default tracking-normal text-stage-proposal">Resumo Executivo</h4>
                                                </div>
                                                <p className="text-body-ui text-foreground leading-relaxed whitespace-pre-line relative z-10">{aiSummary}</p>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="flex flex-col items-center justify-center p-12 bg-card rounded-[var(--radius-panel)] border border-border text-center">
                                            <div className="h-12 w-12 rounded-full bg-primary/10 text-primary flex items-center justify-center mb-4">
                                                <FileText className="h-6 w-6" />
                                            </div>
                                            <h3 className="text-section-title font-bold text-foreground">Proposta Gerada</h3>
                                            <p className="text-muted-foreground mt-2 max-w-sm">Esta proposta não possui um resumo executivo preenchido, mas todos os detalhes estão nas abas seguintes.</p>
                                        </div>
                                    )}

                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pt-4">
                                        {['Capa', 'Confidencialidade', 'Premissas'].map((label, i) => (
                                            <div key={i} className="aspect-[1/1.414] bg-card border border-border border-dashed rounded-[var(--radius-panel)] shadow-control-ui flex items-center justify-center relative overflow-hidden group hover:border-primary transition-colors cursor-default">
                                                <div className="absolute inset-0 bg-primary/5 opacity-0 group-hover:opacity-100 transition-opacity" />
                                                <FileText className="h-8 w-8 text-muted-foreground/30 group-hover:text-primary/50 transition-colors" />
                                                <div className="absolute bottom-3 left-0 w-full text-center">
                                                    <span className="text-metadata-ui font-bold ds-case-default tracking-normal text-muted-foreground group-hover:text-primary transition-colors">{label}</span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </TabsContent>

                            <TabsContent value="products" className="mt-0">
                                <div className="bg-white rounded-[var(--radius-panel)] border border-border shadow-control-ui p-6 overflow-hidden min-h-[500px]">
                                    <ProposalProductsTable productsList={productsList || []} />
                                </div>
                            </TabsContent>

                            <TabsContent value="financial" className="mt-0">
                                <div className="max-w-xl mx-auto space-y-6">
                                    <div className="ds-gradient-context from-primary to-stage-proposal p-8 rounded-[var(--radius-panel)] text-white shadow-overlay-ui relative overflow-hidden">
                                        <div className="absolute -top-24 -right-24 w-48 h-48 bg-white/10 rounded-full blur-2xl" />
                                        <div className="absolute -bottom-24 -left-24 w-48 h-48 bg-black/10 rounded-full blur-2xl" />

                                        <p className="text-metadata-ui font-semibold ds-case-default tracking-normal opacity-80 mb-6 flex items-center gap-2">
                                            <ShieldCheck className="w-3.5 h-3.5" />
                                            Resumo Financeiro
                                        </p>

                                        <div className="space-y-4 relative z-10">
                                            <div className="flex justify-between items-center pb-4 border-b border-white/20">
                                                <span className="text-body-ui font-bold ds-case-default tracking-normal opacity-90">Subtotal Produtos</span>
                                                <span className="text-section-title font-bold">{formatCurrency(proposal.subtotal)}</span>
                                            </div>
                                            <div className="pt-2">
                                                <p className="text-metadata-ui font-semibold ds-case-default tracking-normal opacity-80 mb-2">Total Oportunidade</p>
                                                <div className="flex justify-between items-baseline">
                                                    <span className="text-page-title font-semibold tracking-normal">{formatCurrency(proposal.total)}</span>
                                                    <span className="text-body-ui font-bold opacity-80 ds-case-default tracking-normal">BRL</span>
                                                </div>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="bg-white p-6 rounded-[var(--radius-panel)] border border-border shadow-control-ui">
                                        <h3 className="text-body-ui font-bold text-foreground ds-case-default tracking-normal mb-4">Quebra por Faturamento</h3>
                                        <div className="space-y-4">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-3">
                                                    <div className="w-2 h-2 rounded-full bg-primary" />
                                                    <span className="text-body-ui font-medium">Faturamento Direto</span>
                                                </div>
                                                <span className="text-body-ui font-bold text-foreground">100%</span>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </TabsContent>

                            <TabsContent value="actions" className="mt-0">
                                <ViewProposalActionsTab
                                    proposal={proposal}
                                    exporting={exporting}
                                    onNewVersion={() => router.push(`/pipeline/proposals/editor/${proposal.deal_id}?proposalId=${proposal.id}`)}
                                    onSend={handleSend}
                                    onExport={handleExport}
                                    onUpdateStatus={onUpdateStatus}
                                    getStatusInfo={getProposalStatusInfo}
                                />
                            </TabsContent>

                            <TabsContent value="history" className="mt-0">
                                <div className="max-w-4xl mx-auto">
                                    <ProposalVersionHistory proposal={proposal} />
                                </div>
                            </TabsContent>
                        </div>
                    </Tabs>
                </div>
            </DialogContent>
        </Dialog>
        </ProposalBrandProvider>
    );
};
