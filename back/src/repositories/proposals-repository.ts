import { PROPOSAL_EXCHANGE_RATE_NOTICE } from '../contracts/proposal-document';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { ProposalDocument, ProposalSigner, ProposalState, ProposalSummary, ProposalVersionSummary } from '../contracts/proposal-document';
import type { ActorTransaction } from '../db/actor';
import { products, proposalNumberCounters, proposals, proposalSignatures, proposalVersions, type ProposalRow, type ProposalVersionRow } from '../db/schema';
import { appendAuditEvent } from './audit-events-repository';
import { centsToNumeric, numericToCents } from './money';

const org = sql`NULLIF(current_setting('app.organization_id', true), '')::uuid`;
const byId = (id: string) => and(eq(proposals.organization_id, org), eq(proposals.id, id));
const iso = (value: Date | null) => value ? new Date(value).toISOString() : null;
const currentVersion = and(eq(proposalVersions.proposal_id, proposals.id), eq(proposalVersions.version, proposals.current_version));

export function toSummary(proposal: ProposalRow, version: Pick<ProposalVersionRow, 'title' | 'customer_name' | 'total' | 'currency'>): ProposalSummary {
    return {
        id: proposal.id, deal_id: proposal.deal_id, number: proposal.number, status: proposal.status,
        allow_signature: proposal.allow_signature, signed_source: proposal.signed_source,
        current_version: proposal.current_version, revision: proposal.revision,
        title: version.title, customer_name: version.customer_name,
        total_cents: numericToCents(version.total), currency: version.currency,
        sent_at: iso(proposal.sent_at), signed_at: iso(proposal.signed_at),
        created_at: new Date(proposal.created_at).toISOString(), updated_at: new Date(proposal.updated_at).toISOString(),
    };
}

export function toDocument(number: string, row: ProposalVersionRow): ProposalDocument {
    const { estimated_brl, ...content } = row.content;
    return {
        number, version: row.version, title: row.title, deal_title: row.deal_title, customer_name: row.customer_name,
        content, ...(estimated_brl ? { exchange_rate_notice: PROPOSAL_EXCHANGE_RATE_NOTICE } : {}), items: row.items, distributors: row.distributors, brand: row.brand,
        total_cents: numericToCents(row.total), currency: row.currency, created_at: new Date(row.created_at).toISOString(),
    };
}

/** Newest first. */
export async function listProposals(tx: ActorTransaction, dealId: string): Promise<ProposalSummary[]> {
    const rows = await tx.select({ proposal: proposals, version: {
        title: proposalVersions.title, customer_name: proposalVersions.customer_name,
        total: proposalVersions.total, currency: proposalVersions.currency,
    } }).from(proposals).innerJoin(proposalVersions, currentVersion)
        .where(and(eq(proposals.organization_id, org), eq(proposals.deal_id, dealId)))
        .orderBy(desc(proposals.created_at), desc(proposals.number));
    return rows.map(row => toSummary(row.proposal, row.version));
}

/** The image, IP and user-agent stay in the database: no screen needs them. */
export async function findSigner(tx: ActorTransaction, proposalId: string): Promise<ProposalSigner | null> {
    const [row] = await tx.select({
        name: proposalSignatures.signer_name, email: proposalSignatures.signer_email, company: proposalSignatures.signer_company,
        title: proposalSignatures.signer_title, signed_at: proposalSignatures.signed_at,
    }).from(proposalSignatures)
        .where(and(eq(proposalSignatures.organization_id, org), eq(proposalSignatures.proposal_id, proposalId)));
    return row ? { ...row, signed_at: new Date(row.signed_at).toISOString() } : null;
}

export async function findProposal(tx: ActorTransaction, id: string) {
    const [row] = await tx.select().from(proposals).where(byId(id));
    return row;
}

/** Returns nothing for a signed Proposal: its row no longer passes the update policy. */
export async function lockProposal(tx: ActorTransaction, id: string) {
    const [row] = await tx.select().from(proposals).where(byId(id)).for('update');
    return row;
}

export async function findVersion(tx: ActorTransaction, proposalId: string, version: number) {
    const [row] = await tx.select().from(proposalVersions).where(and(eq(proposalVersions.organization_id, org),
        eq(proposalVersions.proposal_id, proposalId), eq(proposalVersions.version, version)));
    return row;
}

export async function listVersions(tx: ActorTransaction, proposalId: string): Promise<ProposalVersionSummary[]> {
    const rows = await tx.select({ version: proposalVersions.version, title: proposalVersions.title,
        total: proposalVersions.total, currency: proposalVersions.currency, created_at: proposalVersions.created_at,
    }).from(proposalVersions).where(and(eq(proposalVersions.organization_id, org), eq(proposalVersions.proposal_id, proposalId)))
        .orderBy(asc(proposalVersions.version));
    return rows.map(({ total, created_at, ...row }) => ({ ...row, total_cents: numericToCents(total), created_at: new Date(created_at).toISOString() }));
}

/** Catalog data shown in the Proposal for Items linked to a Product. */
export async function catalogDetails(tx: ActorTransaction, ids: readonly string[]) {
    if (!ids.length) return [];
    return tx.select({ id: products.id, category: products.category, subcategory: products.subcategory,
        manufacturer: products.brand, description: products.description, show_sku_on_proposal: products.show_sku_on_proposal,
    }).from(products).where(and(eq(products.organization_id, org), inArray(products.id, [...ids])));
}

/** The row lock of the upsert serializes concurrent creations in the Organization. */
export async function nextProposalSequence(tx: ActorTransaction, year: number): Promise<number> {
    const result = await tx.execute<{ last_number: number }>(sql`INSERT INTO ${proposalNumberCounters} AS counter (year, last_number)
        VALUES (${year}, 1)
        ON CONFLICT (organization_id, year) DO UPDATE SET last_number = counter.last_number + 1, updated_at = now()
        RETURNING last_number`);
    return result.rows[0].last_number;
}

export async function insertProposal(tx: ActorTransaction, dealId: string, number: string): Promise<ProposalRow> {
    const result = await tx.execute<ProposalRow>(sql`INSERT INTO ${proposals} (deal_id, number)
        VALUES (${dealId}, ${number}) RETURNING *`);
    return result.rows[0];
}

export type VersionValues = Omit<ProposalDocument, 'number' | 'created_at' | 'exchange_rate_notice'> & { estimatedBrl: boolean };

export async function insertVersion(tx: ActorTransaction, proposalId: string, values: VersionValues): Promise<void> {
    await tx.execute(sql`INSERT INTO ${proposalVersions}
        (proposal_id, version, title, deal_title, customer_name, content, items, distributors, brand, total, currency)
        VALUES (${proposalId}, ${values.version}, ${values.title}, ${values.deal_title}, ${values.customer_name},
            ${JSON.stringify({ ...values.content, ...(values.estimatedBrl ? { estimated_brl: true } : {}) })}::jsonb, ${JSON.stringify(values.items)}::jsonb,
            ${JSON.stringify(values.distributors)}::jsonb, ${JSON.stringify(values.brand)}::jsonb,
            ${centsToNumeric(values.total_cents)}::numeric, ${values.currency})`);
}

type ProposalChanges = Partial<Pick<ProposalRow, 'status' | 'current_version' | 'allow_signature' | 'sent_at' | 'signed_at' | 'signed_source' | 'accepted_by'>>;

/** AD-18: the write only lands while status and revision are still the ones that were read. */
export async function updateProposalRow(tx: ActorTransaction, previous: ProposalRow, changes: ProposalChanges, now: Date) {
    const [row] = await tx.update(proposals).set({ ...changes, revision: previous.revision + 1, updated_at: now })
        .where(and(byId(previous.id), eq(proposals.status, previous.status as ProposalState), eq(proposals.revision, previous.revision)))
        .returning();
    return row;
}

export async function deleteProposalRow(tx: ActorTransaction, id: string) {
    const [row] = await tx.delete(proposals).where(byId(id)).returning({ id: proposals.id });
    return Boolean(row);
}

function snapshot(row: ProposalRow) {
    return { deal_id: row.deal_id, number: row.number, status: row.status, current_version: row.current_version,
        allow_signature: row.allow_signature, signed_source: row.signed_source, revision: row.revision };
}

export function auditProposal(tx: ActorTransaction, action: string, before: ProposalRow | null, after: ProposalRow | null) {
    return appendAuditEvent(tx, { action, entity: 'proposals', entity_id: (after ?? before)!.id,
        before: before && snapshot(before), after: after && snapshot(after) });
}
