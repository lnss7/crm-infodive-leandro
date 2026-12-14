'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import type { ProposalEditorData } from '@crm/back/contracts/proposal-document';
import { toProposalProduct } from '@crm/back/contracts/proposal-view';
import { getProposalEditor } from '@/api-clients/proposals';
import type { Deal } from '@crm/back/contracts/deal';
import { ProposalBrandProvider } from '../ProposalBrandContext';
import { ProposalEditorClient } from './ProposalEditorClient';

interface ProposalEditorLoaderProps {
    dealId: string;
    proposalId?: string;
    version?: number;
}

export function ProposalEditorLoader({ dealId, proposalId, version }: ProposalEditorLoaderProps) {
    const [data, setData] = useState<ProposalEditorData | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        getProposalEditor({ deal_id: dealId, proposal_id: proposalId, version })
            .then((result) => { if (active) setData(result); })
            .catch((failure: unknown) => {
                if (active) setError(failure instanceof Error ? failure.message : 'Não foi possível abrir o editor.');
            });
        return () => { active = false; };
    }, [dealId, proposalId, version]);

    if (error) {
        return (
            <div role="alert" className="p-8 text-center text-body-ui">
                <p className="text-destructive-readable mb-3">{error}</p>
                <Link className="focus-ring underline" href={`/pipeline?dealId=${dealId}&tab=proposals`}>Voltar à oportunidade</Link>
            </div>
        );
    }
    if (!data) {
        return (
            <div role="status" className="flex justify-center items-center p-12 text-muted-foreground">
                <Loader2 aria-hidden="true" className="h-6 w-6 animate-spin mr-2" /> Carregando editor...
            </div>
        );
    }

    const products = data.items.map((item) => toProposalProduct(item, data.distributors));
    const deal = {
        id: data.deal.id, title: data.deal.title, company: data.deal.company,
        owner: data.deal.owner_name, deal_products: products,
    } as unknown as Deal;

    return (
        <ProposalBrandProvider brand={data.brand} logoUrl={data.logo_url}>
            <ProposalEditorClient
                deal={deal}
                distributors={data.distributors.map((distributor) => ({ ...distributor, logo_url: null, account_contacts: [] }))}
                initialData={data.content}
                proposal={data.proposal}
                exchangeRateNotice={data.exchange_rate_notice}
            />
        </ProposalBrandProvider>
    );
}
