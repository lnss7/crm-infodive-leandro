import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { CrmApiError } from '../contracts/api-rpc';
import { contactDirectoryRecordSchema, contactRecordSchema, type ContactCreateInput, type ContactDirectoryRecord, type ContactRecord } from '../contracts/contact';
import type { ActorTransaction } from '../db/actor';
import { accounts, contacts, type ContactRow } from '../db/schema';
import type { AccountLinkChecker } from './accounts-repository';
import { appendAuditEvent } from './audit-events-repository';

const currentOrganization = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;

/** O INSERT cru devolve timestamps como texto; as consultas do Drizzle devolvem Date. */
export function serializeContactRow(row: ContactRow): ContactRecord {
    return contactRecordSchema.parse({ ...row,
        created_at: new Date(row.created_at).toISOString(), updated_at: new Date(row.updated_at).toISOString(),
    });
}

export const checkAccountContactLinks: AccountLinkChecker = async (tx, accountId) => {
    const [linked] = await tx.select({ id: contacts.id }).from(contacts).where(eq(contacts.account_id, accountId)).limit(1);
    return { linked: !!linked, reason: 'Não é possível excluir a Conta porque há Contatos vinculados.' };
};

export async function lockContactAccount(tx: ActorTransaction, accountId: string) {
    const [locked] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for('update');
    if (locked) return locked;
    const [visible] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId));
    if (visible) throw new CrmApiError('CRM_FORBIDDEN');
    throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
}

export async function listContacts(tx: ActorTransaction, accountId: string): Promise<ContactRecord[]> {
    const [parent] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId));
    if (!parent) throw new CrmApiError('CRM_NOT_FOUND', 'Conta não encontrada.');
    return (await tx.select().from(contacts).where(eq(contacts.account_id, accountId))
        .orderBy(asc(contacts.name), asc(contacts.id))).map(serializeContactRow);
}

export async function listContactDirectory(tx: ActorTransaction): Promise<ContactDirectoryRecord[]> {
    const rows = await tx.select({ contact: contacts, account: { id: accounts.id, name: accounts.name } })
        .from(contacts).innerJoin(accounts, eq(accounts.id, contacts.account_id))
        .where(and(eq(contacts.organization_id, currentOrganization), eq(accounts.organization_id, currentOrganization)))
        .orderBy(asc(contacts.name), asc(contacts.id));
    return rows.map(({ contact, account }) => contactDirectoryRecordSchema.parse({ ...serializeContactRow(contact), account }));
}

async function clearOtherPrimaryContacts(tx: ActorTransaction, accountId: string, exceptId?: string): Promise<void> {
    const previous = await tx.select().from(contacts).where(and(
        eq(contacts.account_id, accountId), eq(contacts.is_primary, true),
        exceptId ? ne(contacts.id, exceptId) : undefined,
    )).for('update');
    for (const old of previous) {
        const [updated] = await tx.update(contacts).set({ is_primary: false, revision: old.revision + 1, updated_at: new Date() })
            .where(eq(contacts.id, old.id)).returning();
        await appendAuditEvent(tx, { action: 'contact.updated', entity: 'contacts', entity_id: old.id,
            before: serializeContactRow(old), after: serializeContactRow(updated) });
    }
}

export async function insertContact(tx: ActorTransaction, data: ContactCreateInput): Promise<ContactRecord> {
    if (data.is_primary) await clearOtherPrimaryContacts(tx, data.account_id);
    const result = await tx.execute<ContactRow>(sql`
        INSERT INTO ${contacts} (account_id, name, email, mobile_phone, landline_phone, role, linkedin, is_primary)
        VALUES (${data.account_id}::uuid, ${data.name}, ${data.email}, ${data.mobile_phone}, ${data.landline_phone}, ${data.role}, ${data.linkedin}, ${data.is_primary})
        RETURNING *
    `);
    const after = serializeContactRow(result.rows[0]);
    await appendAuditEvent(tx, { action: 'contact.created', entity: 'contacts', entity_id: after.id, before: null, after });
    return after;
}

export async function updateContact(tx: ActorTransaction, id: string, revision: number, data: ContactCreateInput): Promise<ContactRecord> {
    const [before] = await tx.select().from(contacts).where(and(eq(contacts.id, id), eq(contacts.account_id, data.account_id))).for('update');
    if (!before) throw new CrmApiError('CRM_NOT_FOUND', 'Contato não encontrado nesta Conta.');
    if (before.revision !== revision) throw new CrmApiError('CRM_CONFLICT');
    if (data.is_primary) await clearOtherPrimaryContacts(tx, data.account_id, id);
    const [after] = await tx.update(contacts).set({
        name: data.name, email: data.email, mobile_phone: data.mobile_phone, landline_phone: data.landline_phone,
        role: data.role, linkedin: data.linkedin, is_primary: data.is_primary,
        revision: revision + 1, updated_at: new Date(),
    }).where(and(eq(contacts.id, id), eq(contacts.account_id, data.account_id))).returning();
    const saved = serializeContactRow(after);
    await appendAuditEvent(tx, { action: 'contact.updated', entity: 'contacts', entity_id: id, before: serializeContactRow(before), after: saved });
    return saved;
}

export async function deleteContact(tx: ActorTransaction, accountId: string, id: string): Promise<void> {
    const [before] = await tx.select().from(contacts).where(and(eq(contacts.id, id), eq(contacts.account_id, accountId))).for('update');
    if (!before) throw new CrmApiError('CRM_NOT_FOUND', 'Contato não encontrado nesta Conta.');
    try {
        await tx.delete(contacts).where(and(eq(contacts.id, id), eq(contacts.account_id, accountId)));
    } catch (error) {
        const cause = error instanceof Error ? error.cause : error;
        if (cause && typeof cause === 'object' && 'code' in cause && (cause.code === '23503' || cause.code === '23001')) {
            throw new CrmApiError('CRM_CONFLICT', 'Não é possível excluir o Contato porque há registros vinculados.');
        }
        throw error;
    }
    await appendAuditEvent(tx, { action: 'contact.deleted', entity: 'contacts', entity_id: id, before: serializeContactRow(before), after: null });
}
