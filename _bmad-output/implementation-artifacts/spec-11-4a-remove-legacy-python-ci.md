---
title: 'Story 11.4 (a) — remover reconcile Python legado e step do CI'
type: 'chore'
created: '2026-12-12'
status: 'ready'
route: 'oneshot'
review_loop_iteration: 0
context:
  - '{project-root}/AGENTS.md'
  - '{project-root}/docs/OPERATIONS.md'
  - '{project-root}/_bmad-output/planning-artifacts/o-que-falta-release-1.md'
  - '{project-root}/_bmad-output/implementation-artifacts/epic-11-context.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** O `o-que-falta-release-1.md` §3.5 lista três resíduos do Supabase/legado que precisam sair antes da release 1:
1. `back/scripts/crm-legacy-proposal-reconcile.py` — script Python declarado obsoleto em `OPERATIONS.md §5`: "corrigia as propostas duplicadas do banco antigo do Supabase, que é descartado sem migração de dados (NFR-22). Pode ser apagado com o teste"
2. `back/test/test_legacy_proposal_reconcile.py` — teste do script acima; é o único motivo do CI ainda rodar Python (`crm-validation.yml` linha 36-37, step "Python planner tests")
3. `back/supabase/preflight/` — SQLs de preflight que só serviam para a migração Supabase descrita em `OPERATIONS.md §4` (`commercial_transactions.sql` e `commercial_data_review.sql`). O banco novo é Postgres Railway, essa pasta não é lida por nenhum caminho vivo do app.

**Approach:**
1. Apagar os três arquivos/pasta: `back/scripts/crm-legacy-proposal-reconcile.py`, `back/test/test_legacy_proposal_reconcile.py`, `back/supabase/preflight/` inteiro (incluindo `.sql`).
2. Remover as duas linhas do step "Python planner tests" em `.github/workflows/crm-validation.yml` (linhas 36-37: `- name: Python planner tests` / `run: python3 back/test/test_legacy_proposal_reconcile.py`).
3. Não tocar em mais nada no workflow. Não tocar em `OPERATIONS.md` (a reescrita dele é outra story, PR separado).
4. Branch: `chore/11-4-remove-legacy-python`. Base: `lnss7/clean-architecture-sync`.
5. Commit único, Conventional Commits: `chore(back): remove reconcile.py legado do Supabase e step Python do CI`.
6. Validação: `npm run lint && npm run typecheck && npm test && npm run build` — não deve haver nenhuma referência aos arquivos apagados em código vivo; se `grep` encontrar menção a `crm-legacy-proposal-reconcile` fora de `docs/OPERATIONS.md` ou `_bmad-output/`, pare e reporte.

</frozen-after-approval>

## Implementation Notes

<!-- Append-only durante implementação: decisões, arquivos tocados, surpresas. -->
