import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({
    requireSessionContext: vi.fn(),
}));

vi.mock('../../src/lib/auth-server', () => ({
    requireSessionContext: mocked.requireSessionContext,
}));

import { getSessionSecret } from '../../src/lib/session-secret';
import { createDomainRpcHandler } from '../../src/api/rpc-handler';
import { CrmApiError } from '../../src/contracts/api-rpc';

const VALID_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef';
const ENTITY = '22222222-2222-4222-8222-222222222222';

describe('mail cursor secret validation', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.unstubAllEnvs();
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('fails closed when SESSION_SECRET is missing or shorter than 32 chars', () => {
        vi.stubEnv('SESSION_SECRET', '');
        expect(() => getSessionSecret()).toThrow(/SESSION_SECRET/);
        vi.stubEnv('SESSION_SECRET', 'short-secret-under-32');
        expect(() => getSessionSecret()).toThrow(/SESSION_SECRET/);
        vi.stubEnv('SESSION_SECRET', VALID_SECRET);
        expect(getSessionSecret()).toBe(VALID_SECRET);
    });
});


describe('createDomainRpcHandler dispatch and status classification', () => {
    beforeEach(() => vi.stubEnv('SITE_URL', 'https://crm.example.invalid'));
    afterEach(() => vi.unstubAllEnvs());
    const handler = createDomainRpcHandler('theme', {
        echo: async (a: string, b: number) => ({ a, b }),
        upload: async (id: string, formData: FormData) => ({
            id,
            field: formData.get('note'),
        }),
        failUnauth: async () => {
            throw new CrmApiError('CRM_UNAUTHENTICATED', 'Unauthorized: missing session');
        },
        failForbidden: async () => {
            throw new CrmApiError('CRM_FORBIDDEN', 'Forbidden: admin required');
        },
        failCustomStatus: async () => {
            const err = Object.assign(new Error('Conflict'), { status: 409 });
            throw err;
        },
    });

    it('rejects non-POST methods with 405, invalid JSON with 400, and unknown ops with 404', async () => {
        const res405 = await handler(new Request('https://crm.example.invalid/api/crm/test', { method: 'GET' }));
        expect(res405.status).toBe(405);

        const res400 = await handler(
            new Request('https://crm.example.invalid/api/crm/test', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{invalid-json',
            }),
        );
        expect(res400.status).toBe(400);

        const res404 = await handler(
            new Request('https://crm.example.invalid/api/crm/test', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ op: 'toString', args: [] }),
            }),
        );
        expect(res404.status).toBe(404);
    });

    it('dispatches JSON and multipart/form-data calls and classifies error status codes', async () => {
        const okRes = await handler(
            new Request('https://crm.example.invalid/api/crm/test', {
                method: 'POST',
                body: JSON.stringify({ op: 'echo', args: ['hello', 42] }),
                headers: { 'Content-Type': 'application/json', Origin: 'https://crm.example.invalid' },
            }),
        );
        expect(okRes.status).toBe(200);
        expect(await okRes.json()).toEqual({ ok: true, data: { a: 'hello', b: 42 } });

        const form = new FormData();
        form.set('__op', 'upload');
        form.set('__args', JSON.stringify([ENTITY]));
        form.set('note', 'attached');
        const formRes = await handler(
            new Request('https://crm.example.invalid/api/crm/test', { method: 'POST', body: form, headers: { Origin: 'https://crm.example.invalid' } }),
        );
        expect(formRes.status).toBe(200);
        expect(await formRes.json()).toEqual({ ok: true, data: { id: ENTITY, field: 'attached' } });

        const unauthRes = await handler(
            new Request('https://crm.example.invalid/api/crm/test', {
                method: 'POST',
                body: JSON.stringify({ op: 'failUnauth', args: [] }),
                headers: { 'Content-Type': 'application/json', Origin: 'https://crm.example.invalid' },
            }),
        );
        expect(unauthRes.status).toBe(401);

        const forbiddenRes = await handler(
            new Request('https://crm.example.invalid/api/crm/test', {
                method: 'POST',
                body: JSON.stringify({ op: 'failForbidden', args: [] }),
                headers: { 'Content-Type': 'application/json', Origin: 'https://crm.example.invalid' },
            }),
        );
        expect(forbiddenRes.status).toBe(403);

        const conflictRes = await handler(
            new Request('https://crm.example.invalid/api/crm/test', {
                method: 'POST',
                body: JSON.stringify({ op: 'failCustomStatus', args: [] }),
                headers: { 'Content-Type': 'application/json', Origin: 'https://crm.example.invalid' },
            }),
        );
        expect(conflictRes.status).toBe(409);
    });
});
