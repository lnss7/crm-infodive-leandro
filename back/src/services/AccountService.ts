import {
    accountBillingUpdateInputSchema,
    accountCreateInputSchema,
    accountDocumentConfirmInputSchema,
    accountDocumentDeleteInputSchema,
    accountDocumentDownloadInputSchema,
    accountDocumentListInputSchema,
    accountDocumentUploadRequestInputSchema,
    accountIdInputSchema,
    accountUpdateInputSchema,
    accountTransferInputSchema,
    type AccountDocumentRecord,
    type AccountRecord,
} from '../contracts/account';
import { CrmApiError } from '../contracts/api-rpc';
import { accountImportInputSchema, type AccountImportReport } from '../contracts/customer-import';
import type { PresignedDownloadGrant, PresignedUploadGrant } from '../contracts/stored-file';
import { withActor, type Actor, type ActorTransaction } from '../db/actor';
import {
    hasNonBillingAccountMutation,
    normalizeAccountFields,
    normalizeBillingFields,
    type NormalizedBillingData,
} from '../domain/account-validation';
import { mergeImportedAccount, prepareAccountImportRow, type ImportedContact, type PreparedImportRow } from '../domain/account-import';
import { canAccessPermission, roleAllowsPermission } from '../domain/permission-matrix';
import {
    attachAccountDocument,
    deleteAccountWithDependents,
    findAccountById,
    findActiveAccountDocumentById,
    getRegisteredAccountLinkCheckers,
    insertAccount,
    listAccountDocuments,
    listAccounts,
    listAccountSellers,
    lockAccountSeller,
    transferAccountSeller,
    lockAccountAggregate,
    lockAccountByCnpj,
    softDeleteAccountDocument,
    updateAccountBilling,
    updateAccountFull,
    type AccountLinkChecker,
} from '../repositories/accounts-repository';
import { appendAuditEvent } from '../repositories/audit-events-repository';
import { insertContact, listContacts } from '../repositories/contacts-repository';
import { createS3StorageBucketRepository, type StorageBucketPort } from '../repositories/storage-bucket-repository';
import { createDatabaseStoredFilesStore } from '../repositories/stored-files-repository';
import { createFileStorageService } from './FileStorageService';

/** E-mail que a Conta já tem é ignorado; o Contato importado só vira principal se não houver outro. */
async function addImportedContact(tx: ActorTransaction, accountId: string, contact: ImportedContact): Promise<void> {
    const current = await listContacts(tx, accountId);
    if (contact.email && current.some((item) => item.email.toLowerCase() === contact.email)) return;
    await insertContact(tx, { ...contact, account_id: accountId, is_primary: !current.some((item) => item.is_primary) });
}

async function importAccountRow(tx: ActorTransaction, row: PreparedImportRow): Promise<'created' | 'updated'> {
    const existing = await lockAccountByCnpj(tx, row.cnpj);
    const saved = existing
        ? await updateAccountFull(tx, existing.id, existing.revision, mergeImportedAccount(
            existing as Parameters<typeof mergeImportedAccount>[0], row))
        : await insertAccount(tx, row.account);
    if (row.contact) await addImportedContact(tx, saved.id, row.contact);
    return existing ? 'updated' : 'created';
}

/** Serviço de Contas, Filiais e Documentos no banco novo com RLS, revision e auditoria transacional (Story 5.1). */
export function createAccountsService(deps: {
    readonly runWithActor?: typeof withActor;
    readonly bucket?: StorageBucketPort;
    readonly linkCheckers?: readonly AccountLinkChecker[];
} = {}) {
    const runWithActor = deps.runWithActor ?? withActor;
    let bucket = deps.bucket;

    function getLinkCheckers(): readonly AccountLinkChecker[] {
        return deps.linkCheckers ?? getRegisteredAccountLinkCheckers();
    }

    function fileService(tx?: ActorTransaction) {
        // Reutiliza a tx do caso de uso para confirmar arquivo, vínculo e auditoria juntos (AD-17).
        const execute = tx
            ? <T>(_actor: Actor, work: (currentTx: ActorTransaction) => Promise<T>) => work(tx)
            : runWithActor;
        return createFileStorageService<Actor>({
            bucket: bucket ??= createS3StorageBucketRepository(),
            store: createDatabaseStoredFilesStore(execute),
            resolveParent: async (actor, entityType, entityId) => {
                if (entityType !== 'account') return null;
                const account = await execute(actor, (currentTx) => findAccountById(currentTx, entityId));
                return account ? { organizationId: account.organization_id, ownerId: account.responsible_seller_id } : null;
            },
        });
    }

    function assertCanRead(actor: Actor): void {
        if (!canAccessPermission(actor, 'clients:read', { organizationId: actor.organizationId })) {
            throw new CrmApiError('CRM_FORBIDDEN');
        }
    }

    async function lockForWrite(
        actor: Actor, tx: ActorTransaction, id: string,
        permission: 'clients:edit' | 'clients:transfer' | 'clients:delete_document' | 'clients:edit_billing',
    ) {
        if (!roleAllowsPermission(actor.role, permission)) throw new CrmApiError('CRM_FORBIDDEN');
        const locked = await lockAccountAggregate(tx, id);
        if (!locked) {
            if (await findAccountById(tx, id)) throw new CrmApiError('CRM_FORBIDDEN');
            throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
        }
        if (!canAccessPermission(actor, permission, {
            organizationId: locked.account.organization_id, ownerId: locked.account.responsible_seller_id,
        })) throw new CrmApiError('CRM_FORBIDDEN');
        return locked;
    }

    async function list(actor: Actor): Promise<AccountRecord[]> {
        assertCanRead(actor);
        return runWithActor(actor, listAccounts);
    }

    async function get(actor: Actor, rawInput: unknown): Promise<AccountRecord> {
        assertCanRead(actor);
        const parsed = accountIdInputSchema.safeParse(rawInput);
        if (!parsed.success) {
            throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
        }
        const record = await runWithActor(actor, (tx) => findAccountById(tx, parsed.data.id));
        if (!record) {
            throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
        }
        return record;
    }

    async function create(actor: Actor, rawInput: unknown): Promise<AccountRecord> {
        if (!canAccessPermission(actor, 'clients:create', { organizationId: actor.organizationId })) {
            throw new CrmApiError('CRM_FORBIDDEN');
        }
        const parsed = accountCreateInputSchema.safeParse(rawInput);
        if (!parsed.success) {
            throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
        }
        const normalized = normalizeAccountFields(parsed.data);
        if (!normalized.ok) {
            throw new CrmApiError('CRM_VALIDATION', normalized.reason);
        }
        if (actor.role === 'vendedor' && normalized.value.relationship_type !== 'Cliente' && normalized.value.branches?.length) {
            throw new CrmApiError('CRM_FORBIDDEN', 'Somente o Admin pode cadastrar filiais de uma Conta sem responsável.');
        }
        return runWithActor(actor, (tx) => insertAccount(tx, normalized.value));
    }

    /**
     * Uma transação para o arquivo e um savepoint por linha: a linha recusada é desfeita e listada
     * com o motivo; uma falha inesperada desfaz o arquivo inteiro.
     */
    async function importAccounts(actor: Actor, rawInput: unknown): Promise<AccountImportReport> {
        if (!canAccessPermission(actor, 'clients:import', { organizationId: actor.organizationId })) {
            throw new CrmApiError('CRM_FORBIDDEN');
        }
        const parsed = accountImportInputSchema.safeParse(rawInput);
        if (!parsed.success) {
            throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
        }
        return runWithActor(actor, async (tx) => {
            const report: AccountImportReport = { created: 0, updated: 0, failed: 0, errors: [] };
            const reject = (index: number, reason: string) => {
                report.failed += 1;
                report.errors.push(`Linha ${index + 1}: ${reason}`);
            };
            for (const [index, raw] of parsed.data.rows.entries()) {
                const row = prepareAccountImportRow(raw);
                if (!row.ok) {
                    reject(index, row.reason);
                    continue;
                }
                try {
                    report[await tx.transaction((savepoint) => importAccountRow(savepoint, row.value))] += 1;
                } catch (error) {
                    if (!(error instanceof CrmApiError)) throw error;
                    reject(index, error.message);
                }
            }
            return report;
        });
    }

    async function update(actor: Actor, rawInput: unknown): Promise<AccountRecord> {
        const canEditAll = roleAllowsPermission(actor.role, 'clients:edit');
        const canEditBilling = canAccessPermission(actor, 'clients:edit_billing', { organizationId: actor.organizationId });
        if (!canEditAll && !canEditBilling) {
            throw new CrmApiError('CRM_FORBIDDEN');
        }
        const parsed = accountUpdateInputSchema.safeParse(rawInput);
        if (!parsed.success) {
            throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
        }
        const normalized = normalizeAccountFields(parsed.data);
        if (!normalized.ok) {
            throw new CrmApiError('CRM_VALIDATION', normalized.reason);
        }

        if (canEditAll) {
            return runWithActor(actor, async (tx) => {
                await lockForWrite(actor, tx, parsed.data.id, 'clients:edit');
                return updateAccountFull(tx, parsed.data.id, parsed.data.revision, normalized.value);
            });
        }

        // Operações só pode alterar campos de faturamento da Conta e de filiais existentes.
        return runWithActor(actor, async (tx) => {
            const locked = await lockAccountAggregate(tx, parsed.data.id);
            if (!locked) {
                throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
            }
            if (locked.account.revision !== parsed.data.revision) {
                throw new CrmApiError('CRM_CONFLICT');
            }
            if (hasNonBillingAccountMutation(locked.account, locked.branches, normalized.value)) {
                throw new CrmApiError(
                    'CRM_FORBIDDEN',
                    'Operações só pode editar campos de faturamento da Conta e de filiais existentes.',
                );
            }
            const billing: NormalizedBillingData = {
                cnpj: normalized.value.cnpj,
                ie: normalized.value.ie,
                zip: normalized.value.zip,
                street: normalized.value.street,
                number: normalized.value.number,
                complement: normalized.value.complement,
                neighborhood: normalized.value.neighborhood,
                city: normalized.value.city,
                state: normalized.value.state,
                payment_terms: normalized.value.payment_terms,
            };
            const branchPatches = normalized.value.branches?.map((branch) => ({
                id: branch.id!,
                cnpj: branch.cnpj,
                ie: branch.ie,
                zip: branch.zip,
                street: branch.street,
                number: branch.number,
                complement: branch.complement,
                neighborhood: branch.neighborhood,
                city: branch.city,
                state: branch.state,
                payment_terms: branch.payment_terms,
            }));
            return updateAccountBilling(tx, parsed.data.id, parsed.data.revision, billing, branchPatches);
        });
    }

    async function updateBilling(actor: Actor, rawInput: unknown): Promise<AccountRecord> {
        const allowed = canAccessPermission(actor, 'clients:edit_billing', { organizationId: actor.organizationId })
            || roleAllowsPermission(actor.role, 'clients:edit');
        if (!allowed) {
            throw new CrmApiError('CRM_FORBIDDEN');
        }
        const parsed = accountBillingUpdateInputSchema.safeParse(rawInput);
        if (!parsed.success) {
            throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
        }
        const normalizedBilling = normalizeBillingFields(parsed.data);
        if (!normalizedBilling.ok) {
            throw new CrmApiError('CRM_VALIDATION', normalizedBilling.reason);
        }

        let branchPatches: Array<{ readonly id: string } & NormalizedBillingData> | undefined;
        if (parsed.data.branches !== undefined) {
            branchPatches = [];
            const seenIds = new Set<string>();
            const seenCnpjs = new Set<string>();
            for (let i = 0; i < parsed.data.branches.length; i += 1) {
                const rawBranch = parsed.data.branches[i];
                if (seenIds.has(rawBranch.id)) {
                    throw new CrmApiError('CRM_VALIDATION', 'Filial duplicada na mesma solicitação.');
                }
                seenIds.add(rawBranch.id);
                const normalizedBranch = normalizeBillingFields(rawBranch, `Filial ${i + 1}`);
                if (!normalizedBranch.ok) {
                    throw new CrmApiError('CRM_VALIDATION', normalizedBranch.reason);
                }
                if (normalizedBranch.value.cnpj) {
                    if (seenCnpjs.has(normalizedBranch.value.cnpj)) {
                        throw new CrmApiError('CRM_VALIDATION', 'Duas filiais não podem usar o mesmo CNPJ.');
                    }
                    seenCnpjs.add(normalizedBranch.value.cnpj);
                }
                branchPatches.push({ id: rawBranch.id, ...normalizedBranch.value });
            }
        }

        return runWithActor(actor, async (tx) => {
            await lockForWrite(actor, tx, parsed.data.id, actor.role === 'vendedor' ? 'clients:edit' : 'clients:edit_billing');
            return updateAccountBilling(tx, parsed.data.id, parsed.data.revision, normalizedBilling.value, branchPatches);
        });
    }

    async function remove(actor: Actor, rawInput: unknown): Promise<{ readonly id: string; readonly deleted: true }> {
        if (!canAccessPermission(actor, 'clients:delete', { organizationId: actor.organizationId, hasLinks: false })) {
            throw new CrmApiError('CRM_FORBIDDEN');
        }
        const parsed = accountIdInputSchema.safeParse(rawInput);
        if (!parsed.success) {
            throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
        }

        const result = await runWithActor(actor, (tx) =>
            deleteAccountWithDependents(tx, parsed.data.id, getLinkCheckers()),
        );

        if (result.outcome === 'not_found') {
            throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
        }
        if (result.outcome === 'linked') {
            throw new CrmApiError('CRM_CONFLICT', result.reason);
        }
        return { id: result.id, deleted: true };
    }

    async function listDocuments(actor: Actor, rawInput: unknown): Promise<AccountDocumentRecord[]> {
        assertCanRead(actor);
        const parsed = accountDocumentListInputSchema.safeParse(rawInput);
        if (!parsed.success) {
            throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
        }
        return runWithActor(actor, (tx) => listAccountDocuments(tx, parsed.data.account_id));
    }

    async function requestDocumentUpload(actor: Actor, rawInput: unknown): Promise<PresignedUploadGrant> {
        if (!roleAllowsPermission(actor.role, 'clients:edit')) {
            throw new CrmApiError('CRM_FORBIDDEN');
        }
        const parsed = accountDocumentUploadRequestInputSchema.safeParse(rawInput);
        if (!parsed.success) {
            throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
        }
        return runWithActor(actor, async (tx) => {
            await lockForWrite(actor, tx, parsed.data.account_id, 'clients:edit');
            return fileService(tx).authorizeUpload(actor, {
                entity_type: 'account',
                entity_id: parsed.data.account_id,
                category: parsed.data.category,
                file_name: parsed.data.file_name,
                content_type: parsed.data.content_type,
                size_bytes: parsed.data.size_bytes,
            });
        });
    }

    async function confirmDocumentUpload(actor: Actor, rawInput: unknown): Promise<AccountDocumentRecord> {
        if (!roleAllowsPermission(actor.role, 'clients:edit')) {
            throw new CrmApiError('CRM_FORBIDDEN');
        }
        const parsed = accountDocumentConfirmInputSchema.safeParse(rawInput);
        if (!parsed.success) {
            throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
        }
        return runWithActor(actor, async (tx) => {
            await lockForWrite(actor, tx, parsed.data.account_id, 'clients:edit');
            await fileService(tx).confirmUpload(
                actor,
                { file_id: parsed.data.file_id },
                {
                    authorize: (_actor, _action, file) =>
                        !file || (file.entity_type === 'account' && file.entity_id === parsed.data.account_id),
                },
            );
            return attachAccountDocument(tx, {
                accountId: parsed.data.account_id,
                storedFileId: parsed.data.file_id,
                category: parsed.data.category,
                description: parsed.data.description,
            });
        });
    }

    async function getDocumentDownload(actor: Actor, rawInput: unknown): Promise<PresignedDownloadGrant> {
        assertCanRead(actor);
        const parsed = accountDocumentDownloadInputSchema.safeParse(rawInput);
        if (!parsed.success) {
            throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
        }
        const doc = await runWithActor(actor, (tx) => findActiveAccountDocumentById(tx, parsed.data.document_id));
        if (!doc) {
            throw new CrmApiError('CRM_NOT_FOUND', 'Documento não encontrado.');
        }
        return fileService().authorizeDownload(actor, { file_id: doc.stored_file_id });
    }

    async function deleteDocument(actor: Actor, rawInput: unknown): Promise<{ readonly id: string; readonly deleted: true }> {
        if (!roleAllowsPermission(actor.role, 'clients:delete_document')) {
            throw new CrmApiError('CRM_FORBIDDEN');
        }
        const parsed = accountDocumentDeleteInputSchema.safeParse(rawInput);
        if (!parsed.success) {
            throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
        }
        const deleted = await runWithActor(actor, async (tx) => {
            const doc = await findActiveAccountDocumentById(tx, parsed.data.document_id);
            if (!doc) return null;
            await lockForWrite(actor, tx, doc.account_id, 'clients:delete_document');
            return softDeleteAccountDocument(tx, doc.id);
        });
        if (!deleted) {
            throw new CrmApiError('CRM_NOT_FOUND', 'Documento não encontrado.');
        }
        return { id: deleted.id, deleted: true };
    }

    async function transfer(actor: Actor, input: unknown): Promise<AccountRecord> {
        if (!roleAllowsPermission(actor.role, 'clients:transfer')) throw new CrmApiError('CRM_FORBIDDEN');
        const parsed = accountTransferInputSchema.safeParse(input);
        if (!parsed.success) throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
        const { id, revision, seller_id } = parsed.data;
        return runWithActor(actor, async (tx) => {
            await lockAccountSeller(tx, seller_id);
            const { account } = await lockForWrite(actor, tx, id, 'clients:transfer');
            if (account.revision !== revision) throw new CrmApiError('CRM_CONFLICT');
            if (account.relationship_type !== 'Cliente') {
                throw new CrmApiError('CRM_VALIDATION', 'Somente Contas cliente podem ter um vendedor responsável.');
            }
            if (account.responsible_seller_id !== seller_id) {
                const previous = account.responsible_seller_id;
                const moved = await transferAccountSeller(tx, id, seller_id);
                await appendAuditEvent(tx, {
                    action: 'account.seller_transferred', entity: 'accounts', entity_id: id,
                    before: { responsible_seller_id: previous },
                    after: { responsible_seller_id: seller_id, open_opportunities_transferred: moved.length },
                });
            }
            const saved = await findAccountById(tx, id);
            if (!saved) throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
            return saved;
        });
    }

    async function listSellers(actor: Actor) {
        if (!roleAllowsPermission(actor.role, 'clients:transfer')) throw new CrmApiError('CRM_FORBIDDEN');
        return runWithActor(actor, listAccountSellers);
    }

    return {
        transfer,
        listSellers,
        list,
        get,
        create,
        importAccounts,
        update,
        updateBilling,
        remove,
        listDocuments,
        requestDocumentUpload,
        confirmDocumentUpload,
        getDocumentDownload,
        deleteDocument,
    };
}
