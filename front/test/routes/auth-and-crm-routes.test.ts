import { permissionsForRole } from '../../../back/src/domain/permission-matrix';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmApiError, CRM_ERRORS } from '@crm/back/contracts/api-rpc';

interface MockCookieEntry {
    name: string;
    value: string;
}

const mocks = vi.hoisted(() => ({
    cookieGet: vi.fn<(name: string) => MockCookieEntry | undefined>(),
    cookieSet: vi.fn<(name: string, value: string, options?: Record<string, unknown>) => void>(),
    cookieDelete: vi.fn<(name: string) => void>(),
    cookieGetAll: vi.fn<() => MockCookieEntry[]>(),
    headerGet: vi.fn<(name: string) => string | null>(),
    requireSessionContext: vi.fn<() => Promise<{ userId: string; organizationId: string }>>(),
    requirePermission: vi.fn<(permission: string) => Promise<{ userId: string; organizationId: string }>>(),
    handleAuthApi: vi.fn<(request: Request) => Promise<Response>>(),
    handleLogoutApi: vi.fn<(request: Request) => Promise<Response>>(),
    handleSessionApi: vi.fn<() => Promise<Response>>(),
    logOperationalError: vi.fn<(operation: string, error?: unknown) => void>(),
    themeUpdateUser: vi.fn<(theme: 'light' | 'dark') => Promise<{ success: boolean }>>(),
    themeUpdateOrg: vi.fn<(theme: 'light' | 'dark') => Promise<{ success: boolean }>>(),
    themeGetUser: vi.fn<() => Promise<'light' | 'dark'>>(),
    themeGetOrg: vi.fn<() => Promise<Record<string, unknown>>>(),
    opportunityList: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    opportunityUpdate: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    requireRequestActor: vi.fn<() => Promise<unknown>>(),
}));

vi.mock('next/headers', () => ({
    cookies: vi.fn(async () => ({
        get: mocks.cookieGet,
        set: mocks.cookieSet,
        delete: mocks.cookieDelete,
        getAll: mocks.cookieGetAll,
    })),
    headers: vi.fn(async () => ({
        get: mocks.headerGet,
    })),
}));

vi.mock('@crm/back/lib/auth-server', () => ({
    requireSessionContext: mocks.requireSessionContext,
}));

vi.mock('@crm/back/lib/server-authorization', () => ({
    requirePermission: mocks.requirePermission,
}));

vi.mock('@crm/back/api/auth', () => ({
    handleAuthApi: mocks.handleAuthApi,
    handleLogoutApi: mocks.handleLogoutApi,
}));

vi.mock('@crm/back/api/session', () => ({
    handleSessionApi: mocks.handleSessionApi,
}));

vi.mock('@crm/back/lib/operational-telemetry', () => ({
    logOperationalError: mocks.logOperationalError,
}));

vi.mock('@crm/back/services/ThemeService', () => ({
    updateUserTheme: mocks.themeUpdateUser,
    updateOrgTheme: mocks.themeUpdateOrg,
    getUserTheme: mocks.themeGetUser,
    getOrganizationTheme: mocks.themeGetOrg,
}));

vi.mock('@crm/back/services/OpportunitiesService', () => ({
    createOpportunitiesService: () => ({ list: mocks.opportunityList, update: mocks.opportunityUpdate }),
}));

vi.mock('@crm/back/lib/request-actor', () => ({
    requireRequestActor: mocks.requireRequestActor,
}));

import { GET as authCatchAllGet, POST as authCatchAllPost } from '@/app/api/auth/[...all]/route';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { GET as meGet } from '@/app/api/auth/me/route';
import { POST as themePost } from '@/app/api/crm/theme/route';
import { POST as pipelinePost } from '@/app/api/crm/pipeline/route';

const TEST_USER_ID = '11111111-1111-4111-8111-111111111111';
const TEST_ORG_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TEST_CTX = { userId: TEST_USER_ID, organizationId: TEST_ORG_ID };

function jsonRequest(url: string, body: unknown, method = 'POST'): Request {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (new URL(url).pathname.startsWith('/api/crm/')) headers.set('Origin', process.env.SITE_URL ?? '');
    return new Request(url, {
        method,
        headers,
        body: method === 'GET' ? undefined : JSON.stringify(body),
    });
}

describe('auth API routes', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.cookieGetAll.mockReturnValue([]);
        mocks.headerGet.mockReturnValue(null);
        mocks.requireSessionContext.mockResolvedValue(TEST_CTX);
        mocks.requirePermission.mockResolvedValue(TEST_CTX);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    describe('/api/auth/[...all] thin adapter', () => {
        it('delegates POST /api/auth/sign-in/social to back handleAuthApi', async () => {
            mocks.handleAuthApi.mockResolvedValue(
                Response.json({ url: 'https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize' }, { status: 200 }),
            );

            const request = jsonRequest('http://localhost/api/auth/sign-in/social', {
                provider: 'microsoft',
                callbackURL: '/dashboard',
            });
            const response = await authCatchAllPost(request);

            expect(response.status).toBe(200);
            expect(mocks.handleAuthApi).toHaveBeenCalledWith(request);
            expect(await response.json()).toEqual({
                url: 'https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize',
            });
        });

        it('delegates GET /api/auth/callback/microsoft to back handleAuthApi', async () => {
            mocks.handleAuthApi.mockResolvedValue(
                new Response(null, { status: 302, headers: { Location: 'http://localhost/dashboard' } }),
            );

            const request = new Request('http://localhost/api/auth/callback/microsoft?code=abc&state=xyz', {
                method: 'GET',
            });
            const response = await authCatchAllGet(request);

            expect(response.status).toBe(302);
            expect(response.headers.get('Location')).toBe('http://localhost/dashboard');
            expect(mocks.handleAuthApi).toHaveBeenCalledWith(request);
        });
    });

    describe('POST /api/auth/logout thin adapter', () => {
        it('delegates POST /api/auth/logout to back handleLogoutApi', async () => {
            const redirectTo =
                'https://login.microsoftonline.com/11111111-2222-4333-8444-555555555555/oauth2/v2.0/logout?post_logout_redirect_uri=http%3A%2F%2Flocalhost%2Flogin';
            mocks.handleLogoutApi.mockResolvedValue(
                Response.json({ ok: true, success: true, redirectTo }, { status: 200 }),
            );

            const request = new Request('http://localhost/api/auth/logout', {
                method: 'POST',
                headers: { Origin: 'http://localhost' },
            });
            const response = await logoutPost(request);

            expect(response.status).toBe(200);
            expect(mocks.handleLogoutApi).toHaveBeenCalledWith(request);
            expect(await response.json()).toEqual({ ok: true, success: true, redirectTo });
        });
    });

    describe('GET /api/auth/me thin adapter', () => {
        it('delegates GET /api/auth/me to back handleSessionApi and preserves permissions', async () => {
            const profile = {
                id: TEST_USER_ID,
                full_name: 'Ana Comercial',
                role: 'vendedor',
                organization_id: TEST_ORG_ID,
            };
            const payload = {
                isLoggedIn: true,
                userId: TEST_USER_ID,
                profile,
                permissions: permissionsForRole('vendedor'),
            };
            mocks.handleSessionApi.mockResolvedValue(Response.json(payload, { status: 200 }));

            const request = new Request('http://localhost/api/auth/me', { method: 'GET' });
            const response = await meGet(request);

            expect(response.status).toBe(200);
            expect(mocks.handleSessionApi).toHaveBeenCalledTimes(1);
            expect(await response.json()).toEqual(payload);
        });

        it('propagates 401 when back handleSessionApi rejects an unauthenticated or archived session', async () => {
            mocks.handleSessionApi.mockResolvedValue(
                Response.json({ error: 'Unauthorized' }, { status: 401 }),
            );

            const response = await meGet(new Request('http://localhost/api/auth/me', { method: 'GET' }));

            expect(response.status).toBe(401);
            expect(await response.json()).toEqual({ error: 'Unauthorized' });
        });
    });
});

describe('CRM domain RPC routes', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.stubEnv('SITE_URL', 'http://localhost');
        mocks.cookieGetAll.mockReturnValue([]);
        mocks.headerGet.mockReturnValue(null);
        mocks.requireSessionContext.mockResolvedValue(TEST_CTX);
        mocks.requirePermission.mockResolvedValue(TEST_CTX);
    });
    afterEach(() => vi.unstubAllEnvs());

    describe('/api/crm/theme', () => {
        it('executes valid RPC op and returns no-store response', async () => {
            mocks.themeUpdateUser.mockResolvedValue({ success: true });

            const response = await themePost(
                jsonRequest('http://localhost/api/crm/theme', {
                    op: 'updateUserTheme',
                    args: ['dark'],
                }),
            );

            expect(response.status).toBe(200);
            expect(response.headers.get('Cache-Control')).toBe('private, no-store');
            expect(mocks.themeUpdateUser).toHaveBeenCalledWith('dark');
            expect(await response.json()).toEqual({ ok: true, data: { success: true } });
        });

        it('returns 404 for unknown RPC operation', async () => {
            const response = await themePost(
                jsonRequest('http://localhost/api/crm/theme', { op: 'dropDatabase', args: [] }),
            );

            expect(response.status).toBe(404);
            expect(await response.json()).toEqual({ ok: false, error: { code: 'CRM_NOT_FOUND', message: CRM_ERRORS.CRM_NOT_FOUND.message } });
        });

        it('returns 405 on non-POST HTTP method', async () => {
            const response = await themePost(new Request('http://localhost/api/crm/theme', { method: 'GET' }));

            expect(response.status).toBe(405);
            expect(await response.json()).toEqual({ ok: false, error: { code: 'CRM_METHOD_NOT_ALLOWED', message: CRM_ERRORS.CRM_METHOD_NOT_ALLOWED.message } });
        });

        it('maps Unauthorized errors to HTTP 401', async () => {
            mocks.themeUpdateOrg.mockRejectedValue(new CrmApiError('CRM_UNAUTHENTICATED', 'Unauthorized: No active session'));

            const response = await themePost(
                jsonRequest('http://localhost/api/crm/theme', { op: 'updateOrgTheme', args: ['light'] }),
            );

            expect(response.status).toBe(401);
            expect(await response.json()).toEqual({
                ok: false,
                error: { code: 'CRM_UNAUTHENTICATED', message: 'Unauthorized: No active session' },
            });
        });
    });

    describe('/api/crm/pipeline', () => {
        const actor = { userId: TEST_USER_ID, organizationId: TEST_ORG_ID, role: 'vendedor' };
        const dealId = '22222222-2222-4222-8222-222222222222';
        beforeEach(() => { mocks.requireRequestActor.mockResolvedValue(actor); });

        it('lists opportunities for the session actor', async () => {
            const snapshot = { deals: [], total_count: 0 };
            mocks.opportunityList.mockResolvedValue(snapshot);

            const response = await pipelinePost(
                jsonRequest('http://localhost/api/crm/pipeline', { op: 'getOpportunities', args: [{}] }),
            );

            expect(response.status).toBe(200);
            expect(mocks.opportunityList).toHaveBeenCalledWith(actor, { quarters: [], search: '' });
            expect(await response.json()).toEqual({ ok: true, data: snapshot });
        });

        it('forwards a validated stage change and refuses a closing stage', async () => {
            mocks.opportunityUpdate.mockResolvedValue({ id: dealId });

            const moved = await pipelinePost(
                jsonRequest('http://localhost/api/crm/pipeline', { op: 'updateOpportunity', args: [dealId, { stage: 'negotiation', revision: 1 }] }),
            );
            const closed = await pipelinePost(
                jsonRequest('http://localhost/api/crm/pipeline', { op: 'updateOpportunity', args: [dealId, { stage: 'won', revision: 1 }] }),
            );

            expect(moved.status).toBe(200);
            expect(closed.status).toBe(400);
            expect(mocks.opportunityUpdate).toHaveBeenCalledExactlyOnceWith(actor, dealId, { stage: 'negotiation', revision: 1 });
        });

        it('returns 404 on unknown or retired op, 405 on GET, 401 when unauthenticated, and 403 when lacking permission', async () => {
            for (const op of ['doesNotExist', 'getPipelineData', 'updateDealStage']) {
                const response = await pipelinePost(jsonRequest('http://localhost/api/crm/pipeline', { op }));
                expect(response.status).toBe(404);
            }

            const methodRes = await pipelinePost(
                new Request('http://localhost/api/crm/pipeline', { method: 'GET' }),
            );
            expect(methodRes.status).toBe(405);

            mocks.requireRequestActor.mockRejectedValueOnce(new CrmApiError('CRM_UNAUTHENTICATED', 'Unauthorized: No active session'));
            const unauthRes = await pipelinePost(
                jsonRequest('http://localhost/api/crm/pipeline', { op: 'getOpportunities', args: [{}] }),
            );
            expect(unauthRes.status).toBe(401);

            mocks.opportunityUpdate.mockRejectedValueOnce(new CrmApiError('CRM_FORBIDDEN'));
            const forbiddenRes = await pipelinePost(
                jsonRequest('http://localhost/api/crm/pipeline', { op: 'updateOpportunity', args: [dealId, { title: 'Novo', revision: 1 }] }),
            );
            expect(forbiddenRes.status).toBe(403);
        });
    });
});
