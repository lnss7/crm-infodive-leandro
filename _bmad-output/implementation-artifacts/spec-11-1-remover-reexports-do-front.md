---
title: 'Story 11.1 (resto) — remover re-exports do front e importar @crm/back/contracts direto'
type: 'refactor'
created: '2026-12-12'
status: 'in-progress'
route: 'oneshot'
review_loop_iteration: 0
context:
  - '{project-root}/AGENTS.md'
  - '{project-root}/_bmad-output/planning-artifacts/o-que-falta-release-1.md'
  - '{project-root}/_bmad-output/implementation-artifacts/epic-11-context.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** A AC "os re-exports de uma linha saem" da story 11.1 ficou aberta: ainda existem 28 arquivos em `front/src/{types,utils,lib,components/proposals,design-system}/` que são apenas `export * from '@crm/back/contracts/...'`. Eles mascaram a fronteira back/front que a 11.1 fecha: a regra é o front importar só `@crm/back/contracts` direto (AGENTS.md §2, Epic 11 technical decisions).

**Approach:** Apagar os 28 arquivos; trocar os ~80 imports do front que ainda apontam para esses caminhos `@/...` pelo import direto do contrato (`@crm/back/contracts/<nome>`), preservando `import type` quando já existia. Sem alterar nenhum símbolo exportado — é passagem mecânica de imports. `npm run typecheck` dentro de `front/` é a rede de segurança.

</frozen-after-approval>

## Implementation Notes

<!-- Append-only durante implementação: decisões, arquivos tocados, surpresas. -->
