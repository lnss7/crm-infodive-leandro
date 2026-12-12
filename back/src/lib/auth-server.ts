import { requireRequestActor } from './request-actor';

export interface AuthorizedSessionContext {
    userId: string;
    organizationId: string;
}

/**
 * Fail closed on every privileged request using the authoritative Better Auth
 * session + live `public.resolve_actor` PostgreSQL check (FR-2, AD-6, AD-16).
 *
 * Legacy cookies and middleware-forwarded `X-User-Id` headers are never
 * trusted or accepted.
 */
export async function requireSessionContext(): Promise<AuthorizedSessionContext> {
    const actor = await requireRequestActor();
    return {
        userId: actor.userId,
        organizationId: actor.organizationId,
    };
}

export async function requireUserId(): Promise<string> {
    const actor = await requireRequestActor();
    return actor.userId;
}
