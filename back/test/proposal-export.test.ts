import { createRequire } from 'node:module';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { createProposalExportApi } from '../src/api/proposal-export';
import { CrmApiError } from '../src/contracts/api-rpc';
import { PROPOSAL_EXCHANGE_RATE_NOTICE, type ProposalDetail } from '../src/contracts/proposal-document';
import type { Actor } from '../src/db/actor';
import type { createProposalService } from '../src/services/ProposalService';
import { fullProposalDetail, proposalDetail } from './fixtures/proposal';

// The package entry point runs a debug script when imported as ESM.
const pdfParse = createRequire(import.meta.url)('pdf-parse') as (bytes: Buffer) => Promise<{ text: string }>;

const actor = { userId: 'user', organizationId: 'org', role: 'vendedor' } as unknown as Actor;
const request = (body: unknown) => new Request('http://localhost/api/proposals/export', { method: 'POST', body: JSON.stringify(body) });

function api(get: () => Promise<ProposalDetail>) {
    const service = { get: vi.fn(get), logoSource: vi.fn(async () => null) };
    return { service, handle: createProposalExportApi({ requestActor: async () => actor, service: service as unknown as ReturnType<typeof createProposalService> }) };
}

/** Casing and line breaks are layout; only the content has to match. */
const squash = (text: string) => text.replace(/\s+/g, '').toLowerCase();

async function xmlText(bytes: Buffer, parts: RegExp, textTag: RegExp) {
    const zip = await JSZip.loadAsync(bytes);
    const names = Object.keys(zip.files).filter(name => parts.test(name)).sort();
    const xml = await Promise.all(names.map(name => zip.files[name]!.async('string')));
    return xml.flatMap(part => [...part.matchAll(textTag)].map(match => match[1])).join(' ')
        .replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&apos;', "'");
}

const FORMATS = {
    pdf: { type: 'application/pdf', text: async (bytes: Buffer) => (await pdfParse(bytes)).text },
    docx: {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        text: (bytes: Buffer) => xmlText(bytes, /^word\/(document|header\d*|footer\d*)\.xml$/, /<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g),
    },
    pptx: {
        type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        text: (bytes: Buffer) => xmlText(bytes, /^ppt\/slides\/slide\d+\.xml$/, /<a:t>([^<]*)<\/a:t>/g),
    },
} as const;
const formats = Object.keys(FORMATS) as (keyof typeof FORMATS)[];

/** Content of every FR-16 section of the fixture. */
const EXPECTED = [
    // cover
    'QATITULO', 'QAPROJETO', 'QACLIENTE', 'PROP-2026-0001', 'QAMARCA',
    // confidentiality, overview
    'QACONFIDENCIAL', 'QARESUMO', 'QAOBJETIVO', 'QAOBJETIVODESC',
    // hardware, software
    'QASERVIDOR', 'QASKU-1', 'QAESPECIFICACAO', 'QALICENCA', 'QADESTAQUE', 'QADESTAQUEDESC', 'QABENEFICIO',
    // investment, with billing by the Organization and by the Distributor
    'R$ 1.250,00', 'R$ 2.500,00', 'R$ 400,00', 'Total único', 'Total mensal', 'QAOPCIONAL',
    '00.000.000/0001-00', 'QADISTRIBUIDOR', '11.111.111/0001-11', 'QAPRAZO30', 'QAPRAZO60',
    // differentials, notes
    'QADIFERENCIAL', 'QADIFERENCIALDESC', 'QANOTASTITULO', 'QANOTAS',
];

describe('Proposal export on the server (Story 7.2)', () => {
    it.each(formats)('renders every section of the saved version as %s', async (format) => {
        const detail = fullProposalDetail();
        const { service, handle } = api(async () => detail);
        const response = await handle(request({ proposal_id: detail.id, version: 1, format }));
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe(FORMATS[format].type);
        expect(response.headers.get('content-disposition')).toContain(`proposta-PROP-2026-0001-v1.${format}`);
        const text = squash(await FORMATS[format].text(Buffer.from(await response.arrayBuffer())));
        expect(EXPECTED.filter(marker => !text.includes(squash(marker)))).toEqual([]);
        expect(service.get).toHaveBeenCalledWith(actor, detail.id, 1);
    }, 60_000);

    it.each(formats)('leaves a section the Seller turned off out of the %s', async (format) => {
        const detail = fullProposalDetail();
        detail.document.content.activeSections = ['cover', 'investment'];
        const response = await api(async () => detail).handle(request({ proposal_id: detail.id, format }));
        const text = squash(await FORMATS[format].text(Buffer.from(await response.arrayBuffer())));
        expect(text).toContain('qatitulo');
        for (const hidden of ['QACONFIDENCIAL', 'QARESUMO', 'QAESPECIFICACAO', 'QADIFERENCIAL', 'QANOTAS']) {
            expect(text).not.toContain(squash(hidden));
        }
    }, 60_000);

    it.each(formats)('carries the exchange notice in %s even without the investment section', async (format) => {
        const detail = fullProposalDetail();
        detail.document.content.activeSections = ['cover'];
        detail.document.exchange_rate_notice = PROPOSAL_EXCHANGE_RATE_NOTICE;
        const response = await api(async () => detail).handle(request({ proposal_id: detail.id, format }));
        expect(response.status).toBe(200);
        const text = squash(await FORMATS[format].text(Buffer.from(await response.arrayBuffer())));
        expect(text).toContain(squash(PROPOSAL_EXCHANGE_RATE_NOTICE));
    }, 60_000);

    it('refuses an unknown format or client content, and passes the permission error through', async () => {
        const refused = api(async () => { throw new CrmApiError('CRM_FORBIDDEN'); });
        const id = proposalDetail().id;
        expect((await refused.handle(request({ proposal_id: id, format: 'odt' }))).status).toBe(400);
        expect((await refused.handle(request({ proposal_id: id, format: 'pdf', content: {} }))).status).toBe(400);
        expect(refused.service.get).not.toHaveBeenCalled();
        const response = await refused.handle(request({ proposal_id: id, format: 'docx' }));
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ ok: false, error: { code: 'CRM_FORBIDDEN' } });
    });
});
