import type { DealProduct } from './deal';
import type { Proposal } from './proposal';
import type { ProposalDetail, ProposalDistributor, ProposalItem, ProposalSummary } from './proposal-document';

/** Snapshot Item in the shape the editor preview and the renderers already read. */
export function toProposalProduct(
    // The public link sends Items without the catalog fields.
    item: Omit<ProposalItem, 'product_id' | 'is_bid' | 'show_sku_on_proposal'> & Partial<Pick<ProposalItem, 'product_id' | 'is_bid' | 'show_sku_on_proposal'>>,
    distributors: readonly Pick<ProposalDistributor, 'id' | 'name' | 'cnpj'>[],
): DealProduct {
    const distributor = distributors.find(entry => entry.id === item.distributor_id);
    return {
        id: item.id, organization_id: '', deal_id: '', parent_id: item.parent_id,
        product_id: item.product_id ?? undefined, name: item.name, sku: item.sku ?? undefined,
        category: item.category ?? undefined, subcategory: item.subcategory ?? undefined,
        manufacturer: item.manufacturer ?? undefined, description: item.description,
        show_sku_on_proposal: item.show_sku_on_proposal ?? true,
        quantity: item.quantity, pricing_model: item.pricing_model, is_optional: item.is_optional, is_bid: item.is_bid ?? false,
        is_usd: item.is_usd, present_in_usd: item.present_in_usd,
        exchange_rate: item.exchange_rate === null ? undefined : Number(item.exchange_rate),
        unit_price: item.unit_price_cents / 100,
        // Cost and margin never leave the Opportunity.
        cost: 0, margin: 0,
        // An Item with a Distributor is billed by the Distributor; the others by the Organization.
        billing_type: distributor ? 'indirect' : 'direct',
        distributor_id: item.distributor_id ?? undefined,
        distributor_name: distributor?.name ?? null,
        distributor_cnpj: distributor?.cnpj ?? undefined,
    };
}

/** List and modal shape used by the existing Proposal screens. */
export function toProposalView(proposal: ProposalSummary | ProposalDetail): Proposal {
    const document = 'document' in proposal ? proposal.document : undefined;
    const total = (document?.total_cents ?? proposal.total_cents) / 100;
    return {
        id: proposal.id, deal_id: proposal.deal_id, dealId: proposal.deal_id,
        number: proposal.number, status: proposal.status, version: document?.version ?? proposal.current_version,
        title: document?.title ?? proposal.title, template: document?.content.config.template ?? 'executivo',
        content: document?.content ?? {},
        products_json: document?.items.map(item => toProposalProduct(item, document.distributors)),
        subtotal: total, discount: 0, total, currency: document?.currency ?? proposal.currency,
        exchange_rate_notice: document?.exchange_rate_notice,
        company_name: proposal.customer_name, customerName: proposal.customer_name,
        allow_signature: proposal.allow_signature, signed_source: proposal.signed_source,
        signer: 'signer' in proposal ? proposal.signer : undefined,
        revision: proposal.revision, brand: document?.brand,
        createdAt: proposal.created_at, updatedAt: proposal.updated_at,
        sentAt: proposal.sent_at ?? undefined, signedAt: proposal.signed_at ?? undefined,
    };
}
