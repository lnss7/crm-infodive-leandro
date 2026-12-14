import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProposalsApi } from '../../src/api/proposals';
import { createActorDatabase, type Actor, type ActorTransaction } from '../../src/db/actor';
import { createOpportunitiesService } from '../../src/services/OpportunitiesService';
import { createAccountsService } from '../../src/services/AccountService';
import { createProposalService } from '../../src/services/ProposalService';
import { proposalContent } from '../fixtures/proposal';
import { pgDsn, useFoundationDatabase } from './pg-harness';
import { sql } from 'drizzle-orm';

describe.skipIf(!pgDsn)('proposals: versions, numbering, ownership and the frozen signed version (Story 7.1)', () => {
    const database = useFoundationDatabase();
    let ops: Pool;
    let fixtures: Pool;
    let app: ReturnType<typeof createActorDatabase>;
    let service: ReturnType<typeof createProposalService>;
    let opportunities: ReturnType<typeof createOpportunitiesService>;
    let org: string;
    let admin: Actor;
    let seller: Actor;
    let otherSeller: Actor;
    let operations: Actor;
    const clock = new Date('2026-06-15T12:00:00Z');

    async function seedActor(role: Actor['role']) {
        const id = randomUUID(); const email = `${id}@example.invalid`;
        await ops.query(`INSERT INTO profiles (id, organization_id, name, email, role) VALUES ($1,$2,'Synthetic actor',$3,$4)`, [id, org, email, role]);
        return app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email });
    }
    async function dealWithItem(owner: Actor = seller, accountId?: string) {
        const deal = await opportunities.create(owner, { title: 'Synthetic project', company: 'Synthetic company', account_id: accountId });
        await opportunities.mutateItems(owner, deal.id, { action: 'add', revision: 1, item: {
            name: 'Synthetic server', quantity: 2, pricing_model: 'one_time', is_optional: false, category: 'hardware', parent_id: null,
            distributor_id: null, is_bid: false, is_usd: false, present_in_usd: false, cost_cents: 100_000,
            usd_cost_cents: null, exchange_rate: null, margin_bps: 2000, explicit_price_cents: null,
        } });
        return deal.id;
    }
    const createProposal = (dealId: string, actor: Actor = seller) =>
        service.save(actor, { mode: 'create', deal_id: dealId, content: proposalContent() });
    const audits = async (id: string) => (await fixtures.query(
        `SELECT action FROM audit_events WHERE entity_id=$1 AND entity='proposals' ORDER BY occurred_at, created_at`, [id])).rows.map(row => row.action);

    beforeAll(async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        ops = database.rolePool('crm_ops'); fixtures = database.rolePool();
        app = createActorDatabase({ env: { DATABASE_URL: database.roleDsn('crm_app') } });
        database.onCleanup(() => app.close());
        org = randomUUID();
        await ops.query(`INSERT INTO organizations(id,name,slug,cnpj,primary_color) VALUES ($1,'Synthetic brand',$2,'00.000.000/0001-00','#112233')`, [org, org]);
        admin = await seedActor('admin'); seller = await seedActor('vendedor');
        otherSeller = await seedActor('vendedor'); operations = await seedActor('operacoes');
        service = createProposalService({ runWithActor: app.withActor, now: () => clock });
        opportunities = createOpportunitiesService({ runWithActor: app.withActor, now: () => clock });
    });
    afterAll(() => vi.unstubAllEnvs());

    it('takes items, total and brand from the server, without cost or margin', async () => {
        const proposal = await createProposal(await dealWithItem());
        expect(proposal).toMatchObject({ status: 'draft', current_version: 1, revision: 1, total_cents: 250_000, currency: 'BRL' });
        expect(proposal.number).toMatch(/^PROP-2026-\d{4}$/);
        expect(proposal.document.brand).toMatchObject({ name: 'Synthetic brand', cnpj: '00.000.000/0001-00', primary_color: '#112233' });
        expect(proposal.document.items).toEqual([expect.objectContaining({ name: 'Synthetic server', quantity: 2, unit_price_cents: 125_000 })]);
        expect(JSON.stringify(proposal.document.items)).not.toMatch(/cost|margin/);
        expect(await audits(proposal.id)).toEqual(['proposal.created']);
    });

    it('prices a USD opportunity proposal in BRL from the saved item exchange rate', async () => {
        const deal = await opportunities.create(seller, { title: 'USD project', company: 'Synthetic company', currency: 'USD' });
        const snapshot = await opportunities.mutateItems(seller, deal.id, { action: 'add', revision: deal.revision, item: {
            name: 'Synthetic license', quantity: 2, pricing_model: 'one_time', is_optional: false, category: 'software',
            parent_id: null, distributor_id: null, is_bid: false, is_usd: true, present_in_usd: true,
            cost_cents: null, usd_cost_cents: 10_000, exchange_rate: '5.25', margin_bps: 2000, explicit_price_cents: null,
        } });
        expect(snapshot.value_cents).toBe(25_000);
        const editor = await service.editor(seller, { deal_id: deal.id });
        expect(editor.exchange_rate_notice).toMatch(/fornecedor.*no faturamento/);
        expect(editor.items[0]).toMatchObject({ present_in_usd: false, unit_price_cents: 65_625 });
        expect(Number(editor.items[0].exchange_rate)).toBe(5.25);
        const saved = await createProposal(deal.id);
        expect(saved).toMatchObject({ currency: 'BRL', total_cents: 131_250 });
        expect(saved.document).toMatchObject({ currency: 'BRL', exchange_rate_notice: editor.exchange_rate_notice, items: editor.items });
        expect((await service.get(seller, saved.id)).document).toEqual(saved.document);
    });

    it('gives each Proposal a unique number, also under concurrency', async () => {
        const dealId = await dealWithItem();
        const created = await Promise.all([createProposal(dealId), createProposal(dealId), createProposal(dealId)]);
        expect(new Set(created.map(proposal => proposal.number)).size).toBe(3);
    });

    it('saves a new version under the same number, keeps the old one and returns to draft', async () => {
        const first = await createProposal(await dealWithItem());
        const sent = await service.changeStatus(seller, first.id, { status: 'sent', revision: 1 });
        expect(sent).toMatchObject({ status: 'sent' });
        const second = await service.save(seller, { mode: 'new_version', proposal_id: first.id, revision: sent.revision, content: proposalContent('Second title') });
        expect(second).toMatchObject({ number: first.number, current_version: 2, status: 'draft', allow_signature: false, title: 'Second title' });
        expect(second.versions.map(version => version.version)).toEqual([1, 2]);
        expect((await service.get(seller, first.id, 1)).document.title).toBe('Synthetic proposal');
        await expect(service.save(seller, { mode: 'new_version', proposal_id: first.id, revision: sent.revision, content: proposalContent() }))
            .rejects.toMatchObject({ code: 'CRM_CONFLICT' });
    });

    it('limits the Seller to their own Opportunities and Operations to won ones', async () => {
        const dealId = await dealWithItem();
        expect(await service.list(seller, dealId)).toEqual([]);
        expect((await opportunities.list(seller)).deals.find(({ id }) => id === dealId)?.proposal_access).toBe('editor');
        expect((await opportunities.list(otherSeller)).deals.find(({ id }) => id === dealId)).toBeUndefined();
        const proposal = await createProposal(dealId);
        await expect(createProposal(dealId, otherSeller)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(service.get(otherSeller, proposal.id)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(service.list(operations, dealId)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(createProposal(dealId, operations)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        expect(await service.list(admin, dealId)).toHaveLength(1);
        await ops.query(`UPDATE deals SET stage='won',won_at=now() WHERE id=$1`, [dealId]);
        expect(await service.list(operations, dealId)).toHaveLength(1);
        expect((await opportunities.list(operations)).deals.find(({ id }) => id === dealId)?.proposal_access).toBe('read');
        await expect(service.get(operations, proposal.id)).resolves.toMatchObject({ id: proposal.id });
        await expect(service.editor(operations, { deal_id: dealId })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(service.changeStatus(operations, proposal.id, { status: 'sent', revision: 1 })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(createProposal(dealId)).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
    });

    it('transfers only the old seller’s open deals and proposal access, atomically and with audit', async () => {
        const accounts = createAccountsService({ runWithActor: app.withActor });
        const account = await accounts.create(seller, { name: 'Cliente sintético' });
        const openId = await dealWithItem(seller, account.id);
        const wonId = await dealWithItem(seller, account.id);
        const lostId = await dealWithItem(seller, account.id);
        const thirdPartyId = await dealWithItem(admin, account.id);
        const open = await createProposal(openId);
        const won = await createProposal(wonId);
        const lost = await createProposal(lostId);
        await ops.query("UPDATE deals SET stage='won', won_at=now() WHERE id=$1", [wonId]);
        await ops.query("UPDATE deals SET stage='lost', lost_at=now(), loss_reason='other' WHERE id=$1", [lostId]);
        const change = { id: account.id, revision: account.revision, seller_id: otherSeller.userId };

        await expect(app.withActor(seller, tx => tx.execute(sql`UPDATE public.deals SET owner_id = ${otherSeller.userId}
            WHERE id = ${openId}`))).rejects.toMatchObject({ cause: { code: '42501' } });
        const migrator = database.rolePool('crm_migrator');
        try {
            await migrator.query(`
                CREATE FUNCTION public.reject_transfer_audit() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN IF NEW.action = 'account.seller_transferred' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$;
                CREATE TRIGGER reject_transfer_audit BEFORE INSERT ON public.audit_events
                FOR EACH ROW EXECUTE FUNCTION public.reject_transfer_audit();
            `);
            await expect(accounts.transfer(seller, change)).rejects.toThrow();
            expect(await accounts.get(seller, { id: account.id })).toMatchObject({ responsible_seller_id: seller.userId });
            await expect(service.get(seller, open.id)).resolves.toMatchObject({ id: open.id });
        } finally {
            await migrator.query('DROP TRIGGER IF EXISTS reject_transfer_audit ON public.audit_events; DROP FUNCTION IF EXISTS public.reject_transfer_audit()');
            await migrator.end();
        }

        await expect(accounts.transfer(seller, change)).resolves.toMatchObject({
            responsible_seller_id: otherSeller.userId, revision: account.revision + 1,
        });
        await expect(service.get(seller, open.id)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        await expect(service.get(otherSeller, open.id)).resolves.toMatchObject({ id: open.id });
        for (const proposal of [won, lost]) {
            await expect(service.get(seller, proposal.id)).resolves.toMatchObject({ id: proposal.id });
            await expect(service.get(otherSeller, proposal.id)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        }
        const rows = await fixtures.query('SELECT id, owner_id FROM deals WHERE account_id=$1', [account.id]);
        expect(new Map(rows.rows.map(row => [row.id, row.owner_id]))).toEqual(new Map([
            [openId, otherSeller.userId], [wonId, seller.userId], [lostId, seller.userId], [thirdPartyId, admin.userId],
        ]));
        // The new responsible seller cannot reach another seller's Opportunity outside the transfer.
        const stillAId = await dealWithItem(seller, account.id);
        const grabbed = await app.withActor(otherSeller, async tx => (await tx.execute(sql`UPDATE public.deals
            SET owner_id = ${otherSeller.userId} WHERE id = ${stillAId}`)).rowCount);
        expect(grabbed).toBe(0);
        const event = await fixtures.query('SELECT actor_id, "after" FROM audit_events WHERE entity_id=$1 AND action=$2',
            [account.id, 'account.seller_transferred']);
        expect(event.rows).toEqual([{ actor_id: seller.userId, after: {
            responsible_seller_id: otherSeller.userId, open_opportunities_transferred: 1,
        } }]);
    });

    it('limits transfer_account_seller to the Admin or the responsible seller, within one organization', async () => {
        const accounts = createAccountsService({ runWithActor: app.withActor });
        const thirdSeller = await seedActor('vendedor');
        const account = await accounts.create(seller, { name: 'Conta do teste da função' });
        const ownOpenId = await dealWithItem(seller, account.id);
        const closedId = await dealWithItem(seller, account.id);
        const thirdOpenId = await dealWithItem(thirdSeller, account.id);
        await ops.query("UPDATE deals SET stage='won', won_at=now() WHERE id=$1", [closedId]);
        const call = (actor: Actor, accountId: string, to: string) => app.withActor(actor, async tx =>
            (await tx.execute(sql`SELECT public.transfer_account_seller(${accountId}::uuid, ${to}::uuid) AS moved`)).rows[0] as { moved: string[] });
        const state = async (accountId: string) => ({
            responsible: (await fixtures.query('SELECT responsible_seller_id FROM accounts WHERE id=$1', [accountId])).rows[0].responsible_seller_id,
            owners: Object.fromEntries((await fixtures.query('SELECT id, owner_id FROM deals WHERE account_id=$1', [accountId])).rows.map(row => [row.id, row.owner_id])),
        });
        const initial = { responsible: seller.userId, owners: { [ownOpenId]: seller.userId, [closedId]: seller.userId, [thirdOpenId]: thirdSeller.userId } };

        // Another seller, operations and a missing session are refused and nothing changes.
        for (const actor of [thirdSeller, operations]) {
            await expect(call(actor, account.id, thirdSeller.userId)).rejects.toMatchObject({ cause: { code: '42501' } });
        }
        await expect(database.rolePool('crm_app').query('SELECT public.transfer_account_seller($1, $2)', [account.id, otherSeller.userId]))
            .rejects.toMatchObject({ code: '42501' });
        expect(await state(account.id)).toEqual(initial);

        // An Account of another organization is out of reach, even for an Admin.
        const org2 = randomUUID();
        await ops.query(`INSERT INTO organizations(id,name,slug,cnpj,primary_color) VALUES ($1,'Other brand',$2,'00.000.000/0002-00','#445566')`, [org2, org2]);
        const email2 = `${randomUUID()}@example.invalid`; const seller2Id = randomUUID();
        await ops.query(`INSERT INTO profiles (id, organization_id, name, email, role) VALUES ($1,$2,'Synthetic actor',$3,'vendedor')`, [seller2Id, org2, email2]);
        const seller2 = await app.resolveActor({ authUserId: randomUUID(), msOid: randomUUID(), email: email2 });
        const foreign = await accounts.create(seller2, { name: 'Conta de outra organização' });
        const foreignDealId = (await opportunities.create(seller2, { title: 'Outra', company: 'Outra', account_id: foreign.id })).id;
        await expect(call(admin, foreign.id, seller.userId)).rejects.toMatchObject({ cause: { code: '42501' } });
        expect(await state(foreign.id)).toEqual({ responsible: seller2.userId, owners: { [foreignDealId]: seller2.userId } });

        // The responsible seller moves only their own open Opportunities; the Admin then moves the new owner's.
        const moved = await call(seller, account.id, otherSeller.userId);
        expect(moved.moved).toEqual([ownOpenId]);
        expect(await state(account.id)).toEqual({ responsible: otherSeller.userId,
            owners: { [ownOpenId]: otherSeller.userId, [closedId]: seller.userId, [thirdOpenId]: thirdSeller.userId } });
        await expect(call(seller, account.id, seller.userId)).rejects.toMatchObject({ cause: { code: '42501' } });
        await expect(call(admin, account.id, operations.userId)).rejects.toMatchObject({ cause: { code: '22023' } });
        expect((await call(admin, account.id, thirdSeller.userId)).moved).toEqual([ownOpenId]);
        expect(await state(account.id)).toEqual({ responsible: thirdSeller.userId,
            owners: { [ownOpenId]: thirdSeller.userId, [closedId]: seller.userId, [thirdOpenId]: thirdSeller.userId } });
    });

    it('records a manual acceptance with audit and freezes the Proposal, in the service and in the database', async () => {
        const proposal = await createProposal(await dealWithItem());
        await expect(service.changeStatus(otherSeller, proposal.id, { status: 'signed', revision: 1 })).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        const signed = await service.changeStatus(seller, proposal.id, { status: 'signed', revision: 1 });
        expect(signed).toMatchObject({ status: 'signed', signed_source: 'manual', signed_at: clock.toISOString() });
        expect(await audits(proposal.id)).toEqual(['proposal.created', 'proposal.accepted_manually']);
        await expect(service.save(seller, { mode: 'new_version', proposal_id: proposal.id, revision: 2, content: proposalContent() }))
            .rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        await expect(service.changeStatus(admin, proposal.id, { status: 'rejected', revision: 2 })).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        await expect(service.delete(admin, proposal.id, 2)).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        // Even bypassing the service, the application role cannot touch it.
        const asApp = (statement: ReturnType<typeof sql>) => app.withActor(admin, async (tx: ActorTransaction) => (await tx.execute(statement)).rowCount);
        expect(await asApp(sql`UPDATE proposals SET status = 'draft', signed_at = NULL, signed_source = NULL, accepted_by = NULL WHERE id = ${proposal.id}`)).toBe(0);
        expect(await asApp(sql`DELETE FROM proposals WHERE id = ${proposal.id}`)).toBe(0);
        await expect(asApp(sql`UPDATE proposal_versions SET title = 'changed' WHERE proposal_id = ${proposal.id}`)).rejects.toThrow();
        await expect(asApp(sql`DELETE FROM proposal_versions WHERE proposal_id = ${proposal.id}`)).rejects.toThrow();
        await expect(asApp(sql`INSERT INTO proposal_versions (proposal_id, version, title, deal_title, customer_name, content, items, distributors, brand, total, currency)
            VALUES (${proposal.id}, 2, 'x', 'x', 'x', '{}', '[]', '[]', '{}', 0, 'BRL')`)).rejects.toThrow();
    });

    it('lets only the Admin remove a never-sent draft, without reusing its number', async () => {
        const dealId = await dealWithItem();
        const draft = await createProposal(dealId);
        await expect(service.delete(seller, draft.id, 1)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(service.delete(admin, draft.id, 1)).resolves.toEqual({ id: draft.id });
        expect((await createProposal(dealId)).number).not.toBe(draft.number);
        const sent = await createProposal(dealId);
        await service.changeStatus(seller, sent.id, { status: 'sent', revision: 1 });
        await expect(service.delete(admin, sent.id, 2)).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
    });

    it('opens the editor with the latest content for a new Proposal and the chosen version when editing', async () => {
        const dealId = await dealWithItem();
        const proposal = await createProposal(dealId);
        await service.save(seller, { mode: 'new_version', proposal_id: proposal.id, revision: 1, content: proposalContent('Latest') });
        const fresh = await service.editor(seller, { deal_id: dealId });
        expect(fresh.proposal).toBeNull();
        expect(fresh.content?.editableTexts.proposalTitle).toBe('Latest');
        expect(fresh.items).toHaveLength(1);
        const restoring = await service.editor(seller, { deal_id: dealId, proposal_id: proposal.id, version: 1 });
        expect(restoring.proposal).toMatchObject({ id: proposal.id, revision: 2 });
        expect(restoring.content?.editableTexts.proposalTitle).toBe('Synthetic proposal');
    });

    it('answers the strict contract through the API', async () => {
        const dealId = await dealWithItem();
        const api = createProposalsApi({ requestActor: async () => seller, service });
        const call = async (op: string, args: unknown[]) => {
            const response = await api(new Request('http://localhost/api/crm/proposals', { method: 'POST',
                headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' }, body: JSON.stringify({ op, args }) }));
            return { status: response.status, body: await response.json() };
        };
        const input = { mode: 'create', deal_id: dealId, content: proposalContent() };
        expect(await call('saveProposal', [{ ...input, total_cents: 1 }])).toMatchObject({ status: 400, body: { error: { code: 'CRM_VALIDATION' } } });
        expect(await call('saveProposal', [input])).toMatchObject({ status: 200, body: { ok: true, data: { total_cents: 250_000 } } });
        expect(await call('listProposals', [dealId])).toMatchObject({ status: 200, body: { data: [{ status: 'draft' }] } });
    });
});
