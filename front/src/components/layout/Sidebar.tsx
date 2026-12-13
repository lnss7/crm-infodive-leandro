'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { BarChart3, Building2, Calendar, CircleDollarSign, Coins, FileSpreadsheet, Target, Inbox, Kanban, LayoutDashboard, LogOut, Package, Settings, Users, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import type { Permission } from '@crm/back/contracts/auth';
import { usePermissions } from '@/hooks/usePermissions';
import { useAuth } from '@/hooks/useAuth';

interface SidebarProps {
    isMobileMenuOpen: boolean;
    setIsMobileMenuOpen: (open: boolean) => void;
    isCollapsed: boolean;
}

type NavEntry = { href: string; label: string; icon: LucideIcon; permission: Permission; match?: (pathname: string) => boolean };
type NavArea = { label: string; href: string; icon: LucideIcon; items: NavEntry[] };

const navigationAreas: NavArea[] = [
    { label: 'Visão geral', href: '/dashboard', icon: LayoutDashboard, items: [{ permission: 'dashboard:read', href: '/dashboard', label: 'Painel', icon: LayoutDashboard }] },
    { label: 'Comercial', href: '/pipeline', icon: Kanban, items: [
        { permission: 'deals:read', href: '/pipeline', label: 'Pipeline', icon: Kanban, match: (path) => path.startsWith('/pipeline') },
        { permission: 'leads:read', href: '/leads', label: 'Leads', icon: Users },
        { permission: 'clients:read', href: '/customers', label: 'Empresas', icon: Building2 },
    ] },
    { label: 'Relacionamento', href: '/activities', icon: Calendar, items: [
        { permission: 'activities:read', href: '/activities', label: 'Atividades', icon: Calendar },
    ] },
    { label: 'Receita', href: '/sales', icon: CircleDollarSign, items: [
        { permission: 'orders:read', href: '/sales', label: 'Vendas', icon: CircleDollarSign },
        { permission: 'commissions:read', href: '/commissions', label: 'Comissões', icon: Coins },
        { permission: 'products:read', href: '/products', label: 'Catálogo e custos', icon: Package },
    ] },
    { label: 'Operação', href: '/inbox', icon: Inbox, items: [
        { permission: 'mail:read', href: '/inbox', label: 'Inbox', icon: Inbox },
    ] },
    { label: 'Análises', href: '/goals', icon: Target, items: [
        { permission: 'goals:read', href: '/goals', label: 'Metas', icon: Target },
    ] },
    { label: 'Administração', href: '/settings', icon: Settings, items: [
        { permission: 'settings:manage_organization', href: '/settings', label: 'Configurações', icon: Settings },
        { permission: 'audit:view', href: '/audit', label: 'Auditoria', icon: FileSpreadsheet },
    ] },
];

function isEntryActive(entry: NavEntry, pathname: string) {
    return entry.match ? entry.match(pathname) : pathname === entry.href;
}

function areaForPathname(pathname: string, areas = navigationAreas) {
    return areas.find((area) => area.items.some((item) => isEntryActive(item, pathname))) ?? areas[0];
}

function navigationForPermissions(can: (permission: Permission) => boolean) {
    return navigationAreas.flatMap((area) => {
        const items = area.items.filter((item) => can(item.permission));
        return items.length ? [{ ...area, items, href: items[0].href }] : [];
    });
}

export function hasContextNavigation(pathname: string, can: (permission: Permission) => boolean) {
    return (areaForPathname(pathname, navigationForPermissions(can))?.items.length ?? 0) > 1;
}

export function Sidebar({ isMobileMenuOpen, setIsMobileMenuOpen, isCollapsed }: SidebarProps) {
    const pathname = usePathname();
    const { profile, signOut } = useAuth();
    const { can } = usePermissions();
    const visibleAreas = navigationForPermissions(can);
    const activeArea = areaForPathname(pathname, visibleAreas);
    const railOnly = isCollapsed || (activeArea?.items.length ?? 0) <= 1;
    const userProfile = profile || { full_name: 'Carregando...', role: '...', avatar_url: '' };

    const handleLogout = async () => {
        try {
            await signOut();
        } catch {
            window.location.href = '/login';
        }
    };

    return (
        <aside id="crm-sidebar" data-desktop-rail-only={railOnly} role={isMobileMenuOpen ? "dialog" : undefined}
            aria-modal={isMobileMenuOpen ? true : undefined}
            aria-label={isMobileMenuOpen ? "Menu de navegação" : undefined}
            className={cn(
            'fixed inset-y-0 left-0 z-50 flex h-full border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width,transform] duration-200 lg:static lg:translate-x-0',
            isMobileMenuOpen ? 'visible w-[var(--ds-nav-expanded-width)] max-w-full translate-x-0' : 'invisible -translate-x-full lg:visible lg:translate-x-0',
            railOnly ? 'lg:w-[var(--ds-nav-rail-width)]' : 'lg:w-[var(--ds-nav-expanded-width)]',
        )}>
            <div className="flex w-[var(--ds-nav-rail-width)] shrink-0 flex-col items-center border-r border-sidebar-border py-3">
                <Link href={visibleAreas[0]?.href ?? '/login'} aria-label="Infodive CRM — Início" className="focus-ring mb-4 flex shrink-0 size-[var(--ds-nav-target-size)] items-center justify-center rounded-[var(--radius-control)] border border-sidebar-border bg-surface text-primary">
                    <BarChart3 className="size-[var(--ds-nav-icon-size)]" aria-hidden="true" />
                </Link>
                <nav aria-label="Áreas principais" className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto overflow-x-hidden px-2 py-1 [scrollbar-width:thin]">
                    {visibleAreas.map((area) => {
                        const Icon = area.icon;
                        const isActive = area === activeArea;
                        return <Link key={area.label} href={area.href} aria-label={area.label} aria-current={isActive ? 'page' : undefined} title={area.label} onClick={() => setIsMobileMenuOpen(false)} className={cn('focus-ring flex shrink-0 size-[var(--ds-nav-target-size)] items-center justify-center rounded-[var(--radius-control)] transition-colors', isActive ? 'bg-sidebar-primary text-sidebar-primary-foreground' : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground')}><Icon className="size-[var(--ds-nav-icon-size)]" aria-hidden="true" /></Link>;
                    })}
                </nav>
                <div className={cn('mt-3 hidden shrink-0 flex-col items-center gap-2', railOnly && 'lg:flex')}>
                    <Avatar className="size-8" title={userProfile.full_name ?? undefined}><AvatarImage src={userProfile.avatar_url || ''} /><AvatarFallback>{userProfile.full_name?.charAt(0) || 'U'}</AvatarFallback></Avatar>
                    <button type="button" onClick={handleLogout} className="focus-ring flex size-[var(--ds-nav-target-size)] items-center justify-center rounded-[var(--radius-control)] text-muted-foreground hover:bg-sidebar-accent hover:text-destructive" title="Sair do sistema" aria-label="Sair do sistema"><LogOut className="size-4" aria-hidden="true" /></button>
                </div>
            </div>

            <div className={cn('flex min-w-0 flex-1 flex-col overflow-hidden', railOnly && 'lg:hidden')}>
                <div className="flex h-16 shrink-0 items-center justify-between border-b border-sidebar-border px-4">
                    <div className="min-w-0"><p className="ds-type-label text-muted-foreground">Infodive CRM</p><h2 className="truncate ds-type-emphasis tracking-normal">{activeArea?.label}</h2></div>
                    <button type="button" data-slot="crm-mobile-menu-close" aria-label="Fechar menu" onClick={() => setIsMobileMenuOpen(false)} className="focus-ring rounded-[var(--radius-control)] p-2 text-sidebar-foreground/70 hover:bg-sidebar-accent lg:hidden"><X className="size-5" /></button>
                </div>
                <nav aria-label={`Navegação de ${activeArea?.label}`} className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-4">
                    {activeArea?.items.map((item) => {
                        const Icon = item.icon;
                        const isActive = isEntryActive(item, pathname);
                        return <Link key={item.href} href={item.href} aria-current={isActive ? 'page' : undefined} onClick={() => setIsMobileMenuOpen(false)} className={cn('focus-ring flex min-h-[var(--ds-nav-target-size)] items-center gap-3 rounded-[var(--radius-control)] px-3 ds-type-body transition-colors', isActive ? 'bg-sidebar-primary text-sidebar-primary-foreground' : 'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground')}><Icon className="size-4 shrink-0" aria-hidden="true" /><span className="font-medium">{item.label}</span></Link>;
                    })}
                </nav>
                <div className="shrink-0 border-t border-sidebar-border p-3"><div className="flex items-center gap-3 rounded-[var(--radius-control)] px-2 py-2"><Avatar className="size-8"><AvatarImage src={userProfile.avatar_url || ''} /><AvatarFallback>{userProfile.full_name?.charAt(0) || 'U'}</AvatarFallback></Avatar><div className="min-w-0 flex-1"><p className="truncate ds-type-record">{userProfile.full_name}</p><p className="truncate ds-type-label text-muted-foreground capitalize">{userProfile.role}</p></div><button type="button" onClick={handleLogout} className="focus-ring rounded-[var(--radius-control)] p-2 text-muted-foreground hover:bg-sidebar-accent hover:text-destructive" title="Sair do sistema" aria-label="Sair do sistema"><LogOut className="size-4" /></button></div></div>
            </div>
        </aside>
    );
}
