import { isIP } from 'node:net';
import { CrmApiError } from '../contracts/api-rpc';
import type { RateLimitScope } from '../contracts/request-protection';
import { consumeRateLimit } from '../db/actor';
import { parseRequestProtectionEnv } from '../lib/env';
import { hashRequestIdentifier } from '../lib/request-hash';

/** Vercel overwrites its own forwarding header. Generic forwarding headers
 * are never fallback authority. Only configure vercel behind that ingress.
 * https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for */
export function readTrustedClientIp(request: Request, trustedProxy: 'none' | 'vercel'): string | null {
    if (trustedProxy !== 'vercel') return null;
    const raw = request.headers.get('x-vercel-forwarded-for')?.trim();
    if (!raw || raw.includes('%') || !isIP(raw)) return null;
    // URL normalizes equivalent IPv6 spellings and IPv4-mapped IPv6 values.
    const normalized = isIP(raw) === 6 ? new URL(`http://[${raw}]`).hostname.slice(1, -1) : raw;
    const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(normalized);
    if (!mapped) return normalized;
    const bytes = [parseInt(mapped[1], 16), parseInt(mapped[2], 16)];
    return [bytes[0] >> 8, bytes[0] & 255, bytes[1] >> 8, bytes[1] & 255].join('.');
}

type Counter = typeof consumeRateLimit;

/** Counts login attempts per client and rejects once the limit is reached. */
export async function enforceLoginRateLimit(request: Request, counter: Counter = consumeRateLimit): Promise<void> {
    const env = parseRequestProtectionEnv();
    const ip = readTrustedClientIp(request, env.CRM_TRUSTED_PROXY);
    if (!ip) throw new CrmApiError('CRM_RATE_LIMITED');
    await enforce('login', ip, env.CRM_REQUEST_HASH_SECRET, counter);
}

async function enforce(scope: RateLimitScope, identifier: string, secret: string, counter: Counter): Promise<void> {
    const keyHash = hashRequestIdentifier(secret, `rate-limit:${scope}`, identifier);
    if (!await counter(scope, keyHash)) throw new CrmApiError('CRM_RATE_LIMITED');
}
