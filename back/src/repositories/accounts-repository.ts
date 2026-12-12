import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { CrmApiError } from '../contracts/api-rpc';
import {
    accountBranchRecordSchema,
    accountDocumentRecordSchema,
    accountRecordSchema,
    type AccountBranchRecord,
    type AccountDocumentCategory,
    type AccountDocumentRecord,
    type AccountRecord,
} from '../contracts/account';
import type { ActorTransaction } from '../db/actor';
import {
    accountBranches,
    accountDocuments,
    accounts,
    contacts,
    opportunities,
    profiles,
    storedFiles,
    type AccountBranchRow,
    type AccountDocumentRow,
    type AccountRow,
    type ContactRow,
    type StoredFileRow,
} from '../db/schema';
import { OPEN_OPPORTUNITY_STAGES } from '../domain/opportunity';
import type {
    NormalizedAccountData,
    NormalizedBillingData,
    NormalizedBranchData,
} from '../domain/account-validation';
import { appendAuditEvent, appendAuditEvents } from './audit-events-repository';
import { checkAccountContactLinks, serializeContactRow } from './contacts-repository';

export interface AccountLinkCheckResult {
    readonly linked: boolean;
    readonly reason?: string;
}

export type AccountLinkChecker = (
    tx: ActorTransaction,
    accountId: string,
) => Promise<AccountLinkCheckResult>;

const registeredLinkCheckers = new Map<string, AccountLinkChecker>([['contacts', checkAccountContactLinks]]);

/**
 * Ponto único de registro de vínculos que impedem exclusão de Conta (FR-5).
 * Histórias futuras (5.2 contatos, 6.1 oportunidades, 8.1 pedidos) registram seus checadores aqui.
 */
export function registerAccountLinkChecker(name: string, checker: AccountLinkChecker): () => void {
    registeredLinkCheckers.set(name, checker);
    return () => {
        if (registeredLinkCheckers.get(name) === checker) {
            registeredLinkCheckers.delete(name);
        }
    };
}

export function getRegisteredAccountLinkCheckers(): readonly AccountLinkChecker[] {
    return Array.from(registeredLinkCheckers.values());
}

function toIso(value: Date | string): string {
    return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function extractPgErrorCode(error: unknown): string | undefined {
    if (!error || typeof error !== 'object') return undefined;
    if ('code' in error && typeof error.code === 'string') return error.code;
    if ('cause' in error && error.cause && typeof error.cause === 'object' && 'code' in error.cause && typeof error.cause.code === 'string') {
        return error.cause.code;
    }
    return undefined;
}

function rethrowConstraintConflict(error: unknown): never {
    const code = extractPgErrorCode(error);
    if (code === '23505') {
        throw new CrmApiError('CRM_CONFLICT', 'Já existe um registro cadastrado com este CNPJ nesta Organização.');
    }
    if (code === '23503' || code === '23001') {
        throw new CrmApiError('CRM_CONFLICT', 'Não é possível remover este registro porque existem vínculos ativos.');
    }
    if (code === '42501') {
        throw new CrmApiError('CRM_FORBIDDEN');
    }
    throw error;
}

function serializeBranch(row: AccountBranchRow): AccountBranchRecord {
    return accountBranchRecordSchema.parse({
        id: row.id,
        account_id: row.account_id,
        organization_id: row.organization_id,
        name: row.name,
        cnpj: row.cnpj ?? null,
        ie: row.ie,
        phone: row.phone ?? null,
        zip: row.zip ?? null,
        street: row.street,
        number: row.number,
        complement: row.complement,
        neighborhood: row.neighborhood,
        city: row.city,
        state: row.state,
        payment_terms: row.payment_terms,
        created_at: toIso(row.created_at),
        updated_at: toIso(row.updated_at),
    });
}

function serializeAccount(row: AccountRow, branches: readonly AccountBranchRow[], contactRows: readonly ContactRow[] = [], sellerName: string | null = null): AccountRecord {
    return accountRecordSchema.parse({
        id: row.id,
        organization_id: row.organization_id,
        name: row.name,
        cnpj: row.cnpj ?? null,
        ie: row.ie,
        segment: row.segment,
        relationship_type: row.relationship_type,
        status: row.status,
        phone: row.phone ?? null,
        zip: row.zip ?? null,
        street: row.street,
        number: row.number,
        complement: row.complement,
        neighborhood: row.neighborhood,
        city: row.city,
        state: row.state,
        payment_terms: row.payment_terms,
        tags: row.tags ?? [],
        description: row.description,
        revision: row.revision,
        responsible_seller_id: row.responsible_seller_id,
        responsible_seller_name: sellerName,
        branches: branches.map(serializeBranch),
        contacts: contactRows.map(serializeContactRow),
        created_at: toIso(row.created_at),
        updated_at: toIso(row.updated_at),
    });
}

function serializeAccountDocument(doc: AccountDocumentRow, file: StoredFileRow): AccountDocumentRecord {
    return accountDocumentRecordSchema.parse({
        id: doc.id,
        organization_id: doc.organization_id,
        account_id: doc.account_id,
        stored_file_id: doc.stored_file_id,
        category: doc.category,
        description: doc.description,
        file_name: file.file_name,
        content_type: file.content_type,
        size_bytes: file.size_bytes,
        uploaded_by: doc.uploaded_by,
        created_at: toIso(doc.created_at),
        updated_at: toIso(doc.updated_at),
    });
}

export async function listAccounts(tx: ActorTransaction): Promise<AccountRecord[]> {
    const [accountRows, branchRows, contactRows, sellers] = await Promise.all([
        tx.select().from(accounts).orderBy(asc(accounts.name), asc(accounts.id)),
        tx.select().from(accountBranches).orderBy(asc(accountBranches.name), asc(accountBranches.id)),
        tx.select().from(contacts).orderBy(asc(contacts.name), asc(contacts.id)),
        tx.select({ id: profiles.id, name: profiles.name }).from(profiles),
    ]);

    const branchesByAccount = new Map<string, AccountBranchRow[]>();
    for (const branch of branchRows) {
        const list = branchesByAccount.get(branch.account_id) ?? [];
        list.push(branch);
        branchesByAccount.set(branch.account_id, list);
    }

    const contactsByAccount = new Map<string, ContactRow[]>();
    for (const contact of contactRows) {
        const current = contactsByAccount.get(contact.account_id) ?? [];
        current.push(contact); contactsByAccount.set(contact.account_id, current);
    }
    const sellerNames = new Map(sellers.map(({ id, name }) => [id, name]));
    return accountRows.map((row) => serializeAccount(row, branchesByAccount.get(row.id) ?? [],
        contactsByAccount.get(row.id) ?? [], sellerNames.get(row.responsible_seller_id ?? '') ?? null));
}

async function findSellerName(tx: ActorTransaction, sellerId: string | null) {
    if (!sellerId) return null;
    const [seller] = await tx.select({ name: profiles.name }).from(profiles).where(eq(profiles.id, sellerId));
    return seller?.name ?? null;
}

export async function findAccountById(tx: ActorTransaction, accountId: string): Promise<AccountRecord | null> {
    const [accountRow] = await tx.select().from(accounts).where(eq(accounts.id, accountId));
    if (!accountRow) return null;
    const branchRows = await tx
        .select()
        .from(accountBranches)
        .where(eq(accountBranches.account_id, accountId))
        .orderBy(asc(accountBranches.name), asc(accountBranches.id));
    const contactRows = await tx.select().from(contacts).where(eq(contacts.account_id, accountId)).orderBy(asc(contacts.name), asc(contacts.id));
    return serializeAccount(accountRow, branchRows, contactRows, await findSellerName(tx, accountRow.responsible_seller_id));
}

async function insertBranchesForAccount(
    tx: ActorTransaction,
    accountId: string,
    branches: readonly NormalizedBranchData[],
): Promise<AccountBranchRow[]> {
    const inserted: AccountBranchRow[] = [];
    for (const branch of branches) {
        // Colunas explícitas preservam grants mínimos: organization_id vem do DEFAULT da sessão.
        const result = await tx.execute<AccountBranchRow>(sql`
            INSERT INTO ${accountBranches} (
                account_id, name, cnpj, ie, phone, zip, street, number, complement, neighborhood, city, state, payment_terms
            )
            VALUES (
                ${accountId}::uuid,
                ${branch.name},
                ${branch.cnpj},
                ${branch.ie},
                ${branch.phone},
                ${branch.zip},
                ${branch.street},
                ${branch.number},
                ${branch.complement},
                ${branch.neighborhood},
                ${branch.city},
                ${branch.state},
                ${branch.payment_terms}
            )
            RETURNING *
        `);
        inserted.push(result.rows[0]);
    }
    return inserted;
}

export async function insertAccount(
    tx: ActorTransaction,
    data: NormalizedAccountData,
): Promise<AccountRecord> {
    try {
        // Colunas explícitas preservam grants mínimos: organization_id vem do DEFAULT da sessão.
        const result = await tx.execute<AccountRow>(sql`
            INSERT INTO ${accounts} (
                name, cnpj, ie, segment, relationship_type, status, phone, zip,
                street, number, complement, neighborhood, city, state, payment_terms,
                tags, description, revision
            )
            VALUES (
                ${data.name},
                ${data.cnpj},
                ${data.ie},
                ${data.segment},
                ${data.relationship_type},
                ${data.status},
                ${data.phone},
                ${data.zip},
                ${data.street},
                ${data.number},
                ${data.complement},
                ${data.neighborhood},
                ${data.city},
                ${data.state},
                ${data.payment_terms},
                ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(data.tags)}::jsonb)),
                ${data.description},
                0
            )
            RETURNING *
        `);
        const accountRow = result.rows[0];
        const branchRows = data.branches?.length
            ? await insertBranchesForAccount(tx, accountRow.id, data.branches)
            : [];
        const record = serializeAccount(accountRow, branchRows, [], await findSellerName(tx, accountRow.responsible_seller_id));
        await appendAuditEvent(tx, {
            action: 'account.created',
            entity: 'accounts',
            entity_id: record.id,
            before: null,
            after: record,
        });
        return record;
    } catch (error) {
        rethrowConstraintConflict(error);
    }
}

/** A RLS limita a busca à Organização da transação. */
export async function lockAccountByCnpj(tx: ActorTransaction, cnpj: string): Promise<AccountRow | null> {
    const [account] = await tx.select().from(accounts).where(eq(accounts.cnpj, cnpj)).for('update');
    return account ?? null;
}

export async function lockAccountAggregate(
    tx: ActorTransaction,
    accountId: string,
): Promise<{ readonly account: AccountRow; readonly branches: AccountBranchRow[] } | null> {
    const [account] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for('update');
    if (!account) return null;
    const branches = await tx
        .select()
        .from(accountBranches)
        .where(eq(accountBranches.account_id, accountId))
        .orderBy(asc(accountBranches.name), asc(accountBranches.id))
        .for('update');
    return { account, branches };
}

export async function updateAccountFull(
    tx: ActorTransaction,
    accountId: string,
    expectedRevision: number,
    data: NormalizedAccountData,
): Promise<AccountRecord> {
    const locked = await lockAccountAggregate(tx, accountId);
    if (!locked) {
        throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
    }
    if (locked.account.revision !== expectedRevision) {
        throw new CrmApiError('CRM_CONFLICT');
    }

    if (locked.account.responsible_seller_id && data.relationship_type !== 'Cliente') {
        throw new CrmApiError('CRM_VALIDATION', 'Uma Conta com vendedor responsável deve permanecer como cliente.');
    }
    const contactRows = await tx.select().from(contacts).where(eq(contacts.account_id, accountId)).orderBy(asc(contacts.name), asc(contacts.id));
    const sellerName = await findSellerName(tx, locked.account.responsible_seller_id);
    const beforeSnapshot = serializeAccount(locked.account, locked.branches, contactRows, sellerName);

    try {
        const [updatedAccount] = await tx
            .update(accounts)
            .set({
                name: data.name,
                cnpj: data.cnpj,
                ie: data.ie,
                segment: data.segment,
                relationship_type: data.relationship_type,
                status: data.status,
                phone: data.phone,
                zip: data.zip,
                street: data.street,
                number: data.number,
                complement: data.complement,
                neighborhood: data.neighborhood,
                city: data.city,
                state: data.state,
                payment_terms: data.payment_terms,
                tags: data.tags,
                description: data.description,
                revision: expectedRevision + 1,
                updated_at: new Date(),
            })
            .where(eq(accounts.id, accountId))
            .returning();

        if (!updatedAccount) {
            throw new CrmApiError('CRM_FORBIDDEN');
        }

        let finalBranches: AccountBranchRow[] = locked.branches;
        if (data.branches !== undefined) {
            const existingById = new Map(locked.branches.map((branch) => [branch.id, branch]));
            const retainedIds = new Set<string>();
            const toInsert: NormalizedBranchData[] = [];
            const toUpdate: Array<NormalizedBranchData & { readonly id: string }> = [];

            for (const branch of data.branches) {
                if (branch.id) {
                    if (!existingById.has(branch.id)) {
                        throw new CrmApiError('CRM_NOT_FOUND', 'Filial informada não pertence a esta Conta.');
                    }
                    retainedIds.add(branch.id);
                    toUpdate.push({ ...branch, id: branch.id });
                } else {
                    toInsert.push(branch);
                }
            }

            // Remover filiais retiradas antes de inserir/atualizar evita falso conflito de CNPJ.
            for (const existing of locked.branches) {
                if (!retainedIds.has(existing.id)) {
                    await tx
                        .delete(accountBranches)
                        .where(and(eq(accountBranches.id, existing.id), eq(accountBranches.account_id, accountId)));
                }
            }

            for (const branch of toUpdate) {
                await tx
                    .update(accountBranches)
                    .set({
                        name: branch.name,
                        cnpj: branch.cnpj,
                        ie: branch.ie,
                        phone: branch.phone,
                        zip: branch.zip,
                        street: branch.street,
                        number: branch.number,
                        complement: branch.complement,
                        neighborhood: branch.neighborhood,
                        city: branch.city,
                        state: branch.state,
                        payment_terms: branch.payment_terms,
                        updated_at: new Date(),
                    })
                    .where(and(eq(accountBranches.id, branch.id), eq(accountBranches.account_id, accountId)));
            }

            if (toInsert.length > 0) {
                await insertBranchesForAccount(tx, accountId, toInsert);
            }

            finalBranches = await tx
                .select()
                .from(accountBranches)
                .where(eq(accountBranches.account_id, accountId))
                .orderBy(asc(accountBranches.name), asc(accountBranches.id));
        }

        const afterSnapshot = serializeAccount(updatedAccount, finalBranches, contactRows, sellerName);
        await appendAuditEvent(tx, {
            action: 'account.updated',
            entity: 'accounts',
            entity_id: afterSnapshot.id,
            before: beforeSnapshot,
            after: afterSnapshot,
        });
        return afterSnapshot;
    } catch (error) {
        if (error instanceof CrmApiError) throw error;
        rethrowConstraintConflict(error);
    }
}

export async function updateAccountBilling(
    tx: ActorTransaction,
    accountId: string,
    expectedRevision: number,
    billing: NormalizedBillingData,
    branchPatches?: ReadonlyArray<{ readonly id: string } & NormalizedBillingData>,
): Promise<AccountRecord> {
    const locked = await lockAccountAggregate(tx, accountId);
    if (!locked) {
        throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
    }
    if (locked.account.revision !== expectedRevision) {
        throw new CrmApiError('CRM_CONFLICT');
    }

    const contactRows = await tx.select().from(contacts).where(eq(contacts.account_id, accountId)).orderBy(asc(contacts.name), asc(contacts.id));
    const sellerName = await findSellerName(tx, locked.account.responsible_seller_id);
    const beforeSnapshot = serializeAccount(locked.account, locked.branches, contactRows, sellerName);

    try {
        const [updatedAccount] = await tx
            .update(accounts)
            .set({
                cnpj: billing.cnpj,
                ie: billing.ie,
                zip: billing.zip,
                street: billing.street,
                number: billing.number,
                complement: billing.complement,
                neighborhood: billing.neighborhood,
                city: billing.city,
                state: billing.state,
                payment_terms: billing.payment_terms,
                revision: expectedRevision + 1,
                updated_at: new Date(),
            })
            .where(eq(accounts.id, accountId))
            .returning();

        if (!updatedAccount) {
            throw new CrmApiError('CRM_FORBIDDEN');
        }

        let finalBranches: AccountBranchRow[] = locked.branches;
        if (branchPatches !== undefined) {
            const existingById = new Map(locked.branches.map((branch) => [branch.id, branch]));
            for (const patch of branchPatches) {
                if (!existingById.has(patch.id)) {
                    throw new CrmApiError('CRM_FORBIDDEN', 'Operações não pode criar ou vincular filiais inexistentes.');
                }
                await tx
                    .update(accountBranches)
                    .set({
                        cnpj: patch.cnpj,
                        ie: patch.ie,
                        zip: patch.zip,
                        street: patch.street,
                        number: patch.number,
                        complement: patch.complement,
                        neighborhood: patch.neighborhood,
                        city: patch.city,
                        state: patch.state,
                        payment_terms: patch.payment_terms,
                        updated_at: new Date(),
                    })
                    .where(and(eq(accountBranches.id, patch.id), eq(accountBranches.account_id, accountId)));
            }

            finalBranches = await tx
                .select()
                .from(accountBranches)
                .where(eq(accountBranches.account_id, accountId))
                .orderBy(asc(accountBranches.name), asc(accountBranches.id));
        }

        const afterSnapshot = serializeAccount(updatedAccount, finalBranches, contactRows, sellerName);
        await appendAuditEvent(tx, {
            action: 'account.billing_updated',
            entity: 'accounts',
            entity_id: afterSnapshot.id,
            before: beforeSnapshot,
            after: afterSnapshot,
        });
        return afterSnapshot;
    } catch (error) {
        if (error instanceof CrmApiError) throw error;
        rethrowConstraintConflict(error);
    }
}

export type DeleteAccountRepoOutcome =
    | { readonly outcome: 'deleted'; readonly id: string }
    | { readonly outcome: 'not_found' }
    | { readonly outcome: 'linked'; readonly reason: string };

export async function deleteAccountWithDependents(
    tx: ActorTransaction,
    accountId: string,
    linkCheckers: readonly AccountLinkChecker[],
): Promise<DeleteAccountRepoOutcome> {
    const locked = await lockAccountAggregate(tx, accountId);
    if (!locked) {
        return { outcome: 'not_found' };
    }

    for (const check of linkCheckers) {
        const result = await check(tx, accountId);
        if (result.linked) {
            return {
                outcome: 'linked',
                reason: result.reason ?? 'Não é possível excluir a Conta porque há registros vinculados.',
            };
        }
    }

    const docs = await tx
        .select()
        .from(accountDocuments)
        .where(eq(accountDocuments.account_id, accountId))
        .for('update');

    const filesToSoftDelete = await tx
        .select()
        .from(storedFiles)
        .where(
            and(
                eq(storedFiles.entity_type, 'account'),
                eq(storedFiles.entity_id, accountId),
                ne(storedFiles.status, 'deleted'),
            ),
        )
        .for('update');

    const beforeSnapshot = {
        ...serializeAccount(locked.account, locked.branches),
        document_ids: docs.map((doc) => doc.id),
    };

    try {
        for (const file of filesToSoftDelete) {
            const updatedFileResult = await tx.execute<StoredFileRow>(sql`
                UPDATE ${storedFiles}
                SET status = 'deleted',
                    deleted_at = now(),
                    deleted_by = NULLIF(current_setting('app.user_id', true), '')::uuid,
                    updated_at = now()
                WHERE id = ${file.id}::uuid
                  AND status <> 'deleted'
                RETURNING *
            `);
            const updatedFile = updatedFileResult.rows[0];
            if (updatedFile) {
                await appendAuditEvent(tx, {
                    action: 'file.deleted',
                    entity: 'stored_files',
                    entity_id: updatedFile.id,
                    before: { status: file.status, deleted_at: null },
                    after: { status: updatedFile.status, deleted_at: toIso(updatedFile.deleted_at ?? new Date()) },
                });
            }
        }

        if (docs.length > 0) {
            await tx.delete(accountDocuments).where(eq(accountDocuments.account_id, accountId));
        }

        if (locked.branches.length > 0) {
            await tx.delete(accountBranches).where(eq(accountBranches.account_id, accountId));
        }

        const deletedRows = await tx
            .delete(accounts)
            .where(eq(accounts.id, accountId))
            .returning({ id: accounts.id });

        if (deletedRows.length === 0) {
            throw new CrmApiError('CRM_FORBIDDEN');
        }

        await appendAuditEvent(tx, {
            action: 'account.deleted',
            entity: 'accounts',
            entity_id: accountId,
            before: beforeSnapshot,
            after: null,
        });

        return { outcome: 'deleted', id: accountId };
    } catch (error) {
        if (error instanceof CrmApiError) throw error;
        rethrowConstraintConflict(error);
    }
}

export async function listAccountDocuments(
    tx: ActorTransaction,
    accountId: string,
): Promise<AccountDocumentRecord[]> {
    const [accountRow] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId));
    if (!accountRow) {
        throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
    }

    const rows = await tx
        .select({ doc: accountDocuments, file: storedFiles })
        .from(accountDocuments)
        .innerJoin(storedFiles, eq(accountDocuments.stored_file_id, storedFiles.id))
        .where(
            and(
                eq(accountDocuments.account_id, accountId),
                isNull(accountDocuments.deleted_at),
                eq(storedFiles.status, 'active'),
            ),
        )
        .orderBy(desc(accountDocuments.created_at), desc(accountDocuments.id));

    return rows.map(({ doc, file }) => serializeAccountDocument(doc, file));
}

export async function attachAccountDocument(
    tx: ActorTransaction,
    input: {
        readonly accountId: string;
        readonly storedFileId: string;
        readonly category: AccountDocumentCategory;
        readonly description: string;
    },
): Promise<AccountDocumentRecord> {
    const [accountRow] = await tx
        .select({ id: accounts.id, organization_id: accounts.organization_id })
        .from(accounts)
        .where(eq(accounts.id, input.accountId))
        .for('share');
    if (!accountRow) {
        throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
    }

    const [fileRow] = await tx
        .select()
        .from(storedFiles)
        .where(eq(storedFiles.id, input.storedFileId))
        .for('share');

    if (
        !fileRow
        || fileRow.organization_id !== accountRow.organization_id
        || fileRow.entity_type !== 'account'
        || fileRow.entity_id !== accountRow.id
        || fileRow.status !== 'active'
        || fileRow.deleted_at !== null
    ) {
        throw new CrmApiError('CRM_VALIDATION', 'Arquivo não confirmado para esta Conta.');
    }

    try {
        // Colunas explícitas preservam grants mínimos: organization_id e uploaded_by vêm da sessão.
        const result = await tx.execute<AccountDocumentRow>(sql`
            INSERT INTO ${accountDocuments} (account_id, stored_file_id, category, description)
            VALUES (
                ${input.accountId}::uuid,
                ${input.storedFileId}::uuid,
                ${input.category},
                ${input.description}
            )
            RETURNING *
        `);
        const docRow = result.rows[0];
        const record = serializeAccountDocument(docRow, fileRow);
        await appendAuditEvent(tx, {
            action: 'account_document.created',
            entity: 'account_documents',
            entity_id: record.id,
            before: null,
            after: {
                account_id: record.account_id,
                stored_file_id: record.stored_file_id,
                category: record.category,
                file_name: record.file_name,
            },
        });
        return record;
    } catch (error) {
        if (extractPgErrorCode(error) === '23505') {
            throw new CrmApiError('CRM_CONFLICT', 'Este arquivo já está vinculado como documento da Conta.');
        }
        rethrowConstraintConflict(error);
    }
}

export async function findActiveAccountDocumentById(
    tx: ActorTransaction,
    documentId: string,
): Promise<AccountDocumentRecord | null> {
    const [row] = await tx
        .select({ doc: accountDocuments, file: storedFiles })
        .from(accountDocuments)
        .innerJoin(storedFiles, eq(accountDocuments.stored_file_id, storedFiles.id))
        .where(
            and(
                eq(accountDocuments.id, documentId),
                isNull(accountDocuments.deleted_at),
                eq(storedFiles.status, 'active'),
            ),
        );
    return row ? serializeAccountDocument(row.doc, row.file) : null;
}

export async function softDeleteAccountDocument(
    tx: ActorTransaction,
    documentId: string,
): Promise<{ readonly id: string; readonly stored_file_id: string } | null> {
    const [existing] = await tx
        .select()
        .from(accountDocuments)
        .where(and(eq(accountDocuments.id, documentId), isNull(accountDocuments.deleted_at)))
        .for('update');
    if (!existing) return null;

    const [fileRow] = await tx
        .select()
        .from(storedFiles)
        .where(eq(storedFiles.id, existing.stored_file_id))
        .for('update');

    try {
        const updatedDocResult = await tx.execute<AccountDocumentRow>(sql`
            UPDATE ${accountDocuments}
            SET deleted_at = now(),
                deleted_by = NULLIF(current_setting('app.user_id', true), '')::uuid,
                updated_at = now()
            WHERE id = ${documentId}::uuid
              AND deleted_at IS NULL
            RETURNING *
        `);
        const updatedDoc = updatedDocResult.rows[0];
        if (!updatedDoc) return null;

        if (fileRow && fileRow.status !== 'deleted') {
            const updatedFileResult = await tx.execute<StoredFileRow>(sql`
                UPDATE ${storedFiles}
                SET status = 'deleted',
                    deleted_at = now(),
                    deleted_by = NULLIF(current_setting('app.user_id', true), '')::uuid,
                    updated_at = now()
                WHERE id = ${fileRow.id}::uuid
                  AND status <> 'deleted'
                RETURNING *
            `);
            const updatedFile = updatedFileResult.rows[0];
            if (updatedFile) {
                await appendAuditEvent(tx, {
                    action: 'file.deleted',
                    entity: 'stored_files',
                    entity_id: updatedFile.id,
                    before: { status: fileRow.status, deleted_at: null },
                    after: { status: updatedFile.status, deleted_at: toIso(updatedFile.deleted_at ?? new Date()) },
                });
            }
        }

        await appendAuditEvent(tx, {
            action: 'account_document.deleted',
            entity: 'account_documents',
            entity_id: updatedDoc.id,
            before: { account_id: existing.account_id, stored_file_id: existing.stored_file_id, deleted_at: null },
            after: { account_id: updatedDoc.account_id, stored_file_id: updatedDoc.stored_file_id, deleted_at: toIso(updatedDoc.deleted_at ?? new Date()) },
        });

        return { id: updatedDoc.id, stored_file_id: updatedDoc.stored_file_id };
    } catch (error) {
        rethrowConstraintConflict(error);
    }
}


/** Serialize seller assignment with team changes to the destination profile. */
export async function lockAccountSeller(tx: ActorTransaction, sellerId: string) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(
        'account-seller:' || current_setting('app.organization_id') || ':' || ${sellerId}::uuid::text, 0
    ))`);
}

export function listAccountSellers(tx: ActorTransaction) {
    return tx.select({ id: profiles.id, name: profiles.name }).from(profiles)
        .where(and(eq(profiles.role, 'vendedor'), eq(profiles.status, 'active')))
        .orderBy(asc(profiles.name), asc(profiles.id));
}

/** Changes the responsible seller through the database function; returns the ids of the Opportunities it moved. */
export async function transferAccountSeller(tx: ActorTransaction, accountId: string, sellerId: string): Promise<string[]> {
    try {
        const result = await tx.execute(sql`SELECT public.transfer_account_seller(${accountId}::uuid, ${sellerId}::uuid) AS moved`);
        const moved = (result.rows[0] as { moved: string[] | null } | undefined)?.moved;
        return moved ?? [];
    } catch (error) {
        const code = extractPgErrorCode(error);
        if (code === '42501') throw new CrmApiError('CRM_FORBIDDEN');
        if (code === '22023') throw new CrmApiError('CRM_VALIDATION', 'Escolha um vendedor ativo da organização.');
        rethrowConstraintConflict(error);
    }
}

export async function transferOwnedAccounts(tx: ActorTransaction, owners: { fromProfileId: string; toProfileId: string }) {
    try {
        // Counted before the update; the open Opportunities themselves move in the portfolio's next step.
        const open = await tx.select({ account_id: opportunities.account_id, total: sql<number>`count(*)::int` })
            .from(opportunities)
            .innerJoin(accounts, eq(accounts.id, opportunities.account_id))
            .where(and(eq(accounts.responsible_seller_id, owners.fromProfileId), eq(opportunities.owner_id, owners.fromProfileId),
                inArray(opportunities.stage, [...OPEN_OPPORTUNITY_STAGES])))
            .groupBy(opportunities.account_id);
        const openByAccount = new Map(open.map(row => [row.account_id, row.total]));
        const moved = await tx.update(accounts)
            .set({ responsible_seller_id: owners.toProfileId })
            .where(eq(accounts.responsible_seller_id, owners.fromProfileId)).returning({ id: accounts.id });
        await appendAuditEvents(tx, moved.map(({ id }) => ({
            action: 'account.seller_transferred', entity: 'accounts', entity_id: id,
            before: { responsible_seller_id: owners.fromProfileId },
            after: { responsible_seller_id: owners.toProfileId, open_opportunities_transferred: openByAccount.get(id) ?? 0 },
        })));
        return moved.length;
    } catch (error) {
        if (extractPgErrorCode(error) === '22023') {
            throw new CrmApiError('CRM_VALIDATION', 'Escolha um vendedor ativo como herdeiro das Contas.');
        }
        rethrowConstraintConflict(error);
    }
}
