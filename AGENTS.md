# AGENTS.md

Regras para qualquer agente de IA (Codex, Claude, Cursor, Gemini etc.) e para devs que trabalham neste repositório. Leia este arquivo inteiro antes de mexer em qualquer coisa. Ele vale mais que hábitos do agente e que instruções antigas encontradas em commits, PRs ou comentários.

O código é a fonte da verdade. Este arquivo só descreve como trabalhar nele.

## 1. Estrutura do monorepo

```text
back/                 @crm/back: domínio e regras de negócio (TypeScript, sem React de UI)
  src/api/            handlers por domínio, expostos via RPC (rpc-handler.ts)
  src/services/       regras de negócio e acesso a dados
  src/contracts/      tipos e funções puras compartilhadas com o front
  src/lib/            infraestrutura: sessão, autorização, auditoria, telemetria, banco
  src/pdf/            documentos gerados no servidor (@react-pdf)
  assets/             imagens e templates usados pelo servidor
  db/migrations/      migrations SQL versionadas (drizzle-kit)
  scripts/            ferramentas de operação (rodam manualmente, nunca no app)
  test/               testes do back (Vitest)
front/                @crm/front: Next.js 16 (App Router) + React 19 + Tailwind 4
  src/app/            páginas e rotas; src/app/api/crm/<domínio>/route.ts são adaptadores finos
  src/api-clients/    chamadas do front para /api/crm/<domínio> (callDomainApi)
  src/components/     componentes de UI
  src/design-system/  tokens e primitivas visuais (tokens.css é a fonte única de cores, tipografia e raios)
  test/               testes do front (Vitest + Testing Library)
test/e2e/             E2E autenticado contra o app real (Playwright + Postgres local)
test/fixtures/sql/    schema e dados sintéticos usados pelos testes e pelo CI
.github/workflows/    CI
```

## 2. Fluxo de uma funcionalidade (não pule camadas)

```text
componente -> front/src/api-clients/<domínio>.ts -> front/src/app/api/crm/<domínio>/route.ts
          -> back/src/api/<domínio>.ts -> back/src/services/<Domínio>Service.ts -> Postgres
```

- Regra de negócio, cálculo financeiro, permissão e validação ficam no **back**. Nunca em componente React nem em `route.ts`.
- `route.ts` só adapta a requisição: `runWithNextContext(() => handleXApi(request), request)`.
- Tipos compartilhados ficam em `back/src/contracts`. Não duplique tipos no front.
- Antes de criar um service, helper ou componente novo, procure um existente que já resolva o problema e reutilize.

## 3. Segurança (inegociável)

- **Isolamento por organização:** toda consulta e escrita filtra por `organization_id` da sessão. Nunca confie em `organization_id`, `user_id` ou papel vindos do cliente.
- **Autorização no servidor:** use `back/src/lib/server-authorization.ts` e `auth-server.ts`. Esconder um botão não conta como proteção.
- **Segredos:** senhas dos papéis do banco e qualquer chave de API só existem no servidor. Prefixo `NEXT_PUBLIC_` só para valores públicos. Toda variável nova entra em `.env.example` com valor fictício.
- Nunca coloque segredo, token, senha, e-mail ou dado de cliente em código, log, teste, fixture, commit ou descrição de PR.
- Logs operacionais passam por `back/src/lib/operational-telemetry.ts`. `console.log` não entra em commit.
- IA externa (Gemini etc.) só pelos caminhos já protegidos por `external-ai-policy.ts` e pelas flags `CRM_ALLOW_EXTERNAL_*`.

## 4. Banco de dados (PostgreSQL)

- Mudança de schema = **migration nova** em `back/db/migrations/`, criada com `npm run db:generate` (drizzle-kit). Nunca edite uma migration já aplicada.
- Toda tabela nova tem RLS habilitado, com policy por organização e grants mínimos.
- O agente **nunca** aplica migration, roda SQL ou altera dados num banco hospedado (produção ou preview). Ele só testa no Postgres local ou no Postgres descartável do CI.
- Antes de criar ou alterar uma migration, leia `docs/OPERATIONS.md`: o histórico de produção não bate 1:1 com o repositório.

## 5. Front e design system

- Cores, tipografia, raios, sombras e gradientes vêm de `front/src/design-system/tokens.css`, via classes semânticas. **Proibido** usar classes literais de paleta Tailwind (`bg-blue-500`, `text-gray-700`...), cor hex solta ou gradiente local em componente.
- Ações de linha em listas usam o `RowActionsMenu` compartilhado. Não invente ação nem amplie permissão para preencher o menu.
- Use os componentes de `front/src/components/ui` antes de criar um novo.
- Textos da interface em português do Brasil; nomes de código (variáveis, funções, arquivos) em inglês.
- Acessibilidade: elementos interativos com rótulo acessível e navegação por teclado funcionando.
- `npm run lint:design-system` não pode piorar.

## 6. Qualidade de código

- TypeScript estrito: sem `any`, sem `@ts-ignore` e sem `eslint-disable` sem justificativa no próprio comentário.
- Funções pequenas e com um propósito só. Sem código morto, sem código comentado, sem `TODO` sem dono.
- Trate erros de verdade: nada de `catch {}` vazio e nada de sucesso falso na UI quando o servidor falhou.
- Não adicione dependência sem necessidade clara. Se adicionar, use a mesma versão em `back` e `front` quando os dois usarem.
- Não reformate nem refatore arquivos fora do escopo da tarefa.

## 7. Testes

- Todo bug corrigido ganha um teste que falhava antes da correção. Toda regra nova ganha teste.
- Teste **comportamento**: chame a função, renderize o componente, verifique o resultado.
- **Proibido** escrever teste que lê arquivo-fonte, YAML de workflow ou markdown para conferir se uma string está lá. O repositório tem muitos testes assim, herdados do código antigo: não crie novos e, ao mexer num deles, substitua por um teste de comportamento.
- Proibido mapear resposta fixa só para o teste passar.
- Dados de teste são sempre sintéticos e ficam em `test/fixtures/` ou dentro do próprio teste.

## 8. Documentação: o que NÃO entra no repo

- Nada de diário de sessão, `MEMORY.md`, `CURRENT_TASK.md`, plano de tarefa, relatório de auditoria, "evidências", JSON de resultado ou print de tela.
- Contexto da mudança vai na **descrição do PR**. Decisão de arquitetura relevante vai num comentário curto no código ou neste arquivo.
- Planejamento (PRD, UX, arquitetura, épicos, histórias, inventários) é feito com o BMAD e fica em `_bmad-output/`. Esses artefatos são a fonte dos requisitos: leia os relevantes antes de implementar uma história.
- Markdown permitido fora do `_bmad-output/`: `README.md` (raiz), `AGENTS.md`, `docs/OPERATIONS.md` (estado de produção, migrations e operação; atualize ao mudar algo disso) e `README.md` dentro de um módulo, quando realmente explicar como usar aquele módulo.
- Arquivos locais de agentes (`.claude/`, `.codex/`, `.cursor/`, `CLAUDE.md` etc.) estão no `.gitignore` e não são versionados.

## 9. Git e Pull Requests

- A branch de integração da release 1 é `lnss7/clean-architecture-sync`, no remoto `oficial` (leandrosilveiradepaula/crm-infodive). Crie a branch a partir dela atualizada (`feat/…`, `fix/…`, `refactor/…`, `chore/…`, `test/…`, `docs/…`) e abra o PR com base nela.
- Nunca commite direto na `main` nem na branch de integração.
- Commits pequenos no padrão Conventional Commits: `fix(sales): corrige arredondamento da parcela`.
- **Um PR = um assunto.** Não misture refatoração, feature e ajuste visual.
- Antes de abrir o PR, tudo isto precisa passar localmente:

  ```bash
  npm run lint && npm run typecheck && npm test && npm run build
  ```

- O agente **nunca**: faz deploy, dá force-push, reescreve histórico ou altera configuração do GitHub ou da Vercel.
- **Merge:** só o agente orquestrador e revisor (Opus, no Orca) faz merge, e só na branch de integração `lnss7/clean-architecture-sync`. Antes do merge, ele revisa o PR contra os critérios de aceite da história e roda lint, typecheck, test e build. Ele faz squash e apaga apenas a branch do PR mergeado. Agentes de desenvolvimento nunca fazem merge. Ninguém, agente ou não, faz merge na `main` sem decisão do dono.
- Descrição do PR: o que mudou, por quê, como foi testado e o que **não** foi testado.

## 10. CI (`.github/workflows`)

- Workflows são genéricos: **proibido** colocar nome de branch, número de PR ou SHA específico em `if:` para liberar ou pular um job.
- Não crie workflow para uma tarefa pontual. Ajuste os existentes.
- Actions de terceiros fixadas por SHA, com a versão em comentário.

## 11. Relato ao final de cada tarefa

Curto e verdadeiro:

1. Branch e arquivos alterados.
2. O que mudou, em poucas linhas.
3. Comandos de verificação que você **realmente rodou**, com o resultado.
4. O que ficou sem verificar, os riscos e as decisões que dependem de um humano.

Nunca diga que testou, validou ou revisou algo que não fez. Se faltar informação para decidir, pare e pergunte em vez de adivinhar.
