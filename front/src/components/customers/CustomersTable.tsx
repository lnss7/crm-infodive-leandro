'use client';

import { type Account } from '@crm/back/contracts/account';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { DirectoryMobileDetails } from '@/components/layout/DirectoryMobileDetails';
import { Pencil, Trash2, Building2, MapPin, Users } from 'lucide-react';
import { cn } from '@/lib/utils';

interface CustomersTableProps {
    accounts: Account[];
    canEditAccount?: (account: Account) => boolean;
    onEdit?: (account: Account) => void;
    onDelete?: (id: string) => void;
    onView?: (account: Account) => void;
}

const statusColors: Record<string, string> = {
    Ativo: 'bg-success-subtle text-success-readable dark:bg-success/30 dark:text-success-readable',
    Inativo: 'bg-destructive-subtle text-destructive-readable dark:bg-destructive/30 dark:text-destructive-readable',
};

export function CustomersTable({ accounts, onEdit, onDelete, onView, canEditAccount }: CustomersTableProps) {
    return (
        <div role="region" aria-label="Tabela de empresas" tabIndex={0} data-qa-region="directory-table" className="min-w-0 max-w-full overflow-x-auto focus-ring bg-card border border-border rounded-[var(--radius-panel)]">
            <table aria-label="Empresas" className="w-full md:min-w-[var(--ds-directory-table-min-width)] ds-directory-data ds-type-table ds-directory-responsive">
                <thead>
                    <tr className="border-b border-border bg-muted/30">
                        <th scope="col" className="text-left ds-type-table-heading text-muted-foreground">Empresa</th>
                        <th scope="col" className="text-left ds-type-table-heading text-muted-foreground">CNPJ</th>
                        <th scope="col" className="text-left ds-type-table-heading text-muted-foreground">Segmento</th>
                        <th scope="col" className="text-left ds-type-table-heading text-muted-foreground">Cidade / UF</th>
                        <th scope="col" className="text-left ds-type-table-heading text-muted-foreground">Status</th>
                        <th scope="col" className="text-left ds-type-table-heading text-muted-foreground">Contatos</th>
                        <th scope="col" className="text-right ds-type-table-heading text-muted-foreground">Ações</th>
                    </tr>
                </thead>
                <tbody>
                    {accounts.map((account, i) => {
                        const status = <span className={cn(
                            'px-2 py-0.5 rounded-full text-metadata-ui font-medium',
                            statusColors[account.status || 'Ativo'] || 'bg-muted text-muted-foreground'
                        )}>{account.status || 'Ativo'}</span>;
                        return (
                            <tr
                                key={account.id}
                                className={cn(
                                    'border-b border-border/50 hover:bg-muted/20 transition-colors',
                                    i === accounts.length - 1 && 'border-b-0'
                                )}
                            >
                                <td>
                                    <div className="flex items-center gap-3">
                                        <div className="h-8 w-8 rounded-[var(--radius-control)] bg-primary/10 flex items-center justify-center shrink-0">
                                            <Building2 className="h-4 w-4 text-primary" />
                                        </div>
                                        <div>
                                            {onView ? (
                                                <button type="button" className="focus-ring rounded-[var(--radius-control)] text-left font-semibold text-foreground text-body-ui underline underline-offset-4" aria-label={`Abrir empresa ${account.name}`} onClick={() => onView(account)}>
                                                    {account.name}
                                                </button>
                                            ) : <p className="font-semibold text-foreground text-body-ui">{account.name}</p>}
                                            <p className="text-metadata-ui text-muted-foreground font-medium capitalize">{account.relationship_type || 'Cliente'}</p>
                                        </div>
                                    </div>
                                    <DirectoryMobileDetails fields={[
                                        ['CNPJ', account.cnpj || '—'], ['Segmento', account.segment || '—'],
                                        ['Cidade / UF', account.city ? `${account.city}${account.state ? `, ${account.state}` : ''}` : '—'],
                                        ['Status', status], ['Contatos', account.contacts?.length || 0],
                                    ]} />
                                </td>
                                <td className="text-metadata-ui text-muted-foreground font-mono">
                                    {account.cnpj || '—'}
                                </td>
                                <td className="text-metadata-ui text-muted-foreground font-medium">
                                    {account.segment || '—'}
                                </td>
                                <td>
                                    {account.city ? (
                                        <div className="flex items-center gap-1 text-metadata-ui text-muted-foreground">
                                            <MapPin className="h-3 w-3 shrink-0" />
                                            {account.city}{account.state ? `, ${account.state}` : ''}
                                        </div>
                                    ) : <span className="text-metadata-ui text-muted-foreground">—</span>}
                                </td>
                                <td>
                                    {status}
                                </td>
                                <td>
                                    <div className="flex items-center gap-1 text-metadata-ui text-muted-foreground">
                                        <Users className="h-3 w-3" />
                                        {account.contacts?.length || 0}
                                    </div>
                                </td>
                                <td>
                                    <div className="flex justify-end"><RowActionsMenu label={`Ações da empresa ${account.name}`} actions={[
                                        onView && {label:'Abrir detalhes', ariaLabel:`Abrir detalhes da empresa ${account.name}`, onAction:()=>onView(account)},
                                        onEdit && (canEditAccount?.(account) ?? true) && {label:'Editar', ariaLabel:`Editar empresa ${account.name}`, icon:Pencil, onAction:()=>onEdit(account)},
                                        onDelete && {label:'Excluir', ariaLabel:`Excluir empresa ${account.name}`, icon:Trash2, destructive:true, onAction:()=>onDelete(account.id)},
                                    ]} /></div>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            {accounts.length === 0 && (
                <div className="text-center py-12 text-muted-foreground text-body-ui">Nenhuma empresa encontrada.</div>
            )}
        </div>
    );
}
