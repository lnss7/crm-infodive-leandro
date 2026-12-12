import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock('../src/lib/auth-server', () => ({ requireSessionContext: mocks.session }));
import { updateOrgTheme } from '../src/services/ThemeService';

describe('organization appearance compatibility', () => {
    it('rejects the unsupported global mode instead of rewriting organization settings or reporting success', async () => {
        await expect(updateOrgTheme('dark')).rejects.toMatchObject({ code: 'CRM_VALIDATION' });
        expect(mocks.session).not.toHaveBeenCalled();
    });
});
