import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmApiError } from '@crm/back/contracts/api-rpc';

const mocked = vi.hoisted(() => ({
  requirePermission: vi.fn(),
  requireSessionContext: vi.fn(),
  requireRequestActor: vi.fn(),
  withActor: vi.fn(),
  profileSelf: {
    updateMyProfile:vi.fn(),
  },
}));

vi.mock('@crm/back/lib/server-authorization',()=>({requirePermission:mocked.requirePermission}));
vi.mock('@crm/back/lib/auth-server',()=>({requireSessionContext:mocked.requireSessionContext}));
vi.mock('@crm/back/lib/request-actor',()=>({requireRequestActor:mocked.requireRequestActor}));
vi.mock('@crm/back/db/actor',()=>({withActor:mocked.withActor}));
vi.mock('@crm/back/repositories/profiles-repository',()=>({findProfileById:vi.fn()}));
vi.mock('@crm/back/services/ProfileSelfService',()=>({createProfileSelfService:()=>mocked.profileSelf}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));

import * as settings from '@crm/back/api/settings';
import { handlePriceListsApi } from '@crm/back/api/price-lists';
import { GET as authMe } from '../src/app/api/auth/me/route';

const ID='11111111-1111-4111-8111-111111111111';
const ORG='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('direct Server Action RBAC, not UI hiding',()=>{
  beforeEach(()=>{
    vi.resetAllMocks();
    mocked.requirePermission.mockRejectedValue(new Error('Forbidden: server-side permission required'));
    mocked.requireSessionContext.mockRejectedValue(new Error('Unauthorized'));
    mocked.requireRequestActor.mockRejectedValue(new CrmApiError('CRM_UNAUTHENTICATED'));
  });

  it('requires a new-database Actor for organization writes instead of using the legacy session', async () => {
    await expect(settings.saveOrgSettings({ name: 'Synthetic Organization', revision: 0 }))
      .rejects.toMatchObject({ code: 'CRM_UNAUTHENTICATED' });
  });

  it('requires a new-database Actor for every price-list RPC before any transaction',async ()=>{
    vi.stubEnv('SITE_URL', 'http://localhost');
    const input = { name: 'Lista', manufacturer: 'Marca', fileName: 'lista.csv', currency: 'BRL', allowNew: true,
      rows: [{ sku: 'SYNTHETIC-1', name: 'Produto', category: 'Hardware', amount: '1.00' }] };
    const preview = [{ ...input.rows[0], product_id: null, catalog_name: null, disposition: 'create' }];
    const attempts: Array<[string, unknown[]]> = [
      ['getPriceLists', []], ['getPriceListItems', [ID]], ['getSupplierCostReferences', [ID]],
      ['previewPriceListAction', [input]], ['confirmPriceListAction', [input, preview, ID]],
    ];
    try {
      for(const [op, args] of attempts){
        const response = await handlePriceListsApi(new Request('http://localhost/api/crm/price-lists', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', 'Idempotency-Key': ID },
          body: JSON.stringify({ op, args }),
        }));
        expect(response.status).toBe(401);
        expect(await response.json()).toMatchObject({ ok: false, error: { code: 'CRM_UNAUTHENTICATED' } });
      }
    } finally {
      vi.unstubAllEnvs();
    }
    expect(mocked.withActor).not.toHaveBeenCalled();
  });

  it('allows a genuine own-profile edit through the new-database actor',async ()=>{
    const actor={userId:ID,organizationId:ORG,role:'vendedor'};
    mocked.requireRequestActor.mockResolvedValue(actor);
    mocked.profileSelf.updateMyProfile.mockResolvedValue({success:true});
    await expect(settings.updateMyProfile({full_name:'Example'})).resolves.toMatchObject({success:true});
    expect(mocked.profileSelf.updateMyProfile).toHaveBeenCalledWith(actor,{full_name:'Example'});
  });

  it('denies /api/auth/me on revoked session rather than returning 200',async ()=>{
    mocked.requireRequestActor.mockRejectedValue(new Error('Unauthorized'));
    const res=await authMe();
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe('Unauthorized');
    expect(mocked.withActor).not.toHaveBeenCalled();
  });

  it('denies /api/auth/me if a profile vanishes after session validation',async ()=>{
    mocked.requireRequestActor.mockResolvedValue({userId:ID,organizationId:ORG,role:'vendedor'});
    mocked.withActor.mockResolvedValue(undefined);
    const res=await authMe();
    expect(res.status).toBe(401);
    expect(mocked.withActor).toHaveBeenCalledTimes(1);
  });

  it('uses the current tenant and live permissions from the server on /api/auth/me',async ()=>{
    const now = new Date('2026-12-09T12:00:00Z');
    mocked.requireRequestActor.mockResolvedValue({userId:ID,organizationId:ORG,role:'vendedor'});
    mocked.withActor.mockResolvedValue({
      id:ID,organization_id:ORG,name:'Vendedor Sintético',email:'v@example.invalid',
      role:'vendedor',status:'active',created_at:now,updated_at:now,
    });
    const res=await authMe();
    expect(res.status).toBe(200);
    const json=await res.json();
    expect(json.userId).toBe(ID);
    expect(json.profile.organization_id).toBe(ORG);
    expect(json.permissions).toContain('deals:edit');
  });
});
