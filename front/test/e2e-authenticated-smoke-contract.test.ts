import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(__dirname, '../..');

describe('authenticated E2E smoke behavioral guards', () => {
    it('exits as SKIPPED locally but blocks required QA when no target is configured', () => {
        const script = resolve(repoRoot, 'test/e2e/run-authenticated-smoke.mjs');
        const local = spawnSync(process.execPath, [script], {
            env: {},
            encoding: 'utf8',
        });
        expect(local.status).toBe(0);
        expect(local.stdout).toContain('E2E_AUTHENTICATED_SMOKE=SKIPPED');

        const required = spawnSync(process.execPath, [script], {
            env: { CRM_E2E_ENFORCE_PASS: 'true' },
            encoding: 'utf8',
        });
        expect(required.status).toBe(2);
        expect(required.stderr).toContain('E2E_AUTHENTICATED_SMOKE=BLOCKED');
    });

    it('rejects production and mismatched remote deployments using mocked Vercel responses', () => {
        const record = {
            id: 'dpl_Test123',
            project: { id: 'prj_test' },
            url: 'qa-crm.example.vercel.app',
            readyState: 'READY',
            target: null,
            meta: { githubCommitSha: 'a'.repeat(40), githubCommitRef: 'ux-ui/crm214-b4-integrated-qa' },
        };
        const runCheck = (override: Record<string, unknown>) => {
            const data = JSON.stringify({ ...record, ...override });
            const program = [
                "import { verifyVercelPreview } from './test/e2e/verify-vercel-preview.mjs';",
                'const record = ' + data + ';',
                "await verifyVercelPreview({ baseUrl: 'https://qa-crm.example.vercel.app', deploymentId: 'dpl_Test123',",
                "  expectedSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', expectedBranch: 'ux-ui/crm214-b4-integrated-qa',",
                "  projectId: 'prj_test', teamId: 'team_test', token: 'not-a-real-token',",
                '  fetchFn: async () => ({ ok: true, json: async () => record }),',
                '});',
            ].join('\n');
            return spawnSync(process.execPath, ['--input-type=module', '-e', program], {
                cwd: repoRoot,
                encoding: 'utf8',
            }).status;
        };
        expect(runCheck({})).toBe(0);
        expect(runCheck({ target: 'production' })).not.toBe(0);
        expect(runCheck({ url: 'another-preview.vercel.app' })).not.toBe(0);
        expect(runCheck({ meta: { ...record.meta, githubCommitSha: 'b'.repeat(40) } })).not.toBe(0);
        expect(runCheck({ project: { id: 'prj_production' } })).not.toBe(0);
    });
});
