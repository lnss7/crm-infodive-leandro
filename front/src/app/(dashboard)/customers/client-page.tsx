'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { type Account } from '@crm/back/contracts/account';
import { toast } from 'sonner';
import { Building, Briefcase, Download, FileSpreadsheet, Loader2, MapPin, Plus, User } from 'lucide-react';
import { deleteAccount, getAccounts } from '@/api-clients/customers';
import { usePermissions } from '@/hooks/usePermissions';
import { CustomerCard } from '@/components/customers/CustomerCard';
import { CustomersTable } from '@/components/customers/CustomersTable';
import { CustomerFormModal } from '@/components/customers/CustomerFormModal';
import { ViewAccountModal } from '@/components/customers/ViewAccountModal';
import { ImportCustomersModal } from '@/components/customers/ImportCustomersModal';
import { Button } from '@/components/ui/button';
import { PremiumEmptyState } from '@/components/ui/PremiumEmptyState';
import { ViewToggle, type ViewMode } from '@/components/ui/ViewToggle';
import { Select, SelectContent, SelectItem, SelectValue } from '@/components/ui/select';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatsGrid } from '@/components/layout/StatsGrid';
import { FilterBar, FilterSearch, FilterControls, FilterSelectTrigger } from '@/components/layout/FilterBar';
import { DirectoryResults } from '@/components/layout/DirectoryResults';
import { WorkspaceFrame, DirectoryCardGrid } from '@/components/layout/WorkspaceComposition';

interface CustomersClientPageProps {
    initialAccounts?: Account[];
}

function errorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message.trim() ? error.message : fallback;
}

export default function CustomersClientPage({ initialAccounts }: CustomersClientPageProps) {
    const { can, profile } = usePermissions();
    const canCreate = can('clients:create');
    const canImport = can('clients:import');
    const canEditAll = can('clients:edit');
    const canEditBilling = can('clients:edit_billing');
    const canManage = (account: Account) => canEditAll && (
        profile?.role === 'admin' || Boolean(profile?.id && profile.id === account.responsible_seller_id)
    );
    const canEditAccount = (account: Account) => canEditBilling || canManage(account);
    const billingOnly = !canEditAll && canEditBilling;
    const canDelete = can('clients:delete');

    const [accounts, setAccounts] = useState<Account[]>(initialAccounts ?? []);
    const [loading, setLoading] = useState(initialAccounts === undefined);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('Todos');
    const [segmentFilter, setSegmentFilter] = useState('Todos');
    const [relationshipFilter, setRelationshipFilter] = useState('Todos');
    const [view, setView] = useState<ViewMode>('list');

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isImportOpen, setIsImportOpen] = useState(false);
    const [editingAccount, setEditingAccount] = useState<Account | null>(null);
    const [viewingAccount, setViewingAccount] = useState<Account | null>(null);
    const [isViewModalOpen, setIsViewModalOpen] = useState(false);

    const loadAccounts = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const list = await getAccounts();
            setAccounts(list);
        } catch (error: unknown) {
            setLoadError(errorMessage(error, 'Não foi possível carregar as empresas.'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (initialAccounts === undefined) {
            void loadAccounts();
        }
    }, [initialAccounts, loadAccounts]);

    const uniqueSegments = useMemo(() => {
        return Array.from(new Set(accounts.map((c) => c.segment).filter(Boolean)));
    }, [accounts]);

    const filteredAccounts = useMemo(() => {
        return accounts.filter((acc) => {
            const matchesSearch = searchTerm === ''
                || acc.name.toLowerCase().includes(searchTerm.toLowerCase())
                || acc.cnpj?.includes(searchTerm)
                || acc.city?.toLowerCase().includes(searchTerm.toLowerCase())
                || acc.segment?.toLowerCase().includes(searchTerm.toLowerCase());

            const matchesStatus = statusFilter === 'Todos' || acc.status === statusFilter;
            const matchesSegment = segmentFilter === 'Todos' || acc.segment === segmentFilter;
            const matchesRelationship = relationshipFilter === 'Todos' || (acc.relationship_type || 'Cliente') === relationshipFilter;

            return matchesSearch && matchesStatus && matchesSegment && matchesRelationship;
        });
    }, [accounts, searchTerm, statusFilter, segmentFilter, relationshipFilter]);

    const handleDelete = async (id: string) => {
        if (!canDelete) return;
        if (!confirm('Tem certeza que deseja remover esta empresa?')) return;
        try {
            await deleteAccount(id);
            setAccounts((prev) => prev.filter((item) => item.id !== id));
            if (viewingAccount?.id === id) {
                setIsViewModalOpen(false);
                setViewingAccount(null);
            }
            toast.success('Empresa removida.');
        } catch (error: unknown) {
            toast.error(errorMessage(error, 'Não foi possível remover a empresa.'));
        }
    };

    const handleEdit = (customer: Account) => {
        if (!canEditAccount(customer)) return;
        setEditingAccount(customer);
        setIsModalOpen(true);
    };

    const handleView = (customer: Account) => {
        setViewingAccount(customer);
        setIsViewModalOpen(true);
    };

    const handleCreate = () => {
        if (!canCreate) return;
        setEditingAccount(null);
        setIsModalOpen(true);
    };

    const handleSaved = (saved: Account) => {
        setAccounts((prev) => {
            const exists = prev.some((item) => item.id === saved.id);
            const next = exists
                ? prev.map((item) => (item.id === saved.id ? saved : item))
                : [...prev, saved];
            return [...next].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        });
        if (viewingAccount?.id === saved.id) {
            setViewingAccount(saved);
        }
    };

    const handleContactsChanged = useCallback((contacts: import('@crm/back/contracts/contact').ContactRecord[]) => {
        const id = contacts[0]?.account_id ?? viewingAccount?.id;
        if (!id) return;
        setAccounts(previous => previous.map(item => item.id === id ? { ...item, contacts } : item));
        setViewingAccount(previous => previous?.id === id ? { ...previous, contacts } : previous);
    }, [viewingAccount?.id]);

    const clearFilters = () => {
        setSearchTerm('');
        setStatusFilter('Todos');
        setSegmentFilter('Todos');
        setRelationshipFilter('Todos');
    };

    const topSegment = useMemo(() => {
        const segments = accounts.map((c) => c.segment).filter(Boolean);
        if (segments.length === 0) return 'N/A';
        return segments.sort((a, b) =>
            segments.filter((v) => v === a).length - segments.filter((v) => v === b).length,
        ).pop();
    }, [accounts]);

    const topCity = useMemo(() => {
        const cities = accounts.map((c) => c.city).filter(Boolean);
        if (cities.length === 0) return 'N/A';
        return cities.sort((a, b) =>
            cities.filter((v) => v === a).length - cities.filter((v) => v === b).length,
        ).pop();
    }, [accounts]);

    const hasFilters = searchTerm !== '' || statusFilter !== 'Todos' || segmentFilter !== 'Todos' || relationshipFilter !== 'Todos';

    return (
        <WorkspaceFrame>
            <PageHeader
                title="Empresas"
                description="Base de empresas, filiais, parceiros e fornecedores."
            >
                <div className="flex flex-wrap gap-2">
                    {canImport && (
                        <Button variant="outline" onClick={() => setIsImportOpen(true)}>
                            <FileSpreadsheet />
                            Importar Planilha
                        </Button>
                    )}
                    <Button
                        variant="outline"
                        disabled
                        aria-label="Exportação CSV de Empresas indisponível: a exportação de Empresas não existe na release 1"
                        title="A exportação de Empresas não existe na release 1"
                        aria-describedby="customer-csv-unavailable"
                    >
                        <Download />
                        CSV indisponível
                    </Button>
                    <span id="customer-csv-unavailable" className="sr-only">
                        A exportação de Empresas não existe na release 1.
                    </span>
                    {canCreate && (
                        <Button size="lg" onClick={handleCreate}>
                            <Plus />
                            Novo Cadastro
                        </Button>
                    )}
                </div>
            </PageHeader>

            {loading ? (
                <p role="status" className="flex items-center gap-2 text-body-ui text-muted-foreground py-8">
                    <Loader2 className="h-4 w-4 animate-spin" /> Carregando empresas...
                </p>
            ) : loadError ? (
                <div role="alert" className="rounded-[var(--radius-panel)] border border-destructive/30 bg-destructive-subtle p-4 space-y-3">
                    <p className="text-body-ui text-destructive-readable">{loadError}</p>
                    <Button type="button" variant="outline" onClick={() => void loadAccounts()}>
                        Tentar novamente
                    </Button>
                </div>
            ) : (
                <>
                    <StatsGrid density="directory" items={[
                        {
                            label: 'Empresas Ativas',
                            value: accounts.filter((c) => c.status === 'Ativo').length,
                            description: `de ${accounts.length} total`,
                            icon: Building,
                            tone: 'primary',
                        },
                        {
                            label: 'Segmento Principal',
                            value: topSegment || 'N/A',
                            description: `${uniqueSegments.length} segmentos`,
                            icon: Briefcase,
                            tone: 'info',
                        },
                        {
                            label: 'Cidade Principal',
                            value: topCity || 'N/A',
                            description: `${Array.from(new Set(accounts.map((c) => c.city).filter(Boolean))).length} cidades`,
                            icon: MapPin,
                            tone: 'success',
                        },
                        {
                            label: 'Total de Contatos',
                            value: accounts.reduce((sum, c) => sum + (c.contacts?.length || 0), 0),
                            description: `Média ${(accounts.length > 0 ? (accounts.reduce((sum, c) => sum + (c.contacts?.length || 0), 0) / accounts.length).toFixed(1) : 0)} por empresa`,
                            icon: User,
                            tone: 'warning',
                        },
                    ]} />

                    <FilterBar density="directory">
                        <FilterSearch
                            aria-label="Buscar empresas"
                            placeholder="Buscar por nome, cidade ou segmento..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                        <FilterControls>
                            <Select value={statusFilter} onValueChange={setStatusFilter}>
                                <FilterSelectTrigger aria-label="Filtrar empresas por status">
                                    <SelectValue placeholder="Status" />
                                </FilterSelectTrigger>
                                <SelectContent className="bg-popover border-border text-popover-foreground">
                                    <SelectItem value="Todos">Status: Todos</SelectItem>
                                    <SelectItem value="Ativo">Ativo</SelectItem>
                                    <SelectItem value="Inativo">Inativo</SelectItem>
                                </SelectContent>
                            </Select>

                            <Select value={segmentFilter} onValueChange={setSegmentFilter}>
                                <FilterSelectTrigger aria-label="Filtrar empresas por segmento">
                                    <SelectValue placeholder="Segmento" />
                                </FilterSelectTrigger>
                                <SelectContent className="bg-popover border-border text-popover-foreground">
                                    <SelectItem value="Todos">Segmento: Todos</SelectItem>
                                    {uniqueSegments.map((seg) => (
                                        <SelectItem key={seg} value={seg}>{seg}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>

                            <Select value={relationshipFilter} onValueChange={setRelationshipFilter}>
                                <FilterSelectTrigger aria-label="Filtrar empresas por relacionamento">
                                    <SelectValue placeholder="Relacionamento" />
                                </FilterSelectTrigger>
                                <SelectContent className="bg-popover border-border text-popover-foreground">
                                    <SelectItem value="Todos">Relacionamento: Todos</SelectItem>
                                    <SelectItem value="Cliente">Cliente</SelectItem>
                                    <SelectItem value="Fabricante">Fabricante</SelectItem>
                                    <SelectItem value="Distribuidor">Distribuidor</SelectItem>
                                    <SelectItem value="Parceiro">Parceiro</SelectItem>
                                    <SelectItem value="Outro">Outro</SelectItem>
                                </SelectContent>
                            </Select>

                            <ViewToggle view={view} onViewChange={setView} />
                        </FilterControls>
                    </FilterBar>

                    <DirectoryResults shown={filteredAccounts.length} total={accounts.length} hasFilters={hasFilters} onReset={clearFilters} resetLabel="Limpar filtros de empresas" />

                    {filteredAccounts.length > 0 && (view === 'cards' ? (
                        <DirectoryCardGrid>
                            {filteredAccounts.map((account) => (
                                <CustomerCard
                                    key={account.id}
                                    customer={account}
                                    onEdit={canEditAccount(account) ? handleEdit : undefined}
                                    onDelete={canDelete ? handleDelete : undefined}
                                    onView={handleView}
                                />
                            ))}
                        </DirectoryCardGrid>
                    ) : (
                        <CustomersTable
                            accounts={filteredAccounts}
                            onEdit={handleEdit}
                            canEditAccount={canEditAccount}
                            onDelete={canDelete ? handleDelete : undefined}
                            onView={handleView}
                        />
                    ))}

                    {filteredAccounts.length === 0 && (
                        <PremiumEmptyState
                            icon={Building}
                            title="Nenhuma empresa encontrada"
                            description={accounts.length === 0 ? 'Cadastre a primeira empresa para iniciar a base comercial.' : 'Ajuste os filtros para localizar outras empresas.'}
                            actionLabel={accounts.length === 0 && canCreate ? 'Novo cadastro' : undefined}
                            onAction={accounts.length === 0 && canCreate ? handleCreate : undefined}
                        />
                    )}
                </>
            )}

            <CustomerFormModal
                open={isModalOpen}
                onOpenChange={setIsModalOpen}
                customer={editingAccount}
                billingOnly={Boolean(editingAccount && billingOnly)}
                onSaved={handleSaved}
            />

            {canImport && (
                <ImportCustomersModal
                    isOpen={isImportOpen}
                    onClose={() => setIsImportOpen(false)}
                    onImported={() => void loadAccounts()}
                />
            )}

            <ViewAccountModal
                onContactsChanged={handleContactsChanged}
                open={isViewModalOpen}
                onOpenChange={setIsViewModalOpen}
                account={viewingAccount}
                onEdit={viewingAccount && canEditAccount(viewingAccount) ? handleEdit : undefined}
                canManageContacts={Boolean(viewingAccount && canManage(viewingAccount))}
                canUploadDocuments={Boolean(viewingAccount && canManage(viewingAccount))}
                canDeleteDocuments={Boolean(viewingAccount && canManage(viewingAccount) && can('clients:delete_document'))}
                onTransferred={viewingAccount && canManage(viewingAccount) && can('clients:transfer') ? handleSaved : undefined}
            />

        </WorkspaceFrame>
    );
}
