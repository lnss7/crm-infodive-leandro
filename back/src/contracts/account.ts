import { z } from 'zod';
import { Contact, contactRecordSchema } from './contact';
import { STORED_FILE_ALLOWED_MIME_TYPES, STORED_FILE_MAX_BYTES } from './stored-file';

export const ACCOUNT_STATUSES = ['Ativo', 'Inativo'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const ACCOUNT_RELATIONSHIP_TYPES = [
    'Cliente',
    'Parceiro',
    'Fornecedor',
    'Distribuidor',
    'Fabricante',
    'Outro',
] as const;
export type AccountRelationshipType = (typeof ACCOUNT_RELATIONSHIP_TYPES)[number];

export const ACCOUNT_DOCUMENT_CATEGORY_VALUES = [
    'contrato_social',
    'financeiro',
    'fiscal',
    'certificado',
    'contrato',
    'nf',
    'outro',
] as const;
export type AccountDocumentCategory = (typeof ACCOUNT_DOCUMENT_CATEGORY_VALUES)[number];

export interface AccountContact extends Partial<Contact> {
    id: string;
    name: string;
    email?: string;
    mobile_phone?: string;
    landline_phone?: string;
    role?: string;
    is_primary: boolean;
}

export interface AccountBranch {
    id: string;
    name: string;
    zip: string;
    street: string;
    number: string;
    complement?: string;
    neighborhood: string;
    city: string;
    state: string;
    cnpj?: string;
    ie?: string;
    phone?: string;
    payment_terms?: string;
}

export interface Account {
    id: string;
    organization_id: string;
    revision?: number;
    responsible_seller_id?: string | null;
    responsible_seller_name?: string | null;
    name: string;
    cnpj: string;
    ie: string;
    segment: string;
    status: AccountStatus;
    phone?: string;
    zip: string;
    street: string;
    number: string;
    complement?: string;
    neighborhood: string;
    city: string;
    state: string;
    contacts: (Contact | AccountContact)[];
    branches: AccountBranch[];
    tags?: string[];
    relationship_type?: string;
    logo_url?: string;
    payment_terms?: string;
    description?: string;
    created_at?: string;
    updated_at?: string;
}

const shortText = z.string().trim().max(255).default('');
const nullableTrimmed = z.string().trim().max(40).nullable().optional().transform((value) => {
    if (value === null || value === undefined || value === '') return null;
    return value;
});
const longText = z.string().trim().max(2000).default('');

export const accountBranchInputSchema = z.strictObject({
    id: z.uuid().optional(),
    name: z.string().trim().min(1, 'Informe o nome da filial.').max(200),
    cnpj: nullableTrimmed,
    ie: shortText,
    phone: nullableTrimmed,
    zip: nullableTrimmed,
    street: shortText,
    number: z.string().trim().max(40).default(''),
    complement: shortText,
    neighborhood: shortText,
    city: shortText,
    state: z.string().trim().max(2).default(''),
    payment_terms: longText,
});

export const accountBranchBillingInputSchema = z.strictObject({
    id: z.uuid(),
    cnpj: nullableTrimmed,
    ie: shortText,
    zip: nullableTrimmed,
    street: shortText,
    number: z.string().trim().max(40).default(''),
    complement: shortText,
    neighborhood: shortText,
    city: shortText,
    state: z.string().trim().max(2).default(''),
    payment_terms: longText,
});

export const accountCreateInputSchema = z.strictObject({
    name: z.string().trim().min(1, 'Informe o nome da Conta.').max(200),
    cnpj: nullableTrimmed,
    ie: shortText,
    segment: z.string().trim().max(120).default('Geral'),
    relationship_type: z.enum(ACCOUNT_RELATIONSHIP_TYPES).default('Cliente'),
    status: z.enum(ACCOUNT_STATUSES).default('Ativo'),
    phone: nullableTrimmed,
    zip: nullableTrimmed,
    street: shortText,
    number: z.string().trim().max(40).default(''),
    complement: shortText,
    neighborhood: shortText,
    city: shortText,
    state: z.string().trim().max(2).default(''),
    payment_terms: longText,
    tags: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
    description: longText,
    branches: z.array(accountBranchInputSchema).max(200).optional(),
});

export const accountUpdateInputSchema = accountCreateInputSchema.extend({
    id: z.uuid(),
    revision: z.number().int().nonnegative(),
});

export const accountTransferInputSchema = z.strictObject({
    id: z.uuid(),
    revision: z.number().int().nonnegative(),
    seller_id: z.uuid(),
});
export type AccountSeller = { id: string; name: string };
export type AccountTransferInput = z.infer<typeof accountTransferInputSchema>;

export const accountBillingUpdateInputSchema = z.strictObject({
    id: z.uuid(),
    revision: z.number().int().nonnegative(),
    cnpj: nullableTrimmed,
    ie: shortText,
    zip: nullableTrimmed,
    street: shortText,
    number: z.string().trim().max(40).default(''),
    complement: shortText,
    neighborhood: shortText,
    city: shortText,
    state: z.string().trim().max(2).default(''),
    payment_terms: longText,
    branches: z.array(accountBranchBillingInputSchema).max(200).optional(),
});

export const accountIdInputSchema = z.strictObject({
    id: z.uuid(),
});

export const accountBranchRecordSchema = z.strictObject({
    id: z.uuid(),
    account_id: z.uuid(),
    organization_id: z.uuid(),
    name: z.string().min(1).max(200),
    cnpj: z.string().nullable(),
    ie: z.string(),
    phone: z.string().nullable(),
    zip: z.string().nullable(),
    street: z.string(),
    number: z.string(),
    complement: z.string(),
    neighborhood: z.string(),
    city: z.string(),
    state: z.string(),
    payment_terms: z.string(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
});

export const accountRecordSchema = z.strictObject({
    responsible_seller_id: z.uuid().nullable().default(null),
    responsible_seller_name: z.string().nullable().default(null),
    id: z.uuid(),
    organization_id: z.uuid(),
    name: z.string().min(1).max(200),
    cnpj: z.string().nullable(),
    ie: z.string(),
    segment: z.string(),
    relationship_type: z.enum(ACCOUNT_RELATIONSHIP_TYPES),
    status: z.enum(ACCOUNT_STATUSES),
    phone: z.string().nullable(),
    zip: z.string().nullable(),
    street: z.string(),
    number: z.string(),
    complement: z.string(),
    neighborhood: z.string(),
    city: z.string(),
    state: z.string(),
    payment_terms: z.string(),
    tags: z.array(z.string()),
    description: z.string(),
    revision: z.number().int().nonnegative(),
    branches: z.array(accountBranchRecordSchema),
    contacts: z.array(contactRecordSchema).default([]),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
});

export const accountDocumentListInputSchema = z.strictObject({
    account_id: z.uuid(),
});

export const accountDocumentUploadRequestInputSchema = z.strictObject({
    account_id: z.uuid(),
    file_name: z.string().trim().min(1).max(255),
    content_type: z.enum(STORED_FILE_ALLOWED_MIME_TYPES, {
        error: () => 'Tipo de arquivo não permitido.',
    }),
    size_bytes: z.number().int().min(1).max(STORED_FILE_MAX_BYTES),
    category: z.enum(ACCOUNT_DOCUMENT_CATEGORY_VALUES).default('outro'),
    description: z.string().trim().max(500).default(''),
});

export const accountDocumentConfirmInputSchema = z.strictObject({
    account_id: z.uuid(),
    file_id: z.uuid(),
    category: z.enum(ACCOUNT_DOCUMENT_CATEGORY_VALUES).default('outro'),
    description: z.string().trim().max(500).default(''),
});

export const accountDocumentDownloadInputSchema = z.strictObject({
    document_id: z.uuid(),
});

export const accountDocumentDeleteInputSchema = z.strictObject({
    document_id: z.uuid(),
});

export const accountDocumentRecordSchema = z.strictObject({
    id: z.uuid(),
    organization_id: z.uuid(),
    account_id: z.uuid(),
    stored_file_id: z.uuid(),
    category: z.enum(ACCOUNT_DOCUMENT_CATEGORY_VALUES),
    description: z.string(),
    file_name: z.string().min(1).max(255),
    content_type: z.enum(STORED_FILE_ALLOWED_MIME_TYPES),
    size_bytes: z.number().int().min(1).max(STORED_FILE_MAX_BYTES),
    uploaded_by: z.uuid(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
});

export const accountListArgsSchema = z.tuple([]);
export const accountGetArgsSchema = z.tuple([accountIdInputSchema]);
export const accountCreateArgsSchema = z.tuple([accountCreateInputSchema]);
export const accountTransferArgsSchema = z.tuple([accountTransferInputSchema]);
export const accountUpdateArgsSchema = z.tuple([accountUpdateInputSchema]);
export const accountBillingUpdateArgsSchema = z.tuple([accountBillingUpdateInputSchema]);
export const accountDeleteArgsSchema = z.tuple([accountIdInputSchema]);
export const accountDocumentListArgsSchema = z.tuple([accountDocumentListInputSchema]);
export const accountDocumentUploadRequestArgsSchema = z.tuple([accountDocumentUploadRequestInputSchema]);
export const accountDocumentConfirmArgsSchema = z.tuple([accountDocumentConfirmInputSchema]);
export const accountDocumentDownloadArgsSchema = z.tuple([accountDocumentDownloadInputSchema]);
export const accountDocumentDeleteArgsSchema = z.tuple([accountDocumentDeleteInputSchema]);

export type AccountBranchInput = z.infer<typeof accountBranchInputSchema>;
export type AccountBranchBillingInput = z.infer<typeof accountBranchBillingInputSchema>;
export type AccountCreateInput = z.infer<typeof accountCreateInputSchema>;
export type AccountUpdateInput = z.infer<typeof accountUpdateInputSchema>;
export type AccountBillingUpdateInput = z.infer<typeof accountBillingUpdateInputSchema>;
export type AccountBranchRecord = z.infer<typeof accountBranchRecordSchema>;
export type AccountRecord = z.infer<typeof accountRecordSchema>;
export type AccountDocumentUploadRequestInput = z.infer<typeof accountDocumentUploadRequestInputSchema>;
export type AccountDocumentConfirmInput = z.infer<typeof accountDocumentConfirmInputSchema>;
export type AccountDocumentRecord = z.infer<typeof accountDocumentRecordSchema>;
