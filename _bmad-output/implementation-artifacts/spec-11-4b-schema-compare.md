---
title: 'Story 11.4 (b) — schema-compare: guardar o Postgres vivo contra o Drizzle'
type: 'feature'
created: '2026-12-12'
status: 'in-review'
route: 'bmad-build'
review_loop_iteration: 0
context:
  - '{project-root}/AGENTS.md'
  - '{project-root}/back/drizzle.config.ts'
  - '{project-root}/back/db/migrations/'
  - '{project-root}/back/src/db/schema/'
  - '{project-root}/_bmad-output/planning-artifacts/o-que-falta-release-1.md'
  - '{project-root}/_bmad-output/implementation-artifacts/epic-11-context.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** A §3.3 do `o-que-falta-release-1.md` lista a "falta de guarda contra desvio de schema entre o Postgres vivo e as migrations do Drizzle". Hoje nada detecta se alguém aplicou SQL à mão num banco (ex: ops no Railway) ou se uma migration foi gerada mas nunca aplicada. A `OPERATIONS.md §3` explicitamente alerta que o Supabase legado teve "72 SQLs no repo contra 55 versões registradas" — não queremos repetir esse descompasso no Postgres novo.

**Approach:** criar um script Node (TypeScript via `tsx`) `back/scripts/schema-compare.ts` que:

1. Lê a `DATABASE_URL` alvo (variável de ambiente `SCHEMA_COMPARE_URL`, papel somente-leitura `crm_backup` em prod; `crm_migrator` local). Falha fechado se não estiver setada.
2. Introspecciona o schema atual do Postgres (tabelas, colunas, tipos, constraints, índices, políticas RLS, grants) via `information_schema` + `pg_catalog` em consultas SQL diretas.
3. Carrega o schema esperado a partir dos arquivos Drizzle em `back/src/db/schema/*.ts` (usar o próprio runtime do Drizzle: `import * as schema from '../src/db/schema'` e `drizzle-kit introspect`-like — alternativa: rodar `drizzle-kit generate` contra um Postgres descartável e comparar DDL).
4. Imprime um diff estruturado em JSON em stdout e um resumo humano em stderr. Retorna exit code 0 se idêntico, 1 se divergente.
5. Adiciona `npm run db:schema-compare` no `back/package.json` que roda o script.
6. **NÃO** adiciona ao CI ainda — só o script + comando npm. A integração no CI é decisão separada do Lucas (depende de haver um Postgres acessível no pipeline ou de usar um descartável).
7. Testes: um teste Vitest em `back/test/schema-compare.test.ts` que sobe Postgres descartável (mesmo padrão dos outros testes de migration), aplica todas as migrations de `back/db/migrations/`, e verifica que `schema-compare` retorna exit 0. Também um segundo teste que injeta uma alteração manual (ex: `ALTER TABLE profiles ADD COLUMN manual_drift text`) e verifica exit 1 com o drift no JSON.

**Fora do escopo:**
- Reparar o desvio (o script só reporta).
- Rodar em prod (Lucas decide depois).
- Comparar dados.
- Autoconserto de migrations.

**Branch:** `feat/11-4-schema-compare`. **Base:** `lnss7/clean-architecture-sync`. **Commits:** Conventional Commits, pode ser 1 ou 2 commits (script + testes).

**Validação:** `npm run lint && npm run typecheck && npm test && npm run build` passam; `cd back && npm run db:schema-compare` roda local contra Postgres de teste e retorna 0.

</frozen-after-approval>

## Implementation Notes

<!-- Append-only durante implementação: decisões, arquivos tocados, surpresas. -->
