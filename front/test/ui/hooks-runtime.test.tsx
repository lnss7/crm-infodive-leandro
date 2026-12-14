import { permissionsForRole } from '../../../back/src/domain/permission-matrix';
import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Activity } from '@crm/back/contracts/activity';
import type { AuthContextType, Profile, Role } from '@crm/back/contracts/auth';
import type { Deal, DealProduct } from '@crm/back/contracts/deal';
import type { OrderRecord } from '@crm/back/contracts/order';
import { AuthContext } from '@/components/providers/AuthProvider';
import { useActivities } from '@/hooks/useActivities';
import { usePermissions } from '@/hooks/usePermissions';
import { useProposalEditorState } from '@/hooks/useProposalEditorState';
import { useSalesOrders } from '@/hooks/useSalesOrders';

const mocks = vi.hoisted(() => ({
    toastSuccess: vi.fn(),
    toastError: vi.fn(),

    // pipeline
    getPipelineData: vi.fn(),
    createDeal: vi.fn(),
    updateDeal: vi.fn(),
    updateDealStage: vi.fn(),
    duplicateDealEntry: vi.fn(),
    deleteDealEntry: vi.fn(),

    // activities
    getActivities: vi.fn(),
    createActivity: vi.fn(),
    updateActivity: vi.fn(),
    deleteActivity: vi.fn(),

    // sales
    getSalesOrders: vi.fn(),
    updateSalesOrderStatus: vi.fn(),

    // settings / users

}));

vi.mock('sonner', () => ({
    toast: {
        success: mocks.toastSuccess,
        error: mocks.toastError,
    },
}));

vi.mock('@/api-clients/activities', () => ({
    getActivities: mocks.getActivities,
    createActivity: mocks.createActivity,
    updateActivity: mocks.updateActivity,
    deleteActivity: mocks.deleteActivity,
}));

vi.mock('@/api-clients/sales', () => ({
    getSalesOrders: mocks.getSalesOrders,
    updateSalesOrderStatus: mocks.updateSalesOrderStatus,
}));

function makeDealProduct(overrides: Partial<DealProduct> = {}): DealProduct {
    return {
        id: 'dp-1',
        organization_id: 'org-1',
        deal_id: 'deal-1',
        name: 'ThinkSystem SR650',
        category: 'Servidores',
        quantity: 2,
        unit_price: 20000,
        cost: 16000,
        margin: 20,
        is_visible_on_proposal: true,
        ...overrides,
    };
}

function makeDeal(overrides: Partial<Deal> = {}): Deal {
    return {
        id: 'deal-1',
        organization_id: 'org-1',
        title: 'Renovação Servidores',
        company: 'Acme SA',
        value: 40000,
        probability: 60,
        stage: 'proposal',
        owner: 'Ana Lima',
        owner_id: 'user-1',
        tags: ['enterprise'],
        days_in_stage: 5,
        created_at: '2026-04-01T10:00:00Z',
        deal_products: [makeDealProduct()],
        ...overrides,
    };
}

function makeActivity(overrides: Partial<Activity> = {}): Activity {
    return {
        id: 'act-1',
        type: 'call',
        title: 'Follow-up proposta',
        status: 'pending',
        priority: 'high',
        assignedTo: 'user-1',
        createdAt: '2026-05-01T10:00:00Z',
        updatedAt: '2026-05-01T10:00:00Z',
        ...overrides,
    };
}

function makeSalesOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
    return {
        id: 'so-1', deal_id: 'deal-1', distributor_id: null, status: 'pedido_gerado', cancelled_at: null,
        next_statuses: ['nf_emitida'], billing_entity: 'infodive', total_cents: 4_000_000, currency: 'BRL',
        is_manual: false, revision: 1, billed_at: null, delivered_at: null, invoice_number: null,
        created_at: '2026-05-01T10:00:00Z', updated_at: '2026-05-01T10:00:00Z',
        deal: null, seller_name: null, commission_cents: null, items: [], installments: [], alerts: [],
        ...overrides,
    };
}

function makeAuthWrapper(role: Role | null) {
    const profile: Profile | null = role
        ? {
              id: 'user-1',
              full_name: 'Usuário Teste',
              avatar_url: null,
              role,
              organization_id: 'org-1',
          }
        : null;

    const value: AuthContextType = {
        user: profile ? { id: profile.id, email: 'user@infodive.com.br' } : null,
        profile,
        loading: false,
        isAdmin: role === 'admin',
        permissions: permissionsForRole(role),
        signOut: async () => undefined,
    };

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
        <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
    );

    return Wrapper;
}

describe('usePermissions', () => {
    it('evaluates role-based permissions accurately for admin, operations, seller, and unauthenticated from session capabilities', () => {
        const adminHook = renderHook(() => usePermissions(), { wrapper: makeAuthWrapper('admin') });
        expect(adminHook.result.current.can('settings:manage_users')).toBe(true);
        expect(adminHook.result.current.can('audit:view')).toBe(true);
        expect(
            adminHook.result.current.canAll('deals:delete', 'audit:view'),
        ).toBe(true);

        const operationsHook = renderHook(() => usePermissions(), { wrapper: makeAuthWrapper('operacoes') });
        expect(operationsHook.result.current.can('deals:delete')).toBe(false);
        expect(operationsHook.result.current.can('goals:manage')).toBe(false);
        expect(operationsHook.result.current.can('settings:manage_users')).toBe(false);
        expect(operationsHook.result.current.can('products:create')).toBe(false);
        expect(operationsHook.result.current.canAll('deals:delete', 'settings:manage_users')).toBe(false);

        const vendedorHook = renderHook(() => usePermissions(), { wrapper: makeAuthWrapper('vendedor') });
        expect(vendedorHook.result.current.can('deals:create')).toBe(true);
        expect(vendedorHook.result.current.can('products:edit')).toBe(false);
        expect(vendedorHook.result.current.can('deals:delete')).toBe(false);
        expect(vendedorHook.result.current.can('audit:view')).toBe(false);
        expect(vendedorHook.result.current.canAny('deals:delete', 'deals:edit')).toBe(true);

        const operationsReadHook = renderHook(() => usePermissions(), { wrapper: makeAuthWrapper('operacoes') });
        expect(operationsReadHook.result.current.can('clients:view_all')).toBe(true);
        expect(operationsReadHook.result.current.can('deals:create')).toBe(false);
        expect(operationsReadHook.result.current.canAny('deals:create', 'leads:create')).toBe(false);

        const guestHook = renderHook(() => usePermissions(), { wrapper: makeAuthWrapper(null) });
        expect(guestHook.result.current.can('clients:view_all')).toBe(false);
        expect(guestHook.result.current.canAny('clients:view_all', 'audit:view')).toBe(false);
    });
});

describe('useProposalEditorState', () => {
    const dealWithMix = makeDeal({
        title: 'Cluster Virtualização',
        deal_products: [
            makeDealProduct({
                id: 'p-hw',
                category: 'Servidores',
                unit_price: 30000,
                quantity: 2,
                is_optional: false,
            }),
            makeDealProduct({
                id: 'p-sw',
                category: 'Software',
                name: 'Veeam Enterprise',
                unit_price: 12000,
                quantity: 1,
                is_optional: false,
            }),
            makeDealProduct({
                id: 'p-opt',
                category: 'Serviços',
                name: 'Instalação Opcional',
                unit_price: 5000,
                quantity: 1,
                is_optional: true,
            }),
        ],
    });

    it('initializes smart sections, computes totalValue excluding optionals, and mutates state cleanly', () => {
        const { result } = renderHook(() => useProposalEditorState(dealWithMix));

        expect(result.current.totalValue).toBe(72000);
        expect(result.current.state.editableTexts.proposalTitle).toBe(
            'Proposta: Cluster Virtualização',
        );
        expect(result.current.activeSections.map((s) => s.id)).toEqual([
            'cover',
            'confidentiality',
            'differentials',
            'overview',
            'hardware',
            'software',
            'investment',
        ]);

        // Toggle section
        act(() => {
            result.current.toggleSection('custom_notes');
            result.current.toggleSection('differentials');
        });
        expect(result.current.activeSections.some((s) => s.id === 'custom_notes')).toBe(true);
        expect(result.current.activeSections.some((s) => s.id === 'differentials')).toBe(false);

        // Reorder sections
        const reversed = [...result.current.state.sections].reverse();
        act(() => {
            result.current.dispatch({ type: 'REORDER_SECTIONS', sections: reversed });
        });
        expect(result.current.state.sections[0].id).toBe('investment');

        // Text, differential, and config updates
        act(() => {
            result.current.updateText('proposalTitle', 'Proposta Executiva V2');
            result.current.updateDifferential(0, 'title', 'Engenharia Especializada');
            result.current.updateConfig({ isPriceStudy: true, showBillingInfo: false });
            result.current.updateBillingOverride('dist-1', {
                selectedCnpj: '01.234.567/0001-89',
                paymentTerms: '30 DDL',
            });
        });
        expect(result.current.state.editableTexts.proposalTitle).toBe('Proposta Executiva V2');
        expect(result.current.state.editableTexts.differentials[0].title).toBe(
            'Engenharia Especializada',
        );
        expect(result.current.state.config.isPriceStudy).toBe(true);
        expect(result.current.state.config.showBillingInfo).toBe(false);
        expect(result.current.state.config.billingOverrides['dist-1']).toEqual({
            selectedCnpj: '01.234.567/0001-89',
            selectedBranchName: '',
            paymentTerms: '30 DDL',
        });

        // Template preset 'rapido' disables confidentiality/overview/differentials + AI summary
        act(() => {
            result.current.setTemplate('rapido');
        });
        expect(result.current.state.config.template).toBe('rapido');
        expect(result.current.state.config.includeAISummary).toBe(false);
        expect(result.current.activeSections.some((s) => s.id === 'confidentiality')).toBe(false);
        expect(result.current.activeSections.some((s) => s.id === 'overview')).toBe(false);

        // Auto-optimize preserves custom_notes and enables differentials for high-value deals (> 50k)
        act(() => {
            result.current.autoOptimize();
        });
        expect(result.current.state.config.includeAISummary).toBe(true);
        expect(result.current.activeSections.some((s) => s.id === 'custom_notes')).toBe(true);
        expect(result.current.activeSections.some((s) => s.id === 'differentials')).toBe(true);

        // Reset restores initial defaults
        act(() => {
            result.current.reset();
        });
        expect(result.current.state.editableTexts.proposalTitle).toBe(
            'Proposta: Cluster Virtualização',
        );
        expect(result.current.state.config.isPriceStudy).toBe(false);
    });

    it('hydrates saved initialData and preserves saved activeSections order', () => {
        const { result } = renderHook(() =>
            useProposalEditorState(dealWithMix, {
                editableTexts: { proposalTitle: 'Título Salvo' },
                config: { allowSignature: true },
                aiSummary: 'Resumo salvo no banco.',
                activeSections: ['investment', 'cover'],
            }),
        );

        expect(result.current.state.editableTexts.proposalTitle).toBe('Título Salvo');
        expect(result.current.state.config.allowSignature).toBe(true);
        expect(result.current.state.aiSummary).toBe('Resumo salvo no banco.');
        expect(result.current.activeSections.map((s) => s.id)).toEqual(['investment', 'cover']);
    });
});

describe('useActivities', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('loads, creates, updates, and deletes activities with toast feedback', async () => {
        const first = makeActivity({ id: 'act-1', title: 'Ligação inicial' });
        const second = makeActivity({ id: 'act-2', title: 'Reunião técnica' });

        mocks.getActivities
            .mockResolvedValueOnce([first])
            .mockResolvedValueOnce([first, second])
            .mockResolvedValueOnce([first, { ...second, status: 'completed' }])
            .mockResolvedValueOnce([first]);
        mocks.createActivity.mockResolvedValue(second);
        mocks.updateActivity.mockResolvedValue(undefined);
        mocks.deleteActivity.mockResolvedValue(undefined);

        const { result } = renderHook(() => useActivities());

        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.activities).toEqual([first]);

        await act(async () => {
            const created = await result.current.addActivity({
                type: 'meeting',
                title: 'Reunião técnica',
                status: 'pending',
                priority: 'medium',
                assignedTo: 'user-1',
            });
            expect(created).toEqual(second);
        });
        expect(mocks.toastSuccess).toHaveBeenCalledWith('Activity created successfully');
        expect(result.current.activities).toHaveLength(2);

        await act(async () => {
            const ok = await result.current.updateActivity('act-2', { status: 'completed' });
            expect(ok).toBe(true);
        });
        expect(mocks.toastSuccess).toHaveBeenCalledWith('Activity updated successfully');

        await act(async () => {
            const ok = await result.current.deleteActivity('act-2');
            expect(ok).toBe(true);
        });
        expect(mocks.toastSuccess).toHaveBeenCalledWith('Activity deleted successfully');
        expect(result.current.activities).toEqual([first]);
    });

    it('surfaces load and mutation errors via error state and toast.error', async () => {
        mocks.getActivities.mockRejectedValueOnce(new Error('DB timeout'));
        mocks.createActivity.mockRejectedValueOnce(new Error('Validação falhou'));
        mocks.deleteActivity.mockRejectedValueOnce(new Error('Registro bloqueado'));

        const { result } = renderHook(() => useActivities());
        await waitFor(() => expect(result.current.loading).toBe(false));

        expect(result.current.error).toBe('DB timeout');
        expect(mocks.toastError).toHaveBeenCalledWith('Failed to load activities');

        await act(async () => {
            const created = await result.current.addActivity({
                type: 'task',
                title: 'Tarefa',
                status: 'pending',
                priority: 'low',
                assignedTo: 'user-1',
            });
            expect(created).toBeNull();
        });
        expect(mocks.toastError).toHaveBeenCalledWith('Validação falhou');

        await act(async () => {
            const deleted = await result.current.deleteActivity('act-1');
            expect(deleted).toBe(false);
        });
        expect(mocks.toastError).toHaveBeenCalledWith('Registro bloqueado');
    });
});

describe('useSalesOrders', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('fetches and advances orders, and shows the reason of each failure', async () => {
        const order = makeSalesOrder();
        const updatedOrder = makeSalesOrder({ status: 'nf_emitida', revision: 2 });

        mocks.getSalesOrders
            .mockResolvedValueOnce([order])
            .mockRejectedValueOnce(new Error('Sem permissão para esta operação.'));
        mocks.updateSalesOrderStatus
            .mockResolvedValueOnce(updatedOrder)
            .mockRejectedValueOnce(new Error('O Pedido já está em "NF emitida".'));

        const { result } = renderHook(() => useSalesOrders());

        await act(async () => {
            expect(await result.current.fetchSalesOrders('deal-1')).toEqual([order]);
        });
        expect(mocks.getSalesOrders).toHaveBeenCalledWith('deal-1');
        expect(result.current.readError).toBeNull();

        await act(async () => {
            expect(await result.current.fetchSalesOrders('deal-1')).toBeNull();
        });
        expect(result.current.readError).toBe('Sem permissão para esta operação.');

        await act(async () => {
            expect(await result.current.updateOrderStatus(order, 'nf_emitida')).toEqual(updatedOrder);
        });
        expect(mocks.updateSalesOrderStatus).toHaveBeenCalledWith('so-1', { revision: 1, status: 'nf_emitida' });

        await act(async () => {
            expect(await result.current.updateOrderStatus(order, 'nf_emitida')).toBeNull();
        });
        expect(mocks.toastError).toHaveBeenCalledWith('O Pedido já está em "NF emitida".');
    });
});
