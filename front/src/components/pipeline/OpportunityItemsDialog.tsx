'use client';

import { useEffect, useId, useState } from 'react';
import { Pencil, Plus, Trash2, Upload } from 'lucide-react';
import type { OpportunityItemInput, OpportunityItemMutation, OpportunityItemRecord, OpportunityItemsSnapshot } from '@crm/back/contracts/opportunity-item';
import { listOpportunityItems, mutateOpportunityItems } from '@/api-clients/opportunities';
import { getAccounts } from '@/api-clients/customers';
import { FormDialogContent, FormDialogFields, FormDialogForm, FormDialogHeader, FormDialogFooter } from '@/components/layout/FormDialogComposition';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { ThemeInput, ThemeLabel, ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { formatCurrency } from '@crm/back/contracts/format';
import { QuoteImportPanel } from './QuoteImportPanel';

const categories = { hardware: 'Hardware', software: 'Software', services: 'Serviços' } as const;
const recurrence = { one_time: 'Única', monthly: 'Mensal', annual: 'Anual' } as const;
type Distributor = { id: string; name: string };
type ItemChange = Omit<Extract<OpportunityItemMutation, { action: 'add' }>, 'revision'>
    | Omit<Extract<OpportunityItemMutation, { action: 'edit' }>, 'revision'>
    | Omit<Extract<OpportunityItemMutation, { action: 'remove' }>, 'revision'>;

function asDecimal(cents?: number | null) {
    return cents == null ? '' : (cents / 100).toFixed(2);
}

function decimalInput(value: FormDataEntryValue | null): number | null {
    return value ? Math.round(Number(String(value)) * 100) : null;
}

function ItemForm({ item, items, distributors, disabled }: {
    item: OpportunityItemRecord | null;
    items: OpportunityItemRecord[];
    distributors: Distributor[];
    disabled: boolean;
}) {
    const id = useId();
    const [usd, setUsd] = useState(item?.is_usd ?? false);
    const [useMargin, setUseMargin] = useState(item ? item.margin_bps !== null : true);
    return (
        <fieldset disabled={disabled} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
                <ThemeLabel htmlFor={id + '-name'}>Nome do Item</ThemeLabel>
                <ThemeInput id={id + '-name'} name="name" defaultValue={item?.name} required maxLength={200} />
            </div>
            <div>
                <ThemeLabel htmlFor={id + '-quantity'}>Quantidade</ThemeLabel>
                <ThemeInput id={id + '-quantity'} name="quantity" type="number" min={1} max={100000} defaultValue={item?.quantity ?? 1} required />
            </div>
            <div>
                <ThemeLabel htmlFor={id + '-category'}>Categoria</ThemeLabel>
                <ThemeSelect id={id + '-category'} name="category" required={!item?.product_id} defaultValue={item?.category ?? ''}>
                    {!item?.category && <option value="">Selecione</option>}
                    {Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </ThemeSelect>
            </div>
            <div>
                <ThemeLabel htmlFor={id + '-recurrence'}>Recorrência</ThemeLabel>
                <ThemeSelect id={id + '-recurrence'} name="pricing_model" defaultValue={item?.pricing_model ?? 'one_time'}>
                    {Object.entries(recurrence).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </ThemeSelect>
            </div>
            <div>
                <ThemeLabel htmlFor={id + '-parent'}>Pacote</ThemeLabel>
                <ThemeSelect id={id + '-parent'} name="parent_id" defaultValue={item?.parent_id ?? ''}>
                    <option value="">Sem pacote</option>
                    {items.filter(entry => entry.id !== item?.id).map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </ThemeSelect>
            </div>
            <div>
                <ThemeLabel htmlFor={id + '-distributor'}>Distribuidor</ThemeLabel>
                <ThemeSelect id={id + '-distributor'} name="distributor_id" defaultValue={item?.distributor_id ?? ''}>
                    <option value="">Sem Distribuidor</option>
                    {distributors.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </ThemeSelect>
            </div>
            <div>
                <ThemeLabel htmlFor={id + '-pricing'}>Formação do preço</ThemeLabel>
                <ThemeSelect id={id + '-pricing'} value={useMargin ? 'margin' : 'manual'} onChange={event => setUseMargin(event.target.value === 'margin')}>
                    <option value="margin">Por margem</option>
                    <option value="manual">Preço informado</option>
                </ThemeSelect>
            </div>
            <div>
                <ThemeLabel htmlFor={id + '-cost'}>Custo unitário (BRL)</ThemeLabel>
                <ThemeInput id={id + '-cost'} name="cost" type="number" min="0" step="0.01" defaultValue={asDecimal(item?.cost_cents)} />
            </div>
            {useMargin ? (
                <div key="margin">
                    <ThemeLabel htmlFor={id + '-margin'}>Margem (%)</ThemeLabel>
                    <ThemeInput id={id + '-margin'} name="margin" type="number" max="99.99" min="-10000" step="0.01" required defaultValue={asDecimal(item?.margin_bps)} />
                </div>
            ) : (
                <div key="price">
                    <ThemeLabel htmlFor={id + '-price'}>Preço unitário (BRL)</ThemeLabel>
                    <ThemeInput id={id + '-price'} name="explicit_price" type="number" min="0" step="0.01" required defaultValue={asDecimal(item?.explicit_price_cents)} />
                </div>
            )}
            <div>
                <ThemeLabel htmlFor={id + '-rate'}>Câmbio do Item (BRL por USD)</ThemeLabel>
                <ThemeInput id={id + '-rate'} name="exchange_rate" type="number" min="0.000001" max="999999.999999"
                    step="0.000001" defaultValue={item?.exchange_rate ?? ''} />
            </div>
            <div>
                <ThemeLabel htmlFor={id + '-usd-cost'}>Custo unitário (USD)</ThemeLabel>
                <ThemeInput id={id + '-usd-cost'} name="usd_cost" type="number" min="0" step="0.01" disabled={!usd} defaultValue={asDecimal(item?.usd_cost_cents)} />
            </div>
            <label className="flex items-center gap-2 ds-type-body">
                <input type="checkbox" name="is_optional" defaultChecked={item?.is_optional} /> Item opcional
            </label>
            <label className="flex items-center gap-2 ds-type-body">
                <input type="checkbox" name="is_bid" defaultChecked={item?.is_bid} /> Item BID
            </label>
            <label className="flex items-center gap-2 ds-type-body">
                <input type="checkbox" name="is_usd" checked={usd} onChange={event => setUsd(event.target.checked)} /> Custo em USD
            </label>
            <label className="flex items-center gap-2 ds-type-body">
                <input type="checkbox" name="present_in_usd" disabled={!usd} defaultChecked={item?.present_in_usd} /> Apresentar preço em USD
            </label>
        </fieldset>
    );
}

export function OpportunityItemsDialog({ deal, editable, onClose, onSaved }: {
    deal: { id: string; title: string };
    editable: boolean;
    onClose: () => void;
    onSaved: () => void;
}) {
    const [snapshot, setSnapshot] = useState<OpportunityItemsSnapshot | null>(null);
    const [distributors, setDistributors] = useState<Distributor[]>([]);
    const [draft, setDraft] = useState<OpportunityItemRecord | null | undefined>(undefined);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [loadVersion, setLoadVersion] = useState(0);
    const [importing, setImporting] = useState(false);

    useEffect(() => {
        let active = true;
        const accountRequest = editable ? getAccounts() : Promise.resolve([]);
        void Promise.all([listOpportunityItems(deal.id), accountRequest])
            .then(([next, accounts]) => {
                if (!active) return;
                setSnapshot(next);
                setDistributors(accounts.filter(row => row.relationship_type === 'Distribuidor'));
            })
            .catch((reason: unknown) => {
                if (active) setError(reason instanceof Error ? reason.message : 'Não foi possível carregar os Itens.');
            });
        return () => { active = false; };
    }, [deal.id, editable, loadVersion]);

    async function save(change: ItemChange) {
        if (!snapshot || busy) return;
        setError('');
        setBusy(true);
        try {
            const next = await mutateOpportunityItems(deal.id, { ...change, revision: snapshot.revision });
            setSnapshot(next);
            setDraft(undefined);
            onSaved();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'Não foi possível salvar o Item.');
        } finally {
            setBusy(false);
        }
    }

    function submit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (draft === undefined) return;
        const fields = new FormData(event.currentTarget);
        const optional = (name: string) => String(fields.get(name) ?? '') || null;
        const item: OpportunityItemInput = {
            name: String(fields.get('name') ?? ''),
            quantity: Number(fields.get('quantity')),
            pricing_model: String(fields.get('pricing_model')) as OpportunityItemInput['pricing_model'],
            parent_id: optional('parent_id'),
            distributor_id: optional('distributor_id'),
            is_optional: fields.has('is_optional'),
            category: optional('category') as OpportunityItemInput['category'],
            is_bid: fields.has('is_bid'),
            is_usd: fields.has('is_usd'),
            present_in_usd: fields.has('present_in_usd'),
            cost_cents: decimalInput(fields.get('cost')),
            usd_cost_cents: fields.has('is_usd') ? decimalInput(fields.get('usd_cost')) : draft?.usd_cost_cents ?? null,
            exchange_rate: optional('exchange_rate'),
            margin_bps: decimalInput(fields.get('margin')),
            explicit_price_cents: decimalInput(fields.get('explicit_price')),
        };
        void save(draft ? { action: 'edit', id: draft.id, item } : { action: 'add', item });
    }

    return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
        <FormDialogContent width="wide">
            <FormDialogHeader title="Itens da oportunidade" description={deal.title} />
            <FormDialogForm onSubmit={submit}>
                <FormDialogFields>
                    {error && <div role="alert" className="flex flex-wrap items-center gap-2 ds-type-body text-destructive-readable">
                        <span>{error}</span>
                        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => {
                            setError('');
                            setSnapshot(null);
                            setDraft(undefined);
                            setLoadVersion(current => current + 1);
                        }}>Recarregar itens</Button>
                    </div>}
                    {!snapshot && !error && <p role="status">Carregando Itens…</p>}
                    {snapshot && <>
                        <p className="ds-type-emphasis" aria-live="polite">
                            Valor da oportunidade {formatCurrency(snapshot.value_cents / 100, { currency: snapshot.currency })}
                        </p>
                        <div className="overflow-x-auto">
                            <table aria-label="Itens" className="w-full text-left ds-type-table">
                                <thead className="bg-muted/40">
                                    <tr><th scope="col">Item</th><th scope="col">Quantidade</th><th scope="col">Recorrência</th>
                                        <th scope="col">Preço unitário (BRL)</th>{editable && <th scope="col">Ações</th>}</tr>
                                </thead>
                                <tbody className="divide-y divide-border">
                                    {snapshot.items.map(item => <tr key={item.id}>
                                        <td className="py-2">
                                            {item.name}
                                            {item.is_optional && <span className="block ds-type-metadata text-muted-foreground">Opcional</span>}
                                            {item.parent_id && <span className="block ds-type-metadata text-muted-foreground">
                                                Pacote {snapshot.items.find(parent => parent.id === item.parent_id)?.name}
                                            </span>}
                                        </td>
                                        <td>{item.quantity}</td><td>{recurrence[item.pricing_model]}</td>
                                        <td>{formatCurrency(item.unit_price_cents / 100)}</td>
                                        {editable && <td><RowActionsMenu label={'Ações do Item ' + item.name} disabled={busy} actions={[
                                            { label: 'Editar', icon: Pencil, onAction: () => setDraft(item) },
                                            { label: 'Remover', icon: Trash2, destructive: true, onAction: () => {
                                                if (window.confirm('Remover o Item ' + item.name + '?')) void save({ action: 'remove', id: item.id });
                                            } },
                                        ]} /></td>}
                                    </tr>)}
                                </tbody>
                            </table>
                            {!snapshot.items.length && <p className="py-3 ds-type-body text-muted-foreground">Nenhum Item cadastrado.</p>}
                        </div>
                        {editable && draft === undefined && !importing && <div className="flex flex-wrap gap-2">
                            <Button type="button" variant="outline" disabled={busy} onClick={() => setDraft(null)}>
                                <Plus aria-hidden="true" /> Adicionar Item
                            </Button>
                            <Button type="button" variant="outline" disabled={busy} onClick={() => setImporting(true)}>
                                <Upload aria-hidden="true" /> Importar cotação
                            </Button>
                        </div>}
                        {editable && importing && <QuoteImportPanel dealId={deal.id} revision={snapshot.revision}
                            onBusyChange={setBusy} onClose={() => setImporting(false)} onImported={report => {
                                setSnapshot(report.snapshot);
                                if (report.imported) onSaved();
                            }} />}
                        {editable && draft !== undefined && <ItemForm key={draft?.id ?? 'new'} item={draft} items={snapshot.items} distributors={distributors} disabled={busy} />}
                    </>}
                </FormDialogFields>
                <FormDialogFooter>
                    <Button type="button" variant="ghost" disabled={busy} onClick={draft === undefined ? onClose : () => setDraft(undefined)}>
                        {draft === undefined ? 'Fechar' : 'Cancelar edição'}
                    </Button>
                    {draft !== undefined && <Button type="submit" disabled={busy}>{busy ? 'Salvando…' : 'Salvar Item'}</Button>}
                </FormDialogFooter>
            </FormDialogForm>
        </FormDialogContent>
    </Dialog>;
}
