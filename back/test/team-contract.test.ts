import { describe, expect, it, vi } from 'vitest';
import type { Actor, ActorTransaction } from '../src/db/actor';
import { createTeamApi, handleTeamApi } from '../src/api/team';
import { handleSettingsApi } from '../src/api/settings';
import { archiveTeamMemberInputSchema, teamMemberFieldsSchema, updateTeamMemberInputSchema } from '../src/contracts/team';
import { canReceivePortfolio } from '../src/domain/team-access';
import { createTeamService } from '../src/services/TeamService';
import { createPortfolioTransfer, REGISTERED_PORTFOLIO_DOMAINS } from '../src/services/portfolio-transfer';

const ID = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const fields = { name: 'Pessoa sintética', email: 'person@example.invalid', role: 'vendedor' } as const;
const request = (op: string, args: unknown[]) => new Request('http://localhost/api/crm/team', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' }, body: JSON.stringify({ op, args }),
});

describe('team contracts and permission boundaries', () => {
    it.each(['manager', 'support', 'sales', 'unknown'])('rejects noncanonical role %s', (role) => {
        expect(teamMemberFieldsSchema.safeParse({ ...fields, role }).success).toBe(false);
    });
    it.each(['organization_id', 'organizationId', 'userId', 'status', 'ms_oid', 'auth_user_id', 'roles', 'before', 'after'])('rejects caller-owned field %s across all write contracts', (field) => {
        expect(teamMemberFieldsSchema.safeParse({ ...fields, [field]: null }).success).toBe(false);
        expect(updateTeamMemberInputSchema.safeParse({ id: ID, ...fields, [field]: null }).success).toBe(false);
        expect(archiveTeamMemberInputSchema.safeParse({ id: ID, heirId: ORG, [field]: null }).success).toBe(false);
    });
    it('requires a single role, name, valid email and heir', () => {
        expect(teamMemberFieldsSchema.parse({ ...fields, email: '  PERSON@EXAMPLE.INVALID  ' }).email).toBe('person@example.invalid');
        expect(teamMemberFieldsSchema.safeParse({ ...fields, name: ' ' }).success).toBe(false);
        expect(teamMemberFieldsSchema.safeParse({ ...fields, email: 'invalid' }).success).toBe(false);
        expect(archiveTeamMemberInputSchema.safeParse({ id: ID }).success).toBe(false);
        expect(archiveTeamMemberInputSchema.safeParse({ id: ID, heirId: 'none' }).success).toBe(false);
        expect(canReceivePortfolio('operacoes')).toBe(false);
        expect(canReceivePortfolio('admin')).toBe(true);
        expect(canReceivePortfolio('vendedor')).toBe(true);
    });

    it('fails closed on default request actor, invalid payload, and foreign origin', async () => {
        vi.stubEnv('SITE_URL', 'http://localhost');
        try {
            const unauthenticated = await handleTeamApi(request('listMembers', []));
            expect(unauthenticated.status).toBe(401);
            expect(await unauthenticated.json()).toMatchObject({ ok: false, error: { code: 'CRM_UNAUTHENTICATED' } });

            const runWithActor = vi.fn();
            const api = createTeamApi({
                requestActor: async () => ({ userId: ID, organizationId: ORG, role: 'admin' } as Actor),
                service: createTeamService({ runWithActor }),
            });
            const extraField = await api(request('createMember', [{ ...fields, organization_id: ORG }]));
            expect(extraField.status).toBe(400);
            expect(await extraField.json()).toMatchObject({ ok: false, error: { code: 'CRM_VALIDATION' } });

            const foreignOrigin = await api(new Request('http://localhost/api/crm/team', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.invalid' },
                body: JSON.stringify({ op: 'createMember', args: [fields] }),
            }));
            expect(foreignOrigin.status).toBe(403);
            expect(await foreignOrigin.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN_ORIGIN' } });
            expect(runWithActor).not.toHaveBeenCalled();
        } finally { vi.unstubAllEnvs(); }
    });

    it.each(['vendedor', 'operacoes'] as const)('denies %s for each operation before opening any transaction', async (role) => {
        const runWithActor = vi.fn();
        const actor = { userId: ID, organizationId: ORG, role } as Actor;
        const api = createTeamApi({ requestActor: async () => actor, service: createTeamService({ runWithActor }) });
        vi.stubEnv('SITE_URL', 'http://localhost');
        try {
            for (const [op, args] of [['listMembers', []], ['createMember', [fields]],
                ['updateMember', [{ id: ID, ...fields }]], ['archiveMember', [{ id: ID, heirId: ORG }]]] as const) {
                const response = await api(request(op, [...args]));
                expect(response.status).toBe(403);
                expect(await response.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN' } });
            }
            expect(runWithActor).not.toHaveBeenCalled();
        } finally { vi.unstubAllEnvs(); }
    });

    it.each(['getUsers', 'getUserProfiles', 'updateUserRole', 'archiveUserAction', 'updateUserProfile', 'updateUserAction'])('retires the legacy team RPC %s', async (op) => {
        const response = await handleSettingsApi(request(op, []));
        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({ ok: false, error: { code: 'CRM_NOT_FOUND' } });
    });
});

describe('portfolio transfer registry', () => {
    const tx = {} as ActorTransaction;
    const owners = { fromProfileId: ID, toProfileId: ORG };
    it('registers leads, accounts and opportunities by default and supports an empty explicit list', async () => {
        expect(REGISTERED_PORTFOLIO_DOMAINS).toEqual(['leads', 'accounts', 'opportunities']);
        expect(await createPortfolioTransfer([])(tx, owners)).toEqual([]);
    });
    it('calls each registered repository in order with the same transaction and owners', async () => {
        const steps: string[] = [];
        const leads = vi.fn(async () => { steps.push('leads'); return 2; });
        const opportunities = vi.fn(async () => { steps.push('opportunities'); return 1; });
        const transfer = createPortfolioTransfer([{ domain: 'leads', transferOpenRecords: leads }, { domain: 'opportunities', transferOpenRecords: opportunities }]);
        expect(await transfer(tx, owners)).toEqual([{ domain: 'leads', count: 2 }, { domain: 'opportunities', count: 1 }]);
        expect(steps).toEqual(['leads', 'opportunities']);
        expect(leads).toHaveBeenCalledWith(tx, owners); expect(opportunities).toHaveBeenCalledWith(tx, owners);
    });
    it('rejects duplicate registrations and unconfirmed transfer counts', async () => {
        const step = { domain: 'leads' as const, transferOpenRecords: vi.fn(async () => -1) };
        expect(() => createPortfolioTransfer([step, step])).toThrow('mais de uma vez');
        await expect(createPortfolioTransfer([step])(tx, owners)).rejects.toMatchObject({ code: 'CRM_INTERNAL' });
    });
});
