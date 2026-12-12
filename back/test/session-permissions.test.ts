import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSessionApiHandler } from '../src/api/session';
import type { Actor } from '../src/db/actor';
import type { Profile as DbProfile } from '../src/db/schema/profiles';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makeActor(role: string): Actor {
    return Object.freeze({ userId: USER_ID, organizationId: ORG_ID, role }) as unknown as Actor;
}

function makeDbProfile(overrides: Partial<DbProfile> = {}): DbProfile {
    const now = new Date('2026-12-09T12:00:00Z');
    return {
        id: USER_ID,
        organization_id: ORG_ID,
        name: 'Usuário Sintético',
        email: 'usuario@example.invalid',
        role: 'vendedor',
        status: 'active',
        auth_user_id: 'auth-user-1',
        ms_oid: '22222222-2222-4222-8222-222222222222',
        phone: null,
        theme_preference: null,
        last_login_at: now,
        created_at: now,
        updated_at: now,
        ...overrides,
    };
}

describe('session permission list from current trusted profile', () => {
    const requestActor = vi.fn<() => Promise<Actor>>();
    const loadProfile = vi.fn<(actor: Actor) => Promise<DbProfile | undefined>>();
    const handleSessionApi = createSessionApiHandler({ requestActor, loadProfile });

    beforeEach(() => {
        vi.resetAllMocks();
        requestActor.mockResolvedValue(makeActor('vendedor'));
    });

    it.each([
        ['admin', 'commissions:pay', 'files:nonexistent'],
        ['vendedor', 'deals:edit', 'products:edit'],
        ['operacoes', 'orders:edit', 'deals:edit'],
    ] as const)('issues %s capabilities with no cache', async (role, allowed, denied) => {
        requestActor.mockResolvedValue(makeActor(role));
        loadProfile.mockResolvedValue(makeDbProfile({ role }));

        const response = await handleSessionApi();
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        const body = await response.json();
        expect(body.isLoggedIn).toBe(true);
        expect(body.userId).toBe(USER_ID);
        expect(body.profile.organization_id).toBe(ORG_ID);
        expect(body.permissions).toContain(allowed);
        expect(body.permissions).not.toContain(denied);
        expect(loadProfile).toHaveBeenCalledTimes(1);
    });

    it.each(['manager', 'support', 'sales', undefined])('rejects a missing or retired role %s', async (role) => {
        requestActor.mockResolvedValue(makeActor(role ?? ''));
        loadProfile.mockResolvedValue(makeDbProfile({ role: role as DbProfile['role'] }));
        const response = await handleSessionApi();
        expect(response.status).toBe(401);
        expect(await response.json()).not.toHaveProperty('permissions');
    });

    it('rejects archived profiles and revoked sessions on the next request', async () => {
        requestActor
            .mockResolvedValueOnce(makeActor('admin'))
            .mockResolvedValueOnce(makeActor('vendedor'))
            .mockRejectedValueOnce(new Error('Revoked synthetic session'));
        loadProfile
            .mockResolvedValueOnce(makeDbProfile({ role: 'admin' }))
            .mockResolvedValueOnce(makeDbProfile({ role: 'vendedor' }));

        expect((await (await handleSessionApi()).json()).permissions).toContain('audit:view');
        expect((await (await handleSessionApi()).json()).permissions).not.toContain('audit:view');
        expect((await handleSessionApi()).status).toBe(401);
        expect(loadProfile).toHaveBeenCalledTimes(2);
    });
});
