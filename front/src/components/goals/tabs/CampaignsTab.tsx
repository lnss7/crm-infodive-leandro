'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { Campaign, CampaignCreate, CampaignList } from '@crm/back/contracts/campaign';
import { createCampaign, deleteCampaign, listCampaigns, updateCampaign } from '@/api-clients/campaigns';
import type { Product } from '@crm/back/contracts/product';
import { getProducts } from '@/api-clients/products';
import { usePermissions } from '@/hooks/usePermissions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { NativeSelect } from '@/components/ui/native-select';
import { Progress } from '@/components/ui/progress';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { Textarea } from '@/components/ui/textarea';
import { ThemeCurrencyInput } from '@/components/ui/theme/ThemeComponents';

type Currency = Campaign['currency'];
type ListedCampaign = CampaignList['campaigns'][number];

const formatCents = (cents: number, currency: Currency) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(cents / 100);
const formatDate = (date: string) => date.split('-').reverse().join('/');
const formatPercent = (bps: number) => `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(bps / 100)}%`;
const errorMessage = (error: unknown) =>
    error instanceof Error && error.message ? error.message : 'Não foi possível concluir. Tente novamente.';

const fieldsOf = ({ name, description, start_date, end_date, target_cents, currency, active, rule_type, product_id, extra_rate_bps, bonus_cents }: Campaign): CampaignCreate =>
    ({ name, description, start_date, end_date, target_cents, currency, active, rule_type, product_id, extra_rate_bps, bonus_cents });

export function CampaignsTab() {
    const { can } = usePermissions();
    if (!can('campaigns:read')) {
        return <p role="alert" className="ds-type-body text-destructive-readable">Sem permissão para visualizar Campanhas.</p>;
    }
    return <CampaignsWorkspace />;
}

function CampaignsWorkspace() {
    const { can } = usePermissions();
    const canCreate = can('campaigns:create');
    const canEdit = can('campaigns:edit');
    const canDelete = can('campaigns:delete');

    const [data, setData] = useState<CampaignList | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    /** `new` opens an empty form; a Campaign id opens that Campaign for editing. */
    const [editing, setEditing] = useState<string | null>(null);
    const latestRequest = useRef(0);

    const load = useCallback(() => {
        const request = ++latestRequest.current;
        return listCampaigns().then((result) => {
            if (request !== latestRequest.current) return;
            setLoadError(null);
            setData(result);
        }, (error: unknown) => {
            if (request !== latestRequest.current) return;
            setData(null);
            setLoadError(errorMessage(error));
        });
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    /** Returns whether the server accepted the write, so a form only closes on success. */
    const write = async (work: () => Promise<unknown>, success: string) => {
        let saved = false;
        try {
            await work();
            saved = true;
            toast.success(success);
        } catch (error) {
            toast.error(errorMessage(error));
        }
        await load();
        return saved;
    };

    const remove = (campaign: Campaign) => {
        if (!confirm(`Excluir a campanha ${campaign.name}?`)) return;
        void write(() => deleteCampaign(campaign.id, campaign.revision), 'Campanha excluída.');
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h2 className="ds-type-section-title text-foreground">Campanhas</h2>
                    <p className="ds-type-metadata text-muted-foreground mt-1">
                        {canCreate ? 'Crie Campanhas com período e objetivo e acompanhe o time.' : 'Campanhas ativas e a sua contribuição.'}
                    </p>
                </div>
                {canCreate && editing !== 'new' && (
                    <Button type="button" onClick={() => setEditing('new')}>
                        <Plus aria-hidden="true" /> Nova campanha
                    </Button>
                )}
            </div>

            <p className="rounded-[var(--radius-panel)] border border-border bg-surface-subtle p-3 ds-type-metadata text-muted-foreground">
                O realizado soma as Oportunidades ganhas dentro do período, na moeda da Campanha.
                {data?.scope === 'own' && ' Você vê a sua contribuição; o total do time é visível ao Admin.'}
            </p>

            {editing === 'new' && (
                <CampaignForm
                    title="Nova campanha"
                    onCancel={() => setEditing(null)}
                    onSubmit={async (fields) => {
                        if (await write(() => createCampaign(fields), 'Campanha criada.')) setEditing(null);
                    }}
                />
            )}

            {loadError ? (
                <div className="flex flex-col items-start gap-2">
                    <p role="alert" className="ds-type-body text-destructive-readable">{loadError}</p>
                    <Button type="button" variant="outline" onClick={() => {
                        setLoadError(null);
                        void load();
                    }}>Tentar novamente</Button>
                </div>
            ) : !data ? (
                <LoadingSpinner />
            ) : data.campaigns.length === 0 ? (
                <p className="ds-type-body text-muted-foreground">
                    {canCreate ? 'Nenhuma campanha cadastrada.' : 'Nenhuma campanha ativa.'}
                </p>
            ) : (
                <ul className="space-y-3">
                    {data.campaigns.map((campaign) => (
                        <li key={campaign.id}>
                            {editing === campaign.id ? (
                                <CampaignForm
                                    title={`Editar ${campaign.name}`}
                                    initial={fieldsOf(campaign)}
                                    onCancel={() => setEditing(null)}
                                    onSubmit={async (fields) => {
                                        const saved = await write(
                                            () => updateCampaign(campaign.id, { ...fields, revision: campaign.revision }),
                                            'Campanha salva.',
                                        );
                                        if (saved) setEditing(null);
                                    }}
                                />
                            ) : (
                                <CampaignCard
                                    campaign={campaign}
                                    scope={data.scope}
                                    actions={[
                                        canEdit && { label: 'Editar campanha', icon: Pencil, onAction: () => setEditing(campaign.id) },
                                        canEdit && {
                                            label: campaign.active ? 'Desativar campanha' : 'Ativar campanha',
                                            icon: campaign.active ? Pause : Play,
                                            onAction: () => void write(
                                                () => updateCampaign(campaign.id, {
                                                    ...fieldsOf(campaign), active: !campaign.active, revision: campaign.revision,
                                                }),
                                                campaign.active ? 'Campanha desativada.' : 'Campanha ativada.',
                                            ),
                                        },
                                        canDelete && {
                                            label: 'Excluir campanha', icon: Trash2, destructive: true,
                                            onAction: () => remove(campaign),
                                        },
                                    ]}
                                />
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

function CampaignCard({ campaign, scope, actions }: {
    campaign: ListedCampaign;
    scope: CampaignList['scope'];
    actions: Parameters<typeof RowActionsMenu>[0]['actions'];
}) {
    const { progress, currency, rule_type, bonus_cents, extra_rate_bps } = campaign;
    const achievedLabel = scope === 'team' ? 'Realizado do time' : 'Sua contribuição';
    return (
        <article aria-label={campaign.name} className="space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h3 className="ds-type-record text-foreground">{campaign.name}</h3>
                    <p className="ds-type-metadata text-muted-foreground">
                        {formatDate(campaign.start_date)} a {formatDate(campaign.end_date)}
                        {!campaign.active && ' · Inativa'}
                    </p>
                    {rule_type === 'goal_bonus' && bonus_cents !== null && (
                        <p className="ds-type-metadata text-muted-foreground">Bônus individual de {formatCents(bonus_cents, 'BRL')}</p>
                    )}
                    {rule_type === 'extra_percent' && extra_rate_bps !== null && (
                        <p className="ds-type-metadata text-muted-foreground">{formatPercent(extra_rate_bps)} extra na comissão do produto</p>
                    )}
                    {campaign.description && <p className="mt-1 ds-type-body text-muted-foreground">{campaign.description}</p>}
                </div>
                <RowActionsMenu label={`Ações da campanha ${campaign.name}`} actions={actions} />
            </div>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                    <dt className="ds-type-metadata text-muted-foreground">{rule_type === 'goal_bonus' ? 'Meta individual' : 'Objetivo de vendas'}</dt>
                    <dd className="ds-type-record text-foreground tabular-nums">{formatCents(campaign.target_cents, currency)}</dd>
                </div>
                <div>
                    <dt className="ds-type-metadata text-muted-foreground">{achievedLabel}</dt>
                    <dd className="ds-type-record text-foreground tabular-nums">{formatCents(progress.achieved_cents, currency)}</dd>
                    <dd className="ds-type-metadata text-muted-foreground">
                        {progress.opportunity_count === 1 ? '1 Oportunidade ganha' : `${progress.opportunity_count} Oportunidades ganhas`}
                    </dd>
                </div>
                <div>
                    <dt className="ds-type-metadata text-muted-foreground">{scope === 'team' && rule_type === 'goal_bonus' ? 'Total do time sobre a meta individual' : 'Do objetivo'}</dt>
                    <dd className="ds-type-record text-foreground tabular-nums">{formatPercent(progress.percent_bps)}</dd>
                </div>
            </dl>
            <Progress
                role="progressbar"
                aria-label={`${achievedLabel} em ${campaign.name}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, progress.percent_bps / 100)}
                value={Math.min(100, progress.percent_bps / 100)}
            />
        </article>
    );
}

function CampaignForm({ title, initial, onSubmit, onCancel }: {
    title: string;
    initial?: CampaignCreate;
    onSubmit: (fields: CampaignCreate) => Promise<void>;
    onCancel: () => void;
}) {
    const [name, setName] = useState(initial?.name ?? '');
    const [description, setDescription] = useState(initial?.description ?? '');
    const [startDate, setStartDate] = useState(initial?.start_date ?? '');
    const [endDate, setEndDate] = useState(initial?.end_date ?? '');
    const [currency, setCurrency] = useState<Currency>(initial?.currency ?? 'BRL');
    const [target, setTarget] = useState(initial ? initial.target_cents / 100 : 0);
    const [saving, setSaving] = useState(false);
    const [ruleType, setRuleType] = useState<Campaign['rule_type']>(initial?.rule_type ?? 'none');
    const [productId, setProductId] = useState(initial?.product_id ?? '');
    const [extraPercent, setExtraPercent] = useState(initial?.extra_rate_bps ? initial.extra_rate_bps / 100 : '');
    const [bonus, setBonus] = useState(initial?.bonus_cents ? initial.bonus_cents / 100 : 0);
    const [products, setProducts] = useState<Product[] | null>(null);
    const [productError, setProductError] = useState<string | null>(null);
    const [productRequest, setProductRequest] = useState(0);

    useEffect(() => {
        if (ruleType !== 'extra_percent') return;
        let current = true;
        void getProducts().then((result) => {
            if (current) setProducts(result);
        }, (error: unknown) => {
            if (current) setProductError(errorMessage(error));
        });
        return () => { current = false; };
    }, [ruleType, productRequest]);

    const periodInvalid = Boolean(startDate && endDate && endDate < startDate);
    const complete = Boolean(name.trim() && startDate && endDate && target > 0) && !periodInvalid
        && (ruleType !== 'extra_percent' || Boolean(products?.some((product) => product.id === productId)
            && Number(extraPercent) >= 0.01 && Number(extraPercent) <= 100))
        && (ruleType !== 'goal_bonus' || bonus >= 0.01);

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        if (!complete) return;
        setSaving(true);
        await onSubmit({
            name: name.trim(), description: description.trim(), start_date: startDate, end_date: endDate,
            rule_type: ruleType,
            product_id: ruleType === 'extra_percent' ? productId : null,
            extra_rate_bps: ruleType === 'extra_percent' ? Math.round(Number(extraPercent) * 100) : null,
            bonus_cents: ruleType === 'goal_bonus' ? Math.round(bonus * 100) : null,
            currency, target_cents: Math.round(target * 100), active: initial?.active ?? true,
        });
        setSaving(false);
    };

    return (
        <form aria-label={title} onSubmit={(event) => void submit(event)}
            className="space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
            <h3 className="ds-type-record text-foreground">{title}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="space-y-1 ds-type-metadata-emphasis text-muted-foreground sm:col-span-2 lg:col-span-4">
                    Nome
                    <Input required maxLength={200} value={name} onChange={(event) => setName(event.target.value)} />
                </label>
                <label className="space-y-1 ds-type-metadata-emphasis text-muted-foreground">
                    Início
                    <Input required type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
                </label>
                <label className="space-y-1 ds-type-metadata-emphasis text-muted-foreground">
                    Fim
                    <Input required type="date" min={startDate || undefined} value={endDate}
                        aria-invalid={periodInvalid} onChange={(event) => setEndDate(event.target.value)} />
                </label>
                <label className="space-y-1 ds-type-metadata-emphasis text-muted-foreground">
                    Moeda
                    <NativeSelect className="w-full ds-type-control" value={currency} onChange={(event) => setCurrency(event.target.value as Currency)}>
                        <option value="BRL">Real (BRL)</option>
                        <option value="USD">Dólar (USD)</option>
                    </NativeSelect>
                </label>
                <label className="space-y-1 ds-type-metadata-emphasis text-muted-foreground">
                    {ruleType === 'goal_bonus' ? 'Meta individual' : 'Objetivo de vendas'}
                    <ThemeCurrencyInput currency={currency === 'USD' ? 'US$' : 'R$'} className="pl-12 tabular-nums"
                        value={target} onChange={(event) => setTarget(Number(event.target.value))} />
                </label>
                <label className="space-y-1 ds-type-metadata-emphasis text-muted-foreground">
                    Regra de comissão
                    <NativeSelect className="w-full ds-type-control" value={ruleType}
                        onChange={(event) => setRuleType(event.target.value as Campaign['rule_type'])}>
                        <option value="none">Sem adicional</option>
                        <option value="extra_percent">Percentual extra por produto</option>
                        <option value="goal_bonus">Bônus por meta individual</option>
                    </NativeSelect>
                </label>
                {ruleType === 'extra_percent' && (
                    <>
                        <label className="space-y-1 ds-type-metadata-emphasis text-muted-foreground">
                            Produto
                            <NativeSelect required className="w-full ds-type-control" disabled={!products} value={productId}
                                onChange={(event) => setProductId(event.target.value)}>
                                <option value="">{products || productError ? 'Selecione um produto' : 'Carregando produtos…'}</option>
                                {products?.map((product) => (
                                    <option key={product.id} value={product.id}>{product.name} ({product.sku})</option>
                                ))}
                            </NativeSelect>
                        </label>
                        <label className="space-y-1 ds-type-metadata-emphasis text-muted-foreground">
                            Percentual extra (%)
                            <Input required type="number" min="0.01" max="100" step="0.01" value={extraPercent}
                                onChange={(event) => setExtraPercent(event.target.value)} />
                        </label>
                        {productError && <div>
                            <p role="alert" className="ds-type-metadata text-destructive-readable">{productError}</p>
                            <Button type="button" variant="outline" onClick={() => {
                                setProductError(null);
                                setProductRequest((request) => request + 1);
                            }}>Recarregar produtos</Button>
                        </div>}
                    </>
                )}
                {ruleType === 'goal_bonus' && (
                    <label className="space-y-1 ds-type-metadata-emphasis text-muted-foreground">
                        Bônus individual (R$)
                        <ThemeCurrencyInput currency="R$" className="pl-12 tabular-nums"
                            value={bonus} onChange={(event) => setBonus(Number(event.target.value))} />
                    </label>
                )}
                <label className="space-y-1 ds-type-metadata-emphasis text-muted-foreground sm:col-span-2 lg:col-span-4">
                    Descrição (opcional)
                    <Textarea maxLength={2000} value={description} onChange={(event) => setDescription(event.target.value)} />
                </label>
            </div>
            {periodInvalid && (
                <p role="alert" className="ds-type-metadata-emphasis text-destructive-readable">
                    A data final não pode ser anterior à inicial.
                </p>
            )}
            <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={onCancel}>Cancelar</Button>
                <Button type="submit" disabled={!complete || saving}>{saving ? 'Salvando…' : 'Salvar campanha'}</Button>
            </div>
        </form>
    );
}
