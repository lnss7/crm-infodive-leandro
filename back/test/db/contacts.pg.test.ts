import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createContactsApi } from '../../src/api/contacts';
import { drizzle } from 'drizzle-orm/node-postgres';
import { createActorDatabase, type Actor, type ActorTransaction } from '../../src/db/actor';
import * as schema from '../../src/db/schema';
import { listContactDirectory } from '../../src/repositories/contacts-repository';
import { accounts, auditEvents } from '../../src/db/schema';
import { createAccountsService } from '../../src/services/AccountService';
import { createContactsService } from '../../src/services/ContactService';
import { pgDsn, useFoundationDatabase } from './pg-harness';

describe.skipIf(!pgDsn)('contacts inside accounts (Story 5.2)', () => {
    const database = useFoundationDatabase();
    let db: ReturnType<typeof createActorDatabase>;
    let admin: Actor, seller: Actor, operations: Actor, otherAdmin: Actor;
    let service: ReturnType<typeof createContactsService>;
    let accountService: ReturnType<typeof createAccountsService>;
    const organization = randomUUID(), otherOrganization = randomUUID();
    beforeAll(async () => {
        db = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => db.close());
        const ops = database.rolePool('crm_ops');
        try {
            await ops.query("INSERT INTO public.organizations (id, name, slug) VALUES ($1, 'Synthetic contacts A', $2), ($3, 'Synthetic contacts B', $4)", [organization, randomUUID(), otherOrganization, randomUUID()]);
            await ops.query(`INSERT INTO public.profiles (organization_id, name, email, role) VALUES
                ($1, 'Synthetic admin', 'contact-admin@example.invalid', 'admin'),
                ($1, 'Synthetic seller', 'contact-seller@example.invalid', 'vendedor'),
                ($1, 'Synthetic operations', 'contact-ops@example.invalid', 'operacoes'),
                ($2, 'Synthetic other', 'contact-other@example.invalid', 'admin')`, [organization, otherOrganization]);
        } finally { await ops.end(); }
        async function actor(email: string) { return db.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email }); }
        admin = await actor('contact-admin@example.invalid'); seller = await actor('contact-seller@example.invalid');
        operations = await actor('contact-ops@example.invalid'); otherAdmin = await actor('contact-other@example.invalid');
        service = createContactsService({ runWithActor: db.withActor });
        accountService = createAccountsService({ runWithActor: db.withActor });
    });

    it('creates and normalizes contacts, reads by account, isolates tenants and blocks parent deletion', async () => {
        const parent = await accountService.create(seller, { name: 'Synthetic parent' });
        const created = await service.create(seller, { account_id: parent.id, name: '  Synthetic contact ', email: 'CONTACT@EXAMPLE.INVALID', mobile_phone: '+55 11 98765-4321' });
        expect(created).toMatchObject({ account_id: parent.id, organization_id: organization, name: 'Synthetic contact', email: 'contact@example.invalid', mobile_phone: '(11) 98765-4321', revision: 0 });
        expect(await service.list(operations, { account_id: parent.id })).toEqual([created]);
        expect((await accountService.get(admin, { id: parent.id })).contacts).toEqual([created]);
        expect((await accountService.list(seller)).find(account => account.id === parent.id)?.contacts).toEqual([created]);
        await expect(service.list(otherAdmin, { account_id: parent.id })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(service.create(otherAdmin, { account_id: parent.id, name: 'Foreign' })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(accountService.remove(admin, { id: parent.id })).rejects.toMatchObject({ code: 'CRM_CONFLICT', message: expect.stringContaining('Contatos') });
        await expect(db.withActor(admin, tx => tx.delete(accounts).where(eq(accounts.id, parent.id)))).rejects.toBeDefined();
        await service.remove(admin, { account_id: parent.id, id: created.id });
        await expect(accountService.remove(admin, { id: parent.id })).resolves.toMatchObject({ deleted: true });
    });

    it('lists every Contato of the Organization with its Conta name and never another tenant', async () => {
        const parentA = await accountService.create(seller, { name: 'Directory parent A' });
        const parentB = await accountService.create(admin, { name: 'Directory parent B' });
        const contactA = await service.create(seller, { account_id: parentA.id, name: 'Directory contact A' });
        const contactB = await service.create(admin, { account_id: parentB.id, name: 'Directory contact B' });
        const foreign = await accountService.create(otherAdmin, { name: 'Foreign directory parent' });
        await service.create(otherAdmin, { account_id: foreign.id, name: 'Foreign directory contact' });
        const directory = await service.listDirectory(operations);
        expect(directory.map((contact) => contact.id)).toEqual(expect.arrayContaining([contactA.id, contactB.id]));
        expect(directory.find((contact) => contact.id === contactA.id)).toMatchObject({
            organization_id: organization, account: { id: parentA.id, name: 'Directory parent A' },
        });
        expect(directory.some((contact) => contact.account.name === 'Foreign directory parent')).toBe(false);
    });

    it('filters the directory by the session Organization even on a connection that bypasses RLS', async () => {
        const mine = await accountService.create(admin, { name: 'Explicit filter parent' });
        const theirs = await accountService.create(otherAdmin, { name: 'Explicit filter foreign parent' });
        const mineContact = await service.create(admin, { account_id: mine.id, name: 'Explicit filter contact' });
        const theirContact = await service.create(otherAdmin, { account_id: theirs.id, name: 'Explicit filter foreign contact' });
        const ops = database.rolePool('crm_ops');
        try {
            const unrestricted = await ops.query('SELECT id FROM public.contacts WHERE id = ANY($1::uuid[])', [[mineContact.id, theirContact.id]]);
            expect(unrestricted.rowCount).toBe(2);
            const ids = await drizzle(ops, { schema }).transaction(async tx => {
                await tx.execute(sql`SELECT set_config('app.organization_id', ${organization}, true)`);
                // The ops role is not subject to the tenant policy, so only the explicit filter can narrow this read.
                return (await listContactDirectory(tx as unknown as ActorTransaction)).map(contact => contact.id);
            });
            expect(ids).toContain(mineContact.id);
            expect(ids).not.toContain(theirContact.id);
        } finally { await ops.end(); }
    });

    it('allows one primary contact per account and rejects stale concurrent revisions', async () => {
        const parent = await accountService.create(seller, { name: 'Primary parent' });
        const first = await service.create(seller, { account_id: parent.id, name: 'First', is_primary: true });
        const second = await service.create(seller, { account_id: parent.id, name: 'Second', is_primary: true });
        const records = await service.list(admin, { account_id: parent.id });
        expect(records.find(contact => contact.id === first.id)).toMatchObject({ is_primary: false, revision: 1 });
        expect(records.filter(contact => contact.is_primary).map(contact => contact.id)).toEqual([second.id]);
        const { organization_id: _org, created_at: _created, updated_at: _updated, ...input } = second;
        void _org; void _created; void _updated;
        const outcomes = await Promise.allSettled([service.update(seller, { ...input, name: 'Concurrent A' }), service.update(seller, { ...input, name: 'Concurrent B' })]);
        expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
        expect(outcomes.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'CRM_CONFLICT' } });
    });

    it('denies Operations mutations and Seller deletion in service and database', async () => {
        const parent = await accountService.create(admin, { name: 'Authorization parent' });
        const contact = await service.create(admin, { account_id: parent.id, name: 'Protected' });
        for (const fn of [service.create, service.update, service.remove]) await expect(fn(operations, {})).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(service.create(seller, { account_id: parent.id, name: 'Recusado' })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(service.update(seller, { account_id: parent.id, id: contact.id, revision: 0, name: 'Recusado' })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(db.withActor(seller, tx => tx.execute(sql`INSERT INTO public.contacts (account_id, name) VALUES (${parent.id}::uuid, 'Recusado')`))).rejects.toMatchObject({ cause: { code: '42501' } });
        await expect(service.remove(seller, { account_id: parent.id, id: contact.id })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        const changed = await db.withActor(operations, tx => tx.execute(sql`UPDATE public.contacts SET name = 'forged' WHERE id = ${contact.id}::uuid RETURNING id`));
        expect(changed.rows).toHaveLength(0);
        const deleted = await db.withActor(seller, tx => tx.execute(sql`DELETE FROM public.contacts WHERE id = ${contact.id}::uuid RETURNING id`));
        expect(deleted.rows).toHaveLength(0);
        await expect(db.withActor(operations, tx => tx.execute(sql`INSERT INTO public.contacts (account_id, name) VALUES (${parent.id}::uuid, 'forged')`))).rejects.toBeDefined();
        await expect(db.withActor(admin, tx => tx.execute(sql`UPDATE public.contacts SET account_id = ${parent.id}::uuid WHERE id = ${contact.id}::uuid`))).rejects.toBeDefined();
    });

    it('keeps contact identity within the supplied account and rolls back contact changes when audit fails', async () => {
        const parent = await accountService.create(seller, { name: 'Audit parent' });
        const another = await accountService.create(admin, { name: 'Other parent' });
        const contact = await service.create(seller, { account_id: parent.id, name: 'Before', is_primary: true });
        await expect(service.remove(admin, { account_id: another.id, id: contact.id })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        const migrator = database.rolePool('crm_migrator');
        try {
            await migrator.query(`CREATE FUNCTION public.reject_contact_test_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity = 'contacts' AND NEW.entity_id = '${contact.id}'::uuid THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$;
                CREATE TRIGGER reject_contact_test_audit BEFORE INSERT ON public.audit_events FOR EACH ROW EXECUTE FUNCTION public.reject_contact_test_audit();`);
            await expect(service.update(seller, { account_id: parent.id, id: contact.id, revision: 0, name: 'After' })).rejects.toThrow();
            expect((await service.list(admin, { account_id: parent.id }))[0]).toMatchObject({ name: 'Before', revision: 0, is_primary: true });
            await expect(service.remove(admin, { account_id: parent.id, id: contact.id })).rejects.toThrow();
            expect(await service.list(admin, { account_id: parent.id })).toHaveLength(1);
        } finally {
            await migrator.query('DROP TRIGGER IF EXISTS reject_contact_test_audit ON public.audit_events; DROP FUNCTION IF EXISTS public.reject_contact_test_audit()');
            await migrator.end();
        }
        const audits = await db.withActor(admin, tx => tx.select().from(auditEvents).where(and(eq(auditEvents.entity, 'contacts'), eq(auditEvents.entity_id, contact.id))));
        expect(audits.map(event => event.action)).toEqual(['contact.created']);
    });

    it('requires strict API input, trusted session and valid Origin', async () => {
        const origin = 'https://contacts.synthetic.invalid';
        vi.stubEnv('SITE_URL', origin);
        try {
            const api = createContactsApi({ requireActor: async () => seller, contactService: service });
            const request = (args: unknown[], source = origin) => new Request(origin + '/api/crm/contacts', { method: 'POST', headers: { Origin: source, 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'createContact', args }) });
            const invalid = await api(request([{ account_id: randomUUID(), name: 'Invalid', organization_id: organization }]));
            expect(invalid.status).toBe(400);
            expect(await invalid.json()).toMatchObject({ ok: false, error: { code: 'CRM_VALIDATION' } });
            const wrongOrigin = await api(request([{ account_id: randomUUID(), name: 'Invalid' }], 'https://foreign.synthetic.invalid'));
            expect(wrongOrigin.status).toBe(403);
        } finally { vi.unstubAllEnvs(); }
    });
});
