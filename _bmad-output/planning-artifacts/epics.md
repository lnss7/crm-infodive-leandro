---
status: final
stepsCompleted: [1, 2, 3, 4]
inputDocuments:
  - _bmad-output/planning-artifacts/prds/prd-crm-infodive-leandro-2026-12-07/prd.md
  - _bmad-output/planning-artifacts/prds/prd-crm-infodive-leandro-2026-12-07/addendum.md
  - _bmad-output/planning-artifacts/architecture/architecture-crm-infodive-leandro-2026-12-07/ARCHITECTURE-SPINE.md
---

# CRM Infodive (release 1) - Epic Breakdown

## Overview

Este documento quebra em épicos e histórias os requisitos do PRD da release 1 e as decisões do spine de arquitetura (AD-1 a AD-19). O projeto é brownfield: cada história ajusta ou reescreve por partes o código existente, preservando a regra de negócio que já funciona (PRD §6, NFR-19). Nada é feito do zero.

## Requirements Inventory

### Functional Requirements

- FR-1: Login só com conta Microsoft do tenant Infodive; conta de fora ou sem Usuário ativo é recusada; vínculo pelo identificador imutável; os 6 Usuários vêm do seed; sem login por senha nem convite por senha.
- FR-2: Sessão segura: logout real, expiração (8 h de inatividade, máx. 7 dias), Usuário arquivado perde a sessão, nenhum token legível por JavaScript.
- FR-3: Matriz de permissões única (Admin, Vendedor, Operações) aplicada em leitura, escrita, funções do banco e menu; `manager` e `support` saem. Vendedor edita só as próprias Contas; Admin e Operações marcam Comissão paga.
- FR-4: Gestão da equipe: cadastrar Usuário, mudar papel, arquivar com herança de carteira; Oportunidades ganhas e Comissões pendentes não mudam de beneficiário.
- FR-5: Contas, Filiais e Contatos numa área única; normalização; exclusão bloqueada com vínculos; aviso de conflito em edição simultânea; Contatos só dentro da Conta.
- FR-6: Importação de até 1.000 Contas por Excel, com prévia, mapeamento manual e relatório de erros por linha.
- FR-7: Sugestão de Contatos a partir de remetentes do Outlook (aprovar, rejeitar, ignorar). Depende do FR-33.
- FR-8: Cadastro de Leads só com campos do contrato; lista atualiza sem recarregar; tabela criada por migration.
- FR-9: Conversão de Lead atômica (Conta + Contato + Oportunidade) e idempotente.
- FR-10: Funil em quadro e lista; etapas fixas; estagnação com prazo configurável (padrão 14 dias); critério único de período no fuso America/Sao_Paulo.
- FR-11: Itens da oportunidade: preço = custo ÷ (1 − margem), pacotes, opcionais, recorrência, BRL/USD, Distribuidor; sem fallback ×1,5; margem ≥ 100% recusada.
- FR-12: Importação de itens de cotação por Excel; item fora do catálogo entra avulso; leitura por IA sai.
- FR-13: Ganhar Oportunidade com Evidência (arquivo anexado) e Item válido; gera um Pedido por Distribuidor; ganha/perdida só pela operação de fechamento.
- FR-14: Perder Oportunidade exige motivo.
- FR-15: Fonte única do Valor da oportunidade: soma de tudo o que foi vendido; item mensal conta 12 meses; opcional só se comprado.
- FR-16: Editor de proposta por seções e versões; número único por Organização e versão única por Proposta; marca da Organização; versão assinada imutável.
- FR-17: Exportação da Proposta em PDF, DOCX e PPTX, tudo no servidor.
- FR-18: [RETIRADO em 2026-12-11] Link público e assinatura online saem; o aceite entra como arquivo anexado.
- FR-19: [RETIRADO em 2026-12-11] Portal do cliente sai junto com o Link público.
- FR-20: Ciclo do Pedido uma etapa por vez, sem pular, por Operações ou Admin; Pedido avulso só por Admin; exclusão só em rascunho.
- FR-21: Formulário Ingram (Excel) a partir do Pedido, até 8 itens.
- FR-22: Anexar NF (XML ou PDF) lê número e boletos e muda o Pedido para "NF emitida".
- FR-23: Parcelas com valor, vencimento e status (pendente, pago, parcial com valor recebido e saldo).
- FR-24: Alertas de Pedido parado calculados no back, com prazos configuráveis pelo Admin; Parcela parcial vencida também alerta.
- FR-25: Checklist de entrega no Pedido com responsável, itens configuráveis por tipo de venda; termo de aceite em PDF gerado no servidor.
- FR-26: Metas por Vendedor e período, com atingimento contado no fechamento; Vendedor vê só as próprias.
- FR-27: Regras de comissão por Vendedor; vale a regra do dia da venda; dedução padrão 21%; sem regra, 10%; cliente novo só na primeira compra; meio centavo para cima.
- FR-28: Extrato de comissões (Vendedor o próprio, Admin e Operações todos); substitui a aba duplicada.
- FR-29: Fonte única da Comissão por Pedido com regras do dono; elegível com a primeira NF paga; Operações ou Admin marcam paga após o repasse do Distribuidor; valor congelado.
- FR-30: Painel único calculado no servidor, no escopo de cada papel.
- FR-31: Exportação CSV protegida contra fórmulas, no escopo do FR-3.
- FR-32: Atividades: Vendedor vê e apaga só as próprias; lembretes por regra sem rótulo de IA; aceitar lembrete cria Atividade.
- FR-33: Caixa do Outlook no CRM; conexão única; desconectar apaga o acesso; origem conferida; conteúdo não gravado.
- FR-34: Catálogo e Tabela de custo numa área; importação idempotente de até 500 linhas; histórico imutável; ações legadas saem.
- FR-35: Configurações enxutas: dados e marca da Organização numa tela; botões e abas sem ação saem; último acesso real.
- FR-36: IA desligada: nenhuma chamada externa, rotas inacessíveis, nada rotulado como IA.
- FR-37: Atividade automática ao criar ou mudar etapa da Oportunidade, sem duplicar; gatilhos inexistentes saem.
- FR-38: Auditoria na mesma transação, imutável, consultada só por Admin.
- FR-39: Campanhas com período e objetivo; somam na Comissão (percentual extra num Produto ou bônus por objetivo); Vendedor vê só a própria contribuição.
- FR-40: Planejamento financeiro: Cenários e distribuição de Metas por pesos, calculados no back.
- FR-41: Comissão prevista na Oportunidade e no funil, com o cálculo do FR-29 e as regras do dono.
- FR-42: Conta com Vendedor responsável; só ele e o Admin editam e transferem; a transferência leva as Oportunidades abertas.
- FR-43: Cancelar venda ganha, quando a opção do Admin permitir.
- FR-44: Clonar Oportunidade fechada.
- FR-45: Alertas criados pelo Vendedor e alertas de monitoramento criados pelo Admin.

### NonFunctional Requirements

- NFR-1: RLS por Organização em toda tabela; app sem chave que ignora RLS; teste de isolamento entre Organizações.
- NFR-2: Autorização em toda escrita, com teste de recusa por domínio.
- NFR-3: Limite de requisições sem serviço pago (login 10/15 min por IP; link 60/h; assinatura 5/h por token).
- NFR-4: Entrada só com campos do contrato; Origin conferido em toda escrita; IP só de proxy confiável.
- NFR-5: Chave vazada tratada por pessoa, antes de tudo (fora do ciclo da release).
- NFR-6: Auditoria de dependências no CI; decisão sobre `xlsx` 0.18.5.
- NFR-7: Banco remodelado e recriável só pelas migrations.
- NFR-8: CI cria o banco e confere pelo catálogo (nenhuma tabela sem RLS, sem versão duplicada, sem perfil sem Organização); diff de schema de produção zero.
- NFR-9: Correções de dados futuras por script (planejar, aplicar, verificar, desfazer).
- NFR-10: Uma fonte por regra, no back.
- NFR-11: Testes de comportamento; testes de grep substituídos.
- NFR-12: Erros honestos; estado vazio com mensagem própria.
- NFR-13: Design aplicado tela a tela (DESIGN.md e EXPERIENCE.md; `tokens.css` reescrito; dono aprova cada tela).
- NFR-14: Acessibilidade nos fluxos UJ-1 a UJ-3.
- NFR-15: Web para computador; Link público também no celular.
- NFR-16: Backup agendado (pg_dump + arquivos) no Backblaze B2, com restauração testada.
- NFR-17: Só Vercel, Railway e Backblaze; Supabase sai.
- NFR-18: Fronteira back/front fiscalizada no CI.
- NFR-19: Testes de caracterização antes de mexer no núcleo; lista de diferenças para o dono.
- NFR-20: Funções `SECURITY DEFINER` inventariadas e conferidas no CI.
- NFR-21: Escrita só pelo back; teste de escrita direta falhando.
- NFR-22: Banco novo limpo, sem migração de dados; seed com a Organização e os 6 perfis.

### Additional Requirements

Do spine de arquitetura (AD-1 a AD-19). Não há starter template: o projeto é brownfield.

- Camadas controller → service → domain / repository, com `no-restricted-imports` no CI (AD-1).
- Dinheiro em centavos e pontos-base; uma função de arredondamento; `numeric(14,2)` + moeda no banco (AD-3).
- Grandezas monetárias com dono no domain; repository sem `SUM` de dinheiro; `FOR UPDATE` + `revision` → `CRM_CONFLICT` (AD-2).
- Helper `withActor` com `set_config(..., true)`; políticas com `NULLIF(current_setting(...))`; cliente Drizzle bruto não exportado (AD-4).
- Papéis `crm_migrator`, `crm_app`, `crm_public`, `crm_ops`, `crm_backup` via `back/db/bootstrap-roles.sql` (AD-5).
- Identidade: `profiles.id` estável; Better Auth Microsoft com tenant GUID, conferência de `tid`, claim `email` no primeiro vínculo, depois só `oid`; papel só em `profiles.role` (AD-6).
- Matriz de permissões única no domain + teste de paridade com o banco (AD-7).
- Contrato da API: zod estrito, envelope `{ok,data}|{ok:false,error}`, códigos `CRM_*` com tabela de status, Origin (AD-8).
- Drizzle 0.45.x em `back/src/db/schema/`, migrations SQL em `back/db/migrations/`, nunca `push`; migrations do Supabase arquivadas; tabelas do Better Auth no schema `auth` (AD-9).
- Banco novo limpo; seed idempotente em `back/db/seed/` com a Organização e os 6 perfis, rodado pelo humano como `crm_ops` (AD-10).
- Railway Bucket privado via SDK S3; URL pré-assinada de 5 min; chave começando por `organization_id`; exclusão lógica; documentos gerados no servidor (AD-11).
- Link público via `crm_public`, token ≥ 128 bits com hash e expiração, contrato público próprio (AD-12).
- Limite de requisições numa tabela de contadores no Postgres (AD-13).
- E-mail: consentimento separado (`offline_access`, `Mail.Read`, `Mail.Send`), token criptografado, desconectar apaga o token (AD-14).
- IA desligada (AD-15).
- `resolve_actor` SECURITY DEFINER como único acesso a `profiles` fora de contexto (AD-16).
- Transação por caso de uso aberta no service; auditoria na mesma `tx` com schema fixo; gatilho que recusa escrita sem ator (AD-17).
- Máquinas de estado no domain; `UPDATE ... WHERE status = :from` (AD-18).
- `Idempotency-Key` em fechamento, conversão, assinatura, pagamento de Comissão e envio de e-mail (AD-19).
- Ambientes: local (Postgres e MinIO em container), CI (Postgres descartável), homologação e produção no Railway; Vercel iad1 com Fluid compute e `attachDatabasePool`.
- Backup: cron no Railway com `pg_dump` (como `crm_backup`) e cópia do bucket para o B2.
- Atualizar `AGENTS.md` e `docs/OPERATIONS.md`, que ainda descrevem o Supabase.
- Checklist de más práticas MP-1 a MP-23 (PRD §5.5): cada item vira ao menos uma história com teste.

### UX Design Requirements

Ainda não existe contrato de UX (`DESIGN.md` e `EXPERIENCE.md`). O NFR-13 depende dele: o épico de design fica bloqueado até o `bmad-ux` rodar. Até lá, as telas ajustadas seguem o `tokens.css` atual e o `RowActionsMenu`.

### FR Coverage Map

| FR | Épico | Resumo |
| --- | --- | --- |
| FR-1 | 4 | Login Microsoft |
| FR-2 | 4 | Sessão segura |
| FR-3 | 4 (base) + todos os épicos de domínio (aplicação) | Matriz de permissões |
| FR-4 | 4 | Gestão da equipe |
| FR-5 | 5 | Contas, Filiais e Contatos |
| FR-6 | 5 | Importação de Contas |
| FR-7 | 10 | Sugestão de Contatos pelo e-mail |
| FR-8 | 5 | Leads |
| FR-9 | 6 | Conversão de Lead |
| FR-10 | 6 | Funil |
| FR-11 | 6 | Itens e preço por margem |
| FR-12 | 6 | Importação de cotação |
| FR-13 | 6 | Ganhar Oportunidade |
| FR-14 | 6 | Perder Oportunidade |
| FR-15 | 6 (caracterização no 1) | Valor único |
| FR-16 | 7 | Editor de proposta |
| FR-17 | 7 | Exportação da proposta |
| FR-18 | 7 | Link público e assinatura |
| FR-19 | 7 | Portal fundido |
| FR-20 | 8 | Ciclo do Pedido |
| FR-21 | 8 | Formulário Ingram |
| FR-22 | 8 | Nota fiscal |
| FR-23 | 8 | Parcelas |
| FR-24 | 8 | Alertas de Pedido |
| FR-25 | 8 | Checklist de entrega |
| FR-26 | 9 | Metas |
| FR-27 | 9 | Regras de comissão |
| FR-28 | 9 | Extrato |
| FR-29 | 9 | Fonte única da Comissão |
| FR-30 | 10 | Painel |
| FR-31 | 10 | CSV |
| FR-32 | 10 | Atividades e lembretes |
| FR-33 | 10 | E-mail do Outlook |
| FR-34 | 5 | Catálogo e Tabela de custo |
| FR-35 | 4 | Configurações |
| FR-36 | 2 | IA desligada |
| FR-37 | 6 | Atividade automática |
| FR-38 | 3 (gravação) + 4 (consulta) | Auditoria |
| FR-39 | 9 | Campanhas |
| FR-40 | 9 | Planejamento |
| FR-41 | 9 | Comissão prevista |
| FR-42 | 13 | Vendedor responsável pela Conta |
| FR-43 | 13 | Cancelar venda |
| FR-44 | 13 | Clonar Oportunidade |
| FR-45 | 13 | Alertas criados por pessoas |

Mudanças de 2026-12-11 em FRs já entregues (FR-10, 13, 18, 19, 20, 24, 25, 26, 27, 29, 39) estão no épico 13.

NFRs: NFR-1, 2, 4, 7, 8, 10, 12, 20 → épico 3 e aplicados em cada domínio; NFR-3 → 3 (helper), 4 e 7 (limites); NFR-5 → pessoa, fora dos épicos; NFR-6, NFR-19 → 1; NFR-9, NFR-16, NFR-17, NFR-22 → 11; NFR-11 → 1 e toda história; NFR-13, 14, 15 → 12; NFR-18, NFR-21 → 3 (regra) e 11 (fechamento).

Más práticas: MP-1 → NFR-5 (pessoa); MP-2, MP-3 → 3.1; MP-4 → 3.2; MP-5 → 4.3; MP-6 → 5.4; MP-7 → 3.5; MP-8 → 3.3; MP-9 → 3.6; MP-10 → 11.1; MP-11 → 3.2, 11.2; MP-12 → 7.1; MP-13 → 6.3, 6.8; MP-14 → 9.2, 9.3; MP-15 → 8.5, 9.7, 10.1; MP-16 → 3.6, 11.1; MP-17 → 3.3; MP-18 → 1.4; MP-19 → 2.1 a 2.4; MP-20 → 4.2; MP-21 → 4.1; MP-22 → 11.3; MP-23 → 11.4.

## Epic List

### Epic 1: Rede de segurança
O núcleo de dinheiro tem o comportamento atual congelado em testes, e as dependências têm auditoria no CI. Nada do que vem depois pode mudar um número sem que um teste acuse.
**FRs covered:** (caracterização de FR-11, FR-13, FR-15, FR-23, FR-24, FR-27, FR-29, FR-40); NFR-6, NFR-11, NFR-19

### Epic 2: Enxugar
O menu e o código ficam só com o que a release 1 usa. Os módulos da release 2 e a IA saem, e o que sobra para portar diminui.
**FRs covered:** FR-36; §4.16

### Epic 3: Fundação: banco novo e camadas
O back passa a ter Postgres próprio com RLS de verdade, camadas fiscalizadas, contrato de API único, auditoria transacional, idempotência e limite de requisições. Cada domínio dos épicos seguintes se apoia nisso.
**FRs covered:** FR-38 (gravação); NFR-1, NFR-2, NFR-3 (helper), NFR-4, NFR-7, NFR-8, NFR-10, NFR-12, NFR-18 (regra), NFR-20, NFR-21 (regra)

### Epic 4: Acesso, equipe e administração
Os 6 Usuários entram com a Microsoft, cada papel vê e faz só o que a matriz permite, e o Admin gerencia equipe, Configurações e auditoria.
**FRs covered:** FR-1, FR-2, FR-3, FR-4, FR-35, FR-38 (consulta)

### Epic 5: Cadastros
Contas com Filiais, Contatos e documentos, importação de Contas, Leads e Catálogo com Tabela de custo funcionam sobre a base nova.
**FRs covered:** FR-5, FR-6, FR-8, FR-34

### Epic 6: Funil e fechamento
O Vendedor converte Lead, trabalha o funil, monta Itens com preço calculado no servidor, ganha ou perde a Oportunidade, e o valor tem uma fonte só.
**FRs covered:** FR-9, FR-10, FR-11, FR-12, FR-13, FR-14, FR-15, FR-37

### Epic 7: Propostas e Link público
O Vendedor monta e exporta a Proposta, e o cliente a lê e assina por um link seguro, que também faz o papel do antigo portal.
**FRs covered:** FR-16, FR-17, FR-18, FR-19

### Epic 8: Pedidos, NF e Parcelas
Operações conduz o Pedido do fechamento ao pagamento, com NF, Parcelas, formulário Ingram, alertas e Checklist de entrega.
**FRs covered:** FR-20, FR-21, FR-22, FR-23, FR-24, FR-25

### Epic 9: Comissões, Metas, Campanhas e Planejamento
A Comissão tem uma fonte única por Pedido e um só registro de paga, marcado por Operações. O Admin gerencia Metas, Campanhas e Planejamento com cálculo no servidor.
**FRs covered:** FR-26, FR-27, FR-28, FR-29, FR-39, FR-40, FR-41

### Epic 10: Painel, Atividades e E-mail
Cada papel vê o Painel do seu escopo, exporta CSV, cuida das Atividades e usa o Outlook dentro do CRM com consentimento separado.
**FRs covered:** FR-7, FR-30, FR-31, FR-32, FR-33

### Epic 11: Entrada em produção
O banco novo nasce limpo com a equipe cadastrada, o backup roda para o B2 e o CRM entra no ar em Vercel e Railway, deixando o Supabase.
**FRs covered:** NFR-9, NFR-16, NFR-17, NFR-18 (fechamento), NFR-21, NFR-22

### Epic 12: Design novo, tela a tela
As telas mantidas seguem o design aprovado pelo dono. **Bloqueado até o `bmad-ux` gerar `DESIGN.md` e `EXPERIENCE.md`.**
**FRs covered:** NFR-13, NFR-14, NFR-15

### Epic 13: Ajustes das regras de negócio
O sistema passa a seguir as respostas do dono de 2026-12-11. Roda antes da entrada em produção.
**FRs covered:** FR-42, FR-43, FR-44, FR-45 e ajustes em FR-9, 10, 11, 18, 19, 20, 24, 25, 26, 27, 29, 39

## Regras para todas as histórias

- **Base existente:** cada história parte do código citado em "Base". Ela ajusta ou reescreve por partes e preserva o comportamento que a caracterização (épico 1) congelou, salvo quando a história diz o contrário.
- **Camadas:** controller → service → domain / repository (AD-1). Toda escrita passa por `withActor` numa transação por caso de uso, com auditoria (AD-4, AD-17).
- **Tabelas:** cada história cria, com Drizzle, só as tabelas de que precisa, com RLS, `organization_id` e grants para `crm_app` (AD-9).
- **Contrato:** toda operação nova ou portada tem schema `zod` estrito e responde no envelope `CRM_*` (AD-8).
- **Permissão:** toda operação consulta a matriz do FR-3 e tem teste de um papel recusado (NFR-2).
- **Pronto quando:** `npm run lint && npm run typecheck && npm test && npm run build` passam, e os testes de integração rodam contra o Postgres local ou o do CI. Nenhuma história toca banco hospedado.

## Epic 1: Rede de segurança

O comportamento atual do núcleo fica congelado em testes antes de qualquer mudança.

### Story 1.1: Caracterizar valor da oportunidade e preço por margem

As a dono do CRM,
I want testes que congelem como o sistema calcula hoje o valor da oportunidade e o preço por margem,
So that nenhuma mudança posterior altere um número sem ser percebida.

**Base:** `back/src/contracts/dealCalculations.ts`, `front/src/utils/productFinancialCalculations.ts`, `front/src/components/pipeline/product-row/currencyPricingEdit.ts`, `importDealProductsHelpers.ts`.

**Acceptance Criteria:**

**Given** casos sintéticos com itens raiz, filhos, opcionais, recorrência mensal, BRL e USD com câmbio
**When** os testes chamam `calculateDealValue` e `calculateSalesPriceFromCost`
**Then** a saída de cada caso fica registrada como valor esperado, incluindo o fallback ×1,5 e a regra do "maior cenário opcional"
**And** os casos ficam em `test/fixtures/characterization/` e não usam dado real

### Story 1.2: Caracterizar fechamento, Pedido e Parcelas

As a dono do CRM,
I want testes que congelem o total do Pedido gerado no fechamento e as Parcelas da NF,
So that a migração das funções SQL para o service preserve o resultado.

**Base:** `crm_close_deal_atomic`, `crm_create_order_atomic` e `crm_link_invoice_atomic` em `back/supabase/migrations/20261129171349_crm_commercial_transactions.sql`; `test/fixtures/sql/`.

**Acceptance Criteria:**

**Given** o schema atual carregado do fixture num Postgres descartável (local ou CI)
**When** os testes fecham Oportunidades sintéticas com itens opcionais, mensais e de Distribuidores diferentes
**Then** o número de Pedidos, o total de cada Pedido (soma de quantidade × preço) e as Parcelas ficam registrados como esperados
**And** a diferença entre o valor do funil e o total do Pedido fica documentada num caso de teste nomeado (insumo para a P2)

### Story 1.3: Caracterizar Comissão, Planejamento e alertas

As a dono do CRM,
I want testes que congelem o cálculo da Comissão, a distribuição de Metas do Planejamento e os alertas de Pedido,
So that a mudança dessas regras para o domain seja verificável.

**Base:** `back/src/contracts/commissionCalculator.ts`, `GoalsCommissionsService.ts` (snapshot e commit), `crm_apply_goals_atomic`, cálculo do Planejamento no front, alertas em `front` (`sales/alerts`).

**Acceptance Criteria:**

**Given** regras sintéticas por categoria e classificação de Conta, dedução de 21% e ausência de regra (reserva de 2%)
**When** os testes calculam a Comissão de Oportunidades sintéticas
**Then** valor, alíquota aplicada e margem líquida ficam registrados como esperados
**And** a distribuição de Metas por pesos e cada alerta do FR-24 (3/7, 5 e 10 dias, Parcela vencida) também têm casos congelados

### Story 1.4: Trocar testes de grep por testes de comportamento

As a dono do CRM,
I want que os testes que procuram texto em código ou YAML saiam,
So that a suíte só acuse comportamento quebrado (MP-18).

**Acceptance Criteria:**

**Given** a lista de testes que leem arquivo-fonte, markdown ou YAML para conferir strings
**When** a história termina
**Then** cada um foi apagado ou substituído por teste de comportamento quando cobria regra mantida na release 1
**And** a descrição do PR lista o que foi apagado sem substituto e por quê

### Story 1.5: Auditoria de dependências e limpeza de bibliotecas duplicadas

As a dono do CRM,
I want auditoria de dependências no CI e uma biblioteca por finalidade,
So that vulnerabilidades altas não passem sem decisão (NFR-6).

**Acceptance Criteria:**

**Given** o workflow de CI existente
**When** roda `npm audit` com nível alto
**Then** o job falha se houver vulnerabilidade alta sem decisão registrada
**And** o `xlsx` 0.18.5 sai, com os usos trocados por `exceljs`, cobertos pelos testes de importação existentes ou novos

## Epic 2: Enxugar

Saem do produto os módulos da release 2, a IA e as telas de fachada, antes de portar qualquer domínio.

### Story 2.1: Desligar a IA

As a Usuário,
I want que nenhuma tela chame IA nem rotule regra fixa como IA,
So that a release 1 não dependa de serviço externo de IA (FR-36, AD-15).

**Base:** `front/src/app/api/gemini/*`, `assistant`, `back/src/lib/external-ai-policy.ts`, `ActivityAiService.ts`, `@google/genai`, `@google/generative-ai`.

**Acceptance Criteria:**

**Given** as rotas de IA e os botões de IA
**When** a história termina
**Then** as rotas de IA não existem mais ou respondem 404, e nenhum botão de IA aparece
**And** a importação de Contas e a de itens de cotação continuam funcionando pelo caminho manual
**And** as SDKs do Google saem dos `package.json`, e o teste confirma que nenhuma rota alcançável faz chamada externa de IA

### Story 2.2: Retirar Service Desk, omnichannel e gamificação

As a Usuário,
I want que esses módulos saiam do menu, das rotas e do código,
So that o sistema mostre só o que a release 1 usa (§4.16).

**Base:** `back/src/api/service-desk.ts`, `gamification.ts`, `ServiceDeskService.ts`, `service-desk/`, `GamificationService.ts`, componentes e páginas correspondentes.

**Acceptance Criteria:**

**Given** o inventário de 2026-12-08 (`inventario-origem.md`), que mostra o banco atual só com dados de teste
**When** os módulos são retirados
**Then** menu, páginas, rotas, handlers, services e testes deles saem, e as tabelas deles não entram no schema novo
**And** o `backlog-release-2.md` registra o que saiu

### Story 2.3: Retirar integrações, contratos legais, conciliação, automação por tempo e pós-venda

As a Usuário,
I want que esses módulos saiam do produto,
So that o escopo fique igual ao §4.16.

**Base:** `integrations.ts`, `IntegrationService.ts`, `contracts.ts`, `ContractService.ts`, `ServiceContractService.ts`, `crm_plan_scheduled_automations`, conciliação em `sales/reconcile`.

**Acceptance Criteria:**

**Given** os módulos listados
**When** são retirados
**Then** não há menu, rota nem handler deles, e as automações por tempo não são mais oferecidas
**And** a automação de Atividade ao criar ou mudar etapa (FR-37) continua funcionando

### Story 2.4: Remover telas de fachada e código morto

As a Usuário,
I want que todo item do menu leve a algo que funciona,
So that não existam botões sem ação (SM-4, MP-19).

**Acceptance Criteria:**

**Given** `design-preview`, `/debug`, redirects antigos, `RiskRadar`, `DealDoctorFinal`, as 5 ações legadas de Produto, o botão "Alterar logo" sem ação, a aba Segurança vazia e os gatilhos de automação inexistentes
**When** a história termina
**Then** cada item sem uso comprovado sai do código
**And** `/api/health` continua respondendo, e a descrição do PR lista o que saiu

## Epic 3: Fundação: banco novo e camadas

O back passa a ter a infraestrutura de dados e de contrato que todos os domínios usam.

### Story 3.1: Postgres local, Drizzle e migrations do zero

As a dono do CRM,
I want um Postgres e um MinIO locais, com o schema versionado pelo Drizzle,
So that o banco seja recriável e igual em todo ambiente (NFR-7, MP-2, MP-3, AD-9).

**Acceptance Criteria:**

**Given** um clone limpo do repositório
**When** o dev sobe o `docker compose` e roda `npm run db:migrate`
**Then** os papéis de `back/db/bootstrap-roles.sql` (`crm_migrator`, `crm_app`, `crm_public`, `crm_ops`, `crm_backup`) e a tabela `organizations` existem
**And** as migrations do Supabase vão para uma pasta de arquivo fora do caminho aplicável, e `drizzle-kit push` não tem script
**And** as variáveis de ambiente usam os nomes fixos da tabela do spine (Structural Seed), são validadas por schema na inicialização, e `.env.example` lista todas com valor fictício
**And** o `bootstrap-roles.sql` recebe as senhas como variáveis do `psql`, sem senha em arquivo

### Story 3.2: Perfis, ator da requisição e RLS de verdade

As a Usuário,
I want que meus dados só sejam lidos e gravados dentro da minha Organização, garantido pelo banco,
So that o isolamento não dependa de filtro manual (NFR-1, MP-4, MP-11, AD-4, AD-16).

**Base:** `back/src/lib/auth-server.ts` (`requireSessionContext`), `back/src/lib/supabase/context.ts`.

**Acceptance Criteria:**

**Given** a tabela `profiles` com `organization_id NOT NULL`, `role` em (`admin`, `vendedor`, `operacoes`), `status`, `auth_user_id` e `ms_oid` únicos
**When** um repository roda dentro de `withActor`
**Then** o helper usa `set_config(..., true)`, as políticas leem `NULLIF(current_setting(...), '')`, e fora do helper nenhuma linha é visível
**And** `resolve_actor` é a única função `SECURITY DEFINER` que lê `profiles` sem contexto, e o cliente Drizzle bruto não é exportado
**And** um teste prova que um Usuário da Organização A não lê nem grava dados da B, e que o contexto não vaza entre duas transações na mesma conexão do pool

### Story 3.3: Contrato único da API

As a Usuário,
I want erros com motivo real e entradas sempre validadas,
So that a tela nunca mostre sucesso falso (NFR-4, NFR-12, MP-8, MP-17, AD-8).

**Base:** `back/src/api/rpc-handler.ts`, `front/src/api-clients/rpc-client.ts`.

**Acceptance Criteria:**

**Given** uma operação registrada com schema `zod` estrito em `contracts/`
**When** o cliente envia campo extra ou tipo errado
**Then** a resposta é `{ ok: false, error: { code: 'CRM_VALIDATION', message } }` com 400, e a função não é chamada
**And** os códigos `CRM_*` vêm de uma tabela única com o status HTTP, sem regex sobre a mensagem
**And** escrita sem `Origin` do app responde `CRM_FORBIDDEN_ORIGIN`, e erro inesperado vira `CRM_INTERNAL` registrado na telemetria
**And** o `rpc-client` devolve o `code` ao componente, e as operações já existentes passam a declarar schema conforme cada domínio for portado

### Story 3.4: Auditoria na mesma transação

As a Admin,
I want que toda ação sensível fique registrada junto com a própria ação,
So that não exista ação sem registro nem registro de ação que falhou (FR-38, AD-17).

**Base:** `back/src/lib/admin-audit.ts`, `AuditService.ts`.

**Acceptance Criteria:**

**Given** a tabela `audit_events` com o schema de evento de `contracts/`
**When** um service grava dentro de `withActor`
**Then** o evento é gravado na mesma transação, e se a ação falhar o evento não existe
**And** `crm_app` não tem UPDATE nem DELETE em `audit_events`, e um teste comprova
**And** um gatilho genérico recusa escrita em tabela de negócio sem contexto de ator

### Story 3.5: Idempotência e limite de requisições

As a Usuário,
I want que clique duplo não duplique nada e que abuso seja barrado,
So that operações críticas sejam seguras (AD-19, AD-13, NFR-3, MP-7).

**Acceptance Criteria:**

**Given** as tabelas `idempotency_keys` (por Organização, 24 horas) e `rate_limit_counters`
**When** a mesma `Idempotency-Key` chega duas vezes numa operação marcada
**Then** a segunda chamada devolve a mesma resposta sem executar de novo
**And** o helper de limite responde `CRM_RATE_LIMITED` (429) acima do limite configurado, com os limites numa tabela única no código
**And** o IP só é lido de cabeçalho de proxy confiável (Vercel)

### Story 3.6: Fronteira e conferências do banco no CI

As a dono do CRM,
I want que o CI barre violação de camada e banco fora do padrão,
So that a arquitetura não se degrade (NFR-8, NFR-18, NFR-20, MP-9, MP-16).

**Acceptance Criteria:**

**Given** um job de CI com Postgres descartável
**When** ele cria o banco do zero pelas migrations
**Then** falha se houver tabela sem RLS, versão de migration duplicada, `profiles.organization_id` anulável ou função `SECURITY DEFINER` fora do inventário
**And** o ESLint barra `domain/` importando repository, driver, Next ou React
**And** os imports do front fora de `@crm/back/contracts` têm uma contagem-base que o CI não deixa crescer (a regra vira erro total na história 11.1)

### Story 3.7: Arquivos no bucket

As a Usuário,
I want enviar e baixar arquivos só quando tenho permissão,
So that nenhum arquivo fique acessível sem autorização (AD-11).

**Base:** `AssetService.ts`, `DocumentService.ts`, `crm_reserve_storage_upload`.

**Acceptance Criteria:**

**Given** um repository S3 configurado para MinIO local ou Railway Bucket
**When** um service autoriza um upload ou download
**Then** recebe uma URL pré-assinada de 5 minutos, com chave começando pela `organization_id`
**And** um teste comprova que a URL não é emitida sem permissão e que excluir é exclusão lógica no banco

## Epic 4: Acesso, equipe e administração

Os 6 Usuários entram com a Microsoft, e o Admin gerencia equipe, Configurações e auditoria.

### Story 4.1: Login com Microsoft

As a Usuário,
I want entrar com minha conta Microsoft da Infodive,
So that eu não precise de senha do CRM (FR-1, MP-21, AD-6).

**Base:** `back/src/api/auth.ts`, `front/src/app/auth/callback/route.ts`, `front/src/middleware.ts`, iron-session.

**Acceptance Criteria:**

**Given** o Better Auth com o provedor Microsoft, `tenantId` igual ao GUID da Infodive e tabelas no schema `auth`
**When** uma conta do tenant com perfil ativo e sem `ms_oid` entra pela primeira vez
**Then** `resolve_actor` vincula o perfil pelo e-mail (sem diferenciar maiúsculas) e grava `ms_oid` e `auth_user_id`, e os acessos seguintes usam só o `oid`
**And** conta com `tid` diferente é recusada, e conta do tenant sem perfil ativo vê "procure um Admin"
**And** o login tem limite de 10 tentativas por 15 minutos por IP, e o login por senha e o convite por senha deixam de existir no código novo

### Story 4.2: Sessão segura e logout real

As a Usuário,
I want que minha sessão expire e que sair encerre tudo,
So that ninguém use meu acesso depois (FR-2, MP-20).

**Acceptance Criteria:**

**Given** uma sessão ativa
**When** passam 8 horas sem uso ou 7 dias no total
**Then** a próxima requisição pede login de novo
**And** sair apaga a sessão no CRM e redireciona para o logout da Microsoft
**And** Usuário arquivado perde a sessão na requisição seguinte
**And** nenhum token fica em cookie legível por JavaScript, e o cabeçalho `X-Supabase-Token` deixa de existir

### Story 4.3: Matriz de permissões única e menu por papel

As a Usuário,
I want ver e fazer só o que meu papel permite,
So that a permissão seja a mesma no menu, na API e no banco (FR-3, MP-5, AD-7).

**Base:** `back/src/contracts/permission-matrix.ts`, `back/src/lib/server-authorization.ts`, `PermissionGate.tsx`, `usePermissions.ts`, `require_commercial_actor`.

**Acceptance Criteria:**

**Given** a matriz do FR-3 declarada uma vez em `back/src/domain/` com os papéis `admin`, `vendedor` e `operacoes`
**When** o front pede a sessão
**Then** recebe a lista de permissões, e o menu mostra só o que o papel pode usar
**And** o service consulta a matriz antes de cada leitura e escrita, incluindo o escopo "só os próprios" do Vendedor
**And** um teste de paridade compara a matriz com os papéis usados pelas políticas do banco, e `manager` e `support` não existem no código novo

### Story 4.4: Gestão da equipe

As a Admin,
I want cadastrar, mudar o papel e arquivar Usuários,
So that a equipe do CRM reflita a equipe real (FR-4).

**Base:** `UserService.ts`, `crm_archive_user_atomic`.

**Acceptance Criteria:**

**Given** o Admin cadastra nome, e-mail e papel de uma pessoa do tenant
**When** essa pessoa entra pela Microsoft
**Then** o perfil é vinculado conforme a história 4.1
**And** arquivar exige escolher um herdeiro e chama um ponto único de transferência de carteira, ao qual cada domínio registra suas tabelas quando nasce (5.4, 6.1); o perfil arquivado perde o acesso
**And** mudança de papel e arquivamento geram evento de auditoria

### Story 4.5: Configurações enxutas

As a Admin,
I want editar nome, logo e identidade da Organização numa tela só,
So that a Proposta use a marca certa (FR-35).

**Base:** `SettingsService.ts`, `ThemeService.ts`, `back/src/api/settings.ts`.

**Acceptance Criteria:**

**Given** a tela de Configurações
**When** o Admin salva os dados e o logo, que vai para o bucket
**Then** a gravação acontece uma vez, e os dados ficam disponíveis num contrato de Organização em `contracts/`, que a Proposta usará
**And** a lista da equipe mostra o último login real

### Story 4.6: Consulta da auditoria

As a Admin,
I want consultar quem fez o quê e quando,
So that eu investigue mudanças sensíveis (FR-38).

**Acceptance Criteria:**

**Given** eventos de auditoria gravados
**When** o Admin filtra por período, pessoa ou tipo de ação
**Then** vê a lista paginada
**And** Vendedor e Operações recebem `CRM_FORBIDDEN`

## Epic 5: Cadastros

Contas, Contatos, Leads e Catálogo passam a rodar sobre a base nova.

### Story 5.1: Contas e Filiais na base nova

As a Vendedor,
I want cadastrar e editar Contas e Filiais com dados validados,
So that o cadastro seja confiável (FR-5).

**Base:** `AccountService.ts`, `customers.ts`, `crm_save_account_atomic`, `crm_save_account_revisioned`.

**Acceptance Criteria:**

**Given** as tabelas de Contas, Filiais e documentos da Conta criadas no Drizzle
**When** alguém salva uma Conta
**Then** CNPJ, CEP e telefone são normalizados e validados, e a edição simultânea responde `CRM_CONFLICT` pela `revision`
**And** Conta com Contato vinculado não pode ser excluída, só Admin exclui, e as tabelas futuras que referenciam Conta usam chave estrangeira sem cascata
**And** Operações só edita os campos de faturamento, e os documentos da Conta usam o bucket

### Story 5.2: Contatos dentro da Conta

As a Vendedor,
I want criar e editar Contatos só dentro da Conta,
So that exista um único lugar para isso (FR-5).

**Base:** `ContactService.ts`, `contacts.ts`, `crm_mutate_contact_atomic` e as 4 telas que editam Contatos.

**Acceptance Criteria:**

**Given** a tabela de Contatos na base nova
**When** o Usuário abre uma Conta
**Then** cria, edita e remove Contatos ali
**And** as outras telas de edição de Contatos saem

### Story 5.3: Importação de Contas por planilha

As a Admin,
I want importar até 1.000 Contas de um Excel com prévia,
So that eu cadastre em lote sem erro silencioso (FR-6).

**Acceptance Criteria:**

**Given** um Excel com até 1.000 linhas
**When** o Admin mapeia as colunas manualmente e confirma a prévia
**Then** as linhas válidas são gravadas, e as inválidas aparecem com o motivo
**And** arquivo com mais de 1.000 linhas é recusado, e a leitura usa `exceljs`

### Story 5.4: Leads com contrato estrito

As a Vendedor,
I want cadastrar Leads e ver a lista atualizada logo após salvar,
So that eu não perca contexto (FR-8, MP-6).

**Base:** `LeadService.ts`, `back/src/api/leads.ts`.

**Acceptance Criteria:**

**Given** a tabela de Leads criada no Drizzle
**When** o Vendedor envia campo fora do contrato
**Then** recebe `CRM_VALIDATION`, e nada é gravado
**And** a lista atualiza sem recarregar, e o Vendedor vê só os próprios Leads
**And** Leads abertos entram na transferência de carteira da 4.4

### Story 5.5: Catálogo com Tabela de custo

As a Admin,
I want manter o catálogo e importar a Tabela de custo do fornecedor numa área só,
So that os Itens tenham custo de referência (FR-34).

**Base:** `ProductService.ts`, `PriceListService.ts`, `crm_preview_price_list`, `crm_import_price_list`.

**Acceptance Criteria:**

**Given** as tabelas de Produtos, Tabelas de custo e histórico de importações
**When** o Admin importa até 500 linhas em BRL ou USD
**Then** reimportar o mesmo arquivo não duplica, e o histórico não aceita UPDATE nem DELETE
**And** Vendedor e Operações só leem, e as ações legadas de Produto não existem

## Epic 6: Funil e fechamento

O núcleo comercial roda sobre a base nova, com valor calculado no servidor.

### Story 6.1: Oportunidades e funil na base nova

As a Vendedor,
I want ver minhas Oportunidades em quadro e lista, com estagnação e filtro de período corretos,
So that eu saiba onde agir (FR-10).

**Base:** `DealService.ts`, `back/src/api/pipeline.ts`, `crm_read_pipeline_order`, `crm_save_pipeline_order`.

**Acceptance Criteria:**

**Given** a tabela de Oportunidades com etapas e probabilidades fixas no domain
**When** o Vendedor abre o funil
**Then** vê só as próprias Oportunidades (Admin vê todas; Operações, as ganhas)
**And** Oportunidade há mais de 14 dias na mesma etapa aparece como estagnada
**And** o filtro de período usa a data real de fechamento para ganhas e perdidas e a data prevista para abertas, no fuso America/Sao_Paulo, numa função única do domain
**And** não existe reordenação de etapas nas Configurações
**And** Oportunidades abertas entram na transferência de carteira da 4.4, e as ganhas mantêm o dono

### Story 6.2: Conversão de Lead

As a Vendedor,
I want converter um Lead em Conta, Contato e Oportunidade de uma vez,
So that nada fique pela metade (FR-9, UJ-1).

**Base:** `crm_convert_lead_atomic`.

**Acceptance Criteria:**

**Given** um Lead do Vendedor
**When** ele converte
**Then** Conta, Contato e Oportunidade são criados numa transação, e se uma parte falha nada é criado
**And** repetir com a mesma `Idempotency-Key` ou converter o mesmo Lead não duplica registros

### Story 6.3: Itens com preço calculado no servidor

As a Vendedor,
I want que o preço e o valor da Oportunidade sejam calculados pelo servidor a partir dos Itens,
So that o número não dependa do navegador (FR-11, MP-13, AD-2, AD-3).

**Base:** `DealProductsTab.tsx:91-95`, `crm_mutate_deal_products`, `crm_update_deal_atomic`, `productFinancialCalculations.ts`, `dealProductCurrencyPayload.ts`.

**Acceptance Criteria:**

**Given** o domain com preço = custo ÷ (1 − margem) em centavos e pontos-base, e a tabela de Itens
**When** o Vendedor adiciona, altera ou remove Itens
**Then** o cliente envia só Itens e parâmetros, e o service recalcula o valor com `FOR UPDATE` e `revision`
**And** Item sem margem exige o valor (sem ×1,5), e margem de 100% ou mais é recusada
**And** o valor da Oportunidade usa a regra atual do funil (até a P2), e os testes de caracterização da 1.1 passam, salvo o fallback, que muda de propósito

### Story 6.4: Importação de itens de cotação

As a Vendedor,
I want importar Itens de uma cotação em Excel,
So that eu não digite linha a linha (FR-12).

**Acceptance Criteria:**

**Given** um Excel de cotação
**When** o Vendedor importa
**Then** as linhas válidas viram Itens, e as inválidas aparecem com motivo
**And** Item fora do catálogo entra como avulso, sem criar Produto

### Story 6.5: Ganhar Oportunidade

As a Vendedor,
I want ganhar a Oportunidade com a evidência anexada,
So that os Pedidos nasçam certos para Operações (FR-13, AD-18, AD-19).

**Base:** `crm_close_deal_atomic`.

**Acceptance Criteria:**

**Given** uma Oportunidade com Evidência de fechamento válida e ao menos um Item válido, e as tabelas de Pedido e Itens de Pedido criadas
**When** o dono ou o Admin a ganha
**Then** é gerado um Pedido por Distribuidor, com o total calculado como hoje (até a P2), e os testes da 1.2 passam
**And** sem evidência ou Item válido, o sistema diz o que falta
**And** a transição respeita a máquina de estados, é idempotente e gera auditoria, e Oportunidade ganha não volta ao funil

### Story 6.6: Perder Oportunidade

As a Vendedor,
I want perder a Oportunidade informando o motivo,
So that o Painel mostre por que perdemos (FR-14).

**Acceptance Criteria:**

**Given** uma Oportunidade aberta
**When** o dono a perde sem motivo
**Then** recebe `CRM_VALIDATION`
**And** com motivo, a Oportunidade fica perdida com a data real

### Story 6.7: Atividade automática ao criar ou mudar etapa

As a Vendedor,
I want que o sistema crie a Atividade de acompanhamento sozinho,
So that eu não esqueça o próximo passo (FR-37).

**Base:** gatilho `crm_internal.execute_deal_automations`, `AutomationService.ts`.

**Acceptance Criteria:**

**Given** a tabela de Atividades na base nova
**When** uma Oportunidade é criada ou muda de etapa
**Then** o service cria uma Atividade na mesma transação, sem duplicar se o evento se repetir
**And** a regra fica no domain, não em gatilho SQL, e a interface não oferece gatilhos inexistentes

### Story 6.8: Valor único da Oportunidade (bloqueada até a P2)

> Desbloqueada em 2026-12-11. Regra: o valor é a soma de tudo o que foi vendido; item mensal conta 12 meses; ao ganhar, o Vendedor marca quais opcionais foram comprados. Comissões já pagas não mudam.

As a Admin,
I want que funil, Pedido, Painel e Comissão usem o mesmo valor,
So that exista um número só (FR-15, SM-3).

**Acceptance Criteria:**

**Given** a resposta da P2 registrada no PRD
**When** a regra única é aplicada no domain
**Then** funil, total do Pedido, Painel e base da Comissão chamam a mesma função
**And** um relatório lista, para o dono revisar, a diferença em cada Pedido e Comissão existente

## Epic 7: Propostas e Link público

### Story 7.1: Editor de proposta na base nova

As a Vendedor,
I want montar a Proposta por seções, com versões,
So that o cliente receba um documento consistente (FR-16, MP-12).

**Base:** `ProposalService.ts`, `crm_create_proposal_draft`, `crm_update_proposal_lifecycle`, `crm_delete_draft_proposal`.

**Acceptance Criteria:**

**Given** as tabelas de Propostas e versões com número único por Organização e versão única por Proposta
**When** o Vendedor cria ou edita uma Proposta das próprias Oportunidades
**Then** as seções e o histórico de versões funcionam, e a marca vem das Configurações
**And** a versão assinada não pode ser editada nem excluída, e o CRUD duplicado sai

### Story 7.2: Exportação no servidor

As a Vendedor,
I want exportar a Proposta em PDF, DOCX e PPTX,
So that os três formatos tenham o mesmo conteúdo (FR-17, AD-11).

**Base:** `back/src/pdf/`, `front/src/utils/pdfGenerator.ts`, `front/src/utils/docx/*`, `useProposalPpt.ts`.

**Acceptance Criteria:**

**Given** uma Proposta
**When** o Vendedor exporta
**Then** os três formatos são gerados no back a partir do mesmo contrato de dados
**And** `jspdf` sai do front, e `docx` e `pptxgenjs` passam a ser dependência só do back

### Story 7.3: Link público seguro

> Entregue e depois retirada do escopo em 2026-12-11: a remoção é a história 13.1.

As a cliente da Infodive,
I want abrir a Proposta por um link no celular ou no computador,
So that eu leia sem precisar de conta (FR-18, FR-19, NFR-15, AD-12).

**Base:** `DealRoomService.ts`, `PublicDealRoomService.ts`, `front/src/app/portal/[id]/page.tsx`.

**Acceptance Criteria:**

**Given** um link gerado com token aleatório de 128 bits ou mais, guardado como hash, com validade de 30 dias
**When** o cliente abre o link
**Then** a rota conecta como `crm_public` e devolve só o contrato público, sem custo, margem nem dados internos, com responsável e previsão de entrega
**And** link expirado ou inválido mostra mensagem clara, e acima de 60 acessos por hora responde 429
**And** links antigos do portal levam ao Link público equivalente ou mostram que expiraram

### Story 7.4: Assinatura pelo Link público

> Entregue e depois retirada do escopo em 2026-12-11: a remoção é a história 13.1.

As a cliente da Infodive,
I want assinar a Proposta pelo link,
So that o aceite fique registrado (FR-18, AD-18, AD-19).

**Acceptance Criteria:**

**Given** uma Proposta com assinatura liberada pelo Vendedor
**When** o cliente assina por desenho, texto ou imagem
**Then** ficam gravados nome, e-mail, empresa, cargo, IP de proxy confiável, user-agent, data e hash do documento
**And** assinar de novo não duplica, acima de 5 tentativas por hora responde 429, e assinatura concorrente com cancelamento responde `CRM_CONFLICT`
**And** a Proposta assinada aparece como Evidência de fechamento

## Epic 8: Pedidos, NF e Parcelas

### Story 8.1: Ciclo do Pedido

As a Operações,
I want avançar o Pedido pelo ciclo,
So that todos saibam em que pé está (FR-20, AD-18).

**Base:** `SalesService.ts`, `back/src/api/sales.ts`, `crm_update_sales_state`, `crm_create_order_atomic`, `crm_delete_draft_order`.

**Acceptance Criteria:**

**Given** a máquina de estados pedido gerado → NF emitida → entregue → cliente pagou → distribuidor pagou → comissão paga
**When** Operações ou Admin avança o status
**Then** só transições para a frente são aceitas, e uma transição concorrente responde `CRM_CONFLICT`
**And** Pedido fora do fechamento só é criado por Admin, com idempotência, e só rascunho pode ser excluído
**And** Vendedor só lê os Pedidos das próprias Oportunidades, e falhas mostram o motivo real

### Story 8.2: Nota fiscal

As a Operações,
I want anexar a NF e ter o Pedido atualizado,
So that eu não digite número e boletos (FR-22).

**Base:** `crm_link_invoice_atomic`, leitura de NF-e (`pdf-parse`, `saxes`).

**Acceptance Criteria:**

**Given** um XML ou DANFE em PDF enviado ao bucket
**When** Operações anexa ao Pedido
**Then** o número e os boletos são lidos, as Parcelas são criadas, e o Pedido vai para "NF emitida"
**And** arquivo ilegível responde com o motivo, e os testes da 1.2 continuam passando

### Story 8.3: Parcelas e pagamentos

As a Operações,
I want registrar o pagamento de cada Parcela,
So that o saldo esteja sempre certo (FR-23).

**Acceptance Criteria:**

**Given** uma Parcela pendente
**When** Operações registra um pagamento menor que o valor
**Then** a Parcela fica parcial, com valor recebido e saldo em centavos
**And** pagamento igual ao saldo a marca como paga

### Story 8.4: Formulário Ingram

As a Operações,
I want baixar o formulário de pedido Ingram a partir do Pedido,
So that eu envie ao Distribuidor sem redigitar (FR-21).

**Base:** `DistributorOrderService.ts`.

**Acceptance Criteria:**

**Given** um Pedido com até 8 Itens
**When** Operações baixa o formulário
**Then** recebe o Excel no modelo atual, gerado no back com `exceljs`
**And** Pedido com mais de 8 Itens recebe a mensagem do limite

### Story 8.5: Alertas de Pedido no back

As a Operações,
I want ver os Pedidos parados destacados,
So that nada fique esquecido (FR-24, MP-15).

**Acceptance Criteria:**

**Given** as regras do FR-24 como função pura do domain
**When** a lista de Pedidos é carregada
**Then** os alertas vêm calculados do back, e o front só exibe
**And** os testes da 1.3 passam com a função nova

### Story 8.6: Checklist de entrega

As a Operações,
I want um Checklist de entrega no Pedido, com responsável,
So that a entrega técnica seja rastreável (FR-25).

**Base:** `HandoverService.ts`.

**Acceptance Criteria:**

**Given** a tabela de checklist ligada ao Pedido, com `organization_id`
**When** Operações cria o checklist sem responsável
**Then** recebe `CRM_VALIDATION`
**And** o termo de aceite em PDF é gerado no servidor, e a antiga passagem técnica sai como tela separada

## Epic 9: Comissões, Metas, Campanhas e Planejamento

### Story 9.1: Regras de comissão e cálculo no domain

As a Admin,
I want configurar as regras de comissão de cada Vendedor,
So that o cálculo siga a política atual (FR-27).

**Base:** `commissionCalculator.ts`, `profiles.commission_rules`.

**Acceptance Criteria:**

**Given** a tabela de regras por Vendedor, categoria e classificação de Conta
**When** a Comissão é calculada no domain em centavos e pontos-base
**Then** os testes da 1.3 passam, incluindo dedução de 21% e reserva de 2%
**And** mudança de regra gera auditoria

### Story 9.2: Comissão por Pedido e Comissão prevista

As a Vendedor,
I want ver a Comissão prevista da Oportunidade e a Comissão de cada Pedido,
So that eu saiba quanto vou receber (FR-29, FR-41, MP-14).

**Base:** `pipelineHelpers.ts:91`, `StatementTab.tsx:133`, `ProductFinancialDetails.tsx:78`.

**Acceptance Criteria:**

**Given** uma Oportunidade de outro dono aberta pelo Admin
**When** a Comissão prevista é exibida
**Then** usa as regras do dono, não as de quem está logado, e vem calculada do back
**And** o cabeçalho do funil mostra a soma prevista, e o navegador não executa mais o cálculo

### Story 9.3: Marcar Comissão como paga

As a Operações,
I want marcar a Comissão como paga quando o cliente pagar,
So that exista um único registro de pagamento (FR-29, AD-2, AD-19).

**Base:** `crm_commission_snapshot`, `crm_commit_commission`, `GoalsCommissionsService.ts:275-320`.

**Acceptance Criteria:**

**Given** um Pedido em "cliente pagou"
**When** Operações marca como paga
**Then** o valor é recalculado com `FOR UPDATE`, congelado num único registro e auditado, com idempotência
**And** Pedido em outro status responde `CRM_INVALID_STATE`, e Admin e Vendedor recebem `CRM_FORBIDDEN`
**And** mudar a regra depois não altera o valor congelado

### Story 9.4: Extrato de comissões

As a Vendedor,
I want ver meu extrato de comissões,
So that eu confira o que recebi e o que está pendente (FR-28, UJ-3).

**Acceptance Criteria:**

**Given** Comissões previstas, pendentes e pagas
**When** o Vendedor abre o extrato
**Then** vê só as próprias, e Admin e Operações veem as de todos
**And** a aba Comissões de Vendas, que duplicava o extrato, sai

### Story 9.5: Metas por Vendedor

As a Admin,
I want definir Metas por Vendedor e período,
So that cada um saiba seu objetivo (FR-26).

**Acceptance Criteria:**

**Given** a tabela de Metas
**When** o Admin define uma Meta
**Then** o Vendedor vê só as próprias, e Operações não vê Metas

### Story 9.6: Campanhas

As a Admin,
I want criar Campanhas com período e objetivo,
So that o time acompanhe o progresso (FR-39).

**Acceptance Criteria:**

**Given** a tabela de Campanhas criada no Drizzle
**When** o Admin cria uma Campanha
**Then** Vendedores veem o progresso
**And** Campanhas não entram no cálculo da Comissão até a resposta da P1

### Story 9.7: Planejamento financeiro no back

As a Admin,
I want montar Cenários e aplicar um deles para distribuir Metas,
So that o planejamento vire Metas sem conta manual (FR-40, MP-15).

**Base:** `crm_apply_goals_atomic`, `crm_save_personal_scenario`, cálculo atual no front.

**Acceptance Criteria:**

**Given** um Cenário com custos, headcount e Metas
**When** o Admin aplica o Cenário
**Then** o domain distribui as Metas por pesos, os testes da 1.3 passam, e o front só exibe
**And** aplicar é idempotente e gera auditoria

## Epic 10: Painel, Atividades e E-mail

### Story 10.1: Painel único no servidor

As a Admin,
I want ver os indicadores do período num Painel só,
So that eu acompanhe o time com números confiáveis (FR-30, MP-15, UJ-3).

**Base:** `DashboardService.ts`, `back/src/api/reports.ts`, `crm_reporting_snapshot`.

**Acceptance Criteria:**

**Given** o Painel com indicadores, funil, previsão de 3 meses, desempenho por Vendedor, motivos de perda, 5 Produtos mais vendidos e tarefas
**When** cada papel abre o Painel
**Then** vê o escopo do FR-3, com valores agregados pelo domain a partir das linhas (sem `SUM` de dinheiro no SQL)
**And** o critério de período é o da 6.1, e o navegador não recalcula nada
**And** dashboard e relatórios viram uma tela só

### Story 10.2: Exportação CSV

As a Vendedor,
I want exportar meus dados em CSV,
So that eu trabalhe em planilha (FR-31).

**Acceptance Criteria:**

**Given** uma exportação pedida por qualquer papel
**When** o CSV é gerado
**Then** contém só o escopo do papel, e células que começam com `=`, `+`, `-` ou `@` são neutralizadas

### Story 10.3: Atividades e lembretes

As a Vendedor,
I want ver minhas Atividades e aceitar lembretes,
So that eu organize o dia (FR-32).

**Base:** `ActivityService.ts`, `crm_activity_recommendations`, `crm_resolve_activity_recommendation`.

**Acceptance Criteria:**

**Given** Atividades de vários donos
**When** o Vendedor abre a lista ou o calendário
**Then** vê e apaga só as próprias
**And** lembretes por regra (data vencida, estagnação) aparecem sem rótulo de IA, aceitar um lembrete cria a Atividade, e lembretes expiram

### Story 10.4: Conexão do Outlook com consentimento separado

As a Usuário,
I want conectar meu Outlook ao CRM só se eu quiser,
So that o CRM não leia meu e-mail sem permissão (FR-33, AD-14).

**Base:** `back/src/lib/mail-connect.ts`, `mail-binding`, `front/src/app/api/emails/connect`.

**Acceptance Criteria:**

**Given** um Usuário logado
**When** ele clica em conectar o e-mail
**Then** a Microsoft pede `offline_access`, `Mail.Read` e `Mail.Send`, e o token é gravado criptografado na tabela de contas do Better Auth
**And** existe um único ponto de conexão, e desconectar apaga o token e informa como revogar em myapps

### Story 10.5: Caixa de e-mail no CRM

As a Usuário,
I want ler e responder e-mails do Outlook dentro do CRM,
So that eu não troque de janela (FR-33).

**Acceptance Criteria:**

**Given** o e-mail conectado
**When** o Usuário lê ou responde
**Then** as chamadas vão ao Graph, e o conteúdo não é gravado no banco
**And** toda rota confere `Origin`, e o envio aceita `Idempotency-Key`

### Story 10.6: Sugestão de Contatos pelo e-mail

As a Vendedor,
I want ver remetentes do meu Outlook como sugestões de Contato,
So that eu cadastre sem digitar (FR-7).

**Base:** `crm_ingest_mail_senders`, `crm_resolve_contact_suggestion`.

**Acceptance Criteria:**

**Given** o e-mail conectado
**When** chegam remetentes novos
**Then** aparecem como sugestões, e o Vendedor aprova (vincula à Conta), rejeita ou ignora para sempre
**And** se a P6 tirar o FR-33, esta história sai junto

## Epic 11: Entrada em produção

### Story 11.1: Fronteira fechada e Supabase fora do código

As a dono do CRM,
I want que o código não dependa mais do Supabase e que a fronteira vire erro no CI,
So that a release rode só em Vercel, Railway e Backblaze (NFR-17, NFR-18, NFR-21, MP-10, MP-16).

**Acceptance Criteria:**

**Given** todos os domínios portados nos épicos 4 a 10
**When** a história termina
**Then** `@supabase/*`, `iron-session`, `createAdminClient` e `back/src/lib/supabase/` não existem mais
**And** o ESLint barra qualquer import do front fora de `@crm/back/contracts`, e os re-exports de uma linha saem
**And** um teste confirma que `crm_app` não grava em tabela comercial sem passar pelo ator, e que `crm_public` só executa as funções do Link público

### Story 11.2: Seed da Organização e dos 6 Usuários

As a Admin,
I want que o banco novo nasça com a Infodive e a equipe cadastradas,
So that os 6 entrem pela Microsoft no primeiro dia (NFR-22, AD-10).

**Acceptance Criteria:**

**Given** um arquivo de seed fora do repositório (exemplo fictício em `back/db/seed/seed.example.json`) com a Organização e os 6 perfis (nome, e-mail, papel)
**When** o humano roda o seed como `crm_ops`
**Then** a Organização e os perfis são criados sem `ms_oid`, e rodar de novo não duplica nada
**And** o seed recusa papel fora de `admin`, `vendedor` e `operacoes`, e é testado no Postgres local com dados sintéticos

### Story 11.3: Backup agendado para o B2

As a dono do CRM,
I want backup diário do banco e dos arquivos no Backblaze,
So that exista recuperação depois da virada (NFR-16, MP-22).

**Acceptance Criteria:**

**Given** um serviço de cron no Railway com o papel `crm_backup`
**When** o cron roda
**Then** gera o `pg_dump` com papéis, copia os objetos do bucket para o B2 e termina
**And** existe um script de restauração testado localmente a partir de um backup, e a retenção está configurada
**And** a restauração é testada ao menos uma vez antes da entrada em produção (NFR-16)

### Story 11.4: Roteiro de entrada em produção e documentação

As a dono do CRM,
I want um roteiro passo a passo da entrada em produção e a documentação atualizada,
So that eu publique com segurança (§6, NFR-8, MP-23).

**Acceptance Criteria:**

**Given** os passos do §6 do PRD
**When** a história termina
**Then** `docs/OPERATIONS.md` traz o roteiro do §6 (papéis, migrations como `crm_migrator`, conferências, seed, projeto novo na Vercel, desligar o Supabase) e o processo de migrations do Drizzle
**And** o `AGENTS.md` descreve a stack nova (Drizzle, Railway, Better Auth, camadas) no lugar do Supabase
**And** existe um script que compara o schema de produção com o das migrations, e o resultado esperado é zero diferenças

## Epic 12: Design novo, tela a tela

**Bloqueado até o `bmad-ux` gerar `DESIGN.md` e `EXPERIENCE.md`.** Todas as histórias seguem o NFR-13: uma ação primária por tela, ações de linha no `RowActionsMenu`, `npm run lint:design-system` sem piorar, teclado e rótulos acessíveis (NFR-14) e aprovação do dono contra o protótipo.

### Story 12.1: Tokens do design novo

As a Usuário,
I want que cores, tipografia e raios sigam o design novo,
So that a interface tenha identidade própria (NFR-13).

**Acceptance Criteria:**

**Given** o `DESIGN.md` aprovado
**When** o `tokens.css` é reescrito
**Then** os componentes de `front/src/components/ui` usam só os tokens novos
**And** não existem classes de paleta literais nem cores hex soltas

### Story 12.2: Funil e Oportunidade

As a Vendedor,
I want o funil e a Oportunidade no design novo,
So that UJ-1 fique mais clara (NFR-13, NFR-14).

**Acceptance Criteria:**

**Given** o protótipo aprovado
**When** a tela é entregue
**Then** o dono aprova comparando com o protótipo, e UJ-1 funciona pelo teclado

### Story 12.3: Contas, Contatos e Leads

As a Vendedor,
I want as telas de cadastro no design novo,
So that o cadastro seja rápido (NFR-13).

**Acceptance Criteria:**

**Given** o protótipo aprovado
**When** as telas são entregues
**Then** o dono aprova cada tela, e estados vazios e de erro têm mensagem própria

### Story 12.4: Propostas e Link público

As a cliente da Infodive,
I want o Link público no design novo, também no celular,
So that a leitura e a assinatura sejam fáceis (NFR-13, NFR-15).

**Acceptance Criteria:**

**Given** o protótipo aprovado
**When** o Link público abre num celular
**Then** a leitura e a assinatura funcionam sem rolagem horizontal, e o dono aprova as telas do editor e do link

### Story 12.5: Pedidos e Checklist

As a Operações,
I want as telas de Pedido no design novo,
So that UJ-2 fique mais clara (NFR-13, NFR-14).

**Acceptance Criteria:**

**Given** o protótipo aprovado
**When** as telas são entregues
**Then** o dono aprova, e UJ-2 funciona pelo teclado

### Story 12.6: Comissões, Metas, Campanhas e Planejamento

As a Admin,
I want essas telas no design novo,
So that UJ-3 fique mais clara (NFR-13, NFR-14).

**Acceptance Criteria:**

**Given** o protótipo aprovado
**When** as telas são entregues
**Then** o dono aprova, e UJ-3 funciona pelo teclado

### Story 12.7: Painel, Atividades, E-mail e administração

As a Usuário,
I want as demais telas no design novo,
So that o sistema inteiro tenha o mesmo padrão (NFR-13).

**Acceptance Criteria:**

**Given** o protótipo aprovado
**When** as telas de Painel, Atividades, E-mail, equipe, Configurações e auditoria são entregues
**Then** o dono aprova cada uma, e nenhum botão fica sem ação

## Epic 13: Ajustes das regras de negócio

Aplica as respostas do dono de 2026-12-11 (`respostas-dono-2026-12-11.md`). Roda depois da 6.8 e antes da entrada em produção (11.4) e do design (12). As dúvidas D1 a D6 foram respondidas em 2026-12-11.

### Story 13.1: Retirar o Link público e a assinatura online

Remove o que as histórias 7.3 e 7.4 entregaram (FR-18, FR-19; D3).

**Acceptance Criteria:**

- Link, página pública, rotas, função pública do banco e a opção de liberar assinatura saem.
- A Evidência de fechamento aceita só arquivo anexado; Proposta assinada por link deixa de valer para vendas novas.
- Vendas já fechadas e assinaturas já registradas são preservadas.

### Story 13.2: Vendedor responsável pela Conta

Implementa o FR-42 (D6).

**Acceptance Criteria:**

- A Conta ganha responsável, por migration nova.
- Vendedor lê todas e edita só as suas, com recusa no servidor e no banco, inclusive Contatos, Filiais e documentos.
- Transferência por responsável ou Admin leva as Oportunidades abertas e suas Propostas; as fechadas e as Comissões ficam.
- A transferência é auditada.

### Story 13.3: Cliente novo só na primeira compra

FR-9 e FR-27.

**Acceptance Criteria:**

- O sistema decide se o cliente é novo: não tem venda ganha anterior e não cancelada.
- Lead convertido entra como novo.
- A marcação manual sai.

### Story 13.4: Vendedor escolhe o tipo do item avulso

FR-11.

**Acceptance Criteria:**

- Item fora do catálogo exige categoria (hardware, software ou serviços), digitado ou importado.
- Não há mais categoria presumida.

### Story 13.5: Regra de comissão do dia da venda

FR-27.

**Acceptance Criteria:**

- Ao ganhar, o Pedido guarda as regras aplicadas (alíquotas, dedução, classificação do cliente e Campanhas).
- O pagamento usa o que foi guardado, mesmo que as regras mudem.

### Story 13.6: Comissão padrão de 10% e Campanha na Comissão

FR-27 e FR-39.

**Acceptance Criteria:**

- Sem regra cadastrada, a alíquota é 10%.
- Campanha com percentual extra num Produto ou bônus por objetivo soma na Comissão.
- Só Admin edita; Vendedor vê só a própria contribuição; Comissão paga não muda.

### Story 13.7: Comissão elegível na primeira NF paga

FR-29 (D1).

**Acceptance Criteria:**

- A Comissão fica elegível quando a primeira NF é paga pelo cliente.
- Admin ou Operações marcam como paga depois que o Distribuidor paga a Infodive; Vendedor é recusado.
- O Extrato mostra pendente, elegível e paga.

### Story 13.8: Pedido segue a ordem das etapas

FR-20.

**Acceptance Criteria:**

- Cada avanço vai só para a etapa seguinte; pular é recusado no servidor.
- A tela oferece só a próxima etapa.

### Story 13.9: Cancelar venda

FR-43 (D2).

**Acceptance Criteria:**

- O Admin liga ou desliga a opção nas Configurações; ela começa desligada.
- Cancelar pede motivo, cancela os Pedidos e tira a venda de Meta, Painel e Comissão, sem apagar nada.
- Só o Admin cancela. Venda que o cliente já pagou, mesmo em parte, não pode ser cancelada.

### Story 13.10: Clonar Oportunidade fechada

FR-44.

**Acceptance Criteria:**

- Oportunidade ganha ou perdida gera uma cópia aberta com a mesma Conta e os mesmos Itens.
- A cópia não leva Evidência, Pedidos, Comissão nem Propostas.

### Story 13.11: Prazos de alerta configuráveis

FR-10 e FR-24.

**Acceptance Criteria:**

- O Admin configura os prazos de alerta de Pedido e de estagnação; os padrões são 3, 7, 5, 10 e 14 dias.
- Parcela paga em parte e vencida gera alerta.

### Story 13.12: Alertas criados por Vendedor e Admin

FR-45 (D5).

**Acceptance Criteria:**

- Vendedor cria, edita e conclui os próprios alertas: lembrete com data, ligado a Conta ou Oportunidade.
- Admin cria alerta que o avisa quando um Vendedor passa de N dias sem movimentar uma Oportunidade.
- Ninguém vê alerta que não é seu, exceto o Admin.

### Story 13.13: Checklist de entrega por tipo de venda

FR-25 (D4).

**Acceptance Criteria:**

- O Admin edita os itens de cada tipo (hardware, software, serviços); os 5 atuais são o padrão.
- O Pedido novo monta o checklist pelo tipo de venda; os já criados não mudam.
- O termo de aceite lista os itens do Pedido.

### Story 13.14: Atingimento de Meta

FR-26.

**Acceptance Criteria:**

- Cada Meta mostra o valor atingido e o percentual, somando vendas pela data de fechamento (regra da 6.8).
- Venda cancelada não conta.
- Vendedor vê o próprio; Admin vê todos.

## Epic 14: Correções da revisão de telas e desempenho

Origem: revisão das telas em 2026-12-14 com dados fictícios e os três papéis, e pedido do dono por feedback de carregamento e consultas mais rápidas (`sprint-change-proposal-2026-12-14.md`). Cada história corrige o achado com teste que falhava antes.

### Story 14.1: Propostas acessíveis pelo funil

FR-16, Story 7.1.

**Acceptance Criteria:**

- O menu da Oportunidade tem "Propostas": abre o editor para quem pode criar ou editar Proposta daquela Oportunidade, e a consulta só de leitura para quem só pode ler (Operações nas ganhas).
- O aviso "Propostas e duplicação serão disponibilizados nas próximas atualizações" sai do funil.
- "Voltar à oportunidade" no editor reabre a Oportunidade na aba Propostas.
- Oportunidade sem Proposta mostra estado vazio, não erro.
- A Proposta de Oportunidade em USD sai em BRL (decisão do dono, 2026-12-14) e mostra que os valores são estimados pelo câmbio informado na Oportunidade; a conversão final é do fornecedor no faturamento.

### Story 14.2: Venda cancelada fora do funil e de Vendas

FR-43, Story 13.9.

**Acceptance Criteria:**

- No funil, a Oportunidade com venda cancelada aparece marcada como "Cancelada" e não entra no total da coluna Ganho.
- Em Vendas, o Pedido cancelado aparece como "Cancelado", fora dos totais de Pedidos ativos, sem ações de mudança de etapa.
- O servidor recusa mudar a etapa, emitir NF ou registrar parcela de Pedido cancelado, com erro claro.
- Painel, Funil, Vendas e Metas mostram os mesmos totais para o mesmo período.

### Story 14.3: Salvar a identidade da Organização

Story 4.5.

**Acceptance Criteria:**

- Salvar nome, e-mail, cores e logo funciona; o formulário envia só os campos da entrada de identidade.
- A opção de cancelamento de venda continua salva só pela sua própria ação (FR-43).
- Recarregar a tela mostra o que foi salvo.

### Story 14.4: Busca global correta

**Acceptance Criteria:**

- A etapa da Oportunidade aparece em português, igual ao funil.
- A busca encontra tudo que o papel pode ler, inclusive Oportunidades ganhas para Operações.
- Nenhum resultado fora do que o papel pode ler (NFR-1, matriz FR-3).

### Story 14.5: A tela só mostra o que o papel pode usar

FR-3, NFR-12.

**Acceptance Criteria:**

- "Excluir" da Oportunidade só aparece sem vínculos (itens, Atividades, Propostas, Pedidos), e o servidor recusa a exclusão com vínculos.
- Operações não vê ações de envio de documentos da Oportunidade no Pedido; vê só o que pode ler.
- Abas de Metas sem permissão não aparecem; se nenhuma for permitida, uma mensagem única de acesso restrito.
- O botão de CSV de Empresas continua visível e desabilitado, com o motivo no rótulo e na dica (decisão do dono, 2026-12-14).

### Story 14.6: Datas, números e textos em pt-BR

NFR-15.

**Acceptance Criteria:**

- Datas de vencimento aparecem em dd/mm/aaaa e no mesmo dia em todas as telas (sem deslocamento de fuso).
- Números com vírgula decimal; valores em R$ e US$ não quebram linha no meio (também em 390 px).
- Rótulos e textos acessíveis em português ("Fechar", "Pedido", "Sugestões", categoria do Produto) e concordância de número ("1 cidade", "1 ganha").
- "Minhas Empresas" passa a "Empresas" (decisão do dono, 2026-12-14).
- O CSV do Painel traz status em português e o nome da empresa e do Pedido preenchidos.
- A Comissão "Elegível" diz o que falta para poder ser paga.

### Story 14.7: Feedback de carregamento em todo o front

NFR-23, NFR-12.

**Acceptance Criteria:**

- Toda tela e painel lateral mostra estado de carregamento enquanto busca dados, e estado de erro com "Tentar novamente" quando o servidor falha.
- Todo botão que grava fica desabilitado e mostra progresso até a resposta; clique duplo não grava duas vezes.
- Usa os componentes de `front/src/components/ui` (um componente compartilhado de carregamento, se faltar) e não piora `npm run lint:design-system`.

### Story 14.8: Consultas rápidas no back

NFR-23.

**Acceptance Criteria:**

- Um script local gera volume sintético (release 1 × 10) e mede o tempo de cada operação de leitura principal; a tabela antes/depois vai na descrição do PR.
- Toda operação medida acima de 1 s (p95) é corrigida: índice por migration, fim de N+1, paginação ou consulta reescrita.
- A busca global usa índice adequado (ex.: `pg_trgm`) se a medição mostrar que precisa.
- Nenhuma mudança de resultado: os testes com Postgres continuam passando.

