import { z } from 'zod';
import { CrmApiError } from '../contracts/api-rpc';
import type { Permission } from '../contracts/auth';
import {
    PROPOSAL_EXCHANGE_RATE_NOTICE, changeProposalStatusSchema, proposalEditorArgsSchema, saveProposalSchema,
    type ProposalBrand, type ProposalContent, type ProposalDetail, type ProposalDistributor,
    type ProposalEditorData, type ProposalItem, type ProposalSummary,
} from '../contracts/proposal-document';
import { ActorUnavailableError, withActor, type Actor, type ActorTransaction } from '../db/actor';
import type { OpportunityRow, ProposalRow } from '../db/schema';
import { isOpenOpportunity } from '../domain/opportunity';
import { totalOpportunityItems } from '../domain/opportunity-item';
import { permissionScope } from '../domain/permission-matrix';
import { canTransitionProposal, formatProposalNumber, isProposalFrozen, proposalHasHistory, proposalYear } from '../domain/proposal';
import { hasDatabaseErrorCode } from '../lib/database-error';
import { logOperationalError } from '../lib/operational-telemetry';
import { requireActorPermission } from '../lib/server-authorization';
import { listAccounts } from '../repositories/accounts-repository';
import * as opportunityRepository from '../repositories/opportunities-repository';
import * as itemRepository from '../repositories/opportunity-items-repository';
import { findOrganization } from '../repositories/organizations-repository';
import * as repository from '../repositories/proposals-repository';
import { createS3StorageBucketRepository } from '../repositories/storage-bucket-repository';
import { createDatabaseStoredFilesStore } from '../repositories/stored-files-repository';
import { createFileStorageService } from './FileStorageService';

const FROZEN_MESSAGE = 'Proposta assinada não pode ser alterada.';

async function collectSources(tx: ActorTransaction, deal: OpportunityRow) {
    const records = await itemRepository.listItems(tx, deal.id);
    const catalog = new Map((await repository.catalogDetails(tx, [...new Set(records.flatMap(item => item.product_id ?? []))]))
        .map(product => [product.id, product]));
    const estimatedBrl = deal.currency === 'USD';
    const items: ProposalItem[] = records.map((item) => {
        const product = item.product_id ? catalog.get(item.product_id) : undefined;
        return {
            id: item.id, parent_id: item.parent_id, distributor_id: item.distributor_id,
            product_id: item.product_id ?? null, name: item.name, sku: item.sku ?? null,
            category: product?.category ?? null, subcategory: product?.subcategory ?? null,
            manufacturer: product?.manufacturer ?? null, description: product?.description ?? '',
            show_sku_on_proposal: product?.show_sku_on_proposal ?? true,
            quantity: item.quantity, pricing_model: item.pricing_model, is_optional: item.is_optional, is_bid: item.is_bid,
            is_usd: item.is_usd, present_in_usd: !estimatedBrl && item.present_in_usd, exchange_rate: item.exchange_rate,
            unit_price_cents: item.unit_price_cents,
        };
    });
    const distributors: ProposalDistributor[] = (await listAccounts(tx))
        .filter(account => account.relationship_type === 'Distribuidor')
        .map(account => ({
            id: account.id, name: account.name, cnpj: account.cnpj, payment_terms: account.payment_terms || null,
            account_branches: account.branches.map(branch => ({ id: branch.id, name: branch.name, cnpj: branch.cnpj })),
        }));
    const { id: _id, revision: _revision, updated_at: _updated, ...brand } = await findOrganization(tx);
    void _id; void _revision; void _updated;
    return { records, items, distributors, estimatedBrl, brand: brand satisfies ProposalBrand };
}

type LogoUrl = (actor: Actor, fileId: string) => Promise<{ url: string; contentType: string }>;

export function createProposalService(deps: { runWithActor?: typeof withActor; now?: () => Date; logoUrl?: LogoUrl } = {}) {
    const clock = deps.now ?? (() => new Date());
    const runWithActor: typeof withActor = (actor, work) => (deps.runWithActor ?? withActor)(actor, work);

    const logoUrl: LogoUrl = deps.logoUrl ?? (async (actor, fileId) => {
        const store = createDatabaseStoredFilesStore(runWithActor);
        const files = createFileStorageService<Actor>({
            bucket: createS3StorageBucketRepository(),
            store,
            resolveParent: async (parentActor, entityType, entityId) =>
                entityType === 'organization' && entityId === parentActor.organizationId ? { organizationId: entityId } : null,
        });
        const grant = await files.authorizeDownload(actor, { file_id: fileId });
        const file = await store.findFileById(actor, fileId);
        return { url: grant.download_url, contentType: file?.content_type ?? '' };
    });

    /** Short-lived URL of the logo. A missing logo never blocks the Proposal. */
    async function logoSource(actor: Actor, fileId: string | null, contentTypes?: readonly string[]): Promise<string | null> {
        if (!fileId) return null;
        try {
            const logo = await logoUrl(actor, fileId);
            return !contentTypes || contentTypes.includes(logo.contentType) ? logo.url : null;
        } catch (error) {
            logOperationalError('service.proposal.logo', error);
            return null;
        }
    }

    async function run<T>(actor: Actor, work: (tx: ActorTransaction) => Promise<T>): Promise<T> {
        try {
            return await runWithActor(actor, work);
        } catch (error) {
            if (error instanceof ActorUnavailableError) throw new CrmApiError('CRM_UNAUTHENTICATED');
            if (hasDatabaseErrorCode(error, '23505')) throw new CrmApiError('CRM_CONFLICT');
            if (hasDatabaseErrorCode(error, '42501')) throw new CrmApiError('CRM_FORBIDDEN');
            throw error;
        }
    }

    function requireRole(actor: Actor, permission: Permission) {
        if (!permissionScope(actor.role, permission)) throw new CrmApiError('CRM_FORBIDDEN');
    }

    function authorize(actor: Actor, permission: Permission, deal: OpportunityRow) {
        requireActorPermission(actor, permission, { organizationId: deal.organization_id, ownerId: deal.owner_id, opportunityStatus: deal.stage });
    }

    async function readableDeal(actor: Actor, tx: ActorTransaction, dealId: string) {
        const deal = await opportunityRepository.findOpportunity(tx, dealId);
        if (!deal) throw new CrmApiError('CRM_NOT_FOUND');
        authorize(actor, 'proposals:read', deal);
        return deal;
    }

    /** Locks the Opportunity so the Items cannot change while they are copied into a version. */
    async function writableDeal(actor: Actor, tx: ActorTransaction, dealId: string, permission: Permission) {
        const deal = await opportunityRepository.lockOpportunity(tx, dealId);
        if (!deal) throw new CrmApiError('CRM_NOT_FOUND');
        authorize(actor, permission, deal);
        if (!isOpenOpportunity(deal.stage)) throw new CrmApiError('CRM_CONFLICT', 'A oportunidade está encerrada.');
        return deal;
    }

    async function writableProposal(actor: Actor, tx: ActorTransaction, id: string, revision: number) {
        const found = await repository.findProposal(tx, id);
        if (!found) throw new CrmApiError('CRM_NOT_FOUND', 'Proposta não encontrada.');
        const deal = await writableDeal(actor, tx, found.deal_id, 'proposals:edit');
        if (isProposalFrozen(found.status)) throw new CrmApiError('CRM_CONFLICT', FROZEN_MESSAGE);
        const proposal = await repository.lockProposal(tx, id);
        if (!proposal || proposal.revision !== revision) throw new CrmApiError('CRM_CONFLICT');
        return { deal, proposal };
    }

    async function detail(tx: ActorTransaction, proposal: ProposalRow, version = proposal.current_version): Promise<ProposalDetail> {
        const current = await repository.findVersion(tx, proposal.id, proposal.current_version);
        const shown = version === proposal.current_version ? current : await repository.findVersion(tx, proposal.id, version);
        if (!current || !shown) throw new CrmApiError('CRM_NOT_FOUND', 'Versão da proposta não encontrada.');
        return {
            ...repository.toSummary(proposal, current),
            signer: proposal.signed_source === 'public_link' ? await repository.findSigner(tx, proposal.id) : null,
            document: repository.toDocument(proposal.number, shown),
            versions: await repository.listVersions(tx, proposal.id),
        };
    }

    async function addVersion(tx: ActorTransaction, deal: OpportunityRow, proposalId: string, version: number, content: ProposalContent) {
        const sources = await collectSources(tx, deal);
        const used = new Set(sources.items.map(item => item.distributor_id));
        await repository.insertVersion(tx, proposalId, {
            version, title: content.editableTexts.proposalTitle, deal_title: deal.title, customer_name: deal.company,
            content, items: sources.items, distributors: sources.distributors.filter(distributor => used.has(distributor.id)),
            brand: sources.brand, total_cents: totalOpportunityItems(sources.records, 'BRL'), currency: 'BRL', estimatedBrl: sources.estimatedBrl,
        });
    }

    return {
        logoSource,

        async list(actor: Actor, dealId: string): Promise<ProposalSummary[]> {
            requireRole(actor, 'proposals:read');
            return run(actor, async (tx) => {
                await readableDeal(actor, tx, dealId);
                return repository.listProposals(tx, dealId);
            });
        },

        async get(actor: Actor, id: string, version?: number): Promise<ProposalDetail> {
            requireRole(actor, 'proposals:read');
            if (!z.uuid().safeParse(id).success) throw new CrmApiError('CRM_VALIDATION');
            return run(actor, async (tx) => {
                const proposal = await repository.findProposal(tx, id);
                if (!proposal) throw new CrmApiError('CRM_NOT_FOUND', 'Proposta não encontrada.');
                await readableDeal(actor, tx, proposal.deal_id);
                return detail(tx, proposal, version);
            });
        },

        async editor(actor: Actor, input: unknown): Promise<ProposalEditorData> {
            const parsed = proposalEditorArgsSchema.safeParse([input]);
            if (!parsed.success) throw new CrmApiError('CRM_VALIDATION');
            const [{ deal_id, proposal_id, version }] = parsed.data;
            const permission = proposal_id ? 'proposals:edit' : 'proposals:create';
            requireRole(actor, permission);
            const data = await run(actor, async (tx) => {
                const deal = await readableDeal(actor, tx, deal_id);
                authorize(actor, permission, deal);
                if (!isOpenOpportunity(deal.stage)) throw new CrmApiError('CRM_CONFLICT', 'A oportunidade está encerrada.');
                const proposals = await repository.listProposals(tx, deal_id);
                const editing = proposal_id ? proposals.find(proposal => proposal.id === proposal_id) : undefined;
                if (proposal_id && !editing) throw new CrmApiError('CRM_NOT_FOUND', 'Proposta não encontrada.');
                if (editing && isProposalFrozen(editing.status)) throw new CrmApiError('CRM_CONFLICT', FROZEN_MESSAGE);
                const source = editing ?? proposals[0];
                const row = source && await repository.findVersion(tx, source.id, editing && version ? version : source.current_version);
                if (version && !row) throw new CrmApiError('CRM_NOT_FOUND', 'Versão da proposta não encontrada.');
                const sources = await collectSources(tx, deal);
                return {
                    deal: { id: deal.id, title: deal.title, company: deal.company, currency: deal.currency,
                        owner_name: await opportunityRepository.opportunityOwnerName(tx, deal.owner_id) },
                    items: sources.items, distributors: sources.distributors, brand: sources.brand,
                    proposal: editing ?? null, content: source && row ? repository.toDocument(source.number, row).content : null,
                    ...(sources.estimatedBrl ? { exchange_rate_notice: PROPOSAL_EXCHANGE_RATE_NOTICE } : {}),
                };
            });
            return { ...data, logo_url: await logoSource(actor, data.brand.logo_file_id) };
        },

        async save(actor: Actor, input: unknown): Promise<ProposalDetail> {
            const parsed = saveProposalSchema.safeParse(input);
            if (!parsed.success) throw new CrmApiError('CRM_VALIDATION', 'Dados da proposta inválidos.');
            const change = parsed.data;
            requireRole(actor, change.mode === 'create' ? 'proposals:create' : 'proposals:edit');
            return run(actor, async (tx) => {
                if (change.mode === 'create') {
                    const deal = await writableDeal(actor, tx, change.deal_id, 'proposals:create');
                    const year = proposalYear(clock());
                    const number = formatProposalNumber(year, await repository.nextProposalSequence(tx, year));
                    const proposal = await repository.insertProposal(tx, deal.id, number);
                    await addVersion(tx, deal, proposal.id, 1, change.content);
                    await repository.auditProposal(tx, 'proposal.created', null, proposal);
                    return detail(tx, proposal);
                }
                const { deal, proposal } = await writableProposal(actor, tx, change.proposal_id, change.revision);
                const version = proposal.current_version + 1;
                // The client only sees what was released: a new version goes back to draft.
                const updated = await repository.updateProposalRow(tx, proposal,
                    { current_version: version, status: 'draft' }, clock());
                if (!updated) throw new CrmApiError('CRM_CONFLICT');
                await addVersion(tx, deal, proposal.id, version, change.content);
                await repository.auditProposal(tx, 'proposal.version_created', proposal, updated);
                return detail(tx, updated);
            });
        },

        async changeStatus(actor: Actor, id: string, input: unknown): Promise<ProposalDetail> {
            requireRole(actor, 'proposals:edit');
            const parsed = changeProposalStatusSchema.safeParse(input);
            if (!z.uuid().safeParse(id).success || !parsed.success) throw new CrmApiError('CRM_VALIDATION');
            const change = parsed.data;
            return run(actor, async (tx) => {
                const { proposal } = await writableProposal(actor, tx, id, change.revision);
                if (!canTransitionProposal(proposal.status, change.status)) {
                    throw new CrmApiError('CRM_CONFLICT', 'Esta mudança de status não é permitida.');
                }
                const now = clock();
                const updated = await repository.updateProposalRow(tx, proposal, {
                    status: change.status,
                    ...(change.status === 'sent' ? { sent_at: now } : {}),
                    ...(change.status === 'signed'
                        ? { signed_at: now, signed_source: 'manual' as const, accepted_by: actor.userId } : {}),
                }, now);
                if (!updated) throw new CrmApiError('CRM_CONFLICT');
                const action = { sent: 'proposal.sent', rejected: 'proposal.rejected', signed: 'proposal.accepted_manually' }[change.status];
                await repository.auditProposal(tx, action, proposal, updated);
                return detail(tx, updated);
            });
        },

        async delete(actor: Actor, id: string, revision: number): Promise<{ id: string }> {
            requireRole(actor, 'proposals:delete');
            return run(actor, async (tx) => {
                const found = await repository.findProposal(tx, id);
                if (!found) throw new CrmApiError('CRM_NOT_FOUND', 'Proposta não encontrada.');
                if (proposalHasHistory(found)) {
                    throw new CrmApiError('CRM_CONFLICT', 'Só um rascunho nunca enviado pode ser excluído.');
                }
                requireActorPermission(actor, 'proposals:delete', { organizationId: found.organization_id, hasLinks: false });
                if (found.revision !== revision) throw new CrmApiError('CRM_CONFLICT');
                if (!await repository.deleteProposalRow(tx, id)) throw new CrmApiError('CRM_CONFLICT');
                await repository.auditProposal(tx, 'proposal.deleted', found, null);
                return { id };
            });
        },
    };
}
