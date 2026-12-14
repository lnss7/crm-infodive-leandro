import { DEFAULT_ALERT_THRESHOLDS } from '../src/contracts/alert-thresholds';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredFileRecord } from '../src/contracts/stored-file';
import type { Actor, ActorTransaction } from '../src/db/actor';
import type { StoredOrder } from '../src/repositories/sales-orders-repository';

const orders = vi.hoisted(() => ({ listOrders: vi.fn(), lockOrder: vi.fn(), linkInvoice: vi.fn() }));
const files = vi.hoisted(() => ({ findStoredFileById: vi.fn(), activatePendingStoredFile: vi.fn() }));
vi.mock('../src/repositories/organizations-repository', () => ({ findAlertThresholds: async () => DEFAULT_ALERT_THRESHOLDS }));
vi.mock('../src/repositories/sales-orders-repository', () => orders);
vi.mock('../src/repositories/stored-files-repository', async original => ({
    ...await original<typeof import('../src/repositories/stored-files-repository')>(),
    ...files,
    createDatabaseStoredFilesStore: () => ({
        findFileById: (_actor: Actor, id: string) => files.findStoredFileById({}, id),
        activatePendingFile: (_actor: Actor, id: string) => files.activatePendingStoredFile({}, id),
    }),
}));

import { createInvoiceService } from '../src/services/InvoiceService';

const organizationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const orderId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const fileId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const actor = (role: Actor['role']) => ({ userId: '11111111-1111-4111-8111-111111111111', organizationId, role }) as Actor;
const runWithActor = <T,>(_actor: Actor, work: (tx: ActorTransaction) => Promise<T>) => work({} as ActorTransaction);
const now = new Date('2026-12-10T12:00:00Z');

const xml = '<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe><ide><nNF>45001</nNF><dhEmi>2026-12-01T09:00:00-03:00</dhEmi></ide>'
    + '<emit><xNome>Emitente Sintético</xNome></emit><total><ICMSTot><vNF>1000.00</vNF></ICMSTot></total>'
    + '<cobr><dup><dVenc>2027-01-15</dVenc><vDup>333.34</vDup></dup><dup><dVenc>2027-02-15</dVenc><vDup>666.66</vDup></dup></cobr></infNFe></NFe></nfeProc>';

let content = Buffer.from(xml);
const bucket = {
    createPresignedUploadUrl: vi.fn(), createPresignedDownloadUrl: vi.fn(),
    headObject: vi.fn(async () => ({ contentType: 'application/xml', sizeBytes: content.length })),
    getObject: vi.fn(async () => content),
};
const service = createInvoiceService({ runWithActor, bucket, now: () => now, readPdfText: async () => { throw new Error('synthetic'); } });

function file(change: Partial<StoredFileRecord> = {}): StoredFileRecord {
    return {
        id: fileId, organization_id: organizationId, uploaded_by: actor('admin').userId, entity_type: 'sales_order', entity_id: orderId,
        category: 'nota_fiscal', file_name: 'nfe.xml', object_key: `${organizationId}/sales_order/${orderId}/${fileId}-nfe.xml`,
        content_type: 'application/xml', size_bytes: content.length, status: 'active', deleted_at: null, deleted_by: null,
        created_at: now.toISOString(), updated_at: now.toISOString(), ...change,
    };
}
function order(change: Partial<StoredOrder> = {}) {
    return { id: orderId, organization_id: organizationId, status: 'pedido_gerado', revision: 1, billed_at: null,
        invoice_file_id: null, owner_id: null, billing_entity: 'infodive', total: '1000.00', created_at: now, updated_at: now,
        delivered_at: null, deal_title: null, items: [], installments: [], ...change };
}

beforeEach(() => {
    vi.clearAllMocks();
    content = Buffer.from(xml);
    orders.listOrders.mockResolvedValue([order()]);
    orders.lockOrder.mockResolvedValue(order());
    orders.linkInvoice.mockResolvedValue(true);
    files.findStoredFileById.mockResolvedValue(file());
});

describe('reading an invoice (FR-22)', () => {
    it('returns number and installments in cents without writing the Order', async () => {
        expect(await service.preview(actor('operacoes'), orderId, fileId)).toEqual({
            file_id: fileId, number: '45001', issued_on: '2026-12-01', total_cents: 100_000, issuer: 'Emitente Sintético',
            installments: [{ due_date: '2027-01-15', amount_cents: 33_334 }, { due_date: '2027-02-15', amount_cents: 66_666 }],
        });
        expect(orders.linkInvoice).not.toHaveBeenCalled();
    });

    it('confirms a pending upload before reading it', async () => {
        files.findStoredFileById.mockResolvedValue(file({ status: 'pending' }));
        files.activatePendingStoredFile.mockResolvedValue(file());
        await service.preview(actor('operacoes'), orderId, fileId);
        expect(files.activatePendingStoredFile).toHaveBeenCalled();
    });

    it.each([
        ['<nfeProc>', 'XML inválido ou incompleto.'],
        ['<a/>', 'Envie o XML de uma única NF-e.'],
    ])('answers the reason of an unreadable XML (%s)', async (body, message) => {
        content = Buffer.from(body);
        await expect(service.preview(actor('admin'), orderId, fileId)).rejects.toMatchObject({ code: 'CRM_VALIDATION', message });
    });

    it.each([
        ['not a pdf', 'PDF inválido.'],
        ['%PDF-1.7 broken', 'Não foi possível ler o PDF. Utilize o XML da NF-e.'],
    ])('answers the reason of an unreadable PDF (%s)', async (body, message) => {
        content = Buffer.from(body);
        files.findStoredFileById.mockResolvedValue(file({ content_type: 'application/pdf' }));
        await expect(service.preview(actor('admin'), orderId, fileId)).rejects.toMatchObject({ code: 'CRM_VALIDATION', message });
    });

    it.each([
        { entity_id: '99999999-9999-4999-8999-999999999999' },
        { entity_type: 'deal' as const },
        { category: 'outro' },
        { status: 'deleted' as const },
    ])('refuses a file that is not this Order invoice (%#)', async change => {
        files.findStoredFileById.mockResolvedValue(file(change));
        await expect(service.preview(actor('admin'), orderId, fileId)).rejects.toMatchObject({ code: 'CRM_NOT_FOUND' });
        expect(bucket.getObject).not.toHaveBeenCalled();
    });

    it('refuses a seller before touching any file', async () => {
        await expect(service.preview(actor('vendedor'), orderId, fileId)).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(service.attach(actor('vendedor'), orderId, { revision: 1, file_id: fileId })).rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        await expect(service.requestUpload(actor('vendedor'), orderId, { file_name: 'nfe.xml', content_type: 'application/xml', size_bytes: 1 }))
            .rejects.toMatchObject({ code: 'CRM_FORBIDDEN' });
        expect(files.findStoredFileById).not.toHaveBeenCalled();
    });
});

describe('attaching an invoice', () => {
    const attach = (revision = 1) => service.attach(actor('operacoes'), orderId, { revision, file_id: fileId });
    const linked = () => orders.linkInvoice.mock.calls[0][2];

    it.each([
        ['pedido_gerado', 'nf_emitida'],
        ['nf_emitida', 'nf_emitida'],
        ['entregue', 'entregue'],
    ])('takes an Order in %s to %s with the installments read from the file', async (from, to) => {
        orders.lockOrder.mockResolvedValue(order({ status: from as StoredOrder['status'] }));
        await attach();
        expect(linked()).toEqual({ fileId, number: '45001', status: to, now,
            installments: [{ due_date: '2027-01-15', amount_cents: 33_334 }, { due_date: '2027-02-15', amount_cents: 66_666 }] });
    });

    it('is a no-op when the same file is already attached', async () => {
        orders.lockOrder.mockResolvedValue(order({ invoice_file_id: fileId, revision: 2 }));
        orders.listOrders.mockResolvedValue([order({ status: 'nf_emitida' })]);
        await expect(attach()).resolves.toMatchObject({ id: orderId });
        expect(orders.linkInvoice).not.toHaveBeenCalled();
    });

    it('refuses to attach when cancellation happened before the Order lock', async () => {
        orders.lockOrder.mockResolvedValue(order({ cancelled_at: now }));
        await expect(attach()).rejects.toMatchObject({ code: 'CRM_INVALID_STATE', message: 'Este Pedido foi cancelado.' });
        expect(orders.linkInvoice).not.toHaveBeenCalled();
    });

    it('refuses a second invoice', async () => {
        orders.lockOrder.mockResolvedValue(order({ invoice_file_id: '99999999-9999-4999-8999-999999999999' }));
        await expect(attach()).rejects.toMatchObject({ code: 'CRM_CONFLICT', message: 'O Pedido já possui nota fiscal.' });
        expect(orders.linkInvoice).not.toHaveBeenCalled();
    });

    it('answers CRM_CONFLICT to a stale revision', async () => {
        orders.lockOrder.mockResolvedValue(order({ revision: 3 }));
        await expect(attach()).rejects.toMatchObject({ code: 'CRM_CONFLICT' });
        expect(orders.linkInvoice).not.toHaveBeenCalled();
    });
});
