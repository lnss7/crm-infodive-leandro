import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../src/db/actor';
import { createContactsService } from '../../src/services/ContactService';

const USER = '11111111-1111-4111-8111-111111111111';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACCOUNT_ID = '44444444-4444-4444-8444-444444444444';

describe('Core backend services coverage', () => {
    describe('ContactService', () => {
        it('rejects Operations mutations before opening any database transaction', async () => {
            const runWithActor = vi.fn();
            const service = createContactsService({ runWithActor });
            const actor = { userId: USER, organizationId: ORG, role: 'operacoes' } as Actor;
            await expect(service.create(actor, { account_id: ACCOUNT_ID, name: 'Contato Sintético' })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
            await expect(service.update(actor, {})).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
            await expect(service.remove(actor, {})).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
            expect(runWithActor).not.toHaveBeenCalled();
        });
    });
});
