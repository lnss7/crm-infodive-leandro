import { CrmApiError } from '../contracts/api-rpc';
import { INVOICE_FILE_CATEGORY, invoiceUploadSchema, type AttachInvoiceInput, type InvoicePreview } from '../contracts/invoice';
import type { OrderRecord } from '../contracts/order';
import type { PresignedDownloadGrant, PresignedUploadGrant, StoredFileRecord } from '../contracts/stored-file';
import { withActor, type Actor, type ActorTransaction } from '../db/actor';
import { orderStatusAfterInvoice } from '../domain/order';
import { requireActiveOrder } from '../domain/sale-cancellation';
import { permissionScope } from '../domain/permission-matrix';
import { extractInvoice, InvoiceExtractionError } from '../lib/invoice-extraction';
import * as orderRepository from '../repositories/sales-orders-repository';
import { createS3StorageBucketRepository, type StorageBucketPort, type StorageObjectReader } from '../repositories/storage-bucket-repository';
import { createDatabaseStoredFilesStore, findStoredFileById } from '../repositories/stored-files-repository';
import { createFileStorageService } from './FileStorageService';
import { createOrdersService } from './OrderService';

export function createInvoiceService(deps: {
    runWithActor?: typeof withActor;
    bucket?: StorageBucketPort & StorageObjectReader;
    now?: () => Date;
    readPdfText?: (bytes: Buffer) => Promise<string>;
} = {}) {
    const run = deps.runWithActor ?? withActor;
    const now = deps.now ?? (() => new Date());
    const orders = createOrdersService({ runWithActor: run, now });
    let bucket = deps.bucket;
    const storage = () => bucket ??= createS3StorageBucketRepository();

    const files = () => createFileStorageService<Actor>({
        bucket: storage(),
        store: createDatabaseStoredFilesStore(run),
        resolveParent: async (actor, entityType, entityId) => {
            if (entityType !== 'sales_order') return null;
            const [order] = await run(actor, tx => orderRepository.listOrders(tx, { id: entityId }));
            return order ? { organizationId: order.organization_id, ownerId: order.owner_id } : null;
        },
    });

    function requireAttacher(actor: Actor) {
        if (!permissionScope(actor.role, 'invoices:create')) throw new CrmApiError('CRM_FORBIDDEN');
    }

    async function requireActiveInvoiceOrder(tx: ActorTransaction, orderId: string) {
        const [order] = await orderRepository.listOrders(tx, { id: orderId });
        if (!order) throw new CrmApiError('CRM_NOT_FOUND', 'Pedido não encontrado.');
        requireActiveOrder(order);
    }

    function isInvoiceOf(file: StoredFileRecord | null, orderId: string): file is StoredFileRecord {
        return !!file && file.entity_type === 'sales_order' && file.entity_id === orderId
            && file.category === INVOICE_FILE_CATEGORY && file.status !== 'deleted';
    }

    /** Confirms the upload when still pending, then reads the invoice from the bucket. */
    async function readInvoice(actor: Actor, orderId: string, fileId: string): Promise<InvoicePreview> {
        let file = await run(actor, async tx => {
            await requireActiveInvoiceOrder(tx, orderId);
            return findStoredFileById(tx, fileId);
        });
        if (!isInvoiceOf(file, orderId)) throw new CrmApiError('CRM_NOT_FOUND', 'Arquivo da nota fiscal não encontrado.');
        if (file.status === 'pending') file = await files().confirmUpload(actor, { file_id: fileId });
        const bytes = await storage().getObject({ organizationId: actor.organizationId, objectKey: file.object_key });
        if (!bytes) throw new CrmApiError('CRM_NOT_FOUND', 'Arquivo da nota fiscal não encontrado.');
        try {
            const invoice = await extractInvoice(bytes, file.content_type, deps.readPdfText);
            const isoDate = (value: string) => value.split('/').reverse().join('-');
            const cents = (value: number) => Math.round(value * 100);
            return {
                file_id: file.id, number: invoice.number, issued_on: isoDate(invoice.date),
                total_cents: cents(invoice.total), issuer: invoice.issuer,
                installments: invoice.boletos.map(boleto => ({ due_date: isoDate(boleto.dueDate), amount_cents: cents(boleto.amount) })),
            };
        } catch (error) {
            if (error instanceof InvoiceExtractionError) throw new CrmApiError('CRM_VALIDATION', error.message);
            throw error;
        }
    }

    return {
        async requestUpload(actor: Actor, orderId: string, input: unknown): Promise<PresignedUploadGrant> {
            requireAttacher(actor);
            const parsed = invoiceUploadSchema.safeParse(input);
            if (!parsed.success) throw new CrmApiError('CRM_VALIDATION', parsed.error.issues[0]?.message);
            await run(actor, tx => requireActiveInvoiceOrder(tx, orderId));
            return files().authorizeUpload(actor, {
                ...parsed.data, entity_type: 'sales_order', entity_id: orderId, category: INVOICE_FILE_CATEGORY,
            });
        },
        async preview(actor: Actor, orderId: string, fileId: string): Promise<InvoicePreview> {
            requireAttacher(actor);
            return readInvoice(actor, orderId, fileId);
        },
        /** Links the file, creates the installments and moves the Order, all in one transaction (AD-17). */
        async attach(actor: Actor, orderId: string, { revision, file_id: fileId }: AttachInvoiceInput): Promise<OrderRecord> {
            requireAttacher(actor);
            const invoice = await readInvoice(actor, orderId, fileId);
            await run(actor, async (tx: ActorTransaction) => {
                const order = await orderRepository.lockOrder(tx, orderId);
                if (!order) throw new CrmApiError('CRM_NOT_FOUND', 'Pedido não encontrado.');
                requireActiveOrder(order);
                // Repeating the same attachment succeeds without writing again.
                if (order.invoice_file_id === fileId) return;
                if (order.invoice_file_id) throw new CrmApiError('CRM_CONFLICT', 'O Pedido já possui nota fiscal.');
                if (order.revision !== revision) throw new CrmApiError('CRM_CONFLICT');
                const linked = await orderRepository.linkInvoice(tx, order, {
                    fileId, number: invoice.number, installments: invoice.installments,
                    status: orderStatusAfterInvoice(order.status), now: now(),
                });
                if (!linked) throw new CrmApiError('CRM_CONFLICT');
            });
            return orders.get(actor, orderId);
        },
        async downloadUrl(actor: Actor, orderId: string): Promise<PresignedDownloadGrant> {
            if (!permissionScope(actor.role, 'invoices:read')) throw new CrmApiError('CRM_FORBIDDEN');
            const [order] = await run(actor, tx => orderRepository.listOrders(tx, { id: orderId }));
            if (!order?.invoice_file_id) throw new CrmApiError('CRM_NOT_FOUND', 'Nota fiscal não encontrada.');
            return files().authorizeDownload(actor, { file_id: order.invoice_file_id });
        },
    };
}
