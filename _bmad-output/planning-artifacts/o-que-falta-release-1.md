# O que falta para a release 1 do CRM Infodive

Estado em 2026-12-13, depois do merge dos PRs #420, #421 e #422. Este documento é o ponto de partida de quem assume o desenvolvimento, inclusive num computador novo. Leia-o inteiro antes de começar, junto com o `AGENTS.md`.

## 0. Resumo

- **Backend:** pronto. Os épicos 1 a 10 e 13 estão concluídos, e também a 11.1 (fronteira fechada) e a 11.2 (seed). Não falta nenhuma funcionalidade de negócio no back, exceto o formulário de pedido dos outros distribuidores, que espera os modelos do dono.
- **Front-end:** as telas existem e já usam o back novo, mas com o visual antigo. O design novo (épico 12) não começou, e está bloqueado até o `bmad-ux` gerar o `DESIGN.md` e o `EXPERIENCE.md`. Ninguém fez ainda a revisão manual das telas no navegador.
- **Infra:** nada está no ar com o sistema novo. Railway e Vercel foram montados em 2026-12-09 e ficaram **desligados** de propósito. O Microsoft Entra **não funciona**: nenhum ajuste foi feito. O Supabase saiu do **código**; os projetos hospedados do Supabase só são desligados na entrada em produção.
- **Entrada em produção:** depende de 11.3 (backup), do resto da 11.4 (comparação de schema e README) e dos passos humanos da seção 6.

### Onde paramos (2026-12-13)

Na madrugada de 2026-12-12 para 13, o agente do Windows escreveu as specs da 11.1 e da 11.4 (a, b, c) em `_bmad-output/implementation-artifacts/` e abriu quatro PRs. O orquestrador revisou:

| PR | O que faz | Situação |
| --- | --- | --- |
| #420 | Apaga os 28 re-exports de `front/src/types/` e importa `@crm/back/contracts` direto. Fecha a 11.1. | mesclado |
| #422 | Apaga o `crm-legacy-proposal-reconcile.py`, o teste dele, o `back/supabase/preflight/` e o passo Python do CI (11.4a). | mesclado |
| #421 | Atualiza o `docs/OPERATIONS.md` para Railway e B2 (11.4c). Erros que sobraram foram corrigidos direto na branch em 2026-12-13. | mesclado |
| #423 | Script `back/scripts/schema-compare.ts` (11.4b). | **aberto, pedindo correção** (seção 3.3) |

Próximo passo: Entra (seção 5.4), depois a seção 9.

**Não comece pela Story 1.1.** Ela está pronta há muito tempo. O estado real de cada história está em `_bmad-output/implementation-artifacts/sprint-status.yaml`. Não existem arquivos de história: o texto de cada uma está em `_bmad-output/planning-artifacts/epics.md`.

## 0.1 Perguntas do dono, com as respostas

Estas são as perguntas que o dono (Lucas) fez em 2026-12-12. O agente novo deve partir destas respostas, sem refazer o levantamento.

**"Falta alguma funcionalidade no back-end?"**
Não. Todas as regras de negócio planejadas para a release 1 estão no código e testadas. O que falta no back não é funcionalidade:
- um resto de limpeza da 11.1: 28 arquivos do front que só repassam tipos do back (seção 3.1);
- o backup agendado, história 11.3 (seção 3.2);
- o roteiro de produção e a documentação, história 11.4 (seção 3.3);
- os formulários de pedido dos outros distribuidores, que dependem dos modelos que o dono ainda vai mandar (seção 3.4).

**"E o front-end?"**
As telas existem e funcionam com o back novo, mas com o **visual antigo**. Cada história do back ajustou a tela do seu assunto para chamar a API nova. O que não começou é o **design novo** (épico 12), e ele depende de rodar o `bmad-ux` antes para gerar o `DESIGN.md` e o `EXPERIENCE.md`. Também ninguém abriu o sistema no navegador para conferir as telas novas: essa revisão manual está combinada e ainda não foi feita (seção 4).

**"A Vercel subiu?"**
Não. O projeto foi montado em 2026-12-09 e está **desligado** de propósito, porque o dono não quer gastar com ambiente que ninguém usa. Para o sistema novo publicar, ainda falta o Leandro (dono do repositório) liberar o repositório para o GitHub App da Vercel (seção 5.2).

**"O Supabase foi apagado?"**
Do **código**, sim: nenhuma linha, dependência ou variável do Supabase sobrou, e uma regra do ESLint impede que volte. Os **projetos hospedados** do Supabase continuam existindo, porque o app antigo do Leandro (que publica da `main`) ainda usa. Eles só são desligados no último passo da entrada em produção (seção 5.3).

**"O Railway está funcionando?"**
Os dois Postgres (produção e homologação) foram criados em 2026-12-09 e estão **desligados** de propósito. A homologação ficou com as migrations só até a 0005, e o repositório hoje vai até a 0053. Antes de usar, é preciso trocar as senhas que vazaram no chat (seção 5.1).

**"O Microsoft Entra está funcionando?"**
**Não.** O dono confirmou em 2026-12-12 que **ainda não fez nenhum dos ajustes**. Sem isso, ninguém consegue entrar no sistema novo, nem no computador local, porque o único login é pela Microsoft. É o primeiro bloqueio a resolver (checklist na seção 5.4).

**"Por que o agente do Windows sugeriu começar pela Story 1.1?"**
Porque a pasta `.claude/`, onde ficam as skills do BMAD, não vai para o GitHub (está no `.gitignore`). O agente leu os arquivos do BMAD, mas sem as skills ele não sabe executar os fluxos e não olhou o `sprint-status.yaml`, que mostra o que está pronto. A solução é reinstalar o BMAD na máquina nova e partir deste documento (seção 8.4).

**"Por onde começar?"**
Pela seção 9: primeiro o ambiente local no Windows, depois o Entra, depois a revisão das telas.

## 1. Repositório e forma de trabalho

- **Repositório oficial:** `leandrosilveiradepaula/crm-infodive` (remoto `oficial`). O dono do repositório é o Leandro.
- **Fork do Lucas:** `lnss7/crm-infodive-leandro` (remoto `origin`). Ele **não** tem a branch de integração; não abra PR nele.
- **Branch de integração (a "main" do projeto):** `lnss7/clean-architecture-sync`, no remoto `oficial`. Todo PR tem essa base. **Nunca** use a `main` do oficial: ela é do app antigo do Leandro, e os PRs `codex/crm-autonomo-*` que entram nela não são deste projeto.
- **Merge:** o orquestrador (Claude Opus) revisa e faz squash merge na `lnss7/clean-architecture-sync`. Os agentes que desenvolvem nunca fazem merge, deploy, force-push nem apagam branch.
- **Mudança só de documentação** (este arquivo, `sprint-status.yaml`, `docs/OPERATIONS.md`): o dono prefere commit **direto** na `lnss7/clean-architecture-sync`, sem PR, porque o CI leva cerca de 40 minutos. Código, testes e migrations continuam indo por PR.
- **PRs empilhados:** antes de mesclar com `--delete-branch`, rode `gh pr list --base <branch-do-PR>` e mude a base dos PRs filhos para `lnss7/clean-architecture-sync`. Senão o GitHub fecha os filhos.
- **Checks do PR:** `validate` (lint, typecheck, testes, `lint:design-system`, diff check) e `postgres-foundation` (cria o banco pelas migrations e roda os testes de banco). O antigo `postgres-transactions` saiu no PR #414. A branch **não tem** proteção nem ruleset no GitHub: nenhum check é exigido pelo GitHub, a conferência é do revisor.
- **Migrations:** Drizzle, em `back/db/migrations/`. A última é a **0053** (`0053_sale_cancellation_permissions`). A próxima é a 0054. O número segue a ordem de merge. Ao renumerar, o `prevId` do snapshot novo tem de ser o `id` do último snapshot da base, os snapshots da base ficam intactos, e o journal só ganha a entrada nova no fim.
- **Testes no Mac:** quem desenvolve roda só os testes dos arquivos que mudou, mais lint e typecheck. A suíte completa roda no CI. Com vários agentes rodando tudo ao mesmo tempo, o MacBook travou.
- **Segurança em função SQL:** é permitida uma função `SECURITY DEFINER` estreita, desde que seja dona `crm_migrator` (sem BYPASSRLS), tenha `search_path=''`, dê `EXECUTE` só para `crm_app` e entre no inventário do teste de schema-guards. Nunca se contorna RLS com `set_config` de GUC.

## 2. Estado por épico

| Épico | Estado | Observação |
| --- | --- | --- |
| 1. Caracterização | pronto | Os testes de caracterização do banco antigo saíram no PR #414; a tabela de cobertura está no PR. |
| 2. Retiradas (IA, Service Desk etc.) | pronto | O que saiu está em `backlog-release-2.md`. |
| 3. Fundação (Postgres, Drizzle, RLS, auditoria, bucket) | pronto | |
| 4. Login Microsoft, sessão, permissões, equipe, configurações, auditoria | pronto | O login real depende do Entra (seção 5.4). |
| 5. Contas, Contatos, Leads, catálogo | pronto | |
| 6. Oportunidades e funil | pronto | |
| 7. Propostas | pronto | O Link público e a assinatura online (7.3 e 7.4) foram retirados na 13.1. |
| 8. Pedidos, nota, parcelas, Ingram, alertas, checklist | pronto | Formulário só da Ingram; os outros distribuidores esperam os modelos. |
| 9. Comissão, metas, campanhas, planejamento | pronto | |
| 10. Painel, CSV, Atividades, Outlook | pronto | O consentimento do e-mail no tenant real não foi validado (seção 5.4). |
| 11. Entrada em produção | em andamento | 11.1 e 11.2 prontas; 11.3 a fazer; 11.4 em parte (seção 3.3). |
| 12. Design novo | não começou | Bloqueado até o `bmad-ux`. |
| 13. Ajustes das regras de negócio | pronto | 13.1 a 13.14, todos mesclados. |

## 3. Backend: o que falta

### 3.1 Story 11.1: concluída

O último resto, os 28 re-exports de `front/src/types/`, saiu no PR #420. Antes já tinham entrado:
- Supabase e iron-session fora do código (PRs #399, #404, #409, #410 e #411);
- regra do ESLint que barra a volta do Supabase e do iron-session, mais o teste de papéis do banco (PR #413);
- banco antigo e testes velhos fora do CI (PR #414).

### 3.2 Story 11.3: backup agendado para o B2

Nada foi feito. Pede um cron no Railway com o papel `crm_backup` que:
1. gera `pg_dump` com os papéis;
2. copia os objetos do bucket para o Backblaze B2;
3. tem um script de restauração testado e a retenção configurada.

A restauração precisa ser testada ao menos uma vez antes da entrada em produção (NFR-16). As variáveis `B2_*` já estão no `.env.example`. Lembre que o Railway Bucket não tem versionamento: o B2 é a única proteção contra exclusão acidental de arquivos.

### 3.3 Story 11.4: roteiro de entrada em produção e documentação

Dividida em três specs (`spec-11-4a`, `11-4b` e `11-4c` em `_bmad-output/implementation-artifacts/`):
- **11.4a, limpeza do legado:** pronta (PR #422).
- **11.4c, documentação:** o `docs/OPERATIONS.md` foi atualizado (PR #421 e correções diretas em 2026-12-13: Entra, senhas vazadas, papel do backup, limites, decisões). O `AGENTS.md` já não cita o Supabase. **Falta no `README.md`:** o "Rodando localmente" ainda não fala de Docker, migrations nem seed (a seção 8 deste documento tem o passo a passo).
- **11.4b, comparação de schema:** PR #423 aberto. O script `back/scripts/schema-compare.ts` é só leitura e compara tabelas, colunas, tipos e nulidade do banco com o schema do Drizzle (NFR-8: esperado zero diferenças). Pedi três correções no PR:
  1. mover o teste para `back/test/db/schema-compare.pg.test.ts`, porque fora de `test/db/` ele nunca roda com banco;
  2. incluir `back/scripts/**` nos `paths` do job `postgres-foundation` (`.github/workflows/crm-commercial-transactions.yml`);
  3. comparar também RLS e funções `SECURITY DEFINER`, ou registrar isso como passo seguinte.

**Ponto fraco do CI descoberto na revisão:** o job `postgres-foundation`, o único que testa com Postgres, só roda quando o PR mexe nos arquivos da lista `paths` e só roda `back/test/db/`. Um PR que mexe só num service (ex.: `OrderService`) ou em `back/scripts` não roda nenhum teste com banco. A branch também não tem proteção: nenhum check é obrigatório. Vale ampliar os `paths` num PR de CI próprio.

### 3.4 Formulário de pedido dos outros distribuidores

Só existe o da Ingram (8.4). Os outros esperam o dono mandar cada modelo. Está registrado em `respostas-dono-2026-12-11.md` como "a definir".

### 3.5 Limpeza e manutenção que não têm história

- **`back/scripts/report-order-value-differences.mjs` é obsoleto.** É o relatório da 6.8 que compara o total dos Pedidos antigos com a regra nova. Como o banco novo nasce limpo, não tem uso; pode ser apagado. O `crm-legacy-proposal-reconcile.py` e o `back/supabase/preflight/` já saíram no PR #422.
- **Manutenção periódica do banco:** ninguém agendou a limpeza de `idempotency_keys` e `rate_limit_counters`. Ela precisa rodar ao menos a cada hora como `crm_ops`; os dois `DELETE` estão no `docs/OPERATIONS.md`, história 3.5. Pode morar no mesmo cron do backup (11.3).
- **E2E autenticado quebrado:** `npm run test:e2e` (`test/e2e/run-authenticated-smoke.mjs`) faz login por formulário de e-mail e senha, mas o login por senha saiu na 4.1. Hoje não existe teste de ponta a ponta com login. Ou se cria um jeito seguro de login de teste só em ambiente local, ou o E2E sai. Decisão do dono.
- **`backlog-release-2.md`** cita `back/supabase/migrations-archive/`, que saiu do repositório no PR #414 e está só no histórico do git (commit `f8bbfdf4`).

### 3.6 Correção recente que precisa de olho

O cancelamento de venda (13.9) nunca tinha funcionado no banco real: faltava liberar as colunas de cancelamento. Foi corrigido no PR #417 (migration 0053), com teste pelo serviço real. A lição: um teste que grava direto na tabela não prova que a tela funciona. Na revisão das telas (seção 4), vale procurar outros fluxos de escrita que só têm teste gravando direto no banco.

## 4. Front-end: o que falta

- **As telas existem e funcionam com o back novo**, com o visual antigo. Cada história dos épicos 4 a 13 ajustou a tela do seu domínio.
- **Revisão manual das telas:** combinada com o dono e ainda não feita. Ela exige o sistema rodando localmente (Docker, seção 8) com o seed. Prioridade: telas novas ou muito mudadas, ou seja, Campanha (regras de comissão), cancelar venda, troca de vendedor da Conta, alertas, metas, extrato e pagamento de comissão, checklist de entrega e clonar Oportunidade.
- **Épico 12 (design novo):** bloqueado até o `bmad-ux` gerar `DESIGN.md` e `EXPERIENCE.md`. A referência visual é o projeto antigo CRM-Infodive (Spring Boot), que só fornece o design. Ordem das histórias: 12.1 tokens, depois 12.2 a 12.7, tela a tela, com aprovação do dono contra o protótipo.
- **12.4 encolheu:** o Link público saiu na 13.1. Sobra só o editor de Propostas.
- **Regras do front:** cores e tipografia só por `front/src/design-system/tokens.css` (sem classes de paleta Tailwind nem hex solto), ações de linha no `RowActionsMenu`, e `npm run lint:design-system` não pode piorar.

## 5. Infraestrutura

Nada nesta seção foi conferido nos painéis depois de 2026-12-11. O estado abaixo é o último combinado; confirme antes de agir.

### 5.1 Railway (banco e bucket)

- Dois Postgres (produção e homologação), criados em 2026-12-09 e **desligados** até o sistema funcionar de verdade. Decisão do dono: não gastar com ambiente que ninguém usa.
- Em 2026-12-09, a homologação tinha os papéis e as migrations **só até a 0005**. Hoje o repositório vai até a 0053.
- **Senhas vazadas na homologação:** a URL de admin (usuário `postgres`) e as senhas dos 5 papéis `crm_*` foram coladas no chat em 2026-12-09. Antes de usar a homologação:
  - regenerar a senha do `postgres`;
  - trocar a dos papéis com `ALTER ROLE ... PASSWORD`, atualizando as variáveis da Vercel em seguida;
  - apagar a linha do `~/.zsh_history` do Mac.
- **Arquivos** ficam num Railway Bucket privado, acessado pelo SDK S3 (variáveis `S3_*`). É preciso configurar o CORS do bucket com as origens exatas dos ambientes.
- **Cron:** backup e manutenção (seções 3.2 e 3.5) ainda não existem.

### 5.2 Vercel

- Projeto montado e **desligado**.
- **Pendente com o Leandro:** liberar o repositório para o GitHub App da Vercel. Só assim o time Infodive da Vercel consegue **importar** o repositório. Não usar a opção "clone", que cria uma cópia em `lnss7`.
- O `vercel.json` hoje publica só `main` e `preview/**`. Isso é do app antigo. Para o sistema novo, a produção deve sair da `lnss7/clean-architecture-sync` e a homologação da branch `homolog`. Mudar isso é decisão humana, na entrada em produção, não antes.
- Variáveis: todas as do `.env.example`, com valores reais só no painel da Vercel.
- Domínios: produção `crm.infodive.com.br`, homologação `crm-homolog.infodive.com.br`. O DNS não foi conferido.

### 5.3 Supabase

- **Do código, saiu.** Nenhum import, dependência ou variável do Supabase sobrou, e o ESLint impede a volta.
- **Os projetos hospedados continuam existindo**, até onde se sabe: produção e homologação antigas, usadas pelo app antigo que publica da `main`. Pelo PRD, eles são desligados no último passo da entrada em produção, e o banco antigo é descartado (só tem dados de teste).
- A chave `service_role` de produção do Supabase ficou exposta em scripts públicos até 2026-12-07. Se o Supabase ainda for ficar ligado por um tempo, rotacionar a chave. Desligar o projeto resolve.

### 5.4 Microsoft Entra (login e e-mail)

**Estado: não funciona.** O dono confirmou em 2026-12-12 que nenhum ajuste foi feito ainda. Como o sistema novo só tem login pela Microsoft, sem o Entra ninguém entra, nem no ambiente local.

O app `CRM-INFODIVE` já existe no Entra, criado pelo Leandro, e deve ser **ajustado, não recriado**. Em 2026-12-09 ele estava com tipo de conta "Multiple organizations", secret vencido e uma URL de retorno antiga (provavelmente do Supabase). Quem faz os ajustes precisa de permissão no portal da Azure; o admin consent do passo 5 precisa de um admin global da Infodive. Checklist:

1. Manifest: `signInAudience` = `AzureADMyOrg`.
2. URLs de retorno: apagar as antigas e cadastrar `/api/auth/callback/microsoft` em `http://localhost:3000`, `https://crm-homolog.infodive.com.br` e `https://crm.infodive.com.br`. Implicit grant desligado.
3. Apagar o secret vencido e criar um novo de 24 meses. O valor vai só para o gerenciador de senhas e para as variáveis, como `MS_CLIENT_SECRET`.
4. Optional claim `email` no token ID.
5. Permissões delegadas do Graph, só estas: `openid`, `profile`, `email`, `offline_access`, `User.Read`, `Mail.Read`, `Mail.Send`. Depois, admin consent (precisa de admin global).
6. Enterprise app: Assignment required = Yes, com as 6 pessoas atribuídas, incluindo o Lucas.
7. Adicionar o Lucas como Owner do app.

Depois dos ajustes, copiar `MS_TENANT_ID`, `MS_CLIENT_ID` e `MS_CLIENT_SECRET` para o `front/.env.local` do ambiente local (e, mais tarde, para a Vercel) e testar o login em http://localhost:3000. O consentimento da caixa de e-mail (10.4 e 10.5) nunca foi testado no tenant real; testar logo depois do login.

### 5.5 Backblaze B2

Destino do backup (11.3). Os buckets antigos do B2 devem ser conferidos antes de reaproveitar.

## 6. Roteiro de entrada em produção (resumo do §6 do PRD)

Só um humano faz, nesta ordem:

1. Concluir 11.1 (resto), 11.3 e 11.4, e o Entra (seção 5.4).
2. Ligar o Postgres de produção no Railway, criar os papéis com `back/db/bootstrap-roles.sql` e aplicar todas as migrations como `crm_migrator`.
3. Conferir RLS, grants e funções privilegiadas pelo catálogo do banco.
4. Rodar o seed como `crm_ops` (`npm run db:seed` em `back/`, com o arquivo de seed fora do repositório; modelo em `back/db/seed/seed.example.json`) e conferir que as 6 pessoas entram pela Microsoft.
5. Testar a restauração de um backup.
6. Criar ou importar o projeto na Vercel apontado para o banco novo e publicar.
7. Desligar o Supabase.

Recomendação: fazer esse roteiro inteiro antes na **homologação**, depois de trocar as senhas vazadas (seção 5.1).

## 7. Decisões já tomadas (não perguntar de novo)

Detalhes em `respostas-dono-2026-12-11.md`:
- **Valor da venda:** total vendido. O item opcional entra só se foi comprado, e o item mensal conta o contrato de um ano.
- **Comissão padrão:** 10% quando o vendedor não tem regra. A dedução padrão é de 21%, e o arredondamento é meio centavo para cima.
- **Comissão liberada:** com o faturamento pago e a **primeira parcela** paga. Pedido cancelado nunca paga comissão.
- **Campanha:** dois tipos de regra.
  - Percentual extra por produto, sobre a **mesma base da comissão** normal.
  - Bônus de meta **individual por vendedor**, pago uma vez.
  - A Campanha soma na comissão, e a venda cancelada não conta.
- **Cancelar venda:** só o Admin, com a opção ligada nas Configurações, e nunca se o cliente já pagou. A venda cancelada sai de Painel, Metas, Campanha e Comissão.
- **Cliente novo:** só na primeira compra da Conta. Venda cancelada não conta como compra.
- **Vendedor responsável pela Conta:** a Conta criada pelo Admin fica sem vendedor.
- **Sem pessoa física com CPF.** O Link público e a assinatura online saíram.
- **Sem migração de dados:** o banco novo começa limpo, com a Infodive e os 6 usuários (2 Admin, 3 Vendedores, 1 Operações).
- **Ambientes hospedados desligados** até o sistema funcionar.

## 8. Migrar o desenvolvimento para o Windows

### 8.1 Recomendação: WSL2

Use o WSL2 com Ubuntu e faça o clone **dentro** do sistema de arquivos do Linux (por exemplo `~/projetos`), não em `C:\`. Os scripts, o Docker e o Node se comportam como no Mac, e o desempenho de disco fica bom.

### 8.2 Cuidado com fim de linha

O repositório não tem `.gitattributes`. O arquivo `back/db/docker-init/01-bootstrap-roles.sh` roda dentro do container do Postgres e **quebra se virar CRLF**. Se usar git no Windows fora do WSL, configure `git config --global core.autocrlf input` **antes** de clonar.

### 8.3 Passo a passo

1. Instalar o Docker Desktop com o backend WSL2, o Node.js 22 (o `package.json` exige `>=22 <23`), o git e o `gh`.
2. Clonar o oficial e adicionar o fork:
   ```bash
   git clone https://github.com/leandrosilveiradepaula/crm-infodive.git
   cd crm-infodive
   git remote rename origin oficial
   git remote add origin https://github.com/lnss7/crm-infodive-leandro.git
   git fetch oficial
   git checkout -b lnss7/clean-architecture-sync oficial/lnss7/clean-architecture-sync
   ```
3. `npm ci`.
4. Copiar o `.env.example` para `.env` na raiz e para `front/.env.local`, preenchendo com valores **locais** e senhas inventadas para os papéis. O `.env` da raiz é lido pelo `docker compose` e pelo `drizzle.config.ts`; o `front/.env.local` é lido pelo app. Segredos reais nunca vão para o repositório.
5. `docker compose up -d`. O `docker-compose.yml` da raiz sobe:
   - o Postgres 18.7, que cria os papéis pelo `back/db/docker-init/01-bootstrap-roles.sh`;
   - o MinIO, que faz o papel do bucket, e o `minio-init`, que cria o bucket.
6. `npm run db:migrate`, para aplicar as migrations no Postgres local com o `DATABASE_URL_MIGRATOR` do `.env`.
7. Seed local: `npm run db:seed` em `back/`, com um arquivo `*.local.json` (ignorado pelo git), no formato de `back/db/seed/seed.example.json`, com dados fictícios ou os 6 reais. O arquivo real fica fora do repositório.
8. `npm run dev`, que sobe em http://localhost:3000. O login exige o Entra configurado com a URL de retorno do localhost (seção 5.4).
9. Antes de abrir PR: `npm run lint && npm run typecheck && npm test && npm run build`.

### 8.4 O que não vem no clone

- **Skills do BMAD:** a pasta `.claude/` está no `.gitignore`, então as skills do BMAD não vêm. O repositório traz só `_bmad/` (configuração; versão 6.12.4, módulos `core`, `bmm` e `tea` v1.27.2). Reinstale o BMAD nessa versão na máquina nova. Sem as skills, o agente lê os arquivos, mas não sabe executar os fluxos (`bmad-ux`, `bmad-build`, `bmad-sprint-planning` etc.).
- **Memória dos agentes do Mac:** as regras combinadas estão nas seções 1 e 7 deste documento.
- **Orquestração por Orca:** foi usada no Mac para rodar vários agentes em paralelo. Não é necessária: um agente só, seguindo o `AGENTS.md` e este documento, dá conta.

### 8.5 Como pedir para o agente do Windows começar

> Leia `AGENTS.md`, `_bmad-output/planning-artifacts/o-que-falta-release-1.md` e `_bmad-output/implementation-artifacts/sprint-status.yaml`. O backend está pronto; não recomece histórias concluídas. Primeira tarefa: [escolha uma da seção 9].

## 9. Próximos passos sugeridos, em ordem

1. **Configurar o ambiente local no Windows** (seção 8) e conferir que o app sobe e as migrations passam.
2. **Entra** (seção 5.4). Nada foi feito ainda, e sem ele ninguém entra no sistema, nem localmente. É o primeiro bloqueio.
3. **Revisão manual das telas** (seção 4), registrando o que estiver quebrado como PR de correção, um assunto por PR.
4. **PR #423** (comparação de schema): o autor aplica as três correções da seção 3.3 e o orquestrador revisa.
5. **Limpeza:** apagar o `report-order-value-differences.mjs`, decidir o E2E (seção 3.5) e ampliar os `paths` do `postgres-foundation`.
6. **`bmad-ux`**, para gerar `DESIGN.md` e `EXPERIENCE.md`, e depois o **épico 12**, tela a tela.
7. **11.3** (backup e cron de manutenção) e o resto da **11.4** (README).
8. **Homologação ponta a ponta**, com o roteiro da seção 6, depois de trocar as senhas vazadas.
9. **Produção**, com o mesmo roteiro, e depois desligar o Supabase.
10. **Formulários dos outros distribuidores**, quando chegarem os modelos.

## 10. O que este documento não conferiu

- Os painéis do Railway, da Vercel, do Supabase e do Backblaze. O estado da seção 5 vem do que foi combinado até 2026-12-11. O estado do Entra foi confirmado pelo dono em 2026-12-12: nada feito.
- Se o Leandro já liberou o repositório para a Vercel.
- O DNS dos domínios.
- O app rodando num navegador com o back novo: a última verificação foi pelos testes automáticos e pelo CI.
