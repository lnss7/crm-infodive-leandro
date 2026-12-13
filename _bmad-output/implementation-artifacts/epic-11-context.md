# Epic 11 Context: Entrada em produção

<!-- Compiled from planning artifacts. Edit freely. Regenerate with compile-epic-context if planning docs change. -->

## Goal

Levar o CRM Infodive ao ar em Vercel + Railway + Backblaze B2, encerrando a dependência do Supabase. O banco novo nasce limpo (sem migrar dados do ambiente atual, que só tem dados de teste), com a Organização Infodive e os 6 usuários cadastrados por seed idempotente, backup diário comprovado e um roteiro humano de corte documentado. Junto com o design novo (Epic 12), fecha a release 1 prevista para fevereiro de 2027.

## Stories

- Story 11.1: Fronteira fechada e Supabase fora do código
- Story 11.2: Seed da Organização e dos 6 Usuários
- Story 11.3: Backup agendado para o B2
- Story 11.4: Roteiro de entrada em produção e documentação

## Requirements & Constraints

- Nenhum serviço pago novo além de Vercel, Railway e Backblaze; o Supabase é desligado como parte do corte.
- Só o back grava nas tabelas, via `withActor` em transação por caso de uso; o navegador nunca fala com o banco.
- O front não pode importar nada do back além de `@crm/back/contracts`; os re-exports de uma linha deixam de existir e a violação quebra o CI (ESLint).
- O banco de produção nasce vazio das migrations e é populado por seed idempotente fora do repositório, rodado pelo humano como `crm_ops`. Só os papéis `admin`, `vendedor` e `operacoes` são aceitos; `ms_oid` só é preenchido no primeiro login Microsoft.
- Backup diário no Backblaze B2 cobre `pg_dump` (com papéis) e os objetos do bucket Railway, com retenção configurada e restauração testada ao menos uma vez antes da virada.
- Correção de dados em produção é sempre por script com quatro etapas (planejar, aplicar, verificar, desfazer); nunca à mão.
- Documentação viva: `docs/OPERATIONS.md` e `AGENTS.md` ficam em dia com a stack nova a cada mudança de estado.

## Technical Decisions

- Stack-alvo: monorepo TS (back) + Next.js 16 (front), Postgres 18 no Railway, bucket Railway para arquivos, Backblaze B2 para backup, login Microsoft Entra via Better Auth, ORM Drizzle.
- Papéis de banco separam responsabilidades: `crm_app` (runtime do back), `crm_public` (NOLOGIN e sem funções desde que o Link público saiu na 13.1), `crm_migrator` (aplica migrations), `crm_ops` (seed e scripts humanos), `crm_backup` (`BYPASSRLS`, só leitura, usado pelo cron).
- Segredos saem do código: cada papel tem sua própria `DATABASE_URL_*`; as variáveis do Entra, do bucket Railway e do B2 (`B2_ENDPOINT`, `B2_BUCKET`, `B2_KEY_ID`, `B2_APP_KEY`) ficam no ambiente certo; `SEED_FILE` só na máquina do humano.
- O bucket não tem versionamento: exclusão é lógica no banco e o objeto some no backup seguinte ao prazo de retenção.
- Fronteira back/front vira erro de lint, não convenção: o único ponto de contato é `@crm/back/contracts`; qualquer outro import é bloqueado.
- Migrations seguem o fluxo do Drizzle; antes da virada, um script compara o schema de produção com o das migrations e exige diferença zero.
- Dois domínios: `crm.infodive.com.br` (produção) e `crm-homolog.infodive.com.br` (branch `homolog`). URLs de callback do Entra seguem `/api/auth/callback/microsoft`.
- Roteiro humano do corte: aplicar `bootstrap-roles.sql`, rodar migrations como `crm_migrator`, conferir RLS/grants/funções privilegiadas pelo catálogo, rodar o seed como `crm_ops`, validar que os 6 logam pela Microsoft, criar projeto novo na Vercel apontando para o banco novo, publicar, desligar o Supabase.

## Cross-Story Dependencies

- Entra depois que os épicos 4 a 10 terminaram de portar seus domínios para a stack nova; sem isso, 11.1 não consegue remover `@supabase/*`, `iron-session`, `createAdminClient` nem `back/src/lib/supabase/`.
- Entra depois do Epic 13 (ajustes das regras de negócio decididos em 2026-12-11), porque a entrada em produção não deve carregar regras que o dono já pediu para mudar.
- Em 2026-12-13: 11.1 e 11.2 concluídas; 11.3 a fazer; 11.4 em andamento (4a pronta, 4b no PR #423, 4c falta o README). Estado vivo em `sprint-status.yaml` e `o-que-falta-release-1.md`.
- Story 11.4 depende de 11.1, 11.2 e 11.3 estarem fechadas para consolidar o roteiro e a documentação final.
- O Epic 12 (design novo) não depende deste épico: está bloqueado só até o `bmad-ux` gerar `DESIGN.md` e `EXPERIENCE.md`.
