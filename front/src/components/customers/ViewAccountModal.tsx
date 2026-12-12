'use client';

import React, { useState, useRef } from 'react';
import {
    Building2, MapPin, Users, FolderOpen,
    Briefcase, GitBranch, Edit2, Tag,
    LayoutDashboard, X
} from 'lucide-react';
import { Dialog, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { DetailDialogContent, DetailDialogHeader, DetailDialogActions } from '@/components/layout/DetailDialogComposition';
import { WorkspaceGrid, WorkspacePanel, WorkspacePanelHeader } from '@/components/layout/WorkspaceComposition';
import { PremiumEmptyState } from '@/components/ui/PremiumEmptyState';
import { useDialogBackgroundInert } from '@/components/ui/useDialogBackgroundInert';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';

import type { Account, AccountBranch } from '@crm/back/contracts/account';
import { AccountSellerField } from './AccountSellerField';
import { AccountContactsTab } from './AccountContactsTab';
import { DocumentsTab } from '@/components/shared/DocumentsTab';
import {
    getAccountDocuments,
    uploadAccountDocument,
    getAccountDocumentSignedUrl,
    deleteAccountDocument,
} from '@/api-clients/customers';

interface ViewAccountModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    account: Account | null;
    onEdit?: (account: Account) => void;
    onContactsChanged?: (contacts: import('@crm/back/contracts/contact').ContactRecord[]) => void;
    canUploadDocuments?: boolean;
    canManageContacts?: boolean;
    onTransferred?: (account: Account) => void;
    canDeleteDocuments?: boolean;
}

const statusColors: Record<string, string> = {
    Ativo: 'bg-success/10 text-success-readable border-success/20',
    Inativo: 'bg-destructive/10 text-destructive-readable border-destructive/20',
};

const relationshipColors: Record<string, string> = {
    Cliente: 'bg-primary/10 text-primary',
    Fabricante: 'bg-stage-proposal/10 text-stage-proposal',
    Distribuidor: 'bg-warning/10 text-warning',
    Parceiro: 'bg-info/10 text-info',
    Outro: 'bg-muted text-muted-foreground',
};

export function ViewAccountModal({
    open,
    onOpenChange,
    account,
    onEdit,
    onContactsChanged,
    canUploadDocuments = true,
    canManageContacts,
    onTransferred,
    canDeleteDocuments = true,
}: ViewAccountModalProps) {
    const [activeTab, setActiveTab] = useState('overview');
    const openerRef = useRef<HTMLElement | null>(null);
    useDialogBackgroundInert(open && !!account);

    if (!account) return null;

    const tabs = [
        { id: 'overview', label: 'Visão Geral', icon: LayoutDashboard },
        { id: 'contacts', label: 'Contatos', icon: Users },
        { id: 'branches', label: 'Filiais', icon: GitBranch },
        { id: 'documents', label: 'Documentos', icon: FolderOpen },
    ];

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DetailDialogContent layout="record" data-qa-region="account-dialog" showCloseButton={false}
                aria-label={`Detalhes da empresa: ${account.name}`} aria-labelledby={undefined} aria-describedby={undefined}
                onOpenAutoFocus={() => {
                    const focused = document.activeElement;
                    if (focused instanceof HTMLElement && focused !== document.body && !focused.closest('[role="dialog"]')) openerRef.current = focused;
                }}
                onCloseAutoFocus={event => {
                    event.preventDefault();
                    const opener = openerRef.current;
                    openerRef.current = null;
                    requestAnimationFrame(() => {
                        if (opener?.isConnected && !opener.closest('[inert], [aria-hidden="true"]')) opener.focus({ preventScroll: true });
                    });
                }}>
                {/* Header */}
                <DetailDialogHeader data-qa-region="account-header">
                    <div className="flex min-w-0 items-center gap-[var(--ds-card-gap)]">
                        <div className="shrink-0 rounded-[var(--radius-panel)] bg-muted flex items-center justify-center text-primary border border-border p-[var(--ds-deal-header-icon-padding)] overflow-hidden">
                            {account.logo_url ? (
                                <img src={account.logo_url} alt="" className="size-[var(--ds-nav-icon-size)] object-contain" />
                            ) : (
                                <Building2 className="size-[var(--ds-nav-icon-size)]" aria-hidden="true" />
                            )}
                        </div>
                        <div className="min-w-0">
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                                <DialogTitle className="ds-type-section-title text-foreground [overflow-wrap:anywhere]">{account.name}</DialogTitle>
                                <DialogDescription className="sr-only">Detalhes da empresa</DialogDescription>
                                <Badge variant="outline" className={`text-metadata-ui font-semibold ds-case-default tracking-normal px-2 py-0.5 ${statusColors[account.status] || statusColors.Ativo}`}>
                                    {account.status || 'Ativo'}
                                </Badge>
                                <Badge variant="outline" className={`text-metadata-ui font-semibold ds-case-default tracking-normal px-2 py-0.5 border-0 ${relationshipColors[account.relationship_type || 'Cliente'] || relationshipColors.Outro}`}>
                                    {account.relationship_type || 'Cliente'}
                                </Badge>
                            </div>
                            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2 ds-type-label text-muted-foreground [overflow-wrap:anywhere]">
                                {account.cnpj && (
                                    <span className="font-mono">{account.cnpj}</span>
                                )}
                                {account.segment && (
                                    <span className="flex items-center gap-1">
                                        <Briefcase className="w-3 h-3" /> {account.segment}
                                    </span>
                                )}
                                {account.city && (
                                    <span className="flex items-center gap-1">
                                        <MapPin className="w-3 h-3" /> {account.city}{account.state ? `, ${account.state}` : ''}
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>
                    <DetailDialogActions>
                        {onEdit && (
                            <Button
                                variant="outline"
                                size="sm"
                                className="ds-type-control"
                                onClick={() => {
                                    onOpenChange(false);
                                    setTimeout(() => onEdit(account), 200);
                                }}
                            >
                                <Edit2 className="w-3.5 h-3.5 mr-1.5" /> Editar
                            </Button>
                        )}
                        <Button variant="ghost" size="icon" aria-label="Fechar detalhes da empresa" onClick={() => onOpenChange(false)}>
                            <X className="h-5 w-5" aria-hidden="true" />
                        </Button>
                    </DetailDialogActions>
                </DetailDialogHeader>

                {/* Tabs */}
                <Tabs value={activeTab} onValueChange={setActiveTab} className="ds-detail-record-tabs flex-1 flex flex-col min-h-0 min-w-0">
                    <div className="ds-detail-record-tabbar">
                        <TabsList layout="workspace" aria-label="Seções da empresa">
                            {tabs.map((tab) => (
                                <TabsTrigger
                                    key={tab.id}
                                    value={tab.id}
                                >
                                    <tab.icon className="w-4 h-4" aria-hidden="true" />
                                    {tab.label}
                                    {tab.id === 'contacts' && account.contacts?.length > 0 && (
                                        <Badge variant="secondary" data-slot="tabs-count" className="tabular-nums">{account.contacts.length}</Badge>
                                    )}
                                    {tab.id === 'branches' && account.branches?.length > 0 && (
                                        <Badge variant="secondary" data-slot="tabs-count" className="tabular-nums">{account.branches.length}</Badge>
                                    )}
                                </TabsTrigger>
                            ))}
                        </TabsList>
                    </div>

                    {/* Overview Tab */}
                    <TabsContent value="overview" className="ds-detail-record-body m-0 flex-1 custom-scrollbar">
                        <WorkspaceGrid>
                            {/* Company Info */}
                            <WorkspacePanel span="half">
                                <WorkspacePanelHeader title="Dados Cadastrais" as="h3" />
                                <dl className="ds-detail-record-facts">
                                    <InfoRow label="Razão Social" value={account.name} />
                                    <InfoRow label="CNPJ" value={account.cnpj} mono />
                                    <InfoRow label="Inscrição Estadual" value={account.ie} mono />
                                    <InfoRow label="Telefone" value={account.phone} mono />
                                    <InfoRow label="Segmento" value={account.segment} />
                                    <InfoRow label="Tipo" value={account.relationship_type || 'Cliente'} />
                                    <InfoRow label="Cond. Pagamento" value={account.payment_terms} />
                                </dl>
                            </WorkspacePanel>

                            {/* Address */}
                            <WorkspacePanel span="half">
                                <WorkspacePanelHeader title="Endereço" as="h3" />
                                <dl className="ds-detail-record-facts">
                                    <InfoRow label="CEP" value={account.zip} mono />
                                    <InfoRow label="Logradouro" value={`${account.street || ''}${account.number ? `, ${account.number}` : ''}`} />
                                    {account.complement && <InfoRow label="Complemento" value={account.complement} />}
                                    <InfoRow label="Bairro" value={account.neighborhood} />
                                    <InfoRow label="Cidade" value={account.city} />
                                    <InfoRow label="Estado" value={account.state} />
                                </dl>
                            </WorkspacePanel>

                                {account.relationship_type === 'Cliente' && (
                                    <AccountSellerField key={account.id} account={account} onTransferred={onTransferred} />
                                )}

                                {/* Tags */}
                                {account.tags && account.tags.length > 0 && (
                                    <WorkspacePanel span="half">
                                        <WorkspacePanelHeader title="Tags" as="h3" />
                                        <div className="flex flex-wrap gap-2">
                                            {account.tags.map((tag: string) => (
                                                <Badge key={tag} variant="outline" className="bg-muted/50 text-metadata-ui font-bold">
                                                    <Tag className="w-3 h-3 mr-1" /> {tag}
                                                </Badge>
                                            ))}
                                        </div>
                                    </WorkspacePanel>
                                )}

                                {/* Description */}
                                {account.description && (
                                    <WorkspacePanel span="half">
                                        <WorkspacePanelHeader title="Observações" as="h3" />
                                        <p className="ds-type-body text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">{account.description}</p>
                                    </WorkspacePanel>
                                )}
                        </WorkspaceGrid>
                    </TabsContent>

                    {/* Contacts Tab */}
                    <TabsContent value="contacts" className="ds-detail-record-body m-0 flex-1 custom-scrollbar">
                        <AccountContactsTab key={account.id} account={account} canManage={canManageContacts} onContactsChanged={onContactsChanged} />
                    </TabsContent>

                    {/* Branches Tab */}
                    <TabsContent value="branches" className="ds-detail-record-body m-0 flex-1 custom-scrollbar">
                        <div className="space-y-6">
                            <WorkspacePanelHeader as="h3" title={`Filiais (${account.branches?.length || 0})`} />
                            {(!account.branches || account.branches.length === 0) ? (
                                <PremiumEmptyState icon={GitBranch} title="Nenhuma filial cadastrada" description="Adicione filiais na edição da empresa." />
                            ) : (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {account.branches.map((branch) => (
                                        <BranchCard key={branch.id} branch={branch} />
                                    ))}
                                </div>
                            )}
                        </div>
                    </TabsContent>

                    {/* Documents Tab */}
                    <TabsContent value="documents" className="m-0 flex-1 min-h-0 overflow-hidden h-full">
                        <DocumentsTab
                            entityType="account"
                            entityId={account.id}
                            fetchDocuments={getAccountDocuments}
                            uploadDocument={uploadAccountDocument}
                            getSignedUrl={getAccountDocumentSignedUrl}
                            deleteDocument={deleteAccountDocument}
                            canUpload={canUploadDocuments}
                            canDelete={canDeleteDocuments}
                        />
                    </TabsContent>
                </Tabs>
            </DetailDialogContent>
        </Dialog>
    );
}

// --- Sub-Components ---

function InfoRow({ label, value, mono }: { label: string; value?: string | null; mono?: boolean }) {
    return (
        <div className="ds-detail-record-fact">
            <dt className="ds-type-label text-muted-foreground">{label}</dt>
            <dd className={`ds-type-body text-foreground ${mono ? 'font-mono' : ''}`}>
                {value || '—'}
            </dd>
        </div>
    );
}

function BranchCard({ branch }: { branch: AccountBranch }) {
    return (
        <div className="ds-workspace-panel min-w-0 group">
            <div className="flex items-center gap-3 mb-3">
                <div className="h-10 w-10 rounded-full bg-stage-proposal/10 flex items-center justify-center">
                    <Building2 className="w-5 h-5 text-stage-proposal" />
                </div>
                <div>
                    <p className="text-body-ui font-bold text-foreground group-hover:text-stage-proposal transition-colors">{branch.name}</p>
                    {branch.cnpj && <p className="text-metadata-ui text-muted-foreground font-mono">{branch.cnpj}</p>}
                </div>
            </div>
            <div className="space-y-1.5 pt-3 border-t border-border text-metadata-ui text-muted-foreground">
                <p>{branch.street}{branch.number ? `, ${branch.number}` : ''}{branch.complement ? ` - ${branch.complement}` : ''}</p>
                <p>{branch.neighborhood} — {branch.city}/{branch.state}</p>
                {branch.zip && <p className="font-mono text-metadata-ui">CEP: {branch.zip}</p>}
                {branch.ie && <p className="font-mono text-metadata-ui">IE: {branch.ie}</p>}
            </div>
        </div>
    );
}
