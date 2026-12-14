import { isSaleActive } from '../contracts/sale-cancellation';
import { normalizeCasing } from '../contracts/string-utils';
import { z } from 'zod';
import { CrmApiError } from '../contracts/api-rpc';
import { opportunityItemMutationSchema, type OpportunityItemRecord, type OpportunityItemsSnapshot } from '../contracts/opportunity-item';
import { countedOpportunityItems, priceOpportunityItem, requireItemCategory, resolvePurchasedItemIds, totalOpportunityItems } from '../domain/opportunity-item';
import { quoteItemImportSchema, type QuoteItemImportReport } from '../contracts/quote-item-import';
import { prepareQuoteItem } from '../domain/quote-item-import';
import { findCatalogProductsBySku } from '../repositories/catalog-repository';
import * as itemRepository from '../repositories/opportunity-items-repository';
import { buildClosingOrders, missingClosingRequirements } from '../domain/opportunity-closing';
import { buildCommissionSnapshot } from '../domain/commission';
import { campaignCoversDay, snapshotCampaignRules } from '../domain/campaigns';
import { listCampaigns, lockCampaignSeller } from '../repositories/campaigns-repository';
import { listCommissionRules } from '../repositories/commission-rules-repository';
import { cancelDealOrders, insertClosingOrder, listDealPaymentEvidence } from '../repositories/sales-orders-repository';
import { findOrganization } from '../repositories/organizations-repository';
import { saleCancellationRefusal } from '../domain/sale-cancellation';
import { findStoredFileById } from '../repositories/stored-files-repository';
import { cancelOpportunitySchema, createOpportunitySchema, loseOpportunitySchema, opportunityPeriodSchema, updateOpportunitySchema, winOpportunitySchema, type WonOpportunity, type OpportunityRecord, type OpportunitySnapshot, type OpportunityStage } from '../contracts/opportunity';
import { ActorUnavailableError, withActor, type Actor, type ActorTransaction } from '../db/actor';
import { canTransitionOpportunity, cloneOpportunityValues, decimalInputToCents, isOpenOpportunity, matchesOpportunityPeriod, OPPORTUNITY_STAGES, opportunityProbability, opportunityStagnation, totalOpportunities } from '../domain/opportunity';
import { canAccessPermission, permissionScope } from '../domain/permission-matrix';
import type { OpportunityRow } from '../db/schema';
import { requireActorPermission } from '../lib/server-authorization';
import { hasDatabaseErrorCode } from '../lib/database-error';
import * as opportunityRepository from '../repositories/opportunities-repository';
import { findAlertThresholds } from '../repositories/organizations-repository';
import { createOpportunityFollowUp, releaseOpportunityActivities } from './opportunity-follow-up';

/** The values an Item copies: everything but its own identifiers, which the insert creates again. */
function itemCopyValues(item: OpportunityItemRecord): Omit<OpportunityItemRecord, 'id' | 'sku' | 'product_id'> {
    const copy: Partial<OpportunityItemRecord> = { ...item, parent_id: null };
    delete copy.id;
    delete copy.sku;
    delete copy.product_id;
    return copy as Omit<OpportunityItemRecord, 'id' | 'sku' | 'product_id'>;
}
import { totalPredictedCommission } from '../domain/commission';
import { calculateOpportunityCommissions } from './commission-calculation';

export function createOpportunitiesService(deps: { runWithActor?: typeof withActor; now?: () => Date } = {}) {
    const now = deps.now ?? (() => new Date());
    async function run<T>(actor: Actor, work: Parameters<typeof withActor<T>>[1]) {
        try { return await (deps.runWithActor ?? withActor)(actor, work); }
        catch (error) {
            if (error instanceof ActorUnavailableError) throw new CrmApiError('CRM_UNAUTHENTICATED');
            if (hasDatabaseErrorCode(error, '23503') || hasDatabaseErrorCode(error, '23001')) throw new CrmApiError('CRM_CONFLICT', 'Existem vínculos que impedem esta operação.');
            throw error;
        }
    }
    async function lockEditableOpportunity(actor: Actor, tx: ActorTransaction, id: string, revision: number) {
        const deal = await opportunityRepository.lockOpportunity(tx, id);
        if (!deal) throw new CrmApiError('CRM_NOT_FOUND');
        requireActorPermission(actor, 'deals:edit', { organizationId: deal.organization_id, ownerId: deal.owner_id });
        if (!isOpenOpportunity(deal.stage)) throw new CrmApiError('CRM_CONFLICT', 'A oportunidade está encerrada.');
        if (deal.revision !== revision) throw new CrmApiError('CRM_CONFLICT');
        return deal;
    }

    async function saveItemTotal(tx: ActorTransaction, deal: OpportunityRow): Promise<OpportunityItemsSnapshot> {
        const items = await itemRepository.listItems(tx, deal.id);
        const value = totalOpportunityItems(items, deal.currency);
        const saved = await opportunityRepository.updateOpportunityRow(tx, deal, { value_cents: value }, now());
        if (!saved) throw new CrmApiError('CRM_CONFLICT');
        return { items, revision: saved.revision, value_cents: value, currency: saved.currency };
    }

    function project(row: opportunityRepository.OpportunityWithOwner, stagnationDays?: number): OpportunityRecord {
        const iso = (value: Date | null) => value ? new Date(value).toISOString() : null;
        return { id: row.id, organization_id: row.organization_id, owner_id: row.owner_id, owner_name: row.owner_name ?? '',
            account_id: row.account_id, title: row.title, company: row.company, description: row.description,
            stage: row.stage, probability: opportunityProbability(row.stage), value_cents: opportunityRepository.numericToCents(row.value),
            currency: row.currency, is_new_client: row.is_new_client, expected_close_date: row.expected_close_date, won_at: iso(row.won_at), lost_at: iso(row.lost_at),
            loss_reason: row.loss_reason, loss_notes: row.loss_notes, cancelled_at: iso(row.cancelled_at), cancel_reason: row.cancel_reason,
            stage_changed_at: new Date(row.stage_changed_at).toISOString(), ...opportunityStagnation(row.stage, new Date(row.stage_changed_at), now(), stagnationDays),
            has_items: row.has_items, has_links: row.has_links ?? row.has_items, revision: row.revision, created_at: new Date(row.created_at).toISOString(), updated_at: new Date(row.updated_at).toISOString() };
    }
    return {
        stages(actor: Actor) {
            if (!permissionScope(actor.role, 'deals:read')) throw new CrmApiError('CRM_FORBIDDEN');
            return OPPORTUNITY_STAGES;
        },
        async list(actor: Actor, input: unknown = {}): Promise<OpportunitySnapshot> {
            const scope = permissionScope(actor.role, 'deals:read');
            if (!scope) throw new CrmApiError('CRM_FORBIDDEN');
            const parsed = opportunityPeriodSchema.safeParse(input);
            if (!parsed.success) throw new CrmApiError('CRM_VALIDATION');
            const search = parsed.data.search.toLocaleLowerCase('pt-BR');
            return run(actor, async (tx) => {
                const thresholds = await findAlertThresholds(tx);
                const visible = (await opportunityRepository.listOpportunities(tx, { ownerId: scope === 'own' ? actor.userId : undefined, wonOnly: scope === 'won' })).map((row) => project(row, thresholds.opportunity_stagnation_days));
                const deals = visible.filter((row) => matchesOpportunityPeriod(row, parsed.data.quarters)
                    && `${row.title} ${row.company}`.toLocaleLowerCase('pt-BR').includes(search));
                const activeDeals = deals.filter(isSaleActive);
                const byStage = Map.groupBy(activeDeals, (row) => row.stage);
                const inStage = (stage: OpportunityStage) => totalOpportunities(byStage.get(stage) ?? []);
                const count = (stage: OpportunityStage) => byStage.get(stage)?.length ?? 0;
                const commissions = await calculateOpportunityCommissions(tx, activeDeals.filter((row) => row.stage !== 'lost')
                    .map((row) => ({ id: row.id, ownerId: row.owner_id, isNewAccount: row.is_new_client })));
                const commission = { by_opportunity: Object.fromEntries(commissions), ...totalPredictedCommission(deals.map((row) => ({
                    stage: row.stage, probability: row.probability, commissionCents: commissions.get(row.id) ?? 0,
                }))) };
                return { commission, deals: deals.map((deal) => {
                    const target = { organizationId: deal.organization_id, ownerId: deal.owner_id, opportunityStatus: deal.stage };
                    const readable = canAccessPermission(actor, 'proposals:read', target);
                    const editable = isOpenOpportunity(deal.stage) && (
                        canAccessPermission(actor, 'proposals:create', target) || canAccessPermission(actor, 'proposals:edit', target));
                    return { ...deal, proposal_access: readable ? (editable ? 'editor' : 'read') : null };
                }), stages: OPPORTUNITY_STAGES, total_count: visible.length,
                    open_totals: totalOpportunities(deals.filter((row) => isOpenOpportunity(row.stage))),
                    stage_counts: { qualification: count('qualification'), proposal: count('proposal'),
                        negotiation: count('negotiation'), won: count('won'), lost: count('lost') },
                    stage_totals: { qualification: inStage('qualification'), proposal: inStage('proposal'),
                        negotiation: inStage('negotiation'), won: inStage('won'), lost: inStage('lost') } };
            });
        },
        async create(actor: Actor, input: unknown): Promise<OpportunityRecord> {
            requireActorPermission(actor, 'deals:create', { organizationId: actor.organizationId, ownerId: actor.userId });
            const parsed = createOpportunitySchema.safeParse(input);
            if (!parsed.success) throw new CrmApiError('CRM_VALIDATION');
            return run(actor, async (tx) => {
                const account = parsed.data.account_id ? await opportunityRepository.opportunityAccount(tx, parsed.data.account_id) : null;
                if (parsed.data.account_id && !account) throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
                const company = account?.name ?? parsed.data.company?.trim();
                if (!company) throw new CrmApiError('CRM_VALIDATION', 'Informe a empresa da oportunidade.');
                const row = await opportunityRepository.insertOpportunity(tx, { ...parsed.data,
                    title: normalizeCasing(parsed.data.title, 'title'), company: normalizeCasing(company, 'name'),
                    account_id: account?.id ?? null, expected_close_date: parsed.data.expected_close_date ?? null,
                    value_cents: decimalInputToCents(parsed.data.estimated_value) });
                await createOpportunityFollowUp(tx, row, 'created', now());
                const { opportunity_stagnation_days: stagnationDays } = await findAlertThresholds(tx);
                return project({ ...row, has_items: false, owner_name: await opportunityRepository.opportunityOwnerName(tx, row.owner_id) }, stagnationDays);
            });
        },
        /** FR-44 (13.10): a won or lost Opportunity becomes an open copy in the first stage, owned by the one who clones it. */
        async clone(actor: Actor, id: string): Promise<OpportunityRecord> {
            requireActorPermission(actor, 'deals:create', { organizationId: actor.organizationId, ownerId: actor.userId });
            if (!z.uuid().safeParse(id).success) throw new CrmApiError('CRM_VALIDATION');
            return run(actor, async (tx) => {
                // Read under the actor's RLS: a Seller only clones what they can already see.
                const source = await opportunityRepository.lockOpportunity(tx, id);
                if (!source) throw new CrmApiError('CRM_NOT_FOUND');
                if (isOpenOpportunity(source.stage)) throw new CrmApiError('CRM_CONFLICT', 'Só Oportunidade ganha ou perdida pode ser clonada.');
                const row = await opportunityRepository.insertOpportunity(tx, cloneOpportunityValues({
                    ...source, value_cents: opportunityRepository.numericToCents(source.value),
                }), actor.userId);
                const sourceItems = await itemRepository.listItems(tx, id);
                const copies = await itemRepository.addItems(tx, row.id, sourceItems.map((item) => ({
                    item: itemCopyValues(item), sku: item.sku ?? null, productId: item.product_id ?? null,
                })));
                // Children point at the copies of their parents, which exist only after the insert.
                const copyIdOf = new Map(sourceItems.map((item, index) => [item.id, copies[index].id]));
                for (const [index, item] of sourceItems.entries()) {
                    if (!item.parent_id) continue;
                    const parentId = copyIdOf.get(item.parent_id) ?? null;
                    await itemRepository.editItem(tx, row.id, copies[index], { ...itemCopyValues(copies[index]), parent_id: parentId });
                }
                await createOpportunityFollowUp(tx, row, 'created', now());
                return project({ ...row, has_items: copies.length > 0, owner_name: await opportunityRepository.opportunityOwnerName(tx, row.owner_id) });
            });
        },
        async update(actor: Actor, id: unknown, input: unknown): Promise<OpportunityRecord> {
            if (!permissionScope(actor.role, 'deals:edit')) throw new CrmApiError('CRM_FORBIDDEN');
            const parsed = updateOpportunitySchema.safeParse(input);
            if (!z.uuid().safeParse(id).success || !parsed.success) throw new CrmApiError('CRM_VALIDATION');
            return run(actor, async (tx) => {
                const previous = await opportunityRepository.lockOpportunity(tx, id as string);
                if (!previous) throw new CrmApiError('CRM_NOT_FOUND');
                requireActorPermission(actor, 'deals:edit', { organizationId: previous.organization_id, ownerId: previous.owner_id });
                if (!isOpenOpportunity(previous.stage)) throw new CrmApiError('CRM_CONFLICT', 'Oportunidade encerrada não pode voltar ao funil.');
                if (previous.revision !== parsed.data.revision) throw new CrmApiError('CRM_CONFLICT');
                const hasItems = await opportunityRepository.opportunityHasItems(tx, id as string);
                if (hasItems && (parsed.data.estimated_value !== undefined
                    || (parsed.data.currency !== undefined && parsed.data.currency !== previous.currency))) {
                    throw new CrmApiError('CRM_CONFLICT', 'O valor e a moeda são definidos pelos Itens da oportunidade.');
                }
                const { revision: _revision, estimated_value, ...fields } = parsed.data;
                void _revision;
                const accountId = fields.account_id === undefined ? previous.account_id : fields.account_id;
                const account = accountId ? await opportunityRepository.opportunityAccount(tx, accountId) : null;
                if (accountId && !account) throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
                const company = account?.name ?? fields.company ?? previous.company;
                if (!company.trim()) throw new CrmApiError('CRM_VALIDATION');
                const row = await opportunityRepository.updateOpportunityRow(tx, previous, { ...fields,
                    ...(fields.title ? { title: normalizeCasing(fields.title, 'title') } : {}),
                    company: normalizeCasing(company, 'name'), account_id: accountId,
                    ...(estimated_value !== undefined ? { value_cents: decimalInputToCents(estimated_value) } : {}),
                }, now());
                if (!row) throw new CrmApiError('CRM_CONFLICT');
                if (row.stage !== previous.stage) await createOpportunityFollowUp(tx, row, 'stage_changed', now());
                const { opportunity_stagnation_days: stagnationDays } = await findAlertThresholds(tx);
                return project({ ...row, has_items: hasItems, owner_name: await opportunityRepository.opportunityOwnerName(tx, row.owner_id) }, stagnationDays);
            });
        },
        async listItems(actor: Actor, id: string): Promise<OpportunityItemsSnapshot> {
            if (!permissionScope(actor.role, 'items:read')) throw new CrmApiError('CRM_FORBIDDEN');
            if (!z.uuid().safeParse(id).success) throw new CrmApiError('CRM_VALIDATION');
            return run(actor, async tx => {
                const deal = await opportunityRepository.findOpportunity(tx, id);
                if (!deal) throw new CrmApiError('CRM_NOT_FOUND');
                requireActorPermission(actor, 'items:read', {
                    organizationId: deal.organization_id, ownerId: deal.owner_id, opportunityStatus: deal.stage,
                });
                const items = await itemRepository.listItems(tx, id);
                return { items, revision: deal.revision, value_cents: opportunityRepository.numericToCents(deal.value), currency: deal.currency };
            });
        },
        async mutateItems(actor: Actor, id: string, input: unknown): Promise<OpportunityItemsSnapshot> {
            if (!permissionScope(actor.role, 'deals:edit')) throw new CrmApiError('CRM_FORBIDDEN');
            const parsed = opportunityItemMutationSchema.safeParse(input);
            if (!z.uuid().safeParse(id).success || !parsed.success) throw new CrmApiError('CRM_VALIDATION');
            const change = parsed.data;
            return run(actor, async tx => {
                const deal = await lockEditableOpportunity(actor, tx, id, change.revision);
                const current = await itemRepository.listItems(tx, id);
                const previous = change.action === 'add' ? undefined : current.find(item => item.id === change.id);
                if (change.action !== 'add' && !previous) throw new CrmApiError('CRM_NOT_FOUND', 'Item não encontrado.');
                if (change.action === 'remove') {
                    if (!await itemRepository.removeItem(tx, id, previous!)) throw new CrmApiError('CRM_CONFLICT');
                } else {
                    if (change.item.parent_id && !current.some(item => item.id === change.item.parent_id)) {
                        throw new CrmApiError('CRM_VALIDATION', 'O pacote deve pertencer à mesma oportunidade.');
                    }
                    if (change.item.distributor_id && !await itemRepository.isDistributor(tx, change.item.distributor_id)) {
                        throw new CrmApiError('CRM_VALIDATION', 'Selecione um Distribuidor da organização.');
                    }
                    requireItemCategory(change.item, Boolean(previous?.product_id));
                    const item = priceOpportunityItem(change.item, previous);
                    if (previous) {
                        if (!await itemRepository.editItem(tx, id, previous, item)) throw new CrmApiError('CRM_CONFLICT');
                    } else {
                        await itemRepository.addItem(tx, id, item);
                    }
                }

                return saveItemTotal(tx, deal);
            });
        },
        async importItems(actor: Actor, id: string, input: unknown): Promise<QuoteItemImportReport> {
            if (!permissionScope(actor.role, 'deals:edit')) throw new CrmApiError('CRM_FORBIDDEN');
            const parsed = quoteItemImportSchema.safeParse(input);
            if (!z.uuid().safeParse(id).success || !parsed.success) throw new CrmApiError('CRM_VALIDATION');
            const { revision, rows } = parsed.data;
            return run(actor, async tx => {
                const deal = await lockEditableOpportunity(actor, tx, id, revision);
                requireActorPermission(actor, 'products:read', { organizationId: deal.organization_id });
                const skus = [...new Set(rows.map(row => row.sku.trim().toLowerCase()).filter(sku => sku.length > 0 && sku.length <= 300))];
                const products = new Map((await findCatalogProductsBySku(tx, skus)).map(product => [product.sku, product]));
                const accepted: Parameters<typeof itemRepository.addItems>[2][number][] = [];
                const rejected: QuoteItemImportReport['rejected'] = [];
                for (const row of rows) {
                    try {
                        const product = products.get(row.sku.trim().toLowerCase());
                        const { item, sku } = prepareQuoteItem(row, product?.name, Boolean(product));
                        const priced = priceOpportunityItem(item);
                        totalOpportunityItems([{ ...priced, id: String(row.line), purchased: false }], deal.currency);
                        accepted.push({ item: priced, sku, productId: product?.id ?? null });
                    } catch (error) {
                        if (!(error instanceof CrmApiError) || error.code !== 'CRM_VALIDATION') throw error;
                        rejected.push({ line: row.line, reason: error.message });
                    }
                }
                if (!accepted.length) {
                    const items = await itemRepository.listItems(tx, id);
                    const snapshot = { items, revision: deal.revision, value_cents: opportunityRepository.numericToCents(deal.value), currency: deal.currency };
                    return { imported: 0, rejected, snapshot };
                }
                await itemRepository.addItems(tx, id, accepted);
                return { imported: accepted.length, rejected, snapshot: await saveItemTotal(tx, deal) };
            });
        },
        /** Runs inside the idempotent transaction opened by the controller (AD-19). */
        async lose(actor: Actor, tx: ActorTransaction, id: string, input: unknown): Promise<OpportunityRecord> {
            if (!permissionScope(actor.role, 'deals:close')) throw new CrmApiError('CRM_FORBIDDEN');
            const parsed = loseOpportunitySchema.safeParse(input);
            if (!parsed.success) {
                const missingReason = parsed.error.issues.some((issue) => issue.path[0] === 'reason');
                throw new CrmApiError('CRM_VALIDATION', missingReason ? 'Informe o motivo da perda.' : undefined);
            }
            const previous = await opportunityRepository.lockOpportunity(tx, id);
            if (!previous) throw new CrmApiError('CRM_NOT_FOUND');
            requireActorPermission(actor, 'deals:close', { organizationId: previous.organization_id, ownerId: previous.owner_id });
            if (!canTransitionOpportunity(previous.stage, 'lost')) throw new CrmApiError('CRM_CONFLICT', 'Apenas Oportunidade aberta pode ser perdida.');
            if (previous.revision !== parsed.data.revision) throw new CrmApiError('CRM_CONFLICT');
            const row = await opportunityRepository.markOpportunityLost(tx, previous, parsed.data, now());
            if (!row) throw new CrmApiError('CRM_CONFLICT');
            return project({ ...row, has_items: await opportunityRepository.opportunityHasItems(tx, id), owner_name: await opportunityRepository.opportunityOwnerName(tx, row.owner_id) });
        },
        /** Runs inside the idempotent transaction opened by the controller (AD-19). */
        async win(actor: Actor, tx: ActorTransaction, id: string, input: unknown): Promise<WonOpportunity> {
            if (!permissionScope(actor.role, 'deals:close')) throw new CrmApiError('CRM_FORBIDDEN');
            const parsed = winOpportunitySchema.safeParse(input);
            if (!parsed.success) throw new CrmApiError('CRM_VALIDATION', 'Informe o Tipo de faturamento.');
            const { revision, billing_type: billingType, evidence_file_id: evidenceFileId, purchased_optional_item_ids: purchasedIds } = parsed.data;
            const previous = await opportunityRepository.lockOpportunity(tx, id);
            if (!previous) throw new CrmApiError('CRM_NOT_FOUND');
            requireActorPermission(actor, 'deals:close', { organizationId: previous.organization_id, ownerId: previous.owner_id });
            if (!canTransitionOpportunity(previous.stage, 'won')) throw new CrmApiError('CRM_CONFLICT', 'Apenas Oportunidade aberta pode ser ganha.');
            if (previous.revision !== revision) throw new CrmApiError('CRM_CONFLICT');

            const listed = await itemRepository.listItems(tx, id);
            const purchased = resolvePurchasedItemIds(listed, purchasedIds);
            await itemRepository.markItemsPurchased(tx, id, purchased);
            const items = purchased.length ? await itemRepository.listItems(tx, id) : listed;
            const evidence = evidenceFileId ? await findStoredFileById(tx, evidenceFileId) : null;
            const missing = missingClosingRequirements(id, evidence, countedOpportunityItems(items).length, items.length);
            if (missing.length) throw new CrmApiError('CRM_VALIDATION', 'Para ganhar a Oportunidade falta: ' + missing.join('; ') + '.');
            const closingOrders = buildClosingOrders(items, billingType);

            const campaigns = await listCampaigns(tx, { activeOnly: true });
            const hasBonus = campaigns.some((campaign) => campaign.rule_type === 'goal_bonus');
            if (hasBonus) await lockCampaignSeller(tx, previous.owner_id!);
            const wonAt = now();

            // The Opportunity turns won first: the database only accepts closing Orders of a won one.
            const row = await opportunityRepository.markOpportunityWon(tx, previous, { billingType, valueCents: totalOpportunityItems(items, previous.currency), evidenceFileId: evidence!.id }, wonAt);
            if (!row) throw new CrmApiError('CRM_CONFLICT');
            const orders: WonOpportunity['orders'] = [];
            // The Orders keep the commission rules of today: the payment uses these, whatever changes later (Story 13.5).
            const needsProgress = hasBonus && campaigns.some((campaign) => campaign.rule_type === 'goal_bonus'
                && campaign.currency === row.currency && campaignCoversDay(campaign, wonAt));
            const sellerWins = needsProgress ? await opportunityRepository.listWonOpportunities(tx, { ownerId: row.owner_id }) : [];
            const snapshot = buildCommissionSnapshot({ ownerId: row.owner_id, isNewAccount: row.is_new_client,
                rules: await listCommissionRules(tx), campaigns: snapshotCampaignRules(campaigns, {
                    won_at: wonAt, currency: row.currency, value_cents: opportunityRepository.numericToCents(row.value),
                }, sellerWins) });
            for (const [index, order] of closingOrders.entries()) {
                const orderSnapshot = index === 0 ? snapshot : { ...snapshot, campaigns: snapshot.campaigns.map((campaign) =>
                    campaign.rule_type === 'goal_bonus' ? { ...campaign, eligible_at_close: false } : campaign) };
                orders.push(await insertClosingOrder(tx, id, order, orderSnapshot));
            }
            const opportunity = project({ ...row, has_items: true, owner_name: await opportunityRepository.opportunityOwnerName(tx, row.owner_id) });
            return { opportunity, orders };
        },
        /** FR-43: the Admin cancels a won sale. Nothing is deleted; the Opportunity and its Orders are marked. */
        async cancelSale(actor: Actor, id: string, input: unknown): Promise<OpportunityRecord> {
            const parsed = cancelOpportunitySchema.safeParse(input);
            if (!parsed.success) throw new CrmApiError('CRM_VALIDATION', 'Informe o motivo do cancelamento.');
            return run(actor, async (tx) => {
                const previous = await opportunityRepository.lockOpportunity(tx, id);
                if (!previous) throw new CrmApiError('CRM_NOT_FOUND');
                if (previous.revision !== parsed.data.revision) throw new CrmApiError('CRM_CONFLICT');
                const organization = await findOrganization(tx);
                if (actor.role === 'admin' && organization.allow_sale_cancellation && previous.owner_id) {
                    await lockCampaignSeller(tx, previous.owner_id);
                }
                const payments = await listDealPaymentEvidence(tx, id);
                const refusal = saleCancellationRefusal({
                    enabledByOrganization: organization.allow_sale_cancellation, isAdmin: actor.role === 'admin',
                    stage: previous.stage, alreadyCancelled: previous.cancelled_at !== null, reason: parsed.data.reason,
                    orderStatuses: payments.statuses, receivedCents: payments.receivedCents,
                });
                if (refusal) throw new CrmApiError(refusal.code, refusal.message);
                const row = await opportunityRepository.markOpportunityCancelled(tx, previous,
                    { reason: parsed.data.reason.trim(), cancelledBy: actor.userId }, now());
                if (!row) throw new CrmApiError('CRM_CONFLICT');
                await cancelDealOrders(tx, id, now());
                return project({ ...row, has_items: await opportunityRepository.opportunityHasItems(tx, id),
                    owner_name: await opportunityRepository.opportunityOwnerName(tx, row.owner_id) });
            });
        },
        async delete(actor: Actor, id: string, revision: number) {
            if (!z.uuid().safeParse(id).success || !z.number().int().positive().safeParse(revision).success) throw new CrmApiError('CRM_VALIDATION');
            return run(actor, async (tx) => {
                const row = await opportunityRepository.lockOpportunity(tx, id);
                if (!row) throw new CrmApiError('CRM_NOT_FOUND');
                if (!isOpenOpportunity(row.stage) || row.revision !== revision) throw new CrmApiError('CRM_CONFLICT');
                const hasLinks = await opportunityRepository.opportunityHasLinks(tx, id);
                requireActorPermission(actor, 'deals:delete', { organizationId: row.organization_id, hasLinks: false });
                if (hasLinks) throw new CrmApiError('CRM_CONFLICT', 'A oportunidade possui vínculos e não pode ser excluída.');
                await releaseOpportunityActivities(tx, id);
                if (!await opportunityRepository.deleteOpportunityRow(tx, row)) throw new CrmApiError('CRM_CONFLICT');
                return { id };
            });
        },
    };
}
