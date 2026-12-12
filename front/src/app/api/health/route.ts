import { NextResponse } from 'next/server';
import { requireActorPermission } from '@crm/back/lib/server-authorization';
import { requireRequestActor } from '@crm/back/lib/request-actor';
import { runWithNextContext } from '@/lib/next-request-adapter';
import { readOperationalReadiness } from '@crm/back/lib/operational-readiness';
import { observeApi } from '@crm/back/lib/operational-telemetry';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

// Deliberately NOT public. The current Actor is resolved by the database and
// must hold audit:view before any readiness probe runs.
export async function GET() {
    return runWithNextContext(() => observeApi('health.readiness', async () => {
        let actor;
        try {
            actor = await requireRequestActor();
            requireActorPermission(actor, 'audit:view', { organizationId: actor.organizationId });
        } catch { return NextResponse.json({ error: 'Acesso negado.' }, { status: 403, headers }); }
        const readiness = await readOperationalReadiness(actor);
        return NextResponse.json(readiness, { status: readiness.status === 'ready' ? 200 : 503, headers });
    }));
}
