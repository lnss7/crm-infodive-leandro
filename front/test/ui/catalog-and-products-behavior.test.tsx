import { permissionsForRole } from '../../../back/src/domain/permission-matrix';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContextType, Profile } from '@crm/back/contracts/auth';
import type { Product } from '@crm/back/contracts/product';
import { AuthContext } from '@/components/providers/AuthProvider';
import { useProducts } from '@/hooks/useProducts';

const mocks = vi.hoisted(() => ({
    getProducts: vi.fn(),
}));

vi.mock('@/api-clients/products', () => ({
    getProducts: mocks.getProducts,
}));

function makeAuth(userId: string, organizationId: string): AuthContextType {
    const profile: Profile = {
        id: userId,
        full_name: 'Usuário QA',
        avatar_url: null,
        role: 'vendedor',
        organization_id: organizationId,
    };
    return {
        user: { id: userId, email: `${userId}@example.invalid` },
        profile,
        loading: false,
        isAdmin: false,
        permissions: permissionsForRole('vendedor'),
        signOut: async () => undefined,
    };
}

function makeProduct(overrides: Partial<Product> = {}): Product {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        organization_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        name: 'Servidor Rack QA 2U',
        sku: 'QA-SRV-2U',
        brand: 'Fabricante QA',
        category: 'Hardware',
        subcategory: 'Servidores',
        description: 'Servidor sintético para teste',
        ...overrides,
    };
}

function ProductsProbe() {
    const { products, loading, error } = useProducts();
    return (
        <div>
            <span data-testid="loading">{String(loading)}</span>
            <span data-testid="error">{error ?? 'none'}</span>
            <ul data-testid="products">
                {products.map((p) => (
                    <li key={p.id}>{p.sku}</li>
                ))}
            </ul>
        </div>
    );
}

describe('useProducts tenant isolation and fresh catalog reads', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('re-fetches catalog when user/organization changes and never leaks prior tenant data', async () => {
        const orgA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const orgB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
        mocks.getProducts
            .mockResolvedValueOnce([makeProduct({ id: 'p-a', organization_id: orgA, sku: 'ORG-A-001' })])
            .mockResolvedValueOnce([makeProduct({ id: 'p-b', organization_id: orgB, sku: 'ORG-B-001' })]);

        const { rerender } = render(
            <AuthContext.Provider value={makeAuth('user-a', orgA)}>
                <ProductsProbe />
            </AuthContext.Provider>,
        );

        await waitFor(() => expect(screen.getByText('ORG-A-001')).toBeInTheDocument());
        expect(mocks.getProducts).toHaveBeenCalledTimes(1);

        rerender(
            <AuthContext.Provider value={makeAuth('user-b', orgB)}>
                <ProductsProbe />
            </AuthContext.Provider>,
        );

        await waitFor(() => expect(screen.getByText('ORG-B-001')).toBeInTheDocument());
        expect(screen.queryByText('ORG-A-001')).not.toBeInTheDocument();
        expect(mocks.getProducts).toHaveBeenCalledTimes(2);
    });

    it('rejects catalog responses containing records from another organization', async () => {
        const orgA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const orgB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
        mocks.getProducts.mockResolvedValueOnce([
            makeProduct({ id: 'p-cross', organization_id: orgB, sku: 'LEAKED-001' }),
        ]);

        render(
            <AuthContext.Provider value={makeAuth('user-a', orgA)}>
                <ProductsProbe />
            </AuthContext.Provider>,
        );

        await waitFor(() =>
            expect(screen.getByTestId('error')).toHaveTextContent(
                'Não foi possível confirmar o catálogo.',
            ),
        );
        expect(screen.queryByText('LEAKED-001')).not.toBeInTheDocument();
    });
});
