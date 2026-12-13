'use client';
import { Inbox,Send,File,Trash2,AlertCircle,Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { MailFolder } from '@crm/back/contracts/mail';
interface EmailSidebarProps {selectedFolder:MailFolder;onSelectFolder:(folder:MailFolder)=>void;onCompose:()=>void;}
const folders=[{id:'inbox',label:'Entrada',icon:Inbox},{id:'sent',label:'Enviados',icon:Send},{id:'drafts',label:'Rascunhos',icon:File},{id:'spam',label:'Spam',icon:AlertCircle},{id:'trash',label:'Lixeira',icon:Trash2}] as const;
export function EmailSidebar({selectedFolder,onSelectFolder,onCompose}:EmailSidebarProps){
    return <div className="w-[var(--ds-mail-folders-width)] flex flex-col h-full border-r border-border bg-card">
        <div className="p-3"><Button onClick={onCompose} className="w-full"><Plus/> Nova Mensagem</Button></div>
        <nav aria-label="Pastas de e-mail" className="flex-1 overflow-y-auto px-2 space-y-1">
            {folders.map(folder=><button key={folder.id} aria-current={selectedFolder===folder.id?'page':undefined} onClick={()=>onSelectFolder(folder.id)}
                className={cn('w-full flex items-center gap-2 px-2.5 py-2 ds-type-control rounded-[var(--radius-control)] transition-colors focus-ring',
                selectedFolder===folder.id?'bg-accent text-accent-foreground':'text-muted-foreground hover:bg-accent/50 hover:text-foreground')}>
                <folder.icon className="size-4" aria-hidden="true"/>{folder.label}
            </button>)}
        </nav>
    </div>;
}
