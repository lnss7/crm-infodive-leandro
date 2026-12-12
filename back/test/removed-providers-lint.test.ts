import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const BACK_DIR = resolve(__dirname, '..');

async function restrictedImports(source: string, relativePath: string) {
    const eslint = new ESLint({ cwd: BACK_DIR, overrideConfigFile: resolve(BACK_DIR, 'eslint.config.mjs') });
    const [result] = await eslint.lintText(source, { filePath: resolve(BACK_DIR, relativePath) });
    return (result?.messages ?? []).filter((message) => message.ruleId === 'no-restricted-imports');
}

describe('providers removed by Story 11.1', () => {
    it.each(['src/services/Fixture.ts', 'src/domain/fixture.ts', 'test/fixture.test.ts'])(
        'cannot be imported again from %s', async (path) => {
            for (const source of ['@supabase/supabase-js', '@supabase/ssr', 'iron-session', 'iron-session/edge']) {
                expect(await restrictedImports(`import x from '${source}';\nexport const y = x;\n`, path)).toHaveLength(1);
            }
        });

    it('does not restrict the current providers', async () => {
        expect(await restrictedImports("import { betterAuth } from 'better-auth';\nexport const x = betterAuth;\n", 'src/lib/fixture.ts')).toEqual([]);
    });
});
