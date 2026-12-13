'use client';

import React from 'react';
import { ChevronLeft, ChevronRight, EyeOff } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@crm/back/contracts/format';
import type { Deal } from '@crm/back/contracts/deal';
import type {
    SectionId,
    SectionDef,
    EditableTexts,
    BillingOverride,
    ObjectiveItem,
} from '@/hooks/useProposalEditorState';
import { ProposalCoverPage } from '@/components/proposals/ProposalCoverPage';
import { ProposalConfidentialityPage } from '@/components/proposals/ProposalConfidentialityPage';
import { ProposalOverviewPage } from '@/components/proposals/ProposalOverviewPage';
import { ProposalHardwarePage } from '@/components/proposals/ProposalHardwarePage';
import { ProposalSoftwarePage } from '@/components/proposals/ProposalSoftwarePage';
import { ProposalInvestmentPage } from '@/components/proposals/ProposalInvestmentPage';
import { ProposalDifferentialsPage } from '@/components/proposals/ProposalDifferentialsPage';
import { ProposalCustomNotesPage } from '@/components/proposals/ProposalCustomNotesPage';
import { SECTION_ICONS, type EditorDistributor } from './proposalEditorTypes';

interface ProposalPreviewPaneProps {
    currentSection: SectionDef | null;
    selectedIndex: number;
    activeSectionsCount: number;
    onGoToSection: (dir: -1 | 1) => void;
    previewDeal: Deal;
    totalValue: number;
    aiSummary: string;
    objectives: ObjectiveItem[];
    simplifiedProductNames: Record<string, string>;
    editableTexts: EditableTexts;
    distributors: EditorDistributor[];
    billingOverrides: Record<string, BillingOverride>;
}

export function ProposalPreviewPane({
    currentSection,
    selectedIndex,
    activeSectionsCount,
    onGoToSection,
    previewDeal,
    totalValue,
    aiSummary,
    objectives,
    simplifiedProductNames,
    editableTexts,
    distributors,
    billingOverrides,
}: ProposalPreviewPaneProps) {
    const CurrentSectionIcon = currentSection ? SECTION_ICONS[currentSection.id] : null;

    return (
        <section aria-label="Prévia da proposta" className="flex-1 min-w-0 bg-surface-subtle flex flex-col overflow-hidden">
            <div className="min-h-[var(--ds-control-height-large)] border-b border-border bg-card flex flex-wrap gap-2 items-center justify-between p-2 shrink-0">
                <div className="flex items-center gap-2">
                    <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Seção anterior"
                        onClick={() => onGoToSection(-1)}
                        disabled={selectedIndex <= 0}
                        className="h-7 w-7"
                    >
                        <ChevronLeft className="w-4 h-4" />
                    </Button>
                    <span className="text-metadata-ui font-bold text-foreground min-w-[80px] text-center">
                        {currentSection ? `${selectedIndex + 1} / ${activeSectionsCount}` : '—'}
                    </span>
                    <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Próxima seção"
                        onClick={() => onGoToSection(1)}
                        disabled={selectedIndex >= activeSectionsCount - 1}
                        className="h-7 w-7"
                    >
                        <ChevronRight className="w-4 h-4" />
                    </Button>
                </div>
                {currentSection && CurrentSectionIcon && (
                    <div className="flex items-center gap-2">
                        <CurrentSectionIcon className="w-3.5 h-3.5 text-primary" />
                        <span className="text-metadata-ui font-bold text-foreground">{currentSection.label}</span>
                    </div>
                )}
                <div className="flex items-center gap-4 text-metadata-ui text-muted-foreground">
                    <span>{activeSectionsCount} páginas</span>
                    <span>{previewDeal.deal_products?.length || 0} produtos</span>
                    <span className="font-bold text-primary">{formatCurrency(totalValue)}</span>
                </div>
            </div>

            <div role="region" aria-label="Documento da proposta" tabIndex={0} className="flex-1 overflow-auto flex items-start justify-start p-3 sm:p-6 focus-ring">
                <AnimatePresence mode="wait">
                    {currentSection ? (
                        <motion.div
                            key={currentSection.id}
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -10 }}
                            transition={{ duration: 0.2 }}
                            className="shrink-0 bg-white rounded-[var(--radius-control)] shadow-card-ui border border-border overflow-hidden"
                            style={{ width: 'fit-content' }}
                        >
                            <div className="w-[210mm]" style={{ zoom: 'var(--ds-document-preview-scale)' }}>
                                <PagePreview
                                    sectionId={currentSection.id}
                                    deal={previewDeal}
                                    aiSummary={aiSummary}
                                    objectives={objectives}
                                    simplifiedProductNames={simplifiedProductNames}
                                    editableTexts={editableTexts}
                                    distributors={distributors}
                                    billingOverrides={billingOverrides}
                                />
                            </div>
                        </motion.div>
                    ) : (
                        <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
                            <EyeOff className="w-10 h-10 mb-3 opacity-30" />
                            <p className="text-body-ui font-bold">Nenhuma seção ativa</p>
                            <p className="text-metadata-ui mt-1">Ative pelo menos uma seção na barra lateral</p>
                        </div>
                    )}
                </AnimatePresence>
            </div>
        </section>
    );
}

function PagePreview({
    sectionId,
    deal,
    aiSummary,
    objectives,
    simplifiedProductNames,
    editableTexts,
    distributors,
    billingOverrides,
}: {
    sectionId: SectionId;
    deal: Deal;
    aiSummary?: string;
    objectives?: ObjectiveItem[];
    simplifiedProductNames?: Record<string, string>;
    editableTexts: EditableTexts;
    distributors: EditorDistributor[];
    billingOverrides: Record<string, BillingOverride>;
}) {
    const today = new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });

    switch (sectionId) {
        case 'cover':
            return <ProposalCoverPage dealTitle={deal.title} companyName={deal.company || 'Cliente'} date={today} mainTitle={editableTexts.proposalTitle} sellerName={deal.owner} />;
        case 'confidentiality':
            return <ProposalConfidentialityPage />;
        case 'overview':
            return <ProposalOverviewPage dealTitle={deal.title} aiSummary={aiSummary} objectives={objectives} />;
        case 'hardware':
            return <ProposalHardwarePage deal={deal} simplifiedProductNames={simplifiedProductNames} />;
        case 'software':
            return <ProposalSoftwarePage deal={deal} simplifiedProductNames={simplifiedProductNames} />;
        case 'investment':
            return <ProposalInvestmentPage deal={deal} distributors={distributors} billingOverrides={billingOverrides} simplifiedProductNames={simplifiedProductNames} />;
        case 'differentials':
            return <ProposalDifferentialsPage />;
        case 'custom_notes':
            return <ProposalCustomNotesPage title={editableTexts.customNotesTitle} content={editableTexts.customNotesContent} />;
        default:
            return null;
    }
}
