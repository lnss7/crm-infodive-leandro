'use client';

import { useState } from 'react';
import type { Account, AccountSeller } from '@crm/back/contracts/account';
import { listAccountSellers, transferAccount } from '@/api-clients/customers';
import { WorkspacePanel, WorkspacePanelHeader } from '@/components/layout/WorkspaceComposition';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';

export function AccountSellerField({ account, onTransferred }: {
    account: Account;
    onTransferred?: (account: Account) => void;
}) {
    const [sellers, setSellers] = useState<AccountSeller[] | null>(null);
    const [sellerId, setSellerId] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function startTransfer() {
        setBusy(true);
        setError(null);
        try {
            const available = await listAccountSellers();
            setSellers(available.filter(({ id }) => id !== account.responsible_seller_id));
            setSellerId('');
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Não foi possível carregar os vendedores.');
        } finally {
            setBusy(false);
        }
    }

    async function saveTransfer() {
        if (!onTransferred || account.revision === undefined || !sellerId) return;
        setBusy(true);
        setError(null);
        try {
            const saved = await transferAccount({ id: account.id, revision: account.revision, seller_id: sellerId });
            setSellers(null);
            onTransferred(saved);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Não foi possível transferir a Conta.');
        } finally {
            setBusy(false);
        }
    }

    return (
        <WorkspacePanel span="half">
            <WorkspacePanelHeader title="Vendedor responsável" as="h3" />
            <p>{account.responsible_seller_name ?? (account.responsible_seller_id ? 'Vendedor atribuído' : 'Sem responsável')}</p>
            {onTransferred && (sellers ? (
                <div className="space-y-2">
                    {sellers.length > 0 ? (
                        <NativeSelect className="ds-type-control" aria-label="Novo vendedor responsável" value={sellerId} disabled={busy}
                            onChange={(event) => setSellerId(event.target.value)}>
                            <option value="">Selecione um vendedor</option>
                            {sellers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                        </NativeSelect>
                    ) : <p>Nenhum outro vendedor ativo disponível.</p>}
                    <div className="flex flex-wrap gap-2">
                        <Button type="button" disabled={busy || !sellerId} onClick={() => void saveTransfer()}>
                            {account.responsible_seller_id ? 'Confirmar transferência' : 'Confirmar atribuição'}
                        </Button>
                        <Button type="button" variant="outline" disabled={busy} onClick={() => { setSellers(null); setError(null); }}>
                            Cancelar
                        </Button>
                    </div>
                </div>
            ) : (
                <Button type="button" variant="outline" disabled={busy} onClick={() => void startTransfer()}>
                    {account.responsible_seller_id ? 'Transferir Conta' : 'Atribuir vendedor'}
                </Button>
            ))}
            {error && <p role="alert" className="text-destructive-readable">{error}</p>}
        </WorkspacePanel>
    );
}
