'use client';

import React, { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Download, Loader2, Save, Settings2, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
    DndContext,
    closestCenter,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
    type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import type { Deal } from '@crm/back/contracts/deal';
import {
    useProposalEditorState,
    type BillingOverride,
    type ObjectiveItem,
    type ProposalEditorInitialData,
} from '@/hooks/useProposalEditorState';
import { SECTION_ICONS, type EditorDistributor } from './proposalEditorTypes';
import { SortableSectionItem } from './SortableSectionItem';
import { ProposalSectionEditor } from './ProposalSectionEditor';
import { ProposalPreviewPane } from './ProposalPreviewPane';
import { useProposalSave, type EditedProposal } from './useProposalSave';

interface ProposalEditorClientProps {
    deal: Deal;
    distributors?: EditorDistributor[];
    initialData?: ProposalEditorInitialData | null;
    /** The Proposal receiving new versions; null creates a new one. */
    proposal?: EditedProposal | null;
    exchangeRateNotice?: string;
}

const CONFIG_TOGGLES = [
    { key: 'showBillingInfo', label: 'Faturamento' },
    { key: 'isPriceStudy', label: 'Estudo de Preços' },
] as const;

const emptySubscribe = () => () => {};

export function ProposalEditorClient({ deal, distributors = [], initialData, proposal = null, exchangeRateNotice }: ProposalEditorClientProps) {
    const router = useRouter();
    const isMounted = useSyncExternalStore(emptySubscribe, () => true, () => false);

    const {
        state,
        dispatch,
        activeSections,
        totalValue,
        toggleSection,
        updateText,
        updateDifferential,
        updateConfig,
        selectSection,
        setAiSummary,
        setGenerating,
        updateBillingOverride,
        initBillingOverrides,
    } = useProposalEditorState(deal, initialData);

    const { isSaving, exporting, handleSave, handleExport } = useProposalSave({
        deal,
        proposal,
        state,
        activeSections,
        setGenerating,
    });

    // Init billing overrides (reducer preserves any existing user overrides)
    useEffect(() => {
        if (distributors.length === 0) return;
        const products = deal.deal_products || [];
        const usedDistIds = [...new Set(products.map((p) => p.distributor_id).filter((id): id is string => Boolean(id)))];
        const overrides: Record<string, BillingOverride> = {};
        usedDistIds.forEach((dId) => {
            const dist = distributors.find((d) => d.id === dId);
            if (dist) {
                overrides[dId] = {
                    selectedCnpj: dist.cnpj || '',
                    selectedBranchName: dist.name,
                    paymentTerms: dist.payment_terms || '',
                };
            }
        });
        if (Object.keys(overrides).length > 0) initBillingOverrides(overrides);
    }, [distributors, deal.deal_products, initBillingOverrides]);

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
        useSensor(KeyboardSensor),
    );

    const handleDragEnd = useCallback((event: DragEndEvent) => {
        const { active, over } = event;
        if (!over || active.id === over.id) return;
        const oldIndex = state.sections.findIndex((s) => s.id === active.id);
        const newIndex = state.sections.findIndex((s) => s.id === over.id);
        if (oldIndex !== -1 && newIndex !== -1) {
            dispatch({ type: 'REORDER_SECTIONS', sections: arrayMove(state.sections, oldIndex, newIndex) });
        }
    }, [state.sections, dispatch]);

    const selectedIndex = useMemo(() => {
        if (!state.selectedSectionId) return 0;
        const idx = activeSections.findIndex((s) => s.id === state.selectedSectionId);
        return idx >= 0 ? idx : 0;
    }, [state.selectedSectionId, activeSections]);

    const currentSection = activeSections[selectedIndex] || null;

    const goToSection = (dir: -1 | 1) => {
        const newIdx = selectedIndex + dir;
        if (newIdx >= 0 && newIdx < activeSections.length) {
            selectSection(activeSections[newIdx].id);
        }
    };

    const previewDeal: Deal = { ...deal, title: state.editableTexts.proposalTitle };
    const isExporting = state.isGenerating;
    const objectives = (state.objectives || []) as ObjectiveItem[];

    return (
        <div data-slot="proposal-editor" className="w-full min-w-0 flex flex-col bg-background xl:h-[calc(100dvh-4rem)]">
            <header className="min-h-[var(--ds-header-height)] border-b border-border bg-card flex flex-wrap items-center justify-between gap-3 p-3 shrink-0 z-40">
                <div className="flex items-center gap-3">
                    <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Voltar à oportunidade"
                        onClick={() => router.push(`/pipeline?dealId=${deal.id}&tab=proposals`)}
                        className="text-muted-foreground hover:text-foreground h-8 w-8"
                    >
                        <ArrowLeft className="w-4 h-4" />
                    </Button>
                    <div className="h-5 w-px bg-border" />
                    <div>
                        <h1 className="text-body-ui font-bold text-foreground leading-tight">{deal.title}</h1>
                        <p className="text-metadata-ui text-muted-foreground">{deal.company} • Editor de Proposta</p>
                    </div>
                </div>

                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleSave}
                        disabled={isSaving || isExporting}
                        className="text-muted-foreground hover:text-foreground gap-1.5 text-metadata-ui h-8"
                    >
                        {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        Salvar
                    </Button>

                    <div className="h-5 w-px bg-border" />

                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={isExporting || activeSections.length === 0}
                                className="gap-1.5 text-metadata-ui h-8"
                            >
                                <Download className="w-3.5 h-3.5" />
                                Exportar
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-[180px]">
                            <DropdownMenuItem onClick={() => handleExport('pptx')}>
                                <FileText className="w-4 h-4 mr-2" />
                                PowerPoint (.pptx)
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handleExport('docx')}>
                                <FileText className="w-4 h-4 mr-2" />
                                Word (.docx)
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>

                    {/* Keep the shared primary foreground, typography and size intact. */}
                    <Button
                        variant="default"
                        size="sm"
                        onClick={() => handleExport('pdf')}
                        disabled={isExporting || activeSections.length === 0}
                    >
                        {exporting
                            ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Gerando...</>
                            : <><Download className="w-3.5 h-3.5" /> Gerar PDF</>
                        }
                    </Button>
                </div>
            </header>
            {exchangeRateNotice && <p className="px-3 py-2 ds-type-body text-muted-foreground">{exchangeRateNotice}</p>}

            <div className="flex-1 min-w-0 flex flex-col xl:flex-row xl:overflow-hidden">
                <aside aria-label="Seções e configurações da proposta" className="w-full xl:w-60 border-b xl:border-b-0 xl:border-r border-border bg-card shrink-0 flex flex-col">
                    <div className="p-3 border-b border-border">
                        <p className="text-metadata-ui font-bold text-muted-foreground ds-case-default tracking-normal">Seções da Proposta</p>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2">
                        {isMounted ? (
                            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                                <SortableContext items={state.sections.map((s) => s.id)} strategy={verticalListSortingStrategy}>
                                    {state.sections.map((section) => (
                                        <SortableSectionItem
                                            key={section.id}
                                            section={section}
                                            isSelected={currentSection?.id === section.id}
                                            onSelect={() => selectSection(section.id)}
                                            onToggle={() => toggleSection(section.id)}
                                        />
                                    ))}
                                </SortableContext>
                            </DndContext>
                        ) : (
                            state.sections.map((section) => {
                                const Icon = SECTION_ICONS[section.id];
                                return (
                                    <div key={section.id} className="flex items-center gap-2 px-2.5 py-2 rounded-[var(--radius-control)] mb-1 border-l-2 border-transparent">
                                        <div className="w-3" />
                                        <Icon className="w-3.5 h-3.5 text-muted-foreground" />
                                        <span className="text-metadata-ui flex-1 truncate text-foreground/80">{section.label}</span>
                                        <Switch checked={section.enabled} aria-label={`Ativar ${section.label}`} className="scale-[0.55]" />
                                    </div>
                                );
                            })
                        )}
                    </div>

                    <div className="border-t border-border p-3 space-y-2">
                        <p className="text-metadata-ui font-bold text-muted-foreground ds-case-default tracking-normal mb-2">Configurações</p>
                        {CONFIG_TOGGLES.map((item) => (
                            <div key={item.key} className="flex items-center justify-between">
                                <span className="text-metadata-ui text-foreground">{item.label}</span>
                                <Switch
                                    aria-label={item.label}
                                    checked={state.config[item.key]}
                                    onCheckedChange={(v) => updateConfig({ [item.key]: v })}
                                    className="scale-[0.65]"
                                />
                            </div>
                        ))}
                    </div>
                </aside>

                <ProposalPreviewPane
                    currentSection={currentSection}
                    selectedIndex={selectedIndex}
                    activeSectionsCount={activeSections.length}
                    onGoToSection={goToSection}
                    previewDeal={previewDeal}
                    totalValue={totalValue}
                    aiSummary={state.aiSummary}
                    objectives={objectives}
                    simplifiedProductNames={state.simplifiedProductNames}
                    editableTexts={state.editableTexts}
                    distributors={distributors}
                    billingOverrides={state.config.billingOverrides}
                />

                <aside aria-label="Propriedades da proposta" className="w-full xl:w-80 border-t xl:border-t-0 xl:border-l border-border bg-card shrink-0 overflow-y-auto flex flex-col">
                    <div className="p-3 border-b border-border">
                        <p className="text-metadata-ui font-bold text-muted-foreground ds-case-default tracking-normal">
                            {currentSection ? `Editar: ${currentSection.label}` : 'Propriedades'}
                        </p>
                    </div>
                    <div className="flex-1 p-4 space-y-4 overflow-y-auto custom-scrollbar">
                        {currentSection ? (
                            <ProposalSectionEditor
                                sectionId={currentSection.id}
                                state={state}
                                deal={deal}
                                distributors={distributors}
                                updateText={updateText}
                                updateSummary={setAiSummary}
                                updateDifferential={updateDifferential}
                                updateConfig={updateConfig}
                                updateBillingOverride={updateBillingOverride}
                            />
                        ) : (
                            <div className="text-center py-10 text-muted-foreground">
                                <Settings2 className="w-8 h-8 mx-auto mb-3 opacity-30" />
                                <p className="text-metadata-ui">Selecione uma seção para editar</p>
                            </div>
                        )}
                    </div>
                </aside>
            </div>
        </div>
    );
}
