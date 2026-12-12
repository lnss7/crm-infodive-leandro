import { sql } from 'drizzle-orm';
import { withActor, type Actor } from '../db/actor';
import { findOrganization } from '../repositories/organizations-repository';

type Check = 'ok' | 'unavailable';
export type OperationalReadiness = {
    status: 'ready' | 'unavailable';
    checks: { database: Check; organization: Check };
};

const PROBE_TIMEOUT_MS = 4000;

/** Rejects when the probe does not settle inside the window, so a hung database reports unavailable. */
function withinTimeout<T>(probe: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('probe timeout')), PROBE_TIMEOUT_MS);
    });
    return Promise.race([probe, timeout]).finally(() => clearTimeout(timer));
}

/** Read-only probes of the real database under the caller's Actor: reachability,
 * and that the Actor's own Organization is visible through row-level security.
 * Caller must have authorized `audit:view`. Nothing from the database is returned. */
export async function readOperationalReadiness(
    actor: Actor,
    deps: { runWithActor?: typeof withActor } = {},
): Promise<OperationalReadiness> {
    const runWithActor = deps.runWithActor ?? withActor;
    const probe = async (work: Parameters<typeof runWithActor<boolean>>[1]): Promise<Check> => {
        try { return await withinTimeout(runWithActor(actor, work)) ? 'ok' : 'unavailable'; }
        catch { return 'unavailable'; }
    };
    const [database, organization] = await Promise.all([
        probe(async tx => { await tx.execute(sql`SELECT 1`); return true; }),
        probe(async tx => (await findOrganization(tx)).id === actor.organizationId),
    ]);
    return { status: database === 'ok' && organization === 'ok' ? 'ready' : 'unavailable', checks: { database, organization } };
}
