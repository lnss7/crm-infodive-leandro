import type {
    Account,
    AccountBillingUpdateInput,
    AccountBranch,
    AccountCreateInput,
    AccountDocumentCategory,
    AccountDocumentRecord,
    AccountRecord,
    AccountSeller,
    AccountTransferInput,
    AccountUpdateInput,
} from '@crm/back/contracts/account';
import type { EntityDocument } from '@crm/back/contracts/document';
import type { PresignedDownloadGrant, PresignedUploadGrant } from '@crm/back/contracts/stored-file';
import type { AccountImportReport, AccountImportRow } from '@crm/back/contracts/customer-import';
import { callDomainApi, RpcClientError } from './rpc-client';

const ENDPOINT = '/api/crm/customers';

function mapBranchRecord(branch: AccountRecord['branches'][number]): AccountBranch {
    return {
        id: branch.id,
        name: branch.name,
        cnpj: branch.cnpj ?? '',
        ie: branch.ie,
        phone: branch.phone ?? '',
        zip: branch.zip ?? '',
        street: branch.street,
        number: branch.number,
        complement: branch.complement,
        neighborhood: branch.neighborhood,
        city: branch.city,
        state: branch.state,
        payment_terms: branch.payment_terms,
    };
}

export function mapAccountRecord(record: AccountRecord): Account {
    return {
        id: record.id,
        organization_id: record.organization_id,
        revision: record.revision,
        responsible_seller_id: record.responsible_seller_id,
        responsible_seller_name: record.responsible_seller_name,
        name: record.name,
        cnpj: record.cnpj ?? '',
        ie: record.ie,
        segment: record.segment,
        relationship_type: record.relationship_type,
        status: record.status,
        phone: record.phone ?? '',
        zip: record.zip ?? '',
        street: record.street,
        number: record.number,
        complement: record.complement,
        neighborhood: record.neighborhood,
        city: record.city,
        state: record.state,
        payment_terms: record.payment_terms,
        tags: record.tags,
        description: record.description,
        branches: record.branches.map(mapBranchRecord),
        contacts: record.contacts,
        created_at: record.created_at,
        updated_at: record.updated_at,
    };
}

export const listAccountSellers = () => callDomainApi<AccountSeller[]>(ENDPOINT, 'listAccountSellers');

export async function transferAccount(input: AccountTransferInput): Promise<Account> {
    const record = await callDomainApi<AccountRecord>(ENDPOINT, 'transferAccount', [input]);
    return mapAccountRecord(record);
}

function mapAccountDocumentRecord(record: AccountDocumentRecord): EntityDocument {
    return {
        id: record.id,
        organization_id: record.organization_id,
        entity_type: 'account',
        entity_id: record.account_id,
        created_by: record.uploaded_by,
        name: record.file_name,
        description: record.description || null,
        file_path: record.stored_file_id,
        file_type: record.content_type,
        file_size: record.size_bytes,
        category: record.category,
        created_at: record.created_at,
        updated_at: record.updated_at,
    };
}

export async function getAccounts(): Promise<Account[]> {
    const records = await callDomainApi<AccountRecord[]>(ENDPOINT, 'getAccounts', []);
    return records.map(mapAccountRecord);
}

export async function getAccount(id: string): Promise<Account> {
    const record = await callDomainApi<AccountRecord>(ENDPOINT, 'getAccount', [{ id }]);
    return mapAccountRecord(record);
}

export async function createAccount(input: AccountCreateInput): Promise<Account> {
    const record = await callDomainApi<AccountRecord>(ENDPOINT, 'createAccount', [input]);
    return mapAccountRecord(record);
}

export async function updateAccount(input: AccountUpdateInput): Promise<Account> {
    const record = await callDomainApi<AccountRecord>(ENDPOINT, 'updateAccount', [input]);
    return mapAccountRecord(record);
}

export async function updateAccountBilling(input: AccountBillingUpdateInput): Promise<Account> {
    const record = await callDomainApi<AccountRecord>(ENDPOINT, 'updateAccountBilling', [input]);
    return mapAccountRecord(record);
}

export async function deleteAccount(id: string): Promise<{ id: string; deleted: true }> {
    return callDomainApi<{ id: string; deleted: true }>(ENDPOINT, 'deleteAccount', [{ id }]);
}

export async function importAccounts(rows: AccountImportRow[]): Promise<AccountImportReport> {
    return callDomainApi<AccountImportReport>(ENDPOINT, 'importAccounts', [{ rows }]);
}

export async function getAccountDocuments(accountId: string): Promise<EntityDocument[]> {
    const records = await callDomainApi<AccountDocumentRecord[]>(
        ENDPOINT,
        'listAccountDocuments',
        [{ account_id: accountId }],
    );
    return records.map(mapAccountDocumentRecord);
}

export async function uploadAccountDocument(
    accountId: string,
    formData: FormData,
): Promise<EntityDocument> {
    const file = formData.get('file');
    if (!(file instanceof File)) {
        throw new RpcClientError('CRM_VALIDATION', 'Nenhum arquivo selecionado.');
    }
    const rawCategory = formData.get('category');
    const category: AccountDocumentCategory = typeof rawCategory === 'string' && rawCategory.trim()
        ? (rawCategory.trim() as AccountDocumentCategory)
        : 'outro';
    const rawDescription = formData.get('description');
    const description = typeof rawDescription === 'string' ? rawDescription.trim() : '';

    const grant = await callDomainApi<PresignedUploadGrant>(
        ENDPOINT,
        'requestAccountDocumentUpload',
        [{
            account_id: accountId,
            file_name: file.name,
            content_type: file.type,
            size_bytes: file.size,
            category,
            description,
        }],
    );

    let uploadResponse: Response;
    try {
        uploadResponse = await fetch(grant.upload_url, {
            method: grant.method,
            headers: { 'Content-Type': grant.required_headers['content-type'] },
            body: file,
        });
    } catch {
        throw new RpcClientError('CRM_INTERNAL', 'Não foi possível enviar o arquivo ao armazenamento. Tente novamente.');
    }

    if (!uploadResponse.ok) {
        throw new RpcClientError('CRM_INTERNAL', 'Não foi possível enviar o arquivo ao armazenamento. Tente novamente.');
    }

    const confirmed = await callDomainApi<AccountDocumentRecord>(
        ENDPOINT,
        'confirmAccountDocumentUpload',
        [{
            account_id: accountId,
            file_id: grant.file.id,
            category,
            description,
        }],
    );
    return mapAccountDocumentRecord(confirmed);
}

export async function getAccountDocumentSignedUrl(documentId: string): Promise<string> {
    const grant = await callDomainApi<PresignedDownloadGrant>(
        ENDPOINT,
        'getAccountDocumentDownload',
        [{ document_id: documentId }],
    );
    return grant.download_url;
}

export async function deleteAccountDocument(
    documentId: string,
): Promise<{ id: string; deleted: true }> {
    return callDomainApi<{ id: string; deleted: true }>(
        ENDPOINT,
        'deleteAccountDocument',
        [{ document_id: documentId }],
    );
}
