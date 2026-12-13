# CRM Infodive

CRM B2B interno da Infodive: leads, oportunidades e pipeline, propostas, pedidos e parcelas, comissões, metas e campanhas, catálogo e tabelas de custo, atividades, e-mail pelo Outlook e painel. Contratos, Service Desk e IA ficaram para a release 2.

## Stack

- **Front:** Next.js 16 (App Router), React 19, Tailwind CSS 4, Radix UI, TanStack Query
- **Back:** TypeScript (pacote `@crm/back`), PostgreSQL (Drizzle ORM), Better Auth com Microsoft, armazenamento S3-compatível
- **Testes:** Vitest, Testing Library, E2E com Playwright contra o Postgres local
- **Deploy:** Vercel (`vercel.json`)

## Estrutura

```text
back/    domínio, regras de negócio, migrations SQL (@crm/back)
front/   aplicação Next.js (@crm/front)
test/    E2E e fixtures SQL compartilhados
```

O detalhamento das camadas e as regras de desenvolvimento estão em [AGENTS.md](AGENTS.md).

## Rodando localmente

Requisitos: Node.js 22 e npm.

```bash
npm ci
cp .env.example front/.env.local   # preencha com os valores do Postgres local, Better Auth e Microsoft
npm run dev                        # http://localhost:3000
```

## Scripts (na raiz)

| Comando | O que faz |
| --- | --- |
| `npm run dev` | sobe o front em modo desenvolvimento |
| `npm run build` | build de produção do front |
| `npm run lint` | ESLint em back e front |
| `npm run typecheck` | `tsc --noEmit` em back e front |
| `npm test` | testes unitários de back e front |
| `npm run lint:design-system` | impede novas cores e estilos fora dos tokens |
| `npm run test:e2e` | E2E autenticado (ver `test/e2e/README.md`) |

Antes de abrir um PR: `npm run lint && npm run typecheck && npm test && npm run build`.

## Variáveis de ambiente

A lista completa está em [`.env.example`](.env.example). Segredos (`SESSION_SECRET`, as senhas dos papéis do banco, chaves de IA e da Azure) ficam apenas no servidor e nunca são versionados.

## Banco de dados

As migrations ficam em `back/db/migrations/`, geradas com `npm run db:generate` (drizzle-kit). O estado de produção, o passo a passo de release e as pendências estão em [docs/OPERATIONS.md](docs/OPERATIONS.md). Mudança de schema entra sempre como migration nova. Nunca aplique migration num banco hospedado a partir de uma máquina local ou de um agente.
