import { PipelineClientPage } from './client-page';

export default async function PipelinePage({ searchParams }: { searchParams: Promise<{ dealId?: string | string[]; tab?: string }> }) {
    const { dealId, tab } = await searchParams;
    return <PipelineClientPage proposalDealId={tab === 'proposals' && typeof dealId === 'string' ? dealId : undefined} />;
}
