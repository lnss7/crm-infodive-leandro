# Sprint Change Proposal — 2026-12-14

Modo: batch. Escopo: **moderado** (épico novo, NFR novo, sem mudar regra de negócio já decidida).

## 1. Problema

Em 2026-12-14 o sistema rodou pela primeira vez localmente com dados fictícios criados pela própria interface, e três agentes revisaram as telas como Admin, Vendedor e Operações (relatórios fora do repositório, só no ambiente do orquestrador). A revisão achou erros que os testes automáticos não pegavam, porque eles testam o back e componentes isolados, não o fluxo na tela:

- não há como abrir o editor de Proposta pelo funil (o rodapé diz "Propostas e duplicação serão disponibilizados nas próximas atualizações");
- venda cancelada continua como "Ganho" no funil e como "Pedido Gerado" em Vendas, e o servidor aceita mudar a etapa do Pedido cancelado;
- salvar a identidade da Organização sempre falha com "Dados inválidos" (o formulário envia `allow_sale_cancellation`, que a entrada estrita recusa);
- datas de vencimento com um dia a menos e formato americano em Vendas → Financeiro;
- busca global mostra a etapa em inglês e não encontra Oportunidade ganha para Operações;
- ações e abas que o papel não pode usar aparecem e terminam em "sem permissão";
- números, rótulos e concordância fora do pt-BR.

O dono também pediu, na mesma conversa:
- **feedback de carregamento em todo o front:** hoje várias telas e botões não mostram que algo está carregando ou salvando;
- **consultas mais rápidas no back**, a começar pela busca global.

## 2. Decisões do dono (2026-12-14)

| Ponto | Decisão |
| --- | --- |
| Moeda da Proposta de Oportunidade em USD | A Proposta sai em **BRL**. A conversão do dólar é feita pelo fornecedor no dia do faturamento, então o CRM não sabe o câmbio final. A Proposta deve deixar claro que os valores em BRL são estimados pelo câmbio informado na Oportunidade. |
| CSV de Empresas | A exportação de Empresas não existe na release 1 (só o Painel exporta, FR do épico 10). O botão continua **visível e desabilitado**, com o motivo no rótulo/dica. |
| "Minhas Empresas" | Passa a ser **"Empresas"**, porque a lista mostra todas as Contas da Organização. |

## 3. Impacto

- **PRD:** novo **NFR-23 (Desempenho e feedback de carregamento)**. Nenhum FR muda.
- **Épicos:** novo **Epic 14: Correções da revisão de telas e desempenho**, com 8 histórias. Não reabre histórias concluídas: cada uma corrige um desvio do critério de aceite original (7.1, 13.9, 4.5, 10.x) ou atende ao NFR-23.
- **Epic 12 (design):** continua bloqueado pelo `bmad-ux`. A 14.7 entrega estados de carregamento funcionais com os componentes atuais; o visual final desses estados fica com o épico 12.
- **Arquitetura:** índices novos entram por migration Drizzle (AGENTS.md §4). Se a busca usar `pg_trgm`, a extensão entra na migration e no `bootstrap-roles.sql` e precisa estar disponível no Postgres do Railway (é extensão padrão).
- **Produção:** nada hospedado muda; tudo testado no Postgres local e no CI.

## 4. Caminho escolhido

**Ajuste direto:** histórias novas no plano atual, um PR por história, implementadas por agentes e revisadas pelo orquestrador. Esforço estimado: 14.1 a 14.6 pequenas a médias; 14.7 média (toca muitas telas); 14.8 média a grande (medir antes de otimizar). Risco baixo para 14.1–14.6; 14.8 mexe em consultas centrais e exige os testes com Postgres do CI.

Ordem sugerida: 14.1, 14.2 e 14.3 (travam uso) → 14.4, 14.5, 14.6 → 14.8 (medição) → 14.7. A 14.7 vem por último porque toca as mesmas telas das outras e gera conflito se rodar junto.

## 5. Mudanças propostas

### 5.1 PRD — novo NFR-23 (seção de NFRs, depois do NFR-17)

> **NFR-23: Desempenho e feedback de carregamento.** Com o volume esperado da release 1 multiplicado por 10 (dados sintéticos), as listas, o Painel e a busca global respondem em até 1 s no servidor (p95, Postgres local). Toda tela mostra um estado de carregamento enquanto busca dados, e todo botão que grava fica desabilitado e indica o progresso até o servidor responder. Erro do servidor aparece como erro (NFR-12), nunca como lista vazia.

### 5.2 Épicos — novo Epic 14 (texto completo em `epics.md`)

| História | Resumo |
| --- | --- |
| 14.1 Propostas acessíveis pelo funil | Menu da Oportunidade abre o editor (quem pode editar) ou a consulta (Operações nas ganhas); "Voltar" reabre a Oportunidade na aba Propostas; aviso de BRL estimado. |
| 14.2 Venda cancelada fora do funil e de Vendas | Funil e Vendas mostram "Cancelada" e tiram do total; o servidor recusa mudança de etapa de Pedido cancelado. |
| 14.3 Salvar identidade da Organização | O formulário envia só os campos de identidade. |
| 14.4 Busca global correta | Etapa em pt-BR; encontra tudo que o papel pode ver, inclusive ganhas. |
| 14.5 Tela só mostra o que o papel pode usar | Excluir só sem vínculos; Documentos/abas sem permissão escondidos; dica no CSV de Empresas. |
| 14.6 Datas, números e textos em pt-BR | Vencimento sem deslocamento de fuso; vírgula decimal; rótulos e concordância; valor não quebra no celular; "Empresas"; CSV do Painel legível. |
| 14.7 Feedback de carregamento em todo o front | Estados de carregamento, gravação e erro em todas as telas (NFR-23). |
| 14.8 Consultas rápidas no back | Medir com volume sintético, corrigir as consultas acima de 1 s (índices, N+1, paginação, busca). |

### 5.3 sprint-status.yaml

`epic-14: backlog` e as histórias 14.1 a 14.8 em `backlog`.

## 6. Handoff

- **Escopo:** moderado. O orquestrador escreve uma spec curta por história (`bmad-spec`) e despacha para agentes de desenvolvimento (Codex no Orca), um PR por história, com base em `lnss7/clean-architecture-sync`.
- **Critério de sucesso:** cada PR corrige o achado com teste que falhava antes (AGENTS.md §7); a revisão das telas, repetida no fim com os mesmos três papéis, não reencontra os achados; a 14.8 entrega a tabela de tempos antes/depois.
- **Fora deste épico:** visual novo (épico 12), exportação de Empresas, integração Microsoft real.
