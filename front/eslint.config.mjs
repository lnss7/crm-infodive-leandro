import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

/** Story 11.1: o CRM roda sem Supabase nem iron-session (NFR-17, NFR-18, NFR-21). */
const removedProviders = {
    group: ['@supabase/*', 'iron-session'],
    message: 'Supabase e iron-session saíram do CRM: use o Postgres via withActor e a sessão do Better Auth.',
};

const eslintConfig = defineConfig([
    ...nextVitals,
    ...nextTs,
    globalIgnores([
        '.next/**',
        'out/**',
        'build/**',
        'next-env.d.ts',
        'test/visual/dist/**',
    ]),
    {
        rules: { 'no-restricted-imports': ['error', { patterns: [removedProviders] }] },
    },
    {
        files: [
            'src/components/**/*.ts',
            'src/components/**/*.tsx',
            'src/hooks/**/*.ts',
            'src/hooks/**/*.tsx',
            'src/api-clients/**/*.ts',
            'src/utils/**/*.ts',
            'src/app/**/*client*.tsx',
            'src/app/**/ticket-details.tsx',
            'src/app/login/page.tsx',
        ],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        removedProviders,
                        {
                            group: [
                                '@crm/back/services/*',
                                '@crm/back/lib/*',
                                '@crm/back/api/*',
                                '@crm/back/pdf/*',
                                '@/services/*',
                            ],
                            message: 'Client UI code must only import @crm/back/contracts/* or @/api-clients/*.',
                        },
                    ],
                },
            ],
        },
    },
]);

export default eslintConfig;
