import tseslint from 'typescript-eslint';

/** Story 11.1: o CRM roda sem Supabase nem iron-session (NFR-17, NFR-18, NFR-21). */
const removedProviders = {
    group: ['@supabase/*', 'iron-session'],
    message: 'Supabase e iron-session saíram do CRM: use o Postgres via withActor e a sessão do Better Auth.',
};

export default tseslint.config(
    {
        ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'supabase/**'],
    },
    ...tseslint.configs.recommended,
    {
        rules: { 'no-restricted-imports': ['error', { patterns: [removedProviders] }] },
    },
    {
        files: ['src/**/*.ts', 'src/**/*.tsx'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        removedProviders,
                        {
                            group: ['next', 'next/*', '../../front/*', '../front/*', '@/components/*', '@/hooks/*', '@/app/*'],
                            message: 'back/ must remain framework-free and decoupled from front/.',
                        },
                    ],
                },
            ],
        },
    },
    {
        // AD-1: domain/ é camada pura (sem I/O, banco, repositories, Next ou React).
        files: ['src/domain/**/*.ts', 'src/domain/**/*.tsx'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        removedProviders,
                        {
                            regex: '(?:^|/)repositories(?:/|$)|(?:^|/)db(?:/|$)',
                            message: 'back/src/domain/ não pode importar repositories nem a camada db (AD-1).',
                        },
                        {
                            group: [
                                'pg',
                                'pg/*',
                                'pg-*',
                                'drizzle-orm',
                                'drizzle-orm/*',
                                'drizzle-kit',
                                'drizzle-kit/*',
                            ],
                            message: 'back/src/domain/ não pode importar drivers ou ORM de banco (AD-1).',
                        },
                        {
                            group: [
                                'next',
                                'next/*',
                                'react',
                                'react/*',
                                'react-dom',
                                'react-dom/*',
                                '../../front/*',
                                '../front/*',
                                '@/components/*',
                                '@/hooks/*',
                                '@/app/*',
                            ],
                            message: 'back/src/domain/ não pode importar Next, React nem código de front/ (AD-1).',
                        },
                    ],
                },
            ],
        },
    },
);
