'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { isSaleActive } from '@crm/back/contracts/sale-cancellation';
import { usePermissions } from '@/hooks/usePermissions';
import { useSalesOrders, type OrderRecord, type OrderStatus } from '@/hooks/useSalesOrders';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { DashboardTab } from './tabs/DashboardTab';
import { OrdersTab } from './tabs/OrdersTab';
import { InstallmentsTab } from './tabs/InstallmentsTab';
import { Activity, LayoutDashboard, Package, CreditCard } from 'lucide-react';

export default function SalesList({ initialTab = 'dashboard' }: { initialTab?: 'dashboard' | 'orders' }) {
    const { fetchSalesOrders, updateOrderStatus, loading, readError } = useSalesOrders();
    const { can } = usePermissions();
    const [orders, setOrders] = useState<OrderRecord[]>([]);
    const [activeTab, setActiveTab] = useState<string>(initialTab);
    const [ordersFilter, setOrdersFilter] = useState<string | null>(null);

    const loadOrders = useCallback(async () => {
        const data = await fetchSalesOrders();
        setOrders(data ?? []);
    }, [fetchSalesOrders]);

    useEffect(() => {
        let active = true;
        Promise.resolve().then(async () => {
            const data = await fetchSalesOrders();
            if (active) setOrders(data ?? []);
        });
        return () => {
            active = false;
        };
    }, [fetchSalesOrders]);

    const handleStatusUpdate = async (order: OrderRecord, status: OrderStatus) => {
        const updated = await updateOrderStatus(order, status);
        if (updated) {
            setOrders(prev => prev.map(o => o.id === updated.id ? updated : o));
        } else {
            await loadOrders();
        }
    };

    const navigateToOrders = (filter?: string) => {
        setOrdersFilter(filter || null);
        setActiveTab('orders');
    };

    if (readError) {
        return <section className="rounded-[var(--radius-panel)] border border-border bg-card p-6 space-y-3">
            <p role="alert" className="text-body-ui text-destructive-readable">{readError}</p>
            <Button variant="outline" onClick={loadOrders}>Tentar novamente</Button>
        </section>;
    }
    if (loading && orders.length === 0) {
        return (
            <div className="flex items-center justify-center p-12">
                <Activity className="animate-spin text-primary w-8 h-8" />
            </div>
        );
    }

    const sales = orders.filter(isSaleActive);
    return (
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
            <TabsList layout="workspace" aria-label="Seções de vendas">
                <TabsTrigger value="dashboard" className="gap-2">
                    <LayoutDashboard className="w-4 h-4" />
                    Visão Geral
                </TabsTrigger>
                <TabsTrigger value="orders" className="gap-2">
                    <Package className="w-4 h-4" />
                    Pedidos
                    {sales.length > 0 && (
                        <span className="ml-1 px-1.5 py-0.5 rounded-[var(--radius-control)] bg-surface-raised border border-border text-foreground text-metadata-ui font-semibold">{sales.length}</span>
                    )}
                </TabsTrigger>
                <TabsTrigger value="installments" className="gap-2">
                    <CreditCard className="w-4 h-4" />
                    Financeiro
                </TabsTrigger>
            </TabsList>

            <TabsContent value="dashboard">
                <DashboardTab
                    orders={orders}
                    onNavigateToOrders={navigateToOrders}
                />
            </TabsContent>

            <TabsContent value="orders">
                <OrdersTab
                    orders={orders}
                    canEdit={can('orders:edit')}
                    onStatusUpdate={handleStatusUpdate}
                    canEditInstallments={can('installments:edit')}
                    deliveryPermissions={{ read: can('delivery:read'), create: can('delivery:create'), edit: can('delivery:edit') }}
                    canPayCommission={can('commissions:pay')}
                    onReload={loadOrders}
                    initialFilter={ordersFilter}
                />
            </TabsContent>

            <TabsContent value="installments">
                <InstallmentsTab
                    orders={sales}
                    canEdit={can('installments:edit')}
                    onReload={loadOrders}
                />
            </TabsContent>
        </Tabs>
    );
}
