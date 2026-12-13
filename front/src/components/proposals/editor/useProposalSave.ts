'use client';

import { useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import type { Deal } from '@crm/back/contracts/deal';
import type { ProposalEditorState, SectionDef } from '@/hooks/useProposalEditorState';
import type { ProposalContent, ProposalExportFormat } from '@crm/back/contracts/proposal-document';
import { downloadProposalExport, saveProposal } from '@/api-clients/proposals';

export interface EditedProposal {
    id: string;
    revision: number;
}

interface UseProposalSaveParams {
    deal: Deal;
    proposal: EditedProposal | null;
    state: ProposalEditorState;
    activeSections: SectionDef[];
    setGenerating: (value: boolean) => void;
}

function toContent(state: ProposalEditorState, activeSections: SectionDef[]): ProposalContent {
    return {
        activeSections: activeSections.map((section) => section.id),
        editableTexts: state.editableTexts,
        config: state.config,
        aiSummary: state.aiSummary || undefined,
        objectives: state.objectives.length ? state.objectives : undefined,
        simplifiedProductNames: Object.keys(state.simplifiedProductNames).length ? state.simplifiedProductNames : undefined,
        softwareHighlights: state.softwareHighlights.length ? state.softwareHighlights : undefined,
        benefitTiles: state.benefitTiles.length ? state.benefitTiles : undefined,
    };
}

export function useProposalSave({ deal, proposal, state, activeSections, setGenerating }: UseProposalSaveParams) {
    const router = useRouter();
    const [isSaving, setIsSaving] = useState(false);
    const [exporting, setExporting] = useState<ProposalExportFormat | null>(null);
    // After the first save, the following ones are new versions of the same Proposal.
    const edited = useRef<EditedProposal | null>(proposal);

    const persist = useCallback(async () => {
        const content = toContent(state, activeSections);
        const saved = await saveProposal(edited.current
            ? { mode: 'new_version', proposal_id: edited.current.id, revision: edited.current.revision, content }
            : { mode: 'create', deal_id: deal.id, content });
        edited.current = { id: saved.id, revision: saved.revision };
        return saved;
    }, [deal.id, state, activeSections]);

    const handleSave = useCallback(async () => {
        setIsSaving(true);
        try {
            const saved = await persist();
            toast.success(`${saved.number} salva (versão ${saved.current_version}).`);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Erro ao salvar rascunho');
        } finally {
            setIsSaving(false);
        }
    }, [persist]);

    /** The server renders saved versions only, so exporting saves first. */
    const handleExport = useCallback(async (format: ProposalExportFormat) => {
        setGenerating(true);
        setExporting(format);
        let savedNumber: string | null = null;
        try {
            const saved = await persist();
            savedNumber = saved.number;
            await downloadProposalExport(saved.id, saved.current_version, format, saved.number);
            toast.success(`${format.toUpperCase()} gerado com sucesso!`);
            if (format === 'pdf') setTimeout(() => router.push(`/pipeline?dealId=${deal.id}&tab=proposals`), 1500);
        } catch (error) {
            const reason = error instanceof Error ? error.message : 'Erro ao exportar proposta';
            toast.error(savedNumber ? `${savedNumber} foi salva, mas a exportação falhou: ${reason}` : reason);
        } finally {
            setGenerating(false);
            setExporting(null);
        }
    }, [deal.id, persist, setGenerating, router]);

    return {
        isSaving,
        exporting,
        handleSave,
        handleExport,
    };
}
