import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { CRM_ERRORS } from '@crm/back/contracts/api-rpc';
import { BETTER_AUTH_SESSION_COOKIE_NAMES } from '@crm/back/contracts/auth';
import { isPublicRoute } from '@crm/back/contracts/public-routes';

const HMAC_ALGORITHM = { name: 'HMAC', hash: 'SHA-256' } as const;

function getBetterAuthSecret(): string {
    const secret = process.env.BETTER_AUTH_SECRET?.trim();
    if (!secret || secret.length < 32) {
        throw new Error('BETTER_AUTH_SECRET is not configured or shorter than 32 characters.');
    }
    return secret;
}

function decodeCookieValue(raw: string): string {
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
}

/**
 * Verifies the Better Auth / better-call signed session cookie (`<token>.<base64_hmac>`)
 * using Edge-compatible Web Crypto. Authoritative DB expiration (8h idle / 7d max)
 * and active profile status/role checks run on every request in Node via `requireRequestActor`.
 */
async function hasValidSignedSessionCookie(
    request: NextRequest,
    secret: string,
): Promise<boolean> {
    let rawCookie: string | undefined;
    for (const name of BETTER_AUTH_SESSION_COOKIE_NAMES) {
        const candidate = request.cookies.get(name)?.value;
        if (candidate) {
            rawCookie = candidate;
            break;
        }
    }
    if (!rawCookie) {
        return false;
    }

    const decoded = decodeCookieValue(rawCookie);
    const dotIndex = decoded.lastIndexOf('.');
    if (dotIndex < 1) {
        return false;
    }

    const token = decoded.slice(0, dotIndex);
    const signatureBase64 = decoded.slice(dotIndex + 1);
    if (signatureBase64.length !== 44 || !signatureBase64.endsWith('=')) {
        return false;
    }

    try {
        const bin = atob(signatureBase64);
        const signatureBytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) {
            signatureBytes[i] = bin.charCodeAt(i);
        }

        const encoder = new TextEncoder();
        const key = await crypto.subtle.importKey(
            'raw',
            encoder.encode(secret),
            HMAC_ALGORITHM,
            false,
            ['verify'],
        );
        return await crypto.subtle.verify(
            HMAC_ALGORITHM,
            key,
            signatureBytes,
            encoder.encode(token),
        );
    } catch {
        return false;
    }
}

export async function middleware(request: NextRequest) {
    const { pathname } = request.nextUrl;

    if (isPublicRoute(pathname)) {
        return NextResponse.next();
    }

    const secret = getBetterAuthSecret();
    const hasSession = await hasValidSignedSessionCookie(request, secret);

    if (!hasSession) {
        if (pathname.startsWith('/api/')) {
            return NextResponse.json(
                {
                    ok: false,
                    error: {
                        code: 'CRM_UNAUTHENTICATED',
                        message: CRM_ERRORS.CRM_UNAUTHENTICATED.message,
                    },
                },
                {
                    status: 401,
                    headers: { 'Cache-Control': 'private, no-store' },
                },
            );
        }
        const url = request.nextUrl.clone();
        url.pathname = '/login';
        return NextResponse.redirect(url);
    }

    // Strip any legacy or client-spoofed identity/token headers (FR-2).
    const requestHeaders = new Headers(request.headers);
    requestHeaders.delete('x-user-id');

    return NextResponse.next({
        request: {
            headers: requestHeaders,
        },
    });
}

export const config = {
    matcher: [
        '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
    ],
};
