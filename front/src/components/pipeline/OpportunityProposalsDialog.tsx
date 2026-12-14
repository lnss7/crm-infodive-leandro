import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { OpportunitySnapshot } from '@crm/back/contracts/opportunity';
import type { Proposal } from '@crm/back/contracts/proposal';
import type { ChangeProposalStatusInput } from '@crm/back/contracts/proposal-document';
import { toProposalView } from '@crm/back/contracts/proposal-view';
import { changeProposalStatus } from '@/api-clients/proposals';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ProposalsTab } from '@/components/proposals/ProposalsTab';
import { ViewProposalModal } from '@/components/proposals/ViewProposalModal';

export function OpportunityProposalsDialog({ deal, onClose }: {
    deal: OpportunitySnapshot['deals'][number];
    onClose: () => void;
}) {
    const router = useRouter();
    const [selected, setSelected] = useState<Proposal | null>(null);
    const editable = deal.proposal_access === 'editor';

    async function updateStatus(id: string, change: ChangeProposalStatusInput) {
        setSelected(toProposalView(await changeProposalStatus(id, change)));
    }

    if (selected) {
        return <ViewProposalModal key={selected.id} proposal={selected} isOpen onClose={() => setSelected(null)}
            onUpdateStatus={editable ? updateStatus : undefined} />;
    }

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
                <DialogTitle>{deal.title}</DialogTitle>
                <DialogDescription>{deal.company}</DialogDescription>
                <Tabs defaultValue="proposals">
                    <TabsList aria-label="Abas da oportunidade">
                        <TabsTrigger value="proposals">Propostas</TabsTrigger>
                    </TabsList>
                    <TabsContent value="proposals">
                        <ProposalsTab dealId={deal.id} onView={setSelected}
                            onGenerate={editable ? () => router.push(`/pipeline/proposals/editor/${deal.id}`) : undefined} />
                    </TabsContent>
                </Tabs>
            </DialogContent>
        </Dialog>
    );
}
