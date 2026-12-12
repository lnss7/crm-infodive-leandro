import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    AD1_THIN_ADAPTER_EXEMPTIONS,
    checkFrontBackBoundary,
    readBaselineCount,
    scanFrontBackImports,
} from '../../scripts/check-front-back-boundary.mjs';

const tempRoots: string[] = [];

function createSyntheticWorkspace(
    files: Record<string, string>,
    baseline: number,
): { repoRoot: string; frontDir: string; baselinePath: string } {
    const repoRoot = mkdtempSync(join(tmpdir(), 'crm-front-boundary-'));
    tempRoots.push(repoRoot);

    const frontDir = join(repoRoot, 'front');
    mkdirSync(join(frontDir, 'src'), { recursive: true });

    for (const [relPath, content] of Object.entries(files)) {
        const fullPath = join(frontDir, relPath);
        mkdirSync(dirname(fullPath), { recursive: true });
        writeFileSync(fullPath, content, 'utf-8');
    }

    const baselinePath = join(frontDir, 'boundary-baseline.json');
    writeFileSync(
        baselinePath,
        `${JSON.stringify({ maxNonContractBackImports: baseline }, null, 2)}\n`,
        'utf-8',
    );

    return { repoRoot, frontDir, baselinePath };
}

afterEach(() => {
    while (tempRoots.length > 0) {
        const dir = tempRoots.pop();
        if (dir) {
            rmSync(dir, { recursive: true, force: true });
        }
    }
});

describe('front -> back import boundary guard (AD-1, Story 3.6)', () => {
    it('declares only the two narrow AD-1 thin-adapter exemptions in a single list', () => {
        expect(AD1_THIN_ADAPTER_EXEMPTIONS.map((item) => item.id)).toEqual([
            'crm-domain-route-adapter',
            'next-request-context-adapter',
        ]);
    });

    it('passes when count matches baseline and ignores @crm/back/contracts/*, comments, and AD-1 thin adapters', () => {
        const { repoRoot, frontDir, baselinePath } = createSyntheticWorkspace(
            {
                'src/components/LeadCard.tsx': [
                    "// import { fake } from '@crm/back/services/FakeService';",
                    "import type { Lead } from '@crm/back/contracts/lead';",
                    "export const label = '@crm/back/lib/not-an-import';",
                    'export type CardLead = Lead;',
                ].join('\n'),
                'src/app/api/crm/leads/route.ts': [
                    "import { handleLeadsApi } from '@crm/back/api/leads';",
                    "import { runWithNextContext } from '@/lib/next-request-adapter';",
                    'export async function POST(request: Request) {',
                    '    return runWithNextContext(() => handleLeadsApi(request), request);',
                    '}',
                ].join('\n'),
                'src/lib/next-request-adapter.ts': [
                    "import { runWithRequestContext } from '@crm/back/lib/request-context';",
                    'export const adapter = runWithRequestContext;',
                ].join('\n'),
                'src/app/(dashboard)/leads/page.tsx': [
                    "import { getLeads } from '@crm/back/api/leads';",
                    'export const load = getLeads;',
                ].join('\n'),
            },
            1,
        );

        const result = checkFrontBackBoundary({ repoRoot, frontDir, baselinePath });
        expect(result.ok).toBe(true);
        expect(result.current).toBe(1);
        expect(result.baseline).toBe(1);
        expect(result.exemptCount).toBe(2);
        expect(result.findings).toEqual([
            {
                file: 'src/app/(dashboard)/leads/page.tsx',
                line: 1,
                specifier: '@crm/back/api/leads',
            },
        ]);
    });

    it('fails when non-contract imports grow above baseline', () => {
        const { repoRoot, frontDir, baselinePath } = createSyntheticWorkspace(
            {
                'src/app/(dashboard)/leads/page.tsx': [
                    "import { getLeads } from '@crm/back/api/leads';",
                    'export const load = getLeads;',
                ].join('\n'),
                'src/app/(dashboard)/deals/page.tsx': [
                    "import { createOpportunitiesService } from '@crm/back/services/OpportunitiesService';",
                    'export const svc = createOpportunitiesService;',
                ].join('\n'),
            },
            1,
        );

        const result = checkFrontBackBoundary({ repoRoot, frontDir, baselinePath });
        expect(result.ok).toBe(false);
        expect(result.current).toBe(2);
        expect(result.baseline).toBe(1);
        expect(result.message).toContain('2 imports');
        expect(result.message).toContain('base máxima: 1');
    });

    it('counts extra imports inside a CRM route.ts or next-request-adapter.ts outside the narrow AD-1 exemptions', () => {
        const { repoRoot, frontDir, baselinePath } = createSyntheticWorkspace(
            {
                'src/app/api/crm/leads/route.ts': [
                    // Exempt: matches its own domain
                    "import { handleLeadsApi } from '@crm/back/api/leads';",
                    // Must count: different domain api
                    "import { handleDealsApi } from '@crm/back/api/deals';",
                    // Must count: direct service import in route.ts
                    "import { LeadService } from '@crm/back/services/LeadService';",
                    'export const handlers = { handleLeadsApi, handleDealsApi, LeadService };',
                ].join('\n'),
                'src/lib/next-request-adapter.ts': [
                    // Exempt: exact request-context import
                    "import { runWithRequestContext } from '@crm/back/lib/request-context';",
                    // Must count: any other back module in next-request-adapter.ts
                    "import { getSession } from '@crm/back/lib/session';",
                    'export const refs = { runWithRequestContext, getSession };',
                ].join('\n'),
            },
            0,
        );

        const scan = scanFrontBackImports({ repoRoot, frontDir });
        expect(scan.exemptCount).toBe(2);
        expect(scan.count).toBe(3);
        expect(scan.findings.map((item) => `${item.file} -> ${item.specifier}`)).toEqual([
            'src/app/api/crm/leads/route.ts -> @crm/back/api/deals',
            'src/app/api/crm/leads/route.ts -> @crm/back/services/LeadService',
            'src/lib/next-request-adapter.ts -> @crm/back/lib/session',
        ]);

        const result = checkFrontBackBoundary({ repoRoot, frontDir, baselinePath });
        expect(result.ok).toBe(false);
        expect(result.current).toBe(3);
    });

    it('detects re-exports, dynamic import(), require(), and relative imports into back/', () => {
        const { repoRoot, frontDir } = createSyntheticWorkspace(
            {
                'src/utils/legacy-bridge.ts': [
                    "export * from '@crm/back/lib/auth-server';",
                    "export async function loadSvc() { return import('@crm/back/services/UserService'); }",
                    "export const req = require('@crm/back/lib/session');",
                    "import { helper } from '../../../back/src/lib/env';",
                    'export const ref = helper;',
                ].join('\n'),
            },
            10,
        );

        const scan = scanFrontBackImports({ repoRoot, frontDir });
        expect(scan.count).toBe(4);
        expect(scan.findings.map((item) => item.specifier)).toEqual([
            '@crm/back/lib/auth-server',
            '@crm/back/services/UserService',
            '@crm/back/lib/session',
            '../../../back/src/lib/env',
        ]);
    });

    it('passes when count decreases and updates baseline only on --update-baseline (ratchet-down)', () => {
        const { repoRoot, frontDir, baselinePath } = createSyntheticWorkspace(
            {
                'src/app/(dashboard)/leads/page.tsx': [
                    "import { getLeads } from '@crm/back/api/leads';",
                    'export const load = getLeads;',
                ].join('\n'),
            },
            3,
        );

        // Without updateBaseline: passes and leaves baseline untouched
        const checkOnly = checkFrontBackBoundary({ repoRoot, frontDir, baselinePath });
        expect(checkOnly.ok).toBe(true);
        expect(checkOnly.current).toBe(1);
        expect(checkOnly.baseline).toBe(3);
        expect(checkOnly.canRatchetDown).toBe(true);
        expect(readBaselineCount(baselinePath)).toBe(3);

        // With updateBaseline: ratchets baseline down to 1
        const updated = checkFrontBackBoundary({
            repoRoot,
            frontDir,
            baselinePath,
            updateBaseline: true,
        });
        expect(updated.ok).toBe(true);
        expect(updated.updated).toBe(true);
        expect(updated.baseline).toBe(1);
        expect(JSON.parse(readFileSync(baselinePath, 'utf-8'))).toEqual({
            maxNonContractBackImports: 1,
        });

        // Adding a new violation afterwards must fail even with updateBaseline: true
        const dealsPagePath = join(frontDir, 'src/app/(dashboard)/deals/page.tsx');
        mkdirSync(dirname(dealsPagePath), { recursive: true });
        writeFileSync(
            dealsPagePath,
            "import { createOpportunitiesService } from '@crm/back/services/OpportunitiesService';\nexport const s = createOpportunitiesService;\n",
            'utf-8',
        );
        const refusedRaise = checkFrontBackBoundary({
            repoRoot,
            frontDir,
            baselinePath,
            updateBaseline: true,
        });
        expect(refusedRaise.ok).toBe(false);
        expect(readBaselineCount(baselinePath)).toBe(1);
    });
});
