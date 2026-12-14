import { businessDay, reportCsvCell } from '../contracts/analytics';
import type { DashboardTask } from '../contracts/dashboard';
import type { DashboardDeal, DashboardOperationsRow, DashboardProduct } from './dashboard';
import { opportunityPeriodDate } from './opportunity';
import { opportunityItemUnitPrice } from './opportunity-item';
import { ORDER_STATUS_LABELS } from '../contracts/order';

interface DashboardCsvRows {
    commercial: { deals: DashboardDeal[]; products: DashboardProduct[]; tasks: DashboardTask[] } | null;
    orders: DashboardOperationsRow[];
    installments: (DashboardOperationsRow & { orderId: string })[];
}

const amount = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
const columns = ['Tipo', 'ID', 'Registro relacionado', 'Nome', 'Empresa', 'Responsável', 'Status', 'Data',
    'Moeda', 'Valor total', 'Quantidade', 'Valor unitário', 'Motivo da perda'];

function operationCells(type: string, row: DashboardOperationsRow, orderId: string) {
    const status = type === 'Pedido'
        ? (ORDER_STATUS_LABELS as Readonly<Record<string, string>>)[row.status] ?? row.status
        : ({ pending: 'Pendente', partial: 'Parcial', paid: 'Paga' } as Readonly<Record<string, string>>)[row.status] ?? row.status;
    return [type, row.id, orderId, row.title ?? (type === 'Pedido' ? 'Pedido sem nome' : ''), row.company ?? '', '', status, businessDay(row.date),
        row.currency, amount.format(row.value_cents / 100), '', '', ''];
}

export function renderDashboardCsv({ commercial, orders, installments }: DashboardCsvRows): string {
    const rows = [
        columns,
        ...(commercial?.deals ?? []).map((deal) => ['Oportunidade', deal.id, '', deal.title, deal.company, deal.owner,
            deal.stage, businessDay(opportunityPeriodDate(deal)), deal.currency, amount.format(deal.value_cents / 100),
            '', '', deal.loss_reason]),
        ...(commercial?.products ?? []).map((item) => {
            const price = item.currency === 'USD' && item.unitPriceCents > 0 && !item.exchangeRate
                ? null : opportunityItemUnitPrice(item.unitPriceCents, item.currency, item.exchangeRate);
            return ['Item ganho', item.id, item.dealId, item.name, '', '', '', '', item.currency, '',
                item.quantity, price === null ? '' : amount.format(price / 100), ''];
        }),
        ...(commercial?.tasks ?? []).map((task) => ['Tarefa', task.id, '', task.title, '', task.owner,
            '', task.dueDate, '', '', '', '', '']),
        ...orders.map((row) => operationCells('Pedido', row, '')),
        ...installments.map((row) => operationCells('Parcela', row, row.orderId)),
    ];
    // A BOM and semicolon-separated, quoted columns keep Brazilian Excel imports predictable.
    return '\uFEFF' + rows.map((row) => row.map((value) => reportCsvCell(String(value ?? ''))).join(';')).join('\r\n');
}
