'use client';

import { useEffect, useId, useState } from 'react';
import type { CreateOpportunityInput, OpportunityRecord, OpportunityStageDefinition, OpenOpportunityStage } from '@crm/back/contracts/opportunity';
import { createOpportunity, updateOpportunity } from '@/api-clients/opportunities';
import { getAccounts } from '@/api-clients/customers';
import { Dialog } from '@/components/ui/dialog';
import { FormDialogContent, FormDialogHeader, FormDialogForm, FormDialogFields, FormDialogFooter } from '@/components/layout/FormDialogComposition';
import { ThemeInput, ThemeLabel, ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { Button } from '@/components/ui/button';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { DealActivitiesSection } from './DealActivitiesSection';

interface Props {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    deal?: OpportunityRecord | null;
    stages: readonly OpportunityStageDefinition[];
    onSaved: (deal: OpportunityRecord) => void;
}
function formValues(deal?: OpportunityRecord | null): CreateOpportunityInput {
    return {
        title: deal?.title ?? '', company: deal?.company ?? '', account_id: deal?.account_id ?? null,
        description: deal?.description ?? '', estimated_value: deal ? (deal.value_cents / 100).toFixed(2) : '0',
        currency: deal?.currency ?? 'BRL', stage: (deal?.stage ?? 'qualification') as OpenOpportunityStage,
        expected_close_date: deal?.expected_close_date ?? null,
    };
}
export function DealFormModal({ open, onOpenChange, deal, stages, onSaved }: Props) {
    const id = useId();
    const [form, setForm] = useState(() => formValues(deal));
    const [accounts, setAccounts] = useState<Array<{ id: string; name: string }>>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [accountsError, setAccountsError] = useState('');
    useEffect(() => {
        if (!open) return;
        setForm(formValues(deal)); setError(''); setAccountsError('');
        let active = true;
        void getAccounts().then((rows) => { if (active) setAccounts(rows); })
            .catch(() => { if (active) setAccountsError('Não foi possível carregar as Contas. Você pode informar a empresa.'); });
        return () => { active = false; };
    }, [open, deal]);
    const submit = async (event: React.FormEvent) => {
        event.preventDefault(); setBusy(true); setError('');
        try {
            const { estimated_value, currency, ...fields } = form;
            const saved = deal
                ? await updateOpportunity(deal.id, {
                    ...fields, revision: deal.revision, ...(deal.has_items ? {} : { estimated_value, currency }),
                })
                : await createOpportunity(form);
            onSaved(saved); onOpenChange(false);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Não foi possível salvar a oportunidade.');
        } finally { setBusy(false); }
    };
    return <Dialog open={open} onOpenChange={(value) => { if (!busy) onOpenChange(value); }}>
        <FormDialogContent width="compact">
            <FormDialogHeader title={deal ? 'Editar Oportunidade' : 'Nova Oportunidade'} description="Informe os dados da negociação." />
            <FormDialogForm onSubmit={submit}>
                {error && <p role="alert" className="ds-type-body text-destructive-readable">{error}</p>}
                {accountsError && <p role="status" className="ds-type-body text-muted-foreground">{accountsError}</p>}
                <FormDialogFields>
                    <div><ThemeLabel htmlFor={id + '-title'}>Título</ThemeLabel><ThemeInput id={id + '-title'} required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
                    <div><ThemeLabel htmlFor={id + '-account'}>Conta</ThemeLabel><ThemeSelect id={id + '-account'} value={form.account_id ?? ''} onChange={(e) => setForm({ ...form, account_id: e.target.value || null })}>
                        <option value="">Sem Conta vinculada</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                    </ThemeSelect></div>
                    {!form.account_id && <div><ThemeLabel htmlFor={id + '-company'}>Empresa</ThemeLabel><ThemeInput id={id + '-company'} required maxLength={200} value={form.company ?? ''} onChange={(e) => setForm({ ...form, company: e.target.value })} /></div>}
                    <div><ThemeLabel htmlFor={id + '-value'}>{deal?.has_items ? 'Valor dos Itens' : 'Valor estimado'}</ThemeLabel><ThemeInput id={id + '-value'} readOnly={deal?.has_items} inputMode="decimal" required pattern="[0-9]+([.,][0-9]{1,2})?" value={form.estimated_value} onChange={(e) => setForm({ ...form, estimated_value: e.target.value })} /></div>
                    <div><ThemeLabel htmlFor={id + '-currency'}>Moeda</ThemeLabel><ThemeSelect id={id + '-currency'} disabled={deal?.has_items} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value as 'BRL' | 'USD' })}><option value="BRL">BRL</option><option value="USD">USD</option></ThemeSelect></div>
                    <div><ThemeLabel htmlFor={id + '-stage'}>Etapa</ThemeLabel><ThemeSelect id={id + '-stage'} value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value as OpenOpportunityStage })}>
                        {stages.filter((stage) => stage.id !== 'won' && stage.id !== 'lost').map((stage) => <option key={stage.id} value={stage.id}>{stage.label}</option>)}
                    </ThemeSelect></div>
                    <div><ThemeLabel htmlFor={id + '-date'}>Previsão de fechamento</ThemeLabel><ThemeInput id={id + '-date'} type="date" value={form.expected_close_date ?? ''} onChange={(e) => setForm({ ...form, expected_close_date: e.target.value || null })} /></div>
                    <div><ThemeLabel htmlFor={id + '-description'}>Descrição</ThemeLabel><ThemeInput id={id + '-description'} maxLength={5000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
                </FormDialogFields>
                <FormDialogFooter><Button type="button" variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>Cancelar</Button><Button type="submit" disabled={busy}>{busy ? 'Salvando...' : 'Salvar oportunidade'}</Button></FormDialogFooter>
            </FormDialogForm>
            {open && deal && <PermissionGate permission="activities:read">
                <DealActivitiesSection key={deal.id} dealId={deal.id} />
            </PermissionGate>}
        </FormDialogContent>
    </Dialog>;
}
