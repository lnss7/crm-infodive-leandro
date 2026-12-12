'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ContactRecord } from '@crm/back/contracts/contact';
import { deleteContact, getContacts } from '@/api-clients/contacts';
import { usePermissions } from '@/hooks/usePermissions';
import { ContactsTable } from '@/components/contacts/ContactsTable';
import { ContactFormModal } from '@/components/contacts/ContactFormModal';
import { Button } from '@/components/ui/button';

export function AccountContactsTab({ account, onContactsChanged, canManage = true }: { canManage?: boolean; account: { id: string; name: string }; onContactsChanged?: (contacts: ContactRecord[]) => void }) {
    const { can } = usePermissions();
    const [contacts, setContacts] = useState<ContactRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<ContactRecord | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const generation = useRef(0);
    const load = useCallback(async () => {
        const current = ++generation.current;
        setLoading(true); setError(null);
        try { const records = await getContacts(account.id); if (current === generation.current) { setContacts(records); onContactsChanged?.(records); } }
        catch (failure) { if (current === generation.current) setError(failure instanceof Error ? failure.message : 'Não foi possível carregar os contatos.'); }
        finally { if (current === generation.current) setLoading(false); }
    }, [account.id, onContactsChanged]);
    useEffect(() => { void load(); return () => { generation.current += 1; }; }, [load]);

    async function remove(id: string) {
        if (deleting || !confirm('Tem certeza que deseja remover este contato?')) return;
        setDeleting(true); setError(null);
        try { await deleteContact(account.id, id); const remaining = contacts.filter(contact => contact.id !== id); setContacts(remaining); onContactsChanged?.(remaining); }
        catch (failure) { setError(failure instanceof Error ? failure.message : 'Não foi possível excluir o contato.'); }
        finally { setDeleting(false); }
    }
    return <div className="space-y-4" aria-busy={loading || deleting}>
        <div className="flex items-center justify-between gap-2">
            <h3 className="ds-type-section-title">Contatos da Conta</h3>
            {canManage && can('contacts:create') && <Button type="button" onClick={() => { setEditing(null); setFormOpen(true); }}>Novo Contato</Button>}
        </div>
        {error && <div role="alert" className="space-y-2 text-destructive-readable"><p>{error}</p><Button type="button" variant="outline" onClick={() => void load()}>Tentar novamente</Button></div>}
        {loading ? <p role="status">Carregando contatos…</p> : (!error || contacts.length > 0) && <ContactsTable
            contacts={contacts.map(contact => ({ ...contact, account: { id: account.id, name: account.name } }))}
            onEdit={canManage && can('contacts:edit') ? contact => { setEditing(contacts.find(item => item.id === contact.id) ?? null); setFormOpen(true); } : undefined}
            onDelete={canManage && can('contacts:delete') && !deleting ? id => void remove(id) : undefined} />}
        <ContactFormModal account={account} isOpen={formOpen} contact={editing ?? undefined}
            onClose={() => setFormOpen(false)} onSuccess={() => void load()} />
    </div>;
}
