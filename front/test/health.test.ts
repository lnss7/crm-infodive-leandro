import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor, ActorTransaction } from '@crm/back/db/actor';

const mocks = vi.hoisted(() => ({ findOrganization: vi.fn() }));
vi.mock('@crm/back/repositories/organizations-repository', () => ({ findOrganization: mocks.findOrganization }));
import { readOperationalReadiness } from '@crm/back/lib/operational-readiness';

const orgId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actor = { userId: '11111111-1111-4111-8111-111111111111', organizationId: orgId, role: 'admin' } as Actor;
const tx = { execute: vi.fn() } as unknown as ActorTransaction;
const runWithActor = (async (_actor: Actor, work: (t: ActorTransaction) => Promise<unknown>) => work(tx)) as never;

describe('operational readiness', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.mocked(tx.execute).mockResolvedValue([] as never);
        mocks.findOrganization.mockResolvedValue({ id: orgId });
    });

    it('is ready when the database answers and the Actor sees its own Organization', async () => {
        expect(await readOperationalReadiness(actor, { runWithActor })).toEqual({
            status: 'ready', checks: { database: 'ok', organization: 'ok' },
        });
    });

    it('reports a different Organization as unavailable without disclosing it', async () => {
        mocks.findOrganization.mockResolvedValue({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
        expect(await readOperationalReadiness(actor, { runWithActor })).toEqual({
            status: 'unavailable', checks: { database: 'ok', organization: 'unavailable' },
        });
    });

    it('reports an unreachable database as unavailable without the underlying error', async () => {
        vi.mocked(tx.execute).mockRejectedValue(new Error('private connection detail'));
        mocks.findOrganization.mockRejectedValue(new Error('private connection detail'));
        expect(await readOperationalReadiness(actor, { runWithActor })).toEqual({
            status: 'unavailable', checks: { database: 'unavailable', organization: 'unavailable' },
        });
    });

    it('fails closed when the database never answers', async () => {
        vi.useFakeTimers();
        const never = (async () => new Promise(() => undefined)) as never;
        const pending = readOperationalReadiness(actor, { runWithActor: never });
        await vi.advanceTimersByTimeAsync(4001);
        expect(await pending).toEqual({ status: 'unavailable', checks: { database: 'unavailable', organization: 'unavailable' } });
        vi.useRealTimers();
    });
});
