import { useEffect, useState } from 'react';
import { Command } from 'cmdk';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useDialogBackgroundInert } from '@/components/ui/useDialogBackgroundInert';
import { useRouter } from 'next/navigation'; // Next.js adaptation
import {
    LayoutDashboard, Briefcase, Users, Plus, ArrowRight, Loader2
} from 'lucide-react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { usePermissions } from '@/hooks/usePermissions';
import type { OpenOpportunityStage, OpportunityRecord, OpportunitySnapshot } from '@crm/back/contracts/opportunity';
import { getOpportunities, updateOpportunity } from '@/api-clients/opportunities';
import { searchGlobal, type GlobalSearchResult } from '@/api-clients/dashboard';
import './CommandPalette.css';

interface CommandBarProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

export const CommandBar = ({ open, onOpenChange }: CommandBarProps) => {
    const [search, setSearch] = useState('');
    useDialogBackgroundInert(open);
    const [pages, setPages] = useState<string[]>([]);
    const activePage = pages[pages.length - 1];

    // Sub-command State
    const [selectedDeal, setSelectedDeal] = useState<OpportunityRecord | null>(null);
    const [pipeline, setPipeline] = useState<Pick<OpportunitySnapshot, 'deals' | 'stages'>>({ deals: [], stages: [] });

    // Search Results State
    const [isSearching, setIsSearching] = useState(false);
    const [foundDeals, setFoundDeals] = useState<GlobalSearchResult['deals']>([]);
    const [foundCustomers, setFoundCustomers] = useState<GlobalSearchResult['customers']>([]);

    const { can } = usePermissions();
    const router = useRouter(); // Next.js adaptation

    useEffect(() => {
        if (activePage !== 'move-deal') return;
        let active = true;
        getOpportunities()
            .then((snapshot) => { if (active) setPipeline(snapshot); })
            .catch(() => { if (active) toast.error('Não foi possível carregar as oportunidades.'); });
        return () => { active = false; };
    }, [activePage]);

    // Reset state when closing
    useEffect(() => {
        if (!open) {
            setSearch('');
            setPages([]);
            setSelectedDeal(null);
            setFoundDeals([]);
            setFoundCustomers([]);
        }
    }, [open]);

    // Debounced Global Search
    useEffect(() => {
        // Only search if we are on root page (not in sub-menu) and have enough chars
        if (activePage || search.length < 2) {
            if (!activePage && search.length < 2) {
                setFoundDeals([]);
                setFoundCustomers([]);
            }
            return;
        }

        const timer = setTimeout(async () => {
            setIsSearching(true);
            try {
                const { deals, customers } = await searchGlobal(search);
                setFoundDeals(deals);
                setFoundCustomers(customers);

            } catch {
                toast.error('Erro ao realizar busca.');
            } finally {
                setIsSearching(false);
            }
        }, 300);

        return () => clearTimeout(timer);
    }, [search, activePage]);


    const handleSelect = (callback: () => void) => {
        callback();
        onOpenChange(false);
    };

    const pushPage = (page: string) => {
        setPages([...pages, page]);
        setSearch(''); // Clear search when entering sub-menu
    };

    const popPage = () => {
        setPages(pages.slice(0, -1));
        setSearch('');
    };

    const openDeals = pipeline.deals.filter((deal) => deal.stage !== 'won' && deal.stage !== 'lost');
    const openStages = pipeline.stages.filter((stage) => stage.id !== 'won' && stage.id !== 'lost');

    const handleMoveDeal = async (stage: OpenOpportunityStage) => {
        if (!selectedDeal) return;
        try {
            await updateOpportunity(selectedDeal.id, { stage, revision: selectedDeal.revision });
            toast.success('Oportunidade movida.');
            onOpenChange(false);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Não foi possível mover a oportunidade.');
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                showCloseButton={false}
                className="w-full max-w-[var(--ds-command-max-width)] max-h-[90dvh] overflow-hidden rounded-[var(--radius-panel)] border border-border bg-popover p-0 text-popover-foreground shadow-overlay-ui"
            >
                <DialogTitle className="sr-only">Pesquisa e comandos do CRM</DialogTitle>
                <DialogDescription className="sr-only">
                    Pesquise oportunidades, empresas e navegue entre páginas do CRM.
                </DialogDescription>
                <Command
                    className="command-palette"
                    onKeyDown={(e) => {
                        if (e.key === 'Escape' && pages.length > 0) {
                            e.preventDefault();
                            popPage();
                        }
                    }}
                    shouldFilter={false}
                >
                    <div className="command-palette-wrapper">
                <Command.Input
                    placeholder={!activePage ? "Digite um comando ou pesquise..." : activePage === 'move-deal' ? "Selecione a oportunidade..." : "Selecione o estágio..."}
                    value={search}
                    onValueChange={setSearch}
                    className="command-input"
                    aria-label="Pesquisar oportunidades, empresas e comandos"
                    autoFocus
                />

                <Command.List className="command-list">
                    <Command.Empty className="command-empty">
                        {isSearching ? (
                            <div className="flex items-center justify-center gap-2 py-4 text-muted-foreground">
                                <Loader2 className="h-4 w-4 animate-spin" />
                                <span>Buscando no CRM...</span>
                            </div>
                        ) : 'Nenhum resultado encontrado.'}
                    </Command.Empty>

                    {/* --- ROOT PAGE --- */}
                    {!activePage && (
                        <>
                            {/* SEARCH RESULTS MODE */}
                            {(foundDeals.length > 0 || foundCustomers.length > 0) && (
                                <>
                                    {can('deals:read') && foundDeals.length > 0 && (
                                        <Command.Group heading="Oportunidades encontradas" className="command-group">
                                            {foundDeals.map(deal => (
                                                <Command.Item
                                                    key={deal.id}
                                                    onSelect={() => handleSelect(() => router.push(`/pipeline?view=deal&id=${deal.id}`))}
                                                    className="command-item"
                                                >
                                                    <Briefcase className="command-icon text-primary" />
                                                    <div className="flex-1">
                                                        <div className="font-semibold">{deal.title}</div>
                                                        <div className="text-metadata-ui text-muted-foreground">{deal.company} • {deal.stage_label}</div>
                                                    </div>
                                                </Command.Item>
                                            ))}
                                        </Command.Group>
                                    )}

                                    {can('clients:read') && foundCustomers.length > 0 && (
                                        <Command.Group heading="Empresas encontradas" className="command-group">
                                            {foundCustomers.map(client => (
                                                <Command.Item
                                                    key={client.id}
                                                    onSelect={() => handleSelect(() => router.push(`/customers?id=${client.id}`))}
                                                    className="command-item"
                                                >
                                                    <Users className="command-icon text-info" />
                                                    <div className="flex-1">
                                                        <div className="font-semibold">{client.name}</div>
                                                        <div className="text-metadata-ui text-muted-foreground">{client.segment}</div>
                                                    </div>
                                                </Command.Item>
                                            ))}
                                        </Command.Group>
                                    )}
                                </>
                            )}

                            {/* DEFAULT MODE (No Search or No Results) */}
                            {search.length < 2 && (
                                <>
                                    <Command.Group heading="Ações rápidas" className="command-group">
                                        <PermissionGate permission="deals:create"><Command.Item value="new-deal" onSelect={() => handleSelect(() => router.push('/pipeline?newDeal=true'))} className="command-item">
                                            <Plus className="command-icon text-success-readable" />
                                            <span>Criar Nova Oportunidade</span>
                                            <kbd className="command-kbd">SHIFT+C</kbd>
                                        </Command.Item></PermissionGate>
                                        <PermissionGate permission="clients:create"><Command.Item value="new-customer" onSelect={() => handleSelect(() => router.push('/customers?new=true'))} className="command-item">
                                            <Users className="command-icon text-primary" />
                                            <span>Cadastrar Nova Empresa</span>
                                        </Command.Item></PermissionGate>
                                        <PermissionGate permission="deals:edit"><Command.Item value="move-opportunity" onSelect={() => pushPage('move-deal')} className="command-item">
                                            <ArrowRight className="command-icon text-warning-readable" />
                                            <span>Mover Oportunidade...</span>
                                        </Command.Item></PermissionGate>
                                    </Command.Group>

                                    <Command.Group heading="Navegação" className="command-group">
                                        <PermissionGate permission="dashboard:read"><Command.Item value="nav-dashboard" onSelect={() => handleSelect(() => router.push('/dashboard'))} className="command-item">
                                            <LayoutDashboard className="command-icon" />
                                            <span>Painel</span>
                                        </Command.Item></PermissionGate>
                                        <PermissionGate permission="deals:read"><Command.Item value="nav-pipeline" onSelect={() => handleSelect(() => router.push('/pipeline'))} className="command-item">
                                            <Briefcase className="command-icon" />
                                            <span>Pipeline</span>
                                            <kbd className="command-kbd">G P</kbd>
                                        </Command.Item></PermissionGate>
                                        <PermissionGate permission="clients:read"><Command.Item value="nav-customers" onSelect={() => handleSelect(() => router.push('/customers'))} className="command-item">
                                            <Users className="command-icon" />
                                            <span>Empresas</span>
                                            <kbd className="command-kbd">G C</kbd>
                                        </Command.Item></PermissionGate>
                                    </Command.Group>
                                </>
                            )}
                        </>
                    )}

                    {/* --- SUB-PAGE: MOVE DEAL --- */}
                    {can('deals:edit') && activePage === 'move-deal' && (
                        <Command.Group heading="Selecione uma oportunidade" className="command-group">
                            {openDeals.slice(0, 20).map(deal => (
                                <Command.Item
                                    key={deal.id}
                                    onSelect={() => {
                                        setSelectedDeal(deal);
                                        pushPage('pick-stage');
                                    }}
                                    className="command-item"
                                >
                                    <Briefcase className="command-icon text-primary" />
                                    <div className="flex-1">
                                        <div className="font-semibold">{deal.company}</div>
                                        <div className="text-metadata-ui text-muted-foreground">{deal.title}</div>
                                    </div>
                                    <span className="text-metadata-ui text-muted-foreground ml-auto">
                                        {pipeline.stages.find((stage) => stage.id === deal.stage)?.label}
                                    </span>
                                </Command.Item>
                            ))}
                        </Command.Group>
                    )}

                    {/* --- SUB-PAGE: PICK STAGE --- */}
                    {can('deals:edit') && activePage === 'pick-stage' && (
                        <Command.Group heading="Selecione um estágio" className="command-group">
                            {openStages.map(stage => (
                                <Command.Item key={stage.id} onSelect={() => handleMoveDeal(stage.id as OpenOpportunityStage)} className="command-item">
                                    <div className="h-2 w-2 rounded-full mr-2 bg-primary" />
                                    <span>{stage.label}</span>
                                </Command.Item>
                            ))}
                        </Command.Group>
                    )}

                </Command.List>

                <div className="command-footer">
                    <div className="flex items-center gap-4 text-metadata-ui text-muted-foreground">
                        {pages.length > 0 && (
                            <span className="flex items-center gap-1">
                                <kbd className="command-kbd-small">Esc</kbd> Voltar
                            </span>
                        )}
                        <span className="flex items-center gap-1">
                            <span className="font-medium text-foreground">Setas:</span> Navegar
                        </span>
                        <span className="flex items-center gap-1">
                            <kbd className="command-kbd-small">Enter</kbd> Selecionar
                        </span>
                    </div>
                </div>
            </div>
                </Command>
            </DialogContent>
        </Dialog>
    );
};
