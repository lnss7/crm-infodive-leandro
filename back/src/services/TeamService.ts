import { lockAccountSeller } from '../repositories/accounts-repository';
import { CrmApiError } from '../contracts/api-rpc';
import { archiveTeamMemberInputSchema, teamMemberFieldsSchema, teamMemberSchema, updateTeamMemberInputSchema } from '../contracts/team';
import { ActorUnavailableError, withActor, type Actor, type ActorTransaction } from '../db/actor';
import { canReceivePortfolio } from '../domain/team-access';
import { hasDatabaseErrorCode } from '../lib/database-error';
import { requireActorPermission } from '../lib/server-authorization';
import { deleteMailAccount, lockMailConnection } from '../repositories/mail-account-repository';
import { createProfile, updateProfile } from '../repositories/profiles-repository';
import * as repository from '../repositories/team-repository';
import { transferPortfolio as defaultTransferPortfolio, type createPortfolioTransfer } from './portfolio-transfer';

type TeamRow = Awaited<ReturnType<typeof repository.listTeamMembers>>[number];

function projectMember(row: TeamRow) {
    return teamMemberSchema.parse({ id: row.id, name: row.name, email: row.email, role: row.role, status: row.status,
        lastLoginAt: row.last_login_at ? new Date(row.last_login_at).toISOString() : null,
        canReceivePortfolio: row.status === 'active' && canReceivePortfolio(row.role) });
}

function authorize(actor: Actor) {
    requireActorPermission(actor, 'settings:manage_users', { organizationId: actor.organizationId });
}

async function lockAndAuthorize(tx: ActorTransaction, actor: Actor, memberIds: string[]) {
    await repository.lockTeamOrganization(tx);
    for (const id of [...new Set(memberIds)].sort()) await lockAccountSeller(tx, id);
    const rows = await repository.lockTeamMembers(tx, [actor.userId, ...memberIds]);
    const current = rows.find((row) => row.id === actor.userId);
    if (!current || current.status !== 'active') throw new CrmApiError('CRM_UNAUTHENTICATED');
    // The organization lock may have waited for another admin to revoke this actor's permission.
    requireActorPermission({ ...actor, role: current.role }, 'settings:manage_users', { organizationId: actor.organizationId });
    return rows;
}

async function preserveActiveAdmin(tx: ActorTransaction, target: TeamRow, nextRole: TeamRow['role'], archived = false) {
    if (target.role === 'admin' && (nextRole !== 'admin' || archived) && await repository.activeAdminCount(tx) <= 1) {
        throw new CrmApiError('CRM_VALIDATION', 'A organização precisa manter pelo menos um Admin ativo.');
    }
}

async function handleDuplicate<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
        if (hasDatabaseErrorCode(error, '23505')) throw new CrmApiError('CRM_CONFLICT', 'Já existe um usuário cadastrado com esse e-mail.');
        throw error;
    }
}

export function createTeamService(deps: { runWithActor?: typeof withActor; transferPortfolio?: ReturnType<typeof createPortfolioTransfer> } = {}) {
    async function runWithActor<T>(actor: Actor, work: (tx: ActorTransaction) => Promise<T>): Promise<T> {
        try { return await (deps.runWithActor ?? withActor)(actor, work); }
        catch (error) {
            if (error instanceof ActorUnavailableError) throw new CrmApiError('CRM_UNAUTHENTICATED');
            throw error;
        }
    }
    const transferPortfolio = deps.transferPortfolio ?? defaultTransferPortfolio;

    return {
        async list(actor: Actor) {
            authorize(actor);
            return runWithActor(actor, async (tx) => (await repository.listTeamMembers(tx)).map(projectMember));
        },
        async create(actor: Actor, input: unknown) {
            authorize(actor);
            const parsed = teamMemberFieldsSchema.safeParse(input);
            if (!parsed.success) throw new CrmApiError('CRM_VALIDATION');
            return handleDuplicate(() => runWithActor(actor, async (tx) => {
                await lockAndAuthorize(tx, actor, []);
                return projectMember(await createProfile(tx, { ...parsed.data, status: 'active' }));
            }));
        },
        async update(actor: Actor, input: unknown) {
            authorize(actor);
            const parsed = updateTeamMemberInputSchema.safeParse(input);
            if (!parsed.success) throw new CrmApiError('CRM_VALIDATION');
            const { id, ...fields } = parsed.data;
            return handleDuplicate(() => runWithActor(actor, async (tx) => {
                const rows = await lockAndAuthorize(tx, actor, [id]);
                const target = rows.find((row) => row.id === id);
                if (!target) throw new CrmApiError('CRM_NOT_FOUND', 'Usuário não encontrado.');
                if (target.status !== 'active') throw new CrmApiError('CRM_VALIDATION', 'Usuário arquivado não pode ser alterado.');
                await preserveActiveAdmin(tx, target, fields.role);
                const action = target.role === fields.role ? 'profile.updated' : 'profile.role_changed';
                return projectMember(await updateProfile(tx, id, { ...fields, status: 'active' }, { action }));
            }));
        },
        async archive(actor: Actor, input: unknown) {
            authorize(actor);
            const parsed = archiveTeamMemberInputSchema.safeParse(input);
            if (!parsed.success) throw new CrmApiError('CRM_VALIDATION', 'Escolha o usuário e um herdeiro ativo da organização.');
            const { id, heirId } = parsed.data;
            if (id === actor.userId) throw new CrmApiError('CRM_VALIDATION', 'Você não pode arquivar o próprio usuário.');
            return runWithActor(actor, async (tx) => {
                // Mail writes can audit against the profile and organization rows.
                await lockMailConnection(tx, id);
                const rows = await lockAndAuthorize(tx, actor, [id, heirId]);
                const target = rows.find((row) => row.id === id);
                const heir = rows.find((row) => row.id === heirId);
                if (!target) throw new CrmApiError('CRM_NOT_FOUND', 'Usuário não encontrado.');
                if (target.status !== 'active') throw new CrmApiError('CRM_VALIDATION', 'Este usuário já está arquivado.');
                if (heirId === id || !heir || heir.status !== 'active' || !canReceivePortfolio(heir.role)) {
                    throw new CrmApiError('CRM_VALIDATION', 'Escolha um herdeiro ativo da organização com acesso a Leads e Oportunidades.');
                }
                await preserveActiveAdmin(tx, target, target.role, true);
                const transfers = await transferPortfolio(tx, { fromProfileId: id, toProfileId: heirId });
                const mailDisconnected = await deleteMailAccount(tx, id);
                const member = await updateProfile(tx, id, { name: target.name, email: target.email, role: target.role, status: 'archived' },
                    { action: 'profile.archived', details: { heir_id: heirId, transfers, mail_disconnected: mailDisconnected } });
                return { member: projectMember(member), transfers };
            });
        },
    };
}
