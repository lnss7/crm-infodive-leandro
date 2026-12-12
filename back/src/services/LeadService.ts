import { z } from 'zod';
import { CrmApiError } from '../contracts/api-rpc';
import {
    createLeadInputSchema,
    leadSchema,
    type LeadConversionInput,
    updateLeadPatchSchema,
    type Lead,
} from '../contracts/lead';
import { normalizeCasing } from '../contracts/string-utils';
import { ActorUnavailableError, withActor, type Actor, type ActorTransaction } from '../db/actor';
import { isOpenLeadStatus, leadHasLinks, normalizeLeadForCreate, normalizeLeadPatch } from '../domain/lead';
import { permissionScope, roleAllowsPermission } from '../domain/permission-matrix';
import { hasDatabaseErrorCode } from '../lib/database-error';
import { requireActorPermission } from '../lib/server-authorization';
import { insertOpportunity } from '../repositories/opportunities-repository';
import { createAccountsService } from './AccountService';
import { createContactsService } from './ContactService';
import { createOpportunityFollowUp } from './opportunity-follow-up';
import * as repository from '../repositories/leads-repository';

function projectLead(row: repository.LeadWithOwner): Lead {
    return leadSchema.parse({
        id: row.id,
        organization_id: row.organization_id,
        owner_id: row.owner_id,
        company: row.company,
        contact_name: row.contact_name,
        email: row.email,
        phone: row.phone ?? '',
        status: row.status,
        ...(row.interest ? { interest: row.interest } : {}),
        ...(row.cnpj ? { cnpj: row.cnpj } : {}),
        ...(row.ie ? { ie: row.ie } : {}),
        ...(row.zip ? { zip: row.zip } : {}),
        ...(row.street ? { street: row.street } : {}),
        ...(row.number ? { number: row.number } : {}),
        ...(row.complement ? { complement: row.complement } : {}),
        ...(row.neighborhood ? { neighborhood: row.neighborhood } : {}),
        ...(row.city ? { city: row.city } : {}),
        ...(row.state ? { state: row.state } : {}),
        ...(row.owner_name ? { owner: row.owner_name } : {}),
        created_at: new Date(row.created_at).toISOString(),
        updated_at: new Date(row.updated_at).toISOString(),
    });
}

export function createLeadsService(deps: { runWithActor?: typeof withActor } = {}) {
    async function runWithActor<T>(actor: Actor, work: (tx: ActorTransaction) => Promise<T>): Promise<T> {
        try {
            return await (deps.runWithActor ?? withActor)(actor, work);
        } catch (error) {
            if (error instanceof ActorUnavailableError) throw new CrmApiError('CRM_UNAUTHENTICATED');
            if (hasDatabaseErrorCode(error, '23503') || hasDatabaseErrorCode(error, '23001')) throw new CrmApiError('CRM_CONFLICT', 'Existem vínculos que impedem esta operação.');
            throw error;
        }
    }

    return {
        async list(actor: Actor): Promise<Lead[]> {
            const scope = permissionScope(actor.role, 'leads:read');
            if (!scope) throw new CrmApiError('CRM_FORBIDDEN');
            const options = scope === 'own' ? { ownerId: actor.userId } : {};
            return runWithActor(actor, async (tx) => (await repository.listLeads(tx, options)).map(projectLead));
        },

        async create(actor: Actor, input: unknown): Promise<Lead> {
            requireActorPermission(actor, 'leads:create', {
                organizationId: actor.organizationId,
                ownerId: actor.userId,
            });
            const parsed = createLeadInputSchema.safeParse(input);
            if (!parsed.success) throw new CrmApiError('CRM_VALIDATION');
            const normalized = normalizeLeadForCreate(parsed.data);
            return runWithActor(actor, async (tx) => projectLead(await repository.insertLead(tx, normalized)));
        },

        async update(actor: Actor, id: unknown, patch: unknown): Promise<Lead> {
            if (!roleAllowsPermission(actor.role, 'leads:edit')) throw new CrmApiError('CRM_FORBIDDEN');
            const parsedId = z.uuid().safeParse(id);
            const parsedPatch = updateLeadPatchSchema.safeParse(patch);
            if (!parsedId.success || !parsedPatch.success) throw new CrmApiError('CRM_VALIDATION');
            const normalized = normalizeLeadPatch(parsedPatch.data);

            return runWithActor(actor, async (tx) => {
                const existing = await repository.lockLeadById(tx, parsedId.data);
                if (!existing) throw new CrmApiError('CRM_NOT_FOUND', 'Lead não encontrado.');
                requireActorPermission(actor, 'leads:edit', {
                    organizationId: existing.organization_id,
                    ownerId: existing.owner_id,
                });
                if (existing.status === 'Convertido') {
                    throw new CrmApiError('CRM_CONFLICT', 'Leads convertidos não podem ser alterados.');
                }
                return projectLead(await repository.updateLeadRow(tx, existing, normalized));
            });
        },

        async convert(actor: Actor, tx: ActorTransaction, id: string, input: LeadConversionInput) {
            const lead = await repository.lockLeadById(tx, id);
            if (!lead) throw new CrmApiError('CRM_NOT_FOUND', 'Lead não encontrado.');
            requireActorPermission(actor, 'leads:edit', {
                organizationId: lead.organization_id,
                ownerId: lead.owner_id,
            });
            if (lead.conversion_receipt) return lead.conversion_receipt;
            if (!isOpenLeadStatus(lead.status)) {
                throw new CrmApiError('CRM_CONFLICT', 'Este lead não pode ser convertido.');
            }

            const reuseTransaction: typeof withActor = (_actor, work) => work(tx);
            const details = normalizeLeadPatch(input);
            const account = await createAccountsService({ runWithActor: reuseTransaction }).create(actor, {
                cnpj: input.cnpj,
                ie: input.ie ?? undefined,
                zip: input.zip,
                street: input.street ?? undefined,
                number: input.number ?? undefined,
                complement: input.complement ?? undefined,
                neighborhood: input.neighborhood ?? undefined,
                city: input.city ?? undefined,
                state: input.state ?? undefined,
                name: lead.company,
                segment: lead.interest?.slice(0, 120) || 'Novos Negócios',
                status: 'Ativo',
            });
            const contact = await createContactsService({ runWithActor: reuseTransaction }).create(actor, {
                account_id: account.id,
                name: lead.contact_name,
                email: lead.email,
                mobile_phone: lead.phone ?? undefined,
                role: 'Contato Comercial',
                is_primary: true,
            });
            requireActorPermission(actor, 'deals:create', {
                organizationId: lead.organization_id,
                ownerId: lead.owner_id,
            });
            const closeDate = new Date();
            closeDate.setUTCDate(closeDate.getUTCDate() + 30);
            const deal = await insertOpportunity(tx, {
                title: normalizeCasing('Oportunidade: ' + (lead.interest || 'Novos Produtos'), 'title'),
                company: account.name,
                account_id: account.id,
                description: '',
                stage: 'qualification',
                value_cents: 0,
                currency: 'BRL',
                expected_close_date: closeDate.toISOString().slice(0, 10),
            }, lead.owner_id);
            await createOpportunityFollowUp(tx, deal, 'created', new Date());
            const receipt = { account_id: account.id, contact_id: contact.id, deal_id: deal.id };
            await repository.updateLeadRow(tx, lead, { ...details, status: 'Convertido', conversion_receipt: receipt });
            return receipt;
        },

        async delete(actor: Actor, id: unknown): Promise<{ id: string }> {
            if (!roleAllowsPermission(actor.role, 'leads:delete')) throw new CrmApiError('CRM_FORBIDDEN');
            const parsedId = z.uuid().safeParse(id);
            if (!parsedId.success) throw new CrmApiError('CRM_VALIDATION');

            return runWithActor(actor, async (tx) => {
                const existing = await repository.lockLeadById(tx, parsedId.data);
                if (!existing) throw new CrmApiError('CRM_NOT_FOUND', 'Lead não encontrado.');
                if (leadHasLinks(existing.status)) {
                    throw new CrmApiError('CRM_CONFLICT', 'Leads convertidos possuem vínculos e não podem ser excluídos.');
                }
                requireActorPermission(actor, 'leads:delete', {
                    organizationId: existing.organization_id,
                    hasLinks: false,
                });
                const deleted = await repository.deleteLeadRow(tx, existing);
                if (!deleted) {
                    throw new CrmApiError('CRM_CONFLICT', 'Não foi possível excluir este lead.');
                }
                return { id: existing.id };
            });
        },
    };
}
