'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Building2, Loader2, Save } from 'lucide-react';
import Image from 'next/image';
import type { AlertThresholds } from '@crm/back/contracts/alert-thresholds';
import type { Organization, OrganizationSettingsInput } from '@crm/back/contracts/organization';
import { getOrganization, getOrganizationLogo, saveOrgSettings, uploadOrganizationLogo } from '@/api-clients/settings';
import { organizationBrandDefaults } from '@/design-system/domain-visual-defaults';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { WorkspacePanelHeader } from '@/components/layout/WorkspaceComposition';
import { SaleCancellationSetting } from '@/components/settings/SaleCancellationSetting';
import { toast } from 'sonner';

const identityFields = [
    ['name', 'Razão social ou nome fantasia'], ['support_email', 'E-mail institucional'],
    ['cnpj', 'CNPJ'], ['ie', 'Inscrição estadual'], ['zip', 'CEP'], ['street', 'Logradouro'],
    ['number', 'Número'], ['complement', 'Complemento'], ['neighborhood', 'Bairro'], ['city', 'Cidade'], ['state', 'UF'],
] as const;

const alertFields = [
    ["order_invoice_alert_days", "Pedido aguardando nota fiscal"],
    ["order_invoice_high_alert_days", "Pedido aguardando nota fiscal com alerta alto"],
    ["order_delivery_alert_days", "Nota emitida sem entrega"],
    ["order_inactivity_alert_days", "Pedido sem movimento"],
    ["opportunity_stagnation_days", "Oportunidade parada na mesma etapa"],
] as const satisfies ReadonlyArray<readonly [keyof AlertThresholds, string]>;

function editableFields(organization: Organization): OrganizationSettingsInput {
    return {
        name: organization.name,
        support_email: organization.support_email,
        cnpj: organization.cnpj,
        ie: organization.ie,
        zip: organization.zip,
        street: organization.street,
        number: organization.number,
        complement: organization.complement,
        neighborhood: organization.neighborhood,
        city: organization.city,
        state: organization.state,
        primary_color: organization.primary_color,
        secondary_color: organization.secondary_color,
        logo_file_id: organization.logo_file_id,
        order_invoice_alert_days: organization.order_invoice_alert_days,
        order_invoice_high_alert_days: organization.order_invoice_high_alert_days,
        order_delivery_alert_days: organization.order_delivery_alert_days,
        order_inactivity_alert_days: organization.order_inactivity_alert_days,
        opportunity_stagnation_days: organization.opportunity_stagnation_days,
        revision: organization.revision,
    };
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Não foi possível concluir a operação. Tente novamente.';
}

export function OrganizationSettings() {
    const [form, setForm] = useState<OrganizationSettingsInput | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [logoError, setLogoError] = useState<string | null>(null);
    const [preview, setPreview] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [logoChanged, setLogoChanged] = useState(false);
    const [reload, setReload] = useState(0);
    const [saleCancellationOn, setSaleCancellationOn] = useState(false);
    const busy = useRef(false);

    useEffect(() => {
        let active = true;
        setLoading(true);
        setError(null);
        getOrganization().then(async (organization) => {
            if (!active) return;
            setForm(editableFields(organization));
            setSaleCancellationOn(organization.allow_sale_cancellation);
            if (organization.logo_file_id) {
                try {
                    const grant = await getOrganizationLogo();
                    if (active) setPreview(grant?.download_url ?? null);
                } catch (failure) {
                    if (active) setLogoError(errorMessage(failure));
                }
            }
        }).catch((failure: unknown) => {
            if (active) setError(errorMessage(failure));
        }).finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [reload]);

    useEffect(() => () => { if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview); }, [preview]);

    async function upload(file: File) {
        if (busy.current) return;
        busy.current = true;
        setUploading(true);
        setError(null);
        try {
            const uploaded = await uploadOrganizationLogo(file);
            setForm((current) => current && { ...current, logo_file_id: uploaded.id });
            setPreview(URL.createObjectURL(file));
            setLogoError(null);
            setLogoChanged(true);
        } catch (failure) {
            setError(errorMessage(failure));
        } finally {
            busy.current = false;
            setUploading(false);
        }
    }

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!form || busy.current) return;
        busy.current = true;
        setSaving(true);
        setError(null);
        try {
            const organization = await saveOrgSettings(form);
            setForm(editableFields(organization));
            setLogoChanged(false);
            toast.success('Organização atualizada.');
        } catch (failure) {
            setError(errorMessage(failure));
        } finally {
            busy.current = false;
            setSaving(false);
        }
    }

    if (loading) return <p role="status" className="flex items-center gap-2 text-body-ui"><Loader2 className="h-4 w-4 animate-spin" /> Carregando Organização...</p>;
    if (!form) return <div className="space-y-3">
        <p role="alert" className="text-body-ui text-destructive-readable">{error}</p>
        <Button variant="outline" onClick={() => setReload((value) => value + 1)}>Tentar novamente</Button>
    </div>;

    return <form onSubmit={save} className="ds-settings-form ds-workspace-stack">
        <WorkspacePanelHeader title="Organização" description="Dados e identidade usados nas propostas comerciais." />
        {error && <p role="alert" className="text-body-ui text-destructive-readable">{error}</p>}
        <fieldset disabled={saving || uploading} className="space-y-6">
            <div className="grid grid-cols-1 gap-[var(--ds-card-gap)] md:grid-cols-2">
                {identityFields.map(([key, label]) => <div key={key} className="space-y-2">
                    <Label htmlFor={`organization-${key}`}>{label}</Label>
                    <Input id={`organization-${key}`} value={form[key]} required={key === 'name'}
                        type={key === 'support_email' ? 'email' : 'text'}
                        onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
                </div>)}
            </div>
            <div className="space-y-3">
                <Label htmlFor="organization-logo">Logo da Organização</Label>
                <div className="flex flex-wrap items-center gap-4">
                    <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-[var(--radius-panel)] border border-border bg-card">
                        {preview
                            ? <Image src={preview} alt="Logo da Organização" width={80} height={80} unoptimized className="h-full w-full object-contain" />
                            : <Building2 className="h-7 w-7 text-muted-foreground" aria-hidden="true" />}
                    </div>
                    <Input id="organization-logo" type="file" accept="image/png,image/jpeg,image/webp"
                        onChange={(event) => {
                            const file = event.target.files?.[0];
                            if (file) void upload(file);
                            event.target.value = '';
                        }} />
                    {form.logo_file_id && <Button type="button" variant="outline" onClick={() => {
                        setForm({ ...form, logo_file_id: null }); setPreview(null); setLogoChanged(true); setLogoError(null);
                    }}>Remover logo</Button>}
                </div>
                {logoError && <p role="alert" className="text-metadata-ui text-destructive-readable">{logoError}</p>}
                {(uploading || logoChanged) && <p role="status" className="text-metadata-ui text-muted-foreground">
                    {uploading ? 'Enviando logo...' : 'Salve a Organização para aplicar a alteração do logo.'}
                </p>}
            </div>
            <div className="grid grid-cols-1 gap-[var(--ds-card-gap)] sm:grid-cols-2">
                {([
                    ['primary_color', 'Cor primária', organizationBrandDefaults.primary],
                    ['secondary_color', 'Cor secundária', organizationBrandDefaults.secondary],
                ] as const).map(([key, label, fallback]) => <div key={key} className="space-y-2">
                    <Label htmlFor={`organization-${key}`}>{label}</Label>
                    <Input id={`organization-${key}`} type="color" value={form[key] ?? fallback}
                        onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
                </div>)}
            </div>
            <fieldset className="space-y-3">
                <legend className="text-body-ui font-semibold">Prazos de alerta em dias</legend>
                <div className="grid grid-cols-1 gap-[var(--ds-card-gap)] md:grid-cols-2">
                    {alertFields.map(([key, label]) => <div key={key} className="space-y-2">
                        <Label htmlFor={`organization-${key}`}>{label}</Label>
                        <Input id={`organization-${key}`} type="number" min={1} max={365} step={1} required
                            value={Number.isNaN(form[key]) ? "" : form[key]}
                            onChange={(event) => setForm({ ...form, [key]: event.target.valueAsNumber })} />
                    </div>)}
                </div>
            </fieldset>
        </fieldset>
        <SaleCancellationSetting initialEnabled={saleCancellationOn} />
        <div className="flex justify-end">
            <Button type="submit" disabled={saving || uploading}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Salvar Organização
            </Button>
        </div>
    </form>;
}
