import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { CRM_ERRORS } from '@crm/back/contracts/api-rpc';
import { middleware } from '@/middleware';

const TEST_BETTER_AUTH_SECRET = 'synthetic-better-auth-secret-with-at-least-32-chars';

async function signBetterAuthToken(token: string, secret: string): Promise<string> {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
        'raw',
        encoder.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
    );
    const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(token));
    const base64 = btoa(String.fromCharCode(...new Uint8Array(sig)));
    return encodeURIComponent(`${token}.${base64}`);
}

function buildRequest(pathname: string, init?: { headers?: Record<string, string>; cookie?: string }) {
    const headers = new Headers(init?.headers);
    if (init?.cookie) {
        headers.set('cookie', init.cookie);
    }
    return new NextRequest(`http://localhost:3000${pathname}`, { headers });
}

describe('front middleware Better Auth session cookie protection (Story 4.2)', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.stubEnv('BETTER_AUTH_SECRET', TEST_BETTER_AUTH_SECRET);
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it.each([
        '/login',
        '/api/auth/sign-in/social',
        '/api/auth/callback/microsoft',
        '/api/auth/error',
        '/api/auth/logout',
    ])('allows public route %s through without a session cookie', async (pathname) => {
        const response = await middleware(buildRequest(pathname));

        expect(response.status).toBe(200);
        expect(response.headers.get('location')).toBeNull();
        expect(response.headers.get('x-middleware-request-x-user-id')).toBeNull();
    });

    it.each([
        '/proposals/public/abcdef1234567890abcdef1234567890',
        '/portal/abcdef1234567890abcdef1234567890',
    ])('no longer opens the retired Proposal link path %s (13.1)', async (pathname) => {
        const response = await middleware(buildRequest(pathname));

        expect(response.status).toBe(307);
        expect(response.headers.get('location')).toBe('http://localhost:3000/login');
    });

    it.each([
        '/api/auth/me',
        '/api/crm/pipeline',
        '/api/crm/audit',
        '/api/customers/import',
        '/api/proposals/public/short',
        '/api/proposals/public/abcdef1234567890',
    ])('returns 401 CRM_UNAUTHENTICATED for unauthenticated API request %s', async (pathname) => {
        const response = await middleware(buildRequest(pathname));

        expect(response.status).toBe(401);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(await response.json()).toEqual({
            ok: false,
            error: {
                code: 'CRM_UNAUTHENTICATED',
                message: CRM_ERRORS.CRM_UNAUTHENTICATED.message,
            },
        });
    });

    it.each(['/dashboard', '/pipeline', '/settings', '/audit', '/'])(
        'redirects unauthenticated dashboard page request %s with 307 to /login',
        async (pathname) => {
            const response = await middleware(buildRequest(pathname));

            expect(response.status).toBe(307);
            expect(response.headers.get('location')).toBe('http://localhost:3000/login');
        },
    );

    it.each([
        { label: 'legacy encrypted session cookie', cookie: 'crm_iron_session=Fe26.2**legacy-encrypted-cookie' },
        { label: 'legacy crm_access_token cookie', cookie: 'crm_access_token=legacy-jwt' },
        { label: 'unsigned better-auth cookie', cookie: 'better-auth.session_token=unsigned-token' },
        { label: 'forged signature', cookie: 'better-auth.session_token=token.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' },
    ])('rejects $label on protected routes (never accepts old session cookies)', async ({ cookie }) => {
        const apiRes = await middleware(buildRequest('/api/crm/pipeline', { cookie }));
        expect(apiRes.status).toBe(401);

        const pageRes = await middleware(buildRequest('/dashboard', { cookie }));
        expect(pageRes.status).toBe(307);
        expect(pageRes.headers.get('location')).toBe('http://localhost:3000/login');
    });

    it('rejects a Better Auth cookie signed with a different secret', async () => {
        const wrongCookie = await signBetterAuthToken('session-token-123', 'another-secret-with-at-least-32-characters');
        const res = await middleware(
            buildRequest('/api/crm/pipeline', { cookie: `better-auth.session_token=${wrongCookie}` }),
        );
        expect(res.status).toBe(401);
    });

    it.each(['better-auth.session_token', '__Secure-better-auth.session_token'])(
        'allows valid signed %s cookie and strips spoofed X-User-Id headers',
        async (cookieName) => {
            const signed = await signBetterAuthToken('valid-session-token-123', TEST_BETTER_AUTH_SECRET);
            const response = await middleware(
                buildRequest('/api/crm/pipeline', {
                    cookie: `${cookieName}=${signed}; crm_access_token=legacy-ignored`,
                    headers: {
                        'x-user-id': 'spoofed-user-id',
                    },
                }),
            );

            expect(response.status).toBe(200);
            expect(response.headers.get('x-middleware-request-x-user-id')).toBeNull();
            },
    );

    it('fails closed when BETTER_AUTH_SECRET is missing or shorter than 32 characters', async () => {
        vi.stubEnv('BETTER_AUTH_SECRET', 'too-short-secret');

        await expect(middleware(buildRequest('/dashboard'))).rejects.toThrow(
            'BETTER_AUTH_SECRET is not configured or shorter than 32 characters.',
        );
    });
});
