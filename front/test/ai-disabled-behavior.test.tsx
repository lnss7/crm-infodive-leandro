import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    routerPush: vi.fn(),
    routerRefresh: vi.fn(),
    getSuggestions: vi.fn(),
    refreshSuggestions: vi.fn(),
    acceptSuggestion: vi.fn(),
    dismissSuggestion: vi.fn(),
    toggleTheme: vi.fn(),
    getOrganizationTheme: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
    toastInfo: vi.fn(),
}));

vi.mock('next/navigation', () => ({
    useRouter: () => ({
        push: mocks.routerPush,
        refresh: mocks.routerRefresh,
    }),
    usePathname: () => '/dashboard',
}));

vi.mock('@/hooks/useAuth', () => ({
    useAuth: () => ({
        profile: { full_name: 'Ana Operações' },
    }),
}));

vi.mock('@/components/providers/ThemeProvider', () => ({
    useTheme: () => ({
        toggleTheme: mocks.toggleTheme,
    }),
}));

vi.mock('@/components/layout/CommandBar', () => ({
    CommandBar: () => null,
}));

vi.mock('@/api-clients/activities', () => ({
    getSuggestions: mocks.getSuggestions,
    refreshSuggestions: mocks.refreshSuggestions,
    acceptSuggestion: mocks.acceptSuggestion,
    dismissSuggestion: mocks.dismissSuggestion,
}));

vi.mock('@/api-clients/theme', () => ({
    getOrganizationTheme: mocks.getOrganizationTheme,
}));

vi.mock('sonner', () => ({
    toast: {
        success: mocks.toastSuccess,
        error: mocks.toastError,
        info: mocks.toastInfo,
        loading: vi.fn(),
    },
}));

import { Header } from '@/components/layout/Header';
import { ActivityRemindersPanel } from '@/components/activities/ActivityRemindersPanel';
import { SalesRiskAlertsPanel } from '@/components/sales/SalesRiskAlertsPanel';
import { InstallmentsTab } from '@/app/(dashboard)/sales/tabs/InstallmentsTab';
import { ProposalEditorClient } from '@/components/proposals/editor/ProposalEditorClient';
import type { Deal } from '@crm/back/contracts/deal';

describe('Story 2.1 — AI completely disabled (behavioral verification)', () => {
    const fetchMock = vi.fn();

    beforeEach(() => {
        vi.resetAllMocks();
        vi.stubGlobal('fetch', fetchMock);
        mocks.getOrganizationTheme.mockResolvedValue({
            theme_primary: null,
            theme_accent: null,
        });
        mocks.getSuggestions.mockResolvedValue({
            suggestions: [],
            created: 0,
            canManage: true,
            source: 'commercial_rules_v1',
        });
        mocks.refreshSuggestions.mockResolvedValue({
            suggestions: [],
            created: 0,
            canManage: true,
            source: 'commercial_rules_v1',
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('has no importable legacy AI routes, policy modules, or Google AI SDKs', async () => {
        const removedSpecifiers = [
            '../src/app/api/assistant/route',
            '../src/app/api/customers/import/route',
            '../src/app/api/sales/reconcile/route',
            '../src/app/api/sales/alerts/route',
            '../src/app/api/gemini/analyze-deal/route',
            '../src/app/api/gemini/enrich/route',
            '../src/app/api/gemini/extract/route',
            '../src/app/api/gemini/models/route',
            '../src/app/api/gemini/parse-company/route',
            '../src/app/api/gemini/parse-signature/route',
            '../src/app/api/gemini/proposal/route',
            '../src/app/api/gemini/specs/route',
            '../src/app/api/gemini/suggest-activities/route',
            '../src/api-clients/ai',
            '../src/lib/gemini',
            '@crm/back/lib/external-ai-policy',
            '@google/genai',
            '@google/generative-ai',
        ];

        for (const specifier of removedSpecifiers) {
            await expect(import(/* @vite-ignore */ specifier)).rejects.toThrow();
        }
    });

    it('renders Header without any Assistente CRM / AI button', () => {
        render(<Header onMenuClick={vi.fn()} />);

        expect(screen.queryByTitle(/Assistente CRM/i)).toBeNull();
        expect(screen.queryByRole('button', { name: /Assistente|IA/i })).toBeNull();
    });

    it('renders InstallmentsTab without any AI reconciliation button or Watson modal', () => {
        render(<InstallmentsTab orders={[]} onUpdateStatus={vi.fn(async () => true)} />);

        expect(screen.queryByText(/Reconciliação IA/i)).toBeNull();
        expect(screen.queryByText(/Watson/i)).toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('renders SalesRiskAlertsPanel without any AI or Gemini text and navigates on alert click without calling fetch', () => {
        const onSelectAlert = vi.fn();
        const { rerender } = render(
            <SalesRiskAlertsPanel alerts={[]} isLoadingAlerts={false} onSelectAlert={onSelectAlert} />,
        );

        expect(screen.getByText('Nenhum alerta de risco detectado no momento.')).toBeTruthy();
        expect(screen.queryByText(/\bIA\b|Gemini/i)).toBeNull();

        const alert = {
            id: 'stuck-inv-1',
            orderId: '33333333-3333-4333-8333-333333333333',
            customer: 'Empresa Sintética',
            title: 'Switch Core',
            type: 'faturamento_atrasado' as const,
            severity: 'high' as const,
            message: 'Pedido aguardando nota fiscal há 8 dias.',
            days: 8,
        };
        rerender(
            <SalesRiskAlertsPanel
                alerts={[alert]}
                isLoadingAlerts={false}
                onSelectAlert={onSelectAlert}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: /Empresa Sintética/i }));
        expect(onSelectAlert).toHaveBeenCalledWith(alert);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('renders ProposalEditorClient without AI generation buttons and allows manual executive summary editing', () => {
        const syntheticDeal = {
            id: '22222222-2222-4222-8222-222222222222',
            title: 'Renovação Firewall',
            company: 'Empresa Sintética',
            stage: 'proposal',
            value: 15000,
            deal_products: [],
        } as unknown as Deal;

        render(<ProposalEditorClient deal={syntheticDeal} />);

        expect(screen.queryByRole('button', { name: /Gerar com IA|Regenerar IA/i })).toBeNull();

        fireEvent.click(screen.getByText('Visão Geral do Projeto'));
        const summaryInput = screen.getByLabelText('Resumo executivo da proposta');
        fireEvent.change(summaryInput, { target: { value: 'Resumo preenchido manualmente.' } });
        expect((summaryInput as HTMLTextAreaElement).value).toBe('Resumo preenchido manualmente.');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('refreshes rule-based activity reminders through /api/crm/activities RPC instead of /api/gemini/suggest-activities', async () => {
        render(<ActivityRemindersPanel dealId="22222222-2222-4222-8222-222222222222" />);

        const generateBtn = await screen.findByRole('button', { name: 'Gerar' });
        fireEvent.click(generateBtn);

        await waitFor(() => {
            expect(mocks.refreshSuggestions).toHaveBeenCalledWith(
                '22222222-2222-4222-8222-222222222222',
            );
        });
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
