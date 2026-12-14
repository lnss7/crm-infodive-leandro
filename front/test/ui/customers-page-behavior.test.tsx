import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Permission } from '@crm/back/contracts/auth';
import type { Account } from '@crm/back/contracts/account';
import { RpcClientError } from '@/api-clients/rpc-client';

const mocks = vi.hoisted(() => ({
    profile: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', role: 'vendedor' },
    permissions: [] as Permission[],
    getAccounts: vi.fn(),
    listAccountSellers: vi.fn(),
    transferAccount: vi.fn(),
    deleteAccount: vi.fn(),
    importAccounts: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
}));

vi.mock('next/navigation', () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/hooks/usePermissions', () => ({
    usePermissions: () => ({ can: (permission: Permission) => mocks.permissions.includes(permission), profile: mocks.profile }),
}));
vi.mock('@/api-clients/customers', () => ({
    getAccounts: mocks.getAccounts,
    listAccountSellers: mocks.listAccountSellers,
    transferAccount: mocks.transferAccount,
    deleteAccount: mocks.deleteAccount,
    importAccounts: mocks.importAccounts,
    createAccount: vi.fn(),
    updateAccount: vi.fn(),
    updateAccountBilling: vi.fn(),
    getAccountDocuments: vi.fn().mockResolvedValue([]),
    uploadAccountDocument: vi.fn(),
    getAccountDocumentSignedUrl: vi.fn(),
    deleteAccountDocument: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError, warning: vi.fn() } }));

import CustomersClientPage from '@/app/(dashboard)/customers/client-page';

const sampleAccount: Account = {
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    organization_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    revision: 0,
    name: 'Empresa Sintética SA',
    cnpj: '11.222.333/0001-81',
    ie: '123',
    segment: 'Tecnologia',
    relationship_type: 'Cliente',
    status: 'Ativo',
    zip: '01310-100',
    street: 'Av. Paulista',
    number: '100',
    neighborhood: 'Bela Vista',
    city: 'São Paulo',
    state: 'SP',
    contacts: [],
    branches: [],
    tags: [],
};

describe('CustomersClientPage new-DB loading and role-gated actions (Story 5.1)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.permissions = [];
    });
    afterEach(() => cleanup());

    it('renders a real error alert instead of an empty list when getAccounts fails with CRM_UNAUTHENTICATED', async () => {
        mocks.permissions = ['clients:read', 'clients:create', 'clients:edit'];
        mocks.getAccounts.mockRejectedValueOnce(new RpcClientError('CRM_UNAUTHENTICATED'));

        render(<CustomersClientPage />);

        expect(await screen.findByRole('alert')).toHaveTextContent('Sessão inválida');
        expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeEnabled();
        expect(screen.queryByText('Nenhuma empresa encontrada')).not.toBeInTheDocument();
    });

    it('keeps the Companies CSV disabled with the release 1 reason', () => {
        mocks.permissions = ['clients:read'];
        mocks.getAccounts.mockResolvedValueOnce([sampleAccount]);
        render(<CustomersClientPage initialAccounts={[sampleAccount]} />);

        expect(screen.getByRole('heading', { name: 'Empresas' })).toBeInTheDocument();
        const csv = screen.getByRole('button', { name: /exportação CSV de Empresas indisponível/i });
        expect(csv).toBeDisabled();
        expect(csv).toHaveAttribute('title', 'A exportação de Empresas não existe na release 1');
    });

    it('hides create and import actions for Operations while keeping accounts readable', async () => {
        mocks.permissions = ['clients:read', 'clients:view_all', 'clients:edit_billing'];
        mocks.getAccounts.mockResolvedValueOnce([sampleAccount]);

        render(<CustomersClientPage />);

        await waitFor(() => expect(screen.getByText('Empresa Sintética SA')).toBeInTheDocument());
        expect(screen.queryByRole('button', { name: /Novo Cadastro/i })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Importar Planilha/i })).not.toBeInTheDocument();
    });

    it('exposes create action for Seller and loads accounts from the new API', async () => {
        mocks.permissions = ['clients:read', 'clients:view_all', 'clients:create', 'clients:edit'];
        mocks.getAccounts.mockResolvedValueOnce([sampleAccount]);

        render(<CustomersClientPage />);

        await waitFor(() => expect(screen.getByText('Empresa Sintética SA')).toBeInTheDocument());
        expect(screen.getByRole('button', { name: /Novo Cadastro/i })).toBeEnabled();
    });

    it('updates the responsible seller after a confirmed transfer and removes the former seller’s action', async () => {
        mocks.permissions = ['clients:read', 'clients:edit', 'clients:transfer'];
        const owned = { ...sampleAccount, responsible_seller_id: mocks.profile.id, responsible_seller_name: 'Vendedora atual' };
        const next = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Novo vendedor' };
        mocks.listAccountSellers.mockResolvedValue([{ id: mocks.profile.id, name: 'Vendedora atual' }, next]);
        mocks.transferAccount.mockResolvedValue({
            ...owned, responsible_seller_id: next.id, responsible_seller_name: next.name, revision: 1,
        });
        const user = userEvent.setup();
        render(<CustomersClientPage initialAccounts={[owned]} />);

        await user.click(screen.getByRole('button', { name: /Abrir empresa/ }));
        await user.click(screen.getByRole('button', { name: 'Transferir Conta' }));
        const seller = await screen.findByRole('combobox', { name: 'Novo vendedor responsável' });
        await user.selectOptions(seller, next.id);
        await user.click(screen.getByRole('button', { name: 'Confirmar transferência' }));

        expect(mocks.transferAccount).toHaveBeenCalledWith({ id: owned.id, revision: 0, seller_id: next.id });
        expect(await screen.findByText(next.name)).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Transferir Conta' })).not.toBeInTheDocument();
    });

    it('opens the spreadsheet import for Admin', async () => {
        mocks.permissions = ['clients:read', 'clients:create', 'clients:edit', 'clients:import'];
        mocks.getAccounts.mockResolvedValueOnce([sampleAccount]);
        const user = userEvent.setup();

        render(<CustomersClientPage />);

        await user.click(await screen.findByRole('button', { name: 'Importar Planilha' }));
        expect(await screen.findByRole('dialog', { name: /Importar Empresas por Planilha/ })).toBeVisible();
    });

    it('does not offer the import to a Seller, who can create but not import', async () => {
        mocks.permissions = ['clients:read', 'clients:create', 'clients:edit'];
        mocks.getAccounts.mockResolvedValueOnce([sampleAccount]);

        render(<CustomersClientPage />);

        await screen.findByText('Empresa Sintética SA');
        expect(screen.queryByRole('button', { name: /Importar Planilha/i })).not.toBeInTheDocument();
    });

    it('reloads the list after an import', async () => {
        mocks.permissions = ['clients:read', 'clients:create', 'clients:edit', 'clients:import'];
        mocks.getAccounts
            .mockResolvedValueOnce([sampleAccount])
            .mockResolvedValueOnce([sampleAccount, { ...sampleAccount, id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Conta Importada' }]);
        mocks.importAccounts.mockResolvedValueOnce({ created: 1, updated: 0, failed: 0, errors: [] });
        const user = userEvent.setup();

        render(<CustomersClientPage />);

        await user.click(await screen.findByRole('button', { name: 'Importar Planilha' }));
        const dialog = await screen.findByRole('dialog', { name: /Importar Empresas por Planilha/ });
        const input = dialog.querySelector('input[type="file"]') as HTMLInputElement;
        await user.upload(input, new File(['Razão Social,CNPJ\nConta Importada,11.222.333/0001-81'], 'contas.csv', { type: 'text/csv' }));
        await user.click(screen.getByRole('button', { name: 'Ler Planilha' }));
        await user.click(await screen.findByRole('button', { name: 'Ver Prévia' }));
        await user.click(await screen.findByRole('button', { name: 'Confirmar e Importar' }));

        expect(await screen.findByText('Conta Importada')).toBeInTheDocument();
        expect(mocks.importAccounts).toHaveBeenCalledWith([{ name: 'Conta Importada', cnpj: '11.222.333/0001-81' }]);
    });
});
