---
title: 'Story 11.4 (c) — docs: tirar resíduo Supabase e refletir Railway + Backblaze'
type: 'docs'
created: '2026-12-12'
status: 'in-progress'
route: 'oneshot'
review_loop_iteration: 0
context:
  - '{project-root}/AGENTS.md'
  - '{project-root}/README.md'
  - '{project-root}/docs/OPERATIONS.md'
  - '{project-root}/_bmad-output/planning-artifacts/o-que-falta-release-1.md'
  - '{project-root}/_bmad-output/implementation-artifacts/epic-11-context.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** O `o-que-falta-release-1.md` §3.3 lista "docs desatualizados: `docs/OPERATIONS.md` ainda descreve Supabase como produção; `AGENTS.md` §4 fala de Supabase; nenhum documento menciona Railway nem Backblaze B2". O próprio OPERATIONS.md tem um aviso no topo "Desatualizado (2026-12-12): as seções 1, 2, 4, 5, 6, 7 e 8 ainda descrevem o Supabase e módulos que saíram".

**Approach — refresh factual mínimo, não reescrita arquitetural:**

1. **`docs/OPERATIONS.md`:**
   - Substituir a §1 "Ambientes": remover a tabela Supabase; registrar Produção = Railway Postgres (projeto a ser preenchido pelo Lucas no futuro — por enquanto placeholder `<a confirmar>`); Homologação = Railway Postgres de homolog; QA antigo = removido; Testes = Postgres descartável no CI (já era assim).
   - **Apagar** completamente a §2 "Pendências críticas em produção" inteira — todos os bullets são sobre Supabase (service_role, chave exposta, Supabase Advisor) ou já concluídos. Se sobrar algo real (ex: Entra ID não validado em prod), virar um bullet único, curto.
   - Substituir a §4 "Como aplicar uma migration em produção": manter o fluxo passo-a-passo mas trocar `supabase db dump` por `pg_dump` apontando pra `DATABASE_URL_MIGRATOR`, remover referência ao preflight (que foi apagado no PR irmão), remover `schema_migrations` do Supabase e citar `__drizzle_migrations` (ver `back/drizzle.config.ts`).
   - §5 "Scripts de operador": remover a linha do `crm-legacy-proposal-reconcile.py` (apagado no PR irmão). Manter os outros dois scripts; se citam `NEXT_PUBLIC_SUPABASE_URL`, trocar por `DATABASE_URL`.
   - §6 "Configuração externa": remover bullets sobre `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`. Adicionar seção **Backblaze B2** com as variáveis esperadas do bucket S3-compatível (`CRM_B2_ENDPOINT`, `CRM_B2_BUCKET`, `CRM_B2_KEY_ID`, `CRM_B2_APP_KEY` — nomes a confirmar no `.env.example`). Adicionar seção **Railway** com `DATABASE_URL`, `DATABASE_URL_MIGRATOR` papel `crm_migrator`, `DATABASE_URL_BACKUP` papel `crm_backup`.
   - §7 "Limites": manter como está, não é Supabase-dependente.
   - §8 "Decisões pendentes": manter como está.
   - Remover o aviso "Desatualizado (2026-12-12)" do topo depois que esse PR concluir a parte factual.

2. **`AGENTS.md`:** varrer a §4 (e qualquer outra seção) e substituir "Supabase" por "Postgres" ou "Railway Postgres" onde a substituição fizer sentido literal. Não reescrever a seção toda — só corrigir o fato. Se houver menção a `supabase db push` ou cliente `@supabase/*`, remover ou substituir pelo equivalente Drizzle. Apontar para OPERATIONS.md para detalhes de ambiente.

3. **`README.md`:** já está em grande parte correto (menciona Postgres, Drizzle, Better Auth, S3-compatível). Verificar e corrigir qualquer linha remanescente que fale de Supabase.

**Fora do escopo:**
- Reescrita completa da OPERATIONS.md. Isso fica para Release 2 ou spec separada.
- Redesenho dos diagramas.
- Políticas de backup (vão no PR do backup B2 propriamente dito).
- Criar `.env.example` novo — só referenciar nomes de variáveis que já existem ou a confirmar.

**Verificação ao final:** `grep -r -i supabase docs/ README.md AGENTS.md` só pode retornar menções históricas/contextuais claramente marcadas como tal (ex: "Supabase legado, removido em 2026-12-XX"); nenhuma menção que leia como configuração atual.

**Branch:** `docs/11-4-refresh-railway-b2`. **Base:** `lnss7/clean-architecture-sync`. **Commits:** 1 commit único, Conventional Commits: `docs: atualiza OPERATIONS.md, AGENTS.md e README.md para Railway + Backblaze B2`.

**Validação:** `npm run lint` (markdown não quebra); `grep -c -i supabase docs/OPERATIONS.md` baixa drasticamente. Nenhum teste quebra.

</frozen-after-approval>

## Implementation Notes

<!-- Append-only durante implementação: decisões, arquivos tocados, surpresas. -->
