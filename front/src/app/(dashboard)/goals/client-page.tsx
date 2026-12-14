'use client';

import { useState } from 'react';
import { Target, Calculator, Megaphone, TrendingUp } from 'lucide-react';
import { GoalsTab } from '@/components/goals/tabs/GoalsTab';
import { CommissionRulesTab } from '@/components/goals/tabs/CommissionRulesTab';
import { CampaignsTab } from '@/components/goals/tabs/CampaignsTab';
import { PlanningTab } from '@/components/goals/tabs/PlanningTab';
import { PageHeader } from '@/components/layout/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePermissions } from '@/hooks/usePermissions';

type GoalsTabValue = 'goals' | 'commissions' | 'campaigns' | 'planning';

export function GoalsClientPage() {
    const { can } = usePermissions();
    const tabs: Array<{ value: GoalsTabValue; label: string; icon: typeof Target }> = [
        ...(can('goals:read') ? [{ value: 'goals' as const, label: 'Metas de Vendas', icon: Target }] : []),
        ...(can('commission_rules:read') ? [{ value: 'commissions' as const, label: 'Regras de Comissão', icon: Calculator }] : []),
        ...(can('campaigns:read') ? [{ value: 'campaigns' as const, label: 'Gestão de Campanhas', icon: Megaphone }] : []),
        ...(can('planning:read') ? [{ value: 'planning' as const, label: 'Planejamento Financeiro', icon: TrendingUp }] : []),
    ];
    const [activeTab, setActiveTab] = useState<GoalsTabValue>(tabs[0]?.value ?? 'goals');

    if (tabs.length === 0) {
        return (
            <div className="ds-workspace-stack">
                <PageHeader title="Metas e Comissões" description="Consulte metas e regras de comissionamento disponíveis para seu papel." />
                <p role="alert" className="ds-type-body text-muted-foreground rounded-[var(--radius-panel)] border border-border bg-card p-4">
                    Acesso restrito às informações de metas e comissões.
                </p>
            </div>
        );
    }

    return (
        <div className="ds-workspace-stack">
            <PageHeader 
                title="Metas e Comissões" 
                description="Gerencie as metas mensais e regras de comissionamento da equipe." 
            />

            {/* Navigation Tabs */}
            <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as GoalsTabValue)} className="w-full">
                <TabsList layout="workspace" aria-label="Seções de metas e comissões" className="mb-3">
                    {tabs.map(({ value, label, icon: Icon }) => (
                        <TabsTrigger key={value} value={value}>
                            <Icon className="h-4 w-4" /> {label}
                        </TabsTrigger>
                    ))}
                </TabsList>

                {/* Content Area */}
                <div className="min-h-[600px] rounded-[var(--radius-panel)] border border-border bg-card p-4 shadow-[var(--shadow-card)]">
                    <TabsContent value="goals" className="mt-0 outline-none">
                        <GoalsTab />
                    </TabsContent>
                    <TabsContent value="commissions" className="mt-0 outline-none">
                        <CommissionRulesTab />
                    </TabsContent>
                    <TabsContent value="campaigns" className="mt-0 outline-none">
                        <CampaignsTab />
                    </TabsContent>
                    <TabsContent value="planning" className="mt-0 outline-none">
                        <PlanningTab />
                    </TabsContent>
                </div>
            </Tabs>
        </div>
    );
}
