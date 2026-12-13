import type { Account, AccountBranch } from '@crm/back/contracts/account';

export const CUSTOMER_SEGMENTS = [
    { value: 'Geral', label: 'Geral' },
    { value: 'Tecnologia', label: 'Tecnologia' },
    { value: 'Varejo', label: 'Varejo' },
    { value: 'Financeiro', label: 'Financeiro' },
    { value: 'Industria', label: 'Indústria' },
] as const;

export const CUSTOMER_RELATIONSHIP_TYPES = [
    { value: 'Cliente', label: 'Cliente' },
    { value: 'Parceiro', label: 'Parceiro' },
    { value: 'Fornecedor', label: 'Fornecedor' },
    { value: 'Distribuidor', label: 'Distribuidor' },
    { value: 'Fabricante', label: 'Fabricante' },
] as const;

export const CUSTOMER_STATUSES: ReadonlyArray<{ value: Account['status']; label: string }> = [
    { value: 'Ativo', label: 'Ativo' },
    { value: 'Inativo', label: 'Inativo' },
];

export function createEmptyCustomerFormData(): Partial<Account> {
    return {
        name: '',
        cnpj: '',
        ie: '',
        phone: '',
        segment: 'Geral',
        status: 'Ativo',
        zip: '',
        street: '',
        number: '',
        complement: '',
        neighborhood: '',
        city: '',
        state: '',
        contacts: [],
        branches: [],
        tags: [],
        relationship_type: 'Cliente',
        payment_terms: '',
        description: '',
    };
}

export function createEmptyBranch(): AccountBranch {
    return {
        id: Math.random().toString(36).slice(2, 11),
        name: '',
        zip: '',
        street: '',
        number: '',
        complement: '',
        neighborhood: '',
        city: '',
        state: '',
        cnpj: '',
        ie: '',
        phone: '',
        payment_terms: '',
    };
}
