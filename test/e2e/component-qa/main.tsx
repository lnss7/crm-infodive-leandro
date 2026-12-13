import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../../front/src/app/globals.css';
import { ActivityRemindersPanel } from '@/components/activities/ActivityRemindersPanel';
import { DashboardSellerPerformance } from '@/app/(dashboard)/dashboard/client-page';
import type { DashboardWorkspace } from '@crm/back/contracts/dashboard';
import { GoalsTab } from '@/components/goals/tabs/GoalsTab';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { Dialog, DialogTrigger, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { EnhancedProgressBar } from '@/components/goals/EnhancedProgressBar';
import { StatsGrid } from '@/components/layout/StatsGrid';
import { PremiumEmptyState } from '@/components/ui/PremiumEmptyState';
import { LeadCard } from '@/components/leads/LeadCard';
import { EmailList } from '@/components/email/EmailList';
import { EmailDetail } from '@/components/email/EmailDetail';
import type { MailMessage } from '@crm/back/contracts/mail';
import { Users, Target, TrendingUp, Zap } from 'lucide-react';

const theme = new URLSearchParams(window.location.search).get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.classList.toggle('dark', theme === 'dark');

function SyntheticMailbox() {
    const messages: MailMessage[] = Array.from({length: 12}, (_, i) => ({
        id: `synthetic-${i}`, sender: {name: 'Contato QA de nome extenso para conferir a leitura', email: 'contato-sintetico@example.invalid', avatar: ''},
        subject: `Mensagem fictícia ${i + 1}`, preview: 'Conteúdo inteiramente sintético para verificar a lista e o painel de leitura.',
        body: 'Mensagem sem dados reais. Nenhum serviço de e-mail foi contatado.', date: '2026-01-01T12:00:00Z',
        read: i % 2 === 0, labels: i === 1 ? ['Etiqueta QA'] : [], hasAttachment: false, truncated: false,
    }));
    const [selected, setSelected] = React.useState<string | null>(null);
    return <section aria-label="Componentes de e-mail sintéticos" className="min-w-0 lg:col-span-2">
        <h2 className="ds-type-section-title mb-3">Lista e leitura de e-mail (fixture)</h2>
        <div className="ds-mail-workspace flex bg-card border border-border overflow-hidden rounded-[var(--radius-panel)]">
            <div className={`ds-mail-list-pane min-w-0 min-h-0 flex-col shrink-0 border-border ${selected ? 'hidden lg:flex' : 'flex'}`}>
                <EmailList emails={messages} selectedEmailId={selected} onSelectEmail={setSelected}/>
            </div>
            <div className={`ds-mail-reading-pane flex-1 min-w-0 min-h-0 ${selected ? 'block' : 'hidden lg:block'}`}>
                <EmailDetail email={messages.find(m=>m.id===selected)??null} onBack={()=>setSelected(null)}/>
            </div>
        </div>
    </section>;
}

function SyntheticNestedRowMenu() {
    const [selected, setSelected] = React.useState(0);
    const [open, setOpen] = React.useState(false);
    const dialogId = React.useId();
    return <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild aria-controls={open ? dialogId : undefined}><Button variant="outline" data-qa-dialog-opener="true">Abrir editor sintético de registro</Button></DialogTrigger>
        <DialogContent id={dialogId}>
            <DialogTitle>Editor sintético de registro</DialogTitle>
            <DialogDescription>Apenas dados locais de teste.</DialogDescription>
            <div className="flex items-center justify-between gap-2">
                <span className="text-body-ui" role="status">Seleções: {selected}</span>
                <RowActionsMenu label="Ações do registro sintético" actions={[
                    {label:'Selecionar registro',onAction:()=>setSelected(value=>value+1)},
                    {label:'Excluir registro',destructive:true,disabled:true,onAction:()=>{throw Error('Disabled action invoked');}}
                ]} />
            </div>
        </DialogContent>
    </Dialog>;
}

function App() {
    const performers: NonNullable<DashboardWorkspace['commercial']>['sellers'] = [
        { id: 'seller-a', name: 'Operador Sintético A', won: 4, lost: 4, winRateBps: 5000,
            revenue: [{ currency: 'BRL', total_cents: 7_850_000 }] },
        { id: 'seller-b', name: 'Operador Sintético B', won: 1, lost: 1, winRateBps: 5000,
            revenue: [{ currency: 'BRL', total_cents: 4_500_000 }] },
    ];
    return (
        <main className="min-h-screen bg-background p-6 text-foreground">
            <h1 className="mb-4 text-xl font-bold">Auditoria de componentes CRM B4</h1>
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <section aria-label="Lembretes vazios" className="min-w-0">
                    <ActivityRemindersPanel compact maxItems={5} />
                </section>
                <section aria-label="Lembretes presentes" className="min-w-0">
                    <ActivityRemindersPanel dealId="synthetic-active" maxItems={5} />
                </section>
                <section aria-label="Líderes de desempenho" className="min-w-0">
                    <DashboardSellerPerformance sellers={performers} />
                </section>
                <section aria-label="Campos em ambos os temas" className="min-w-0 rounded-xl border border-border bg-card p-3">
                    <Input aria-label="Campo sintético" placeholder="Nome sintético" value="Entrada de teste" readOnly />
                </section>
                {/* Real shared primitives with intentionally conflicting caller classes.
                    This synthetic fixture exercises runtime composition before full CRM QA. */}
                <section aria-label="Contrato tipográfico dos controles" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3">
                    <Label data-qa-type="label" htmlFor="qa-type-input" className="ds-type-metadata text-metadata-ui font-bold">Campo de teste</Label>
                    <Input data-qa-type="input" id="qa-type-input" className="sm:text-metadata-ui font-bold" defaultValue="Exemplo" />
                    <Label htmlFor="qa-type-select">Seleção de teste</Label>
                    <ThemeSelect data-qa-type="select" id="qa-type-select" className="ds-type-label text-metadata-ui font-bold" defaultValue="first">
                        <option value="first">Primeira opção</option>
                        <option value="second">Segunda opção</option>
                    </ThemeSelect>
                    <Label htmlFor="qa-type-radix">Seletor compartilhado</Label>
                    <Select defaultValue="first">
                        <SelectTrigger data-qa-type="radix" id="qa-type-radix" className="ds-type-label text-metadata-ui font-bold"><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="first">Primeira opção</SelectItem><SelectItem value="second">Segunda opção</SelectItem></SelectContent>
                    </Select>
                    <Label htmlFor="qa-type-textarea">Observação de teste</Label>
                    <Textarea data-qa-type="textarea" id="qa-type-textarea" className="ds-type-metadata font-bold" defaultValue="Exemplo" />
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge data-qa-type="badge" className="ds-type-label text-metadata-ui font-semibold">Em andamento</Badge>
                        <Button data-qa-type="button" className="ds-type-label sm:text-metadata-ui font-bold">Confirmar</Button>
                        <Button data-qa-outline="true" variant="outline">Cancelar</Button>
                    </div>
                </section>
                <section aria-label="Indicadores de desempenho sintéticos" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3">
                    <EnhancedProgressBar value={0} />
                    <EnhancedProgressBar value={50} />
                    <EnhancedProgressBar value={85} />
                    <EnhancedProgressBar value={100} />
                </section>
                <section aria-label="Navegação de vendas responsiva" className="min-w-0 lg:col-span-2">
                    <Tabs defaultValue="dashboard">
                        <TabsList aria-label="Navegação comercial" className="grid w-full grid-cols-2 gap-1 p-1 sm:inline-flex sm:w-auto sm:flex-wrap">
                            <TabsTrigger data-qa-type="tab" value="dashboard">Visão Geral</TabsTrigger>
                            <TabsTrigger value="orders">Pedidos <span className="rounded-md border border-border bg-surface-raised px-1.5 py-0.5 text-foreground">8</span></TabsTrigger>
                            <TabsTrigger value="installments">Financeiro</TabsTrigger>
                            <TabsTrigger value="commissions">Comissões</TabsTrigger>
                        </TabsList>
                        <TabsContent value="dashboard">Painel de vendas demonstrativo</TabsContent>
                        <TabsContent value="orders">Pedidos demonstrativos</TabsContent>
                        <TabsContent value="installments">Financeiro demonstrativo</TabsContent>
                        <TabsContent value="commissions">Comissões demonstrativas</TabsContent>
                    </Tabs>
                </section>
                <section aria-label="Resumo compartilhado dos módulos" className="min-w-0 lg:col-span-2">
                    <StatsGrid items={[
                        { label: 'Total de Leads', value: 3, description: 'Base completa', icon: Users, color: 'text-primary', gradient: '', border: '' },
                        { label: 'Contatos Principais', value: 2, description: 'Interlocutores chave', icon: Target, color: 'text-primary', gradient: '', border: '' },
                        { label: 'Novos no mês', value: 1, description: 'Aquisição recente', icon: TrendingUp, color: 'text-primary', gradient: '', border: '' },
                        { label: 'Atividades', value: 4, description: 'Tarefas abertas', icon: Zap, color: 'text-primary', gradient: '', border: '' },
                    ]} />
                </section>
                <section aria-label="Cards reais de leads e contatos fictícios" className="min-w-0 grid grid-cols-1 gap-4 lg:col-span-2 md:grid-cols-2">
                    <LeadCard lead={{
                        id: 'fake-lead', contact_name: 'Contato QA de teste', company: 'Empresa Sintética',
                        email: 'contato@example.invalid', phone: '+55 11 0000-0000', city: 'Cidade QA',
                        status: 'Novo', interest: 'Software', created_at: '2026-01-01',
                    } as any} onEdit={() => { throw new Error('QA read-only'); }} onDelete={() => { throw new Error('QA read-only'); }}
                        onConvert={() => { throw new Error('QA read-only'); }} />
                </section>
                <section aria-label="Estados vazios dos módulos" className="min-w-0 lg:col-span-2">
                    <PremiumEmptyState icon={Users} title="Nenhum lead encontrado" description="Cadastre o primeiro lead para começar a qualificação." />
                    <PremiumEmptyState icon={Users} variant="inline" title="Nenhum contato vinculado" description="Use Editar para vincular os contatos desta oportunidade." />
                </section>
                <section aria-label="Abas de metas e comissões mobile" className="min-w-0 lg:col-span-2">
                    <Tabs defaultValue="goals">
                        <TabsList className="flex h-auto w-full flex-col items-stretch gap-1 p-2 sm:grid sm:grid-cols-2 xl:flex xl:flex-row xl:flex-wrap xl:justify-start">
                            {[
                                ['goals', 'Metas de Vendas'], ['commissions', 'Regras de Comissão'],
                                ['campaigns', 'Gestão de Campanhas'], ['planning', 'Planejamento Financeiro'],
                            ].map(([value, label]) =>
                                <TabsTrigger key={value} value={value} className="min-h-10 w-full min-w-0 justify-start whitespace-normal text-left sm:justify-center xl:w-auto">{label}</TabsTrigger>
                            )}
                        </TabsList>
                        <TabsContent value="goals">Metas de teste</TabsContent>
                    </Tabs>
                </section>
                <section aria-label="Metas reais com dados sintéticos" className="min-w-0 lg:col-span-2 rounded-xl border border-border bg-card p-3">
                    <GoalsTab />
                </section>
                <section aria-label="Menu aninhado sintético" className="min-w-0 lg:col-span-2">
                    <SyntheticNestedRowMenu />
                </section>
                <SyntheticMailbox />
            </div>
        </main>
    );
}
createRoot(document.getElementById('root')!).render(<App />);
