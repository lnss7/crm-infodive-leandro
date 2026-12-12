import { DEFAULT_ALERT_THRESHOLDS } from '@crm/back/contracts/alert-thresholds';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { organizationSchema } from '@crm/back/contracts/organization';

const mocks = vi.hoisted(() => ({
    pathname: '/dashboard',
    routerRefresh: vi.fn(),
    routerPush: vi.fn(),
    signOut: vi.fn<() => Promise<void>>(),
    toggleTheme: vi.fn(),
    setTheme: vi.fn(),
    saveOrgSettings: vi.fn(),
    getOrganization: vi.fn(),
    requireRequestActor: vi.fn(),
    requireActorPermission: vi.fn(),
    readOperationalReadiness: vi.fn(),
    redirect: vi.fn(),
}));

vi.mock('next/navigation', () => ({
    redirect: mocks.redirect,
    usePathname: () => mocks.pathname,
    useRouter: () => ({
        refresh: mocks.routerRefresh,
        push: mocks.routerPush,
        replace: vi.fn(),
        back: vi.fn(),
        forward: vi.fn(),
        prefetch: vi.fn(),
    }),
}));

vi.mock('next-themes', () => ({
    useTheme: () => ({
        theme: 'light',
        setTheme: mocks.setTheme,
    }),
}));

vi.mock('@/components/providers/ThemeProvider', () => ({
    useTheme: () => ({
        theme: 'light',
        toggleTheme: mocks.toggleTheme,
    }),
}));

vi.mock('@/hooks/useAuth', () => ({
    useAuth: () => ({
        profile: {
            id: 'user-1',
            full_name: 'Ana Admin',
            role: 'admin',
            avatar_url: '',
            organization_id: 'org-1',
        },
        permissions: ['dashboard:read', 'deals:read', 'leads:read', 'clients:read', 'contacts:read', 'activities:read', 'orders:read', 'commissions:read', 'products:read', 'costs:read', 'mail:read', 'goals:read', 'settings:manage_organization', 'settings:manage_users', 'audit:view'],
        signOut: mocks.signOut,
    }),
}));

vi.mock('@/api-clients/settings', () => ({
    saveOrgSettings: mocks.saveOrgSettings,
    getOrganization: mocks.getOrganization,
    getOrganizationLogo: vi.fn().mockResolvedValue(null),
    uploadOrganizationLogo: vi.fn(),
}));

vi.mock('@/components/settings/PipelineSettings', () => ({
    PipelineSettings: () => <div>PipelineSettingsMock</div>,
}));
vi.mock('@/components/settings/OrganizationThemeSettings', () => ({
    OrganizationThemeSettings: () => <div>OrganizationThemeSettingsMock</div>,
}));
vi.mock('@/components/settings/ProfileSettings', () => ({
    ProfileSettings: () => <div>ProfileSettingsMock</div>,
}));
vi.mock('@/components/settings/UsersSettings', () => ({
    UsersSettings: () => <div>UsersSettingsMock</div>,
}));
vi.mock('@/components/settings/AuditLogTab', () => ({
    AuditLogTab: () => <div>AuditLogTabMock</div>,
}));

vi.mock('@crm/back/lib/server-authorization', () => ({
    requireActorPermission: mocks.requireActorPermission,
}));
vi.mock('@crm/back/lib/request-actor', () => ({
    requireRequestActor: mocks.requireRequestActor,
}));

vi.mock('@crm/back/lib/operational-readiness', () => ({
    readOperationalReadiness: mocks.readOperationalReadiness,
}));

vi.mock('@/lib/next-request-adapter', () => ({
    runWithNextContext: <T,>(fn: () => Promise<T>) => fn(),
}));

vi.mock('sonner', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
    },
}));

import { Sidebar } from '@/components/layout/Sidebar';
import { Header } from '@/components/layout/Header';
import { SettingsClientPage } from '@/app/(dashboard)/settings/client-page';
import * as priceListBackApi from '@crm/back/api/price-lists';
import PriceListsPage from '@/app/(dashboard)/price-lists/page';
import ReportsPage from '@/app/(dashboard)/reports/page';
import { GET as getHealthRoute } from '@/app/api/health/route';

const LIVE_MENU_ROUTES = new Set([
    '/dashboard',
    '/pipeline',
    '/leads',
    '/customers',
    '/activities',
    '/sales',
    '/commissions',
    '/products',
    '/inbox',
    '/goals',
    '/settings', '/audit',
]);

const REMOVED_ROUTES = ['/automations', '/design-preview', '/debug', '/goals-commissions', '/sales-orders', '/proposals', '/contacts', '/reports'];

function makeOrgSettings() {
    return organizationSchema.parse({
        ...DEFAULT_ALERT_THRESHOLDS,
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Empresa Sintética',
        revision: 0, updated_at: '2026-12-01T12:00:00.000Z', allow_sale_cancellation: false,
    });
}

describe('Story 2.4 — Facades, legacy redirects, and dead code removed', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.pathname = '/dashboard';
        mocks.getOrganization.mockResolvedValue(makeOrgSettings());
    });

    it('renders Sidebar across all areas with only live routes and no removed redirect or facade links', () => {
        const areas = ['/dashboard', '/pipeline', '/activities', '/sales', '/inbox', '/goals', '/settings'];
        const seenHrefs = new Set<string>();

        for (const areaPath of areas) {
            mocks.pathname = areaPath;
            const { unmount } = render(
                <Sidebar
                    isMobileMenuOpen={true}
                    setIsMobileMenuOpen={vi.fn()}
                    isCollapsed={false}
                />,
            );

            const links = screen.getAllByRole('link');
            for (const link of links) {
                const href = link.getAttribute('href') ?? '';
                seenHrefs.add(href);
                expect(LIVE_MENU_ROUTES.has(href)).toBe(true);
                expect(REMOVED_ROUTES).not.toContain(href);
            }

            unmount();
        }

        expect(seenHrefs).toEqual(LIVE_MENU_ROUTES);
    });

    it('redirects the old reports address to the unified dashboard', () => {
        ReportsPage();
        expect(mocks.redirect).toHaveBeenCalledWith('/dashboard');
    });

    it('renders Header without the permanently disabled notification bell facade', () => {
        render(<Header onMenuClick={vi.fn()} />);

        expect(screen.queryByRole('button', { name: /Notificações indisponíveis/i })).toBeNull();
        expect(screen.getAllByRole('button', { name: /Buscar no CRM/i }).length).toBeGreaterThan(0);
        expect(screen.getByRole('button', { name: /Alternar tema/i })).toBeEnabled();
    });

    it('renders SettingsClientPage without Segurança tab and without no-op Alterar Logo button', async () => {
        const user = userEvent.setup();
        render(<SettingsClientPage />);

        for (const expectedTab of ['Organização', 'Perfil', 'Equipe', 'Auditoria']) {
            expect(screen.getByRole('tab', { name: new RegExp(expectedTab, 'i') })).toBeInTheDocument();
        }
        expect(screen.queryByRole('tab', { name: /Segurança/i })).toBeNull();

        expect(screen.queryByRole('tab', { name: /Funil|Identidade|Geral/i })).toBeNull();
        expect(await screen.findByLabelText('Razão social ou nome fantasia')).toHaveValue('Empresa Sintética');
        expect(screen.getByLabelText('Logo da Organização')).toHaveAttribute('type', 'file');
        expect(screen.queryByRole('button', { name: /Alterar Logo/i })).toBeNull();
        expect(screen.getAllByRole('button', { name: /Salvar Organização/i })).toHaveLength(1);
        await user.click(screen.getByRole('tab', { name: /Perfil/i }));
        expect(await screen.findByText('OrganizationThemeSettingsMock')).toBeInTheDocument();
    });

    it('redirects the old cost-list area to the unified catalog', () => {
        PriceListsPage();
        expect(mocks.redirect).toHaveBeenCalledWith('/products');
    });

    it('returns 404 for legacy price-list actions on RPC dispatch', async () => {
        const legacyActions = [
            'importPriceListAction',
            'saveTemplateAction',
            'getTemplateAction',
            'deletePriceListAction',
        ];
        for (const action of legacyActions) {
            const response = await priceListBackApi.handlePriceListsApi(
                new Request('http://localhost/api/crm/price-lists', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ op: action, args: [] }),
                }),
            );
            expect(response.status).toBe(404);
            expect(await response.json()).toMatchObject({
                ok: false,
                error: { code: 'CRM_NOT_FOUND' },
            });
        }
    });

    it('cannot dynamically import removed facade pages, redirects, or dead components', async () => {
        const removedSpecifiers = [
            '../src/app/(dashboard)/design-preview/page',
            '../src/app/debug/page',
            '../src/app/(dashboard)/goals-commissions/page',
            '../src/app/(dashboard)/sales-orders/page',
            '../src/app/(dashboard)/proposals/page',
            '../src/components/pipeline/ai/RiskRadar',
            '../src/components/settings/SecurityTab',
            '../src/components/proposals/ProposalTemplateSelector',
            '../src/components/proposals/TemplateCard',
            '../src/hooks/useProposalIntelligence',
        ];

        for (const specifier of removedSpecifiers) {
            await expect(import(/* @vite-ignore */ specifier)).rejects.toThrow();
        }
    });

    it('keeps /api/health responding with 403 for unauthorized, 200 when ready, and 503 when degraded', async () => {
        const adminActor = { userId: 'user-1', organizationId: 'org-1', role: 'admin' };
        mocks.requireRequestActor.mockResolvedValue(adminActor);
        mocks.requireActorPermission.mockImplementationOnce(() => { throw new Error('Forbidden'); });
        const denied = await getHealthRoute();
        expect(denied.status).toBe(403);
        expect(denied.headers.get('cache-control')).toBe('private, no-store');
        expect(await denied.json()).toEqual({ error: 'Acesso negado.' });
        expect(mocks.readOperationalReadiness).not.toHaveBeenCalled();

        mocks.readOperationalReadiness.mockResolvedValueOnce({
            status: 'ready',
            checks: { database: 'ok', organization: 'ok' },
        });
        const ready = await getHealthRoute();
        expect(ready.status).toBe(200);
        expect(ready.headers.get('cache-control')).toBe('private, no-store');
        expect(await ready.json()).toEqual({ status: 'ready', checks: { database: 'ok', organization: 'ok' } });
        expect(mocks.requireActorPermission).toHaveBeenLastCalledWith(adminActor, 'audit:view', { organizationId: 'org-1' });
        expect(mocks.readOperationalReadiness).toHaveBeenCalledWith(adminActor);

        mocks.readOperationalReadiness.mockResolvedValueOnce({
            status: 'unavailable',
            checks: { database: 'ok', organization: 'unavailable' },
        });
        const degraded = await getHealthRoute();
        expect(degraded.status).toBe(503);
        expect(await degraded.json()).toEqual({ status: 'unavailable', checks: { database: 'ok', organization: 'unavailable' } });
    });
});
