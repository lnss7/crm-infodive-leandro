'use client';

import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import { type Product } from '@crm/back/contracts/product';
import { Package, Trash2, Edit, Server, Laptop, Cloud, Shield, Database, Layout, HardDrive, Cpu, DatabaseBackup, Archive, Network, Smartphone, Copy, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

interface ProductCardProps {
    product: Product;
    onEdit?: (product: Product) => void;
    onDelete?: (id: string) => void;
    onDuplicate?: (product: Product) => void;
}

const iconMap: Record<string, LucideIcon> = {
    'Server': Server,
    'Laptop': Laptop,
    'Cloud': Cloud,
    'Shield': Shield,
    'Database': Database,
    'Layout': Layout,
    'HardDrive': HardDrive,
    'Cpu': Cpu,
    'Package': Package,
    'DatabaseBackup': DatabaseBackup,
    'Archive': Archive,
    'Network': Network,
    'Smartphone': Smartphone
};

export function ProductCard({ product, onEdit, onDelete, onDuplicate }: ProductCardProps) {
    const Icon = iconMap[product.icon || 'Server'] || Package;
    const categoryLabel = ({ Hardware: 'Hardware', Software: 'Software', Services: 'Serviços', Server: 'Servidores' } as Record<string, string>)[product.category] ?? product.category;

    return (
        <div className="bg-card p-3 rounded-[var(--radius-panel)] border border-border hover:border-primary/30 transition-all duration-300 group hover:-translate-y-1 hover:shadow-card-ui flex flex-col h-full relative overflow-hidden">
            <div className="flex justify-between items-start mb-4 relative z-10">
                <div className="h-10 w-10 rounded-[var(--radius-panel)] bg-muted flex items-center justify-center text-primary border border-border group-hover:border-primary/30 group-hover:text-primary transition-all shadow-inner group-hover:scale-110 duration-300">
                    <Icon className="h-5 w-5" />
                </div>

                <RowActionsMenu label={`Ações do produto ${product.name}`} actions={[
                    onEdit && {label:'Editar',icon:Edit,onAction:()=>onEdit(product)},
                    onDuplicate && {label:'Duplicar',icon:Copy,onAction:()=>onDuplicate(product)},
                    onDelete && {label:'Excluir',icon:Trash2,destructive:true,onAction:()=>onDelete(product.id)}
                ]} />
            </div>

            <div className="flex-1 relative z-10">
                <div className="flex items-center gap-2 mb-1">
                    <Badge variant="outline" className="bg-surface-subtle text-foreground border-border text-metadata-ui font-bold ds-case-default tracking-normal px-1.5 py-0">
                        {product.brand}
                    </Badge>
                </div>
                <h3 className="font-bold text-foreground text-body-ui mb-0.5 truncate tracking-normal group-hover:text-primary transition-colors">{product.name}</h3>
                <p className="text-metadata-ui text-foreground font-mono mb-2 font-bold tracking-normal">{product.sku}</p>

                <p className="text-metadata-ui text-foreground line-clamp-2 min-h-[32px] leading-relaxed font-medium">{product.description}</p>
            </div>

            <div className="mt-4 flex flex-wrap gap-1.5 relative z-10">
                <Badge variant="outline" className="bg-surface-subtle text-foreground border-border text-metadata-ui font-bold ds-case-default tracking-normal px-1.5 py-0">
                    {categoryLabel}
                </Badge>
                {product.subcategory && (
                    <Badge variant="outline" className="bg-surface-subtle text-foreground border-border text-metadata-ui font-bold ds-case-default tracking-normal px-1.5 py-0">
                        {product.subcategory}
                    </Badge>
                )}
            </div>
        </div>
    );
}
