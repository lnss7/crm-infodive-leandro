'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import type {
    Account,
    AccountBillingUpdateInput,
    AccountBranch,
    AccountBranchInput,
    AccountCreateInput,
    AccountRelationshipType,
    AccountUpdateInput,
} from '@crm/back/contracts/account';
import { createAccount, updateAccount, updateAccountBilling } from '@/api-clients/customers';
import { CONFIG } from '@crm/back/contracts/config';
import {
    createEmptyBranch,
    createEmptyCustomerFormData,
} from './customer-form-helpers';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeNullable(value: string | null | undefined): string | null {
    const trimmed = (value ?? '').trim();
    return trimmed ? trimmed : null;
}

function buildBranchInput(branch: AccountBranch): AccountBranchInput {
    return {
        ...(UUID_RE.test(branch.id) ? { id: branch.id } : {}),
        name: (branch.name ?? '').trim(),
        cnpj: normalizeNullable(branch.cnpj),
        ie: (branch.ie ?? '').trim(),
        phone: normalizeNullable(branch.phone),
        zip: normalizeNullable(branch.zip),
        street: (branch.street ?? '').trim(),
        number: (branch.number ?? '').trim(),
        complement: (branch.complement ?? '').trim(),
        neighborhood: (branch.neighborhood ?? '').trim(),
        city: (branch.city ?? '').trim(),
        state: (branch.state ?? '').trim().toUpperCase(),
        payment_terms: (branch.payment_terms ?? '').trim(),
    };
}

function buildCreateInput(formData: Partial<Account>): AccountCreateInput {
    return {
        name: (formData.name ?? '').trim(),
        cnpj: normalizeNullable(formData.cnpj),
        ie: (formData.ie ?? '').trim(),
        segment: (formData.segment ?? 'Geral').trim() || 'Geral',
        relationship_type: (formData.relationship_type as AccountRelationshipType | undefined) ?? 'Cliente',
        status: formData.status === 'Inativo' ? 'Inativo' : 'Ativo',
        phone: normalizeNullable(formData.phone),
        zip: normalizeNullable(formData.zip),
        street: (formData.street ?? '').trim(),
        number: (formData.number ?? '').trim(),
        complement: (formData.complement ?? '').trim(),
        neighborhood: (formData.neighborhood ?? '').trim(),
        city: (formData.city ?? '').trim(),
        state: (formData.state ?? '').trim().toUpperCase(),
        payment_terms: (formData.payment_terms ?? '').trim(),
        tags: formData.tags ?? [],
        description: (formData.description ?? '').trim(),
        branches: (formData.branches ?? []).map(buildBranchInput),
    };
}

function buildBillingUpdateInput(customer: Account, formData: Partial<Account>): AccountBillingUpdateInput {
    return {
        id: customer.id,
        revision: customer.revision ?? 0,
        cnpj: normalizeNullable(formData.cnpj),
        ie: (formData.ie ?? '').trim(),
        zip: normalizeNullable(formData.zip),
        street: (formData.street ?? '').trim(),
        number: (formData.number ?? '').trim(),
        complement: (formData.complement ?? '').trim(),
        neighborhood: (formData.neighborhood ?? '').trim(),
        city: (formData.city ?? '').trim(),
        state: (formData.state ?? '').trim().toUpperCase(),
        payment_terms: (formData.payment_terms ?? '').trim(),
        branches: (formData.branches ?? [])
            .filter((branch) => UUID_RE.test(branch.id))
            .map((branch) => ({
                id: branch.id,
                cnpj: normalizeNullable(branch.cnpj),
                ie: (branch.ie ?? '').trim(),
                zip: normalizeNullable(branch.zip),
                street: (branch.street ?? '').trim(),
                number: (branch.number ?? '').trim(),
                complement: (branch.complement ?? '').trim(),
                neighborhood: (branch.neighborhood ?? '').trim(),
                city: (branch.city ?? '').trim(),
                state: (branch.state ?? '').trim().toUpperCase(),
                payment_terms: (branch.payment_terms ?? '').trim(),
            })),
    };
}

interface UseCustomerFormStateOptions {
    open: boolean;
    customer?: Account | null;
    billingOnly?: boolean;
    onOpenChange: (open: boolean) => void;
    onSaved?: (account: Account) => void;
}

export function useCustomerFormState({
    open,
    customer,
    billingOnly = false,
    onOpenChange,
    onSaved,
}: UseCustomerFormStateOptions) {
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const saveInFlight = useRef(false);
    const saveErrorRef = useRef<HTMLDivElement>(null);
    const [loadingCep, setLoadingCep] = useState(false);
    const [formData, setFormData] = useState<Partial<Account>>(() =>
        customer ? { ...customer } : createEmptyCustomerFormData(),
    );
    const [newTag, setNewTag] = useState('');

    const resetKey = `${open ? 'open' : 'closed'}:${customer?.id ?? 'new'}:${customer?.revision ?? ''}`;
    const [syncedKey, setSyncedKey] = useState(resetKey);
    if (syncedKey !== resetKey) {
        setSyncedKey(resetKey);
        setSaveError(null);
        setFormData(customer ? { ...customer } : createEmptyCustomerFormData());
    }

    useEffect(() => {
        if (saveError) saveErrorRef.current?.focus();
    }, [saveError]);

    const handleCepSearch = async () => {
        if (!formData.zip || formData.zip.length < 8) return;
        setLoadingCep(true);
        try {
            const cleanZip = formData.zip.replace(/\D/g, '');
            const res = await fetch(`${CONFIG.API.VIACEP}/${cleanZip}/json/`);
            const data = await res.json();
            if (!data.erro) {
                setFormData((prev) => ({
                    ...prev,
                    street: data.logradouro,
                    neighborhood: data.bairro,
                    city: data.localidade,
                    state: data.uf,
                }));
            }
        } catch {
            toast.error('Não foi possível consultar o CEP.');
        } finally {
            setLoadingCep(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (saveInFlight.current) return;
        saveInFlight.current = true;
        setLoading(true);
        setSaveError(null);
        try {
            let saved: Account;
            if (customer) {
                if (billingOnly) {
                    saved = await updateAccountBilling(buildBillingUpdateInput(customer, formData));
                } else {
                    const updateInput: AccountUpdateInput = {
                        ...buildCreateInput(formData),
                        id: customer.id,
                        revision: customer.revision ?? 0,
                    };
                    saved = await updateAccount(updateInput);
                }
            } else {
                saved = await createAccount(buildCreateInput(formData));
            }
            onSaved?.(saved);
            toast.success(customer ? 'Conta atualizada.' : 'Conta cadastrada.');
            onOpenChange(false);
            router.refresh();
        } catch (error: unknown) {
            const message = error instanceof Error && error.message.trim()
                ? error.message
                : 'Não foi possível confirmar a gravação. Revise o cadastro antes de tentar novamente.';
            setSaveError(message);
        } finally {
            saveInFlight.current = false;
            setLoading(false);
        }
    };

    const addBranch = () => {
        const newBranch = createEmptyBranch();
        setFormData((prev) => ({ ...prev, branches: [...(prev.branches || []), newBranch] }));
    };

    const updateBranch = (id: string, field: keyof AccountBranch, value: string) => {
        setFormData((prev) => ({
            ...prev,
            branches: prev.branches?.map((b) => (b.id === id ? { ...b, [field]: value } : b)),
        }));
    };

    const removeBranch = (id: string) => {
        setFormData((prev) => ({
            ...prev,
            branches: prev.branches?.filter((b) => b.id !== id),
        }));
    };

    const addTag = () => {
        if (!newTag.trim()) return;
        setFormData((prev) => ({
            ...prev,
            tags: [...(prev.tags || []), newTag.trim()],
        }));
        setNewTag('');
    };

    const removeTag = (tag: string) => {
        setFormData((prev) => ({
            ...prev,
            tags: prev.tags?.filter((t) => t !== tag),
        }));
    };

    return {
        loading,
        saveError,
        saveInFlight,
        saveErrorRef,
        loadingCep,
        formData,
        setFormData,
        newTag,
        setNewTag,
        handleCepSearch,
        handleSubmit,
        addBranch,
        updateBranch,
        removeBranch,
        addTag,
        removeTag,
    };
}
