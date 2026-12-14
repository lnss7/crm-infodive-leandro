---
title: PRD — CRM Infodive
status: final
created: 2026-12-07
updated: 2026-12-11
---

# PRD: CRM Infodive — release 1

## 0. Propósito deste documento

Este PRD define a **release 1** do CRM Infodive, prevista para **fevereiro de 2027**, partindo do código que já existe neste repositório. Não descreve um sistema novo. Cada módulo recebe uma decisão sobre o que já está implementado (**manter**, **simplificar**, **fundir**, **remover** ou **adiar para a release 2**), e há poucas capacidades novas.

Leitores: o dono do trabalho (Lns7_), o Leandro e as IAs que mexem no código, e os próximos passos do BMAD (arquitetura, UX, épicos e histórias).

Fontes:

- `_bmad-output/planning-artifacts/inventario-funcionalidades.md`: inventário módulo a módulo, lido do código. É o insumo principal.
- `_bmad-output/planning-artifacts/contexto-para-prd.md`: respostas do dono.
- `_bmad-output/planning-artifacts/respostas-dono-2026-12-11.md`: segunda rodada de respostas sobre as regras de negócio. Onde divergir do texto antigo, vale ela.
- `docs/OPERATIONS.md`: estado de produção, migrations e operação.
- `AGENTS.md`: regras de arquitetura e desenvolvimento.
- Visual: `DESIGN.md` e `EXPERIENCE.md` do projeto CRM-Infodive. Só o design vem de lá.

Documentos irmãos:

- `addendum.md` (nesta pasta): insumos técnicos para a arquitetura.
- `_bmad-output/planning-artifacts/backlog-release-2.md`: tudo o que saiu da release 1.

Convenções:

- Termos do Glossário (§3) são usados sempre com o mesmo nome.
- FR, NFR, MP e SM têm numeração global estável. IDs acrescentados depois da primeira versão aparecem junto do assunto, fora da ordem numérica.
- Cada consequência dos FRs leva uma marca:
  - `[EXISTE]`: o comportamento já existe e serve de teste de regressão;
  - `[MUDA]`: o comportamento existe e será alterado;
  - `[NOVO]`: o comportamento ainda não existe.
- O que foi deduzido sem confirmação está marcado `[ASSUMPTION]` e listado no §11.

## 1. Visão

O CRM Infodive é a ferramenta interna em que o time comercial da Infodive conduz uma venda de TI do primeiro contato até a comissão paga: Lead, Oportunidade, Proposta, Pedido ao Distribuidor, NF, Parcelas e Comissão. **Esse coração do negócio já funciona no código atual.**

O problema é o que cresceu em volta dele:

- interface com botões e telas demais, várias delas de fachada;
- a mesma regra escrita em vários lugares, com resultados diferentes;
- um banco que não pode ser recriado a partir das migrations;
- segurança que depende de filtros escritos à mão;
- uma chave de produção que vazou.

A release 1 entrega um CRM que **faz menos coisas, todas de verdade**:

- cada tela que fica recebe o design próprio da Infodive;
- cada regra de negócio tem uma única fonte;
- a equipe entra com a conta Microsoft;
- o banco é remodelado, reproduzível e protegido por organização em todas as tabelas.

O código pode ser reescrito por partes, mas nada é refeito do zero: o que está bom fica como está.

## 2. Usuários

Uso exclusivamente interno: seis pessoas da Infodive. O CRM não é vendido nem oferecido a outras empresas.

| Papel | Pessoas | O que faz no CRM |
| --- | --- | --- |
| **Admin** | 2 (Beto e Lisi) | Vê tudo. Gerencia equipe, Metas, Campanhas, Planejamento, regras de Comissão e catálogo. Acompanha resultados. |
| **Vendedor** | 3 | Cuida dos próprios Leads e Oportunidades, monta Propostas e fecha vendas. |
| **Operações** | 1 (Juci) | Cuida do pós-fechamento: Pedido ao Distribuidor, NF, entrega, Parcelas e marcação de Comissão paga. |

Os papéis atuais `manager` e `support` deixam de existir. `manager` vira Admin; `support` é substituído por Operações, que é um papel novo.

### 2.1 Quem não é usuário

- Clientes da Infodive não acessam o sistema; recebem a Proposta em arquivo.
- Distribuidores e fabricantes não acessam o sistema; recebem o Pedido por planilha.

### 2.2 Jornadas principais

O que é novo em cada jornada está marcado `[NOVO]`; o resto já existe.

- **UJ-1. Marcos, Vendedor, fecha uma venda de hardware.** (Nome fictício.)
  1. Marcos entra com a conta Microsoft `[NOVO]` e abre o funil.
  2. Converte um Lead em Conta, Contato e Oportunidade.
  3. Importa os itens da cotação do Distribuidor (Excel). O sistema calcula o preço pela margem e mostra o Valor da oportunidade e a Comissão prevista `[MUDA: calculada com as regras dele, não de quem está logado]`.
  4. Gera a Proposta, exporta e envia ao cliente, que devolve o aceite (Proposta assinada, PO ou e-mail).
  5. Anexa o aceite como Evidência de fechamento e marca a Oportunidade como ganha. O sistema gera um Pedido por Distribuidor.

  **Caso de falha:** sem Evidência ou sem Item válido, o sistema recusa o ganho e diz o que falta.

- **UJ-2. Juci, de Operações, leva o Pedido até a Comissão paga.**
  1. Juci vê o Pedido novo na lista e baixa o formulário Ingram.
  2. Quando a NF chega, anexa o XML: o Pedido passa a "NF emitida" e as Parcelas aparecem.
  3. Registra a entrega e os pagamentos. Pedidos parados aparecem em destaque.
  4. Com a primeira NF paga pelo cliente, a Comissão fica elegível. Quando o distribuidor paga a Infodive e o valor é repassado, Juci (ou um Admin) marca a Comissão como paga `[MUDA]`, e o valor fica congelado.

- **UJ-3. Beto, Admin, fecha o trimestre.**
  1. Beto abre o Painel e filtra o trimestre.
  2. Confere funil, previsão e desempenho por Vendedor, com os mesmos números que cada Vendedor vê `[MUDA]`.
  3. No Extrato de comissões, confere o que Juci marcou como pago e o que está pendente.
  4. Ajusta Metas e regras de Comissão do próximo período.

## 3. Glossário

- **Organização**: a Infodive. Toda informação pertence a uma Organização; o isolamento continua obrigatório (AGENTS.md), mesmo existindo uma só.
- **Usuário**: pessoa da equipe, com identidade Microsoft vinculada e um **Papel** (Admin, Vendedor ou Operações).
- **Lead**: contato comercial ainda não qualificado. Status: Novo, Qualificado, Convertido, Perdido.
- **Conta**: empresa. Pode ser cliente, distribuidor ou fabricante (`relationship_type`). Tem Filiais e Contatos. Uma Conta cliente tem um **Vendedor responsável** e é **nova** até a primeira compra e **base** depois dela, o que muda a alíquota da Comissão.
- **Distribuidor**: Conta do tipo distribuidor, de quem a Infodive compra (ex.: Ingram).
- **Contato**: pessoa ligada a uma Conta.
- **Produto**: item do catálogo (nome, categoria, marca, SKU), sem preço. A **Tabela de custo** dá a referência de custo por fornecedor.
- **Oportunidade**: negociação com uma Conta. Tem dono (Vendedor), etapa do Funil, Itens e **Tipo de faturamento**: direto pela Infodive ou pelo Distribuidor.
- **Funil**: etapas fixas Qualificação (30%), Proposta (50%), Negociação (75%), Ganha (100%) e Perdida (0%).
- **Item**: Produto numa Oportunidade, com custo, margem, preço, quantidade, moeda (BRL ou USD), Distribuidor e marcas de opcional e recorrência mensal.
- **Valor da oportunidade**: total calculado a partir dos Itens (FR-15).
- **Proposta**: documento comercial versionado de uma Oportunidade, com número único.
- **Evidência de fechamento**: arquivo anexado que comprova o aceite (Proposta assinada, PO ou e-mail de "de acordo").
- **Pedido**: compra a um Distribuidor, gerada ao ganhar uma Oportunidade (um Pedido por Distribuidor). Tem um ciclo de status (FR-20).
- **NF**: nota fiscal eletrônica do Pedido (XML ou DANFE).
- **Parcela**: valor a receber do cliente, com vencimento e status de pagamento.
- **Checklist de entrega**: itens de passagem técnica de um Pedido, configurados por tipo de venda.
- **Alerta**: aviso gerado por prazo do sistema, criado pelo próprio Vendedor ou criado por um Admin para acompanhar Vendedores.
- **Comissão**: valor devido ao Vendedor por um Pedido (FR-29). A **Comissão prevista** é a mesma conta, feita antes do ganho. A **Comissão elegível** é a de um Pedido cuja primeira NF o cliente já pagou.
- **Extrato de comissões**: lista das Comissões por Vendedor e status.
- **Meta**: objetivo de venda de um Vendedor num período.
- **Campanha**: ação de venda com período e objetivo, acompanhada pelos Vendedores.
- **Cenário**: simulação do Planejamento financeiro (custos, headcount, Metas) que pode ser aplicada para distribuir Metas.
- **Atividade**: tarefa ou registro de contato ligado a Lead, Conta ou Oportunidade.
- **Painel**: tela única de indicadores (junta o antigo dashboard e os relatórios).

## 4. Funcionalidades

### 4.0 Mapa de ajustes

O coração da regra de negócio já funciona:

- conversão de Lead;
- fechamento com evidência, gerando Pedidos por Distribuidor;
- ciclo do Pedido com NF e Parcelas;
- cálculo e congelamento de Comissão;
- Proposta versionada.

O trabalho é **revisar e ajustar** o que está em volta. Esta tabela é o único lugar que descreve o estado atual de cada módulo; os FRs a seguir descrevem o comportamento esperado.

| Módulo | Já pronto (preservar) | Ajustar | Decisão |
| --- | --- | --- | --- |
| Login e papéis | Sessão no servidor; arquivar Usuário com transferência de carteira | Login Microsoft; 3 papéis; autorização em toda escrita; menu por papel; logout real | Simplificar + novo |
| Contas | CRUD, Filiais, documentos, normalização, bloqueio de edição simultânea, importação em lote | Permissões trocadas; escritas só com sessão | Manter |
| Contatos | Cadastro; sugestões vindas do Outlook | Juntar na área de Contas; acabar com as 4 telas que editam a mesma tabela | Fundir |
| Leads | Conversão atômica e idempotente | Lista que não atualiza; aceita qualquer campo; tabela fora das migrations | Simplificar |
| Oportunidades | Funil, Itens, margem, moeda, pacotes, fechamento atômico com evidência | Três regras de valor; fallback ×1,5; Comissão prevista com regra do Usuário errado | Manter (núcleo) |
| Propostas | Editor por seções, versões, ciclo de vida, exportação PDF/DOCX/PPTX | Números duplicados; PDF duplicado no navegador; código morto; CRUD duplicado; marca fixa | Simplificar |
| Link público, assinatura online e portal do cliente | — | Retirar (decisão de 2026-12-11) | Remover |
| Pedidos, NF e Parcelas | Ciclo de status, leitura de NF-e, Parcelas, alertas, formulário Ingram | Alertas saem do front; erros genéricos; dois caminhos de criar Pedido | Manter |
| Passagem técnica | Checklist e termo de aceite | Vira Checklist de entrega do Pedido; validar Organização; tabela sem migration | Fundir |
| Comissões e Metas | Cálculo por categoria e classificação da Conta; congelar ao pagar; Metas; Campanhas; Planejamento | Duas fontes de "paga"; cálculo do Planejamento no front | Simplificar |
| Painel | KPIs, funil, previsão, motivos de perda, CSV seguro | Juntar dashboard e relatórios; parar de recalcular no navegador; critério de período único | Fundir |
| Atividades | Lista, calendário, lembretes por regra | Rótulo "IA" falso; Vendedor vê e apaga tudo | Simplificar |
| E-mail | Leitura e envio pelo Graph | Conexão em 3 lugares; desconectar sem revogar | Simplificar |
| Produtos e Tabela de custo | Catálogo limpo; importação idempotente com histórico | Juntar as duas áreas; tirar ações legadas | Manter + fundir |
| Configurações e auditoria | Auditoria de ações administrativas | Botões sem ação, aba vazia, dados salvos em dobro | Simplificar |
| IA, Service Desk, omnichannel, gamificação, integrações, contratos legais, conciliação bancária | — | Sair da release 1 | Release 2 |
| Banco | Migrations aplicadas em produção, RLS por Organização | Schema não recriável; tabelas sem migration; RLS desligado; versões duplicadas | Remodelar (§5.2) |

### 4.1 Acesso, papéis e equipe [SIMPLIFICAR + NOVO]

#### FR-1: Login com Microsoft

Usuário entra com a conta Microsoft 365 do tenant da Infodive. Realiza UJ-1, UJ-2 e UJ-3.

- `[NOVO]` Conta de fora do tenant é recusada.
- `[NOVO]` Conta do tenant sem Usuário ativo no CRM é recusada, com mensagem para procurar um Admin.
- `[NOVO]` O vínculo com o Usuário usa o identificador imutável da conta Microsoft, não só o e-mail.
- `[NOVO]` Os 6 Usuários são cadastrados no banco novo (seed) com o papel certo e entram pela Microsoft. Não há dado real a preservar: o banco atual só tem dados de teste (decisão do dono em 2026-12-08).
- `[MUDA]` Depois que os 6 entrarem pela Microsoft, o login por e-mail e senha e o fluxo de convite por senha são desligados. Não fica senha de emergência.

#### FR-2: Sessão segura

- `[MUDA]` Sair encerra a sessão no CRM e no provedor de autenticação.
- `[NOVO]` A sessão expira. `[ASSUMPTION]` 8 horas de inatividade, máximo de 7 dias.
- `[NOVO]` Arquivar um Usuário encerra as sessões abertas dele na próxima requisição.
- `[MUDA]` Nenhum token de acesso fica legível por JavaScript; o cookie e o cabeçalho de token sem uso são removidos.

#### FR-3: Matriz de permissões única

Os papéis Admin, Vendedor e Operações seguem uma matriz definida num único lugar no back, usada pelas rotas, pelas funções do banco e pelo menu.

| Recurso | Admin | Vendedor | Operações |
| --- | --- | --- | --- |
| Leads, Oportunidades, Atividades | Tudo | Só os próprios: ler, criar, editar | Ler as Oportunidades ganhas |
| Itens e Propostas | Tudo | Das próprias Oportunidades | Ler |
| Ganhar ou perder Oportunidade | Sim | As próprias | Não |
| Contas e Contatos | Tudo, inclusive transferir | Ler todas; criar; editar e transferir só as próprias | Ler todas; editar dados de faturamento |
| Pedidos, NF, Parcelas, Checklist de entrega | Tudo | Ler os das próprias Oportunidades | Ler, criar, editar |
| Marcar Comissão como paga | Sim, quando elegível | Não | Sim, quando elegível |
| Cancelar venda ganha | Sim, se a regra permitir (FR-43) | Não | Não |
| Extrato de comissões | Todos | O próprio | Todos (leitura) |
| Metas, Campanhas, Planejamento, regras de Comissão | Tudo | Ler as próprias Metas, o próprio atingimento e as Campanhas | Não |
| Alertas | Configurar prazos; criar alertas de monitoramento | Criar e editar os próprios | Ver os alertas de Pedido |
| Catálogo e Tabela de custo | Tudo | Ler | Ler |
| Painel | Todos os números | Os próprios números | Pedidos e Parcelas |
| Exportar CSV | Sim | Os próprios dados | Pedidos e Parcelas |
| Equipe, Configurações, auditoria | Sim | Não | Não |
| Excluir registros | Sim, só registro sem vínculos | Não | Não |

- `[MUDA]` Toda leitura e escrita verifica a matriz no servidor, inclusive dentro das funções do banco que checam papel hoje.
- `[MUDA]` O menu e as ações mostram só o que o papel pode usar.
- `[MUDA]` Só existem os papéis `admin`, `vendedor` e `operacoes`; `manager` e `support` saem do código. A diferença entre "sales" na interface e "vendedor" no banco acaba.
- `[ASSUMPTION]` As células de Contas, Catálogo e Exclusão estão listadas no §11.

#### FR-4: Gestão da equipe

Admin cadastra Usuário (vinculado à conta Microsoft), muda papel e arquiva.

- `[EXISTE]` Arquivar exige escolher quem herda os Leads e Oportunidades abertos.
- `[NOVO]` Oportunidades ganhas e Comissões pendentes **não** mudam de beneficiário ao arquivar.
- `[EXISTE]` Mudança de papel e arquivamento entram na auditoria (FR-38).

### 4.2 Contas e contatos [MANTER Contas; FUNDIR Contatos]

#### FR-5: Contas, Filiais e Contatos numa área única

- `[EXISTE]` CNPJ, CEP e telefone são normalizados e validados.
- `[EXISTE]` Conta com Oportunidade, Pedido ou Contato vinculado não pode ser excluída.
- `[EXISTE]` Quando duas pessoas editam a mesma Conta, a segunda recebe aviso de conflito em vez de sobrescrever.
- `[MUDA]` Contatos são criados e editados só dentro da Conta.

#### FR-42: Vendedor responsável pela Conta

- `[NOVO]` Cada Conta cliente tem um Vendedor responsável. Quem cria é o responsável.
- `[MUDA]` Todos os Vendedores leem todas as Contas; só o responsável e o Admin editam a Conta e os Contatos dela. Operações continua editando os dados de faturamento.
- `[NOVO]` Só o responsável e o Admin transferem a Conta.
- `[NOVO]` Na transferência, as Oportunidades abertas da Conta e suas Propostas passam ao novo Vendedor. Oportunidades fechadas (ganhas ou perdidas), suas Propostas e Comissões ficam com o antigo.
- `[NOVO]` Conta criada ou importada pelo Admin fica sem responsável até ele atribuir.

#### FR-6: Importação de Contas por planilha

Admin importa até 1.000 Contas de um Excel, com prévia e relatório de erros.

- `[EXISTE]` A importação recusa arquivos com mais de 1.000 linhas.
- `[MUDA]` O mapeamento de colunas é manual. O mapeamento por IA e a leitura de cartão CNPJ saem da release 1.
- `[EXISTE]` Linha inválida é listada com o motivo e não impede as demais.

#### FR-7: Sugestão de Contatos a partir do e-mail

- `[EXISTE]` Remetentes do Outlook do Usuário viram sugestões. O Usuário pode aprovar (vincula à Conta), rejeitar ou ignorar para sempre.
- Depende de FR-33. Se FR-33 sair (P6), FR-7 sai junto.

### 4.3 Leads [SIMPLIFICAR]

#### FR-8: Cadastro de Leads

- `[MUDA]` Só os campos previstos no contrato são aceitos; campo extra é rejeitado com erro.
- `[MUDA]` A lista mostra a mudança logo após salvar, sem recarregar a página.
- `[MUDA]` A tabela de Leads passa a ser criada pelas migrations.

#### FR-9: Conversão de Lead

Realiza UJ-1.

- `[EXISTE]` A conversão cria Conta, Contato e Oportunidade numa única operação; se uma parte falha, nada é criado.
- `[EXISTE]` Repetir a conversão não duplica registros.
- `[MUDA]` A Conta criada pela conversão é um cliente novo.

### 4.4 Oportunidades e funil [MANTER — núcleo]

#### FR-10: Funil em quadro e lista

Realiza UJ-1 e UJ-3.

- `[EXISTE]` As etapas e probabilidades são fixas. `[MUDA]` A tela de Configurações deixa de oferecer reordenação de etapas.
- `[MUDA]` Oportunidade aberta parada na mesma etapa aparece como estagnada. O prazo é configurado pelo Admin; o padrão é 14 dias.
- `[MUDA]` O filtro de período usa um critério único em todo o sistema: Oportunidade ganha ou perdida conta pela data real de fechamento; aberta, pela data prevista. O fuso é America/Sao_Paulo.

#### FR-11: Itens da oportunidade

Realiza UJ-1.

- `[EXISTE]` O preço é calculado como custo ÷ (1 − margem). Também existem pacotes, opcionais, recorrência mensal, moeda BRL ou USD e Distribuidor por Item.
- `[MUDA]` Item sem margem não recebe margem inventada: o sistema exige o valor. Hoje existe um fallback de ×1,5.
- `[MUDA]` Margem de 100% ou mais é recusada.
- `[MUDA]` Item fora do catálogo exige que o Vendedor escolha a categoria (hardware, software ou serviços). Hoje conta como hardware.

#### FR-12: Importação de itens de cotação

Vendedor importa itens de uma cotação em Excel. Realiza UJ-1.

- `[EXISTE]` Linha inválida é listada com o motivo.
- `[ASSUMPTION]` Item cujo Produto não está no catálogo entra como item avulso na Oportunidade, sem criar Produto.
- `[MUDA]` A leitura de PDF ou imagem por IA sai da release 1.

#### FR-13: Ganhar Oportunidade

Realiza UJ-1.

- `[EXISTE]` O ganho exige Evidência de fechamento anexada e ao menos um Item válido. Sem isso, o sistema diz o que falta.
- `[EXISTE]` O ganho gera um Pedido por Distribuidor, de acordo com o Tipo de faturamento.
- `[EXISTE]` Não é possível criar Oportunidade já ganha ou perdida, nem mudar para essas etapas sem a operação de fechamento.
- `[EXISTE]` Oportunidade ganha não volta para o funil. Venda marcada por engano é tratada pelo cancelamento (FR-43).
- O total do Pedido segue o FR-15.

#### FR-14: Perder Oportunidade

- `[EXISTE]` Perder exige motivo; os motivos aparecem no Painel.
- `[EXISTE]` Oportunidade perdida não reabre; abre-se outra (FR-44).

#### FR-43: Cancelar venda

- `[NOVO]` Uma opção nas Configurações define se uma venda ganha pode ser cancelada. Só o Admin altera a opção.
- `[NOVO]` O cancelamento pede o motivo, cancela os Pedidos da venda e a tira do atingimento de Meta, do Painel e da Comissão. Nada é apagado, e a auditoria registra quem cancelou.
- `[NOVO]` Só o Admin cancela. Venda que o cliente já pagou, mesmo em parte, não pode ser cancelada.
- `[ASSUMPTION]` A opção começa desligada.

#### FR-44: Clonar Oportunidade fechada

- `[NOVO]` Uma Oportunidade ganha ou perdida pode ser clonada. A cópia nasce aberta, na primeira etapa, com a mesma Conta e os mesmos Itens, sem Evidência, Pedidos, Comissão nem Propostas.

#### FR-15: Fonte única do Valor da oportunidade

Uma única regra no back calcula o Valor da oportunidade. Funil, fechamento (total do Pedido), Painel, previsão e Comissão usam essa regra.

- `[NOVO]` Antes de unificar, testes de caracterização congelam o que o sistema calcula hoje em cada lugar (NFR-19).
- `[MUDA]` Hoje há três regras: o funil soma itens não opcionais e multiplica a recorrência mensal por 12; o fechamento soma quantidade × preço; as métricas de produto ignoram a recorrência.
- `[MUDA]` Regra única (P2, respondida em 2026-12-11): o valor é a soma de tudo o que foi vendido, não importa como será pago. Item mensal conta 12 meses. Item opcional entra só se foi comprado; ao ganhar, o Vendedor marca quais opcionais o cliente comprou.
- Comissões já pagas não mudam.
- `[NOVO]` Depois da unificação, uma Oportunidade ganha mostra o mesmo valor no funil, no Pedido, no Painel e na base da Comissão (SM-3).

`RiskRadar` e `DealDoctorFinal` não foram verificados no código. `[ASSUMPTION]` Saem se não tiverem uso comprovado.

### 4.5 Propostas [SIMPLIFICAR + FUNDIR Portal]

#### FR-16: Editor de proposta

Realiza UJ-1.

- `[EXISTE]` O editor tem seções (capa, visão geral, hardware, software, investimento, diferenciais, confidencialidade, notas) e histórico de versões.
- `[MUDA]` O número da Proposta é único na Organização, e o número da versão é único na Proposta. O banco impede duplicidade.
- `[MUDA]` A Proposta usa a marca e os dados da Organização, sem texto fixo no código.
- `[NOVO]` A versão marcada como aceita não pode ser editada nem excluída.

#### FR-17: Exportação da proposta

- `[EXISTE]` A Proposta é exportada em PDF, DOCX e PPTX.
- `[MUDA]` O PDF passa a ser gerado só no servidor; o PDF gerado no navegador sai.

#### FR-18 e FR-19: Link público, assinatura online e portal [RETIRADOS]

Retirados em 2026-12-11 por decisão do dono.

- `[MUDA]` Saem o Link público, a assinatura online e o portal do cliente. Links já emitidos param de funcionar.
- `[MUDA]` O aceite do cliente entra como Evidência de fechamento por arquivo anexado.
- `[ASSUMPTION]` Assinaturas já registradas são preservadas como histórico.
- O Vendedor envia o PDF ao cliente e anexa o aceite.

### 4.6 Pedidos, notas e parcelas [MANTER]

#### FR-20: Ciclo do Pedido

Realiza UJ-2.

- `[EXISTE]` O ciclo é: pedido gerado → NF emitida → entregue → cliente pagou → distribuidor pagou → comissão paga.
- `[MUDA]` O Pedido avança uma etapa por vez, na ordem, sem pular. Só Operações ou Admin avançam.
- `[ASSUMPTION]` Pedido fora do fechamento só pode ser criado por Admin, em casos excepcionais.
- `[EXISTE]` Pedido só pode ser excluído enquanto é rascunho.

#### FR-21: Formulário do Distribuidor

- `[EXISTE]` Operações baixa o formulário de pedido Ingram (Excel) a partir do Pedido.
- `[EXISTE]` O limite é de 8 itens por formulário.
- Há outros Distribuidores, cada um com um formulário próprio. Os modelos ainda não foram enviados; entram quando o dono enviar (P5).

#### FR-22: Nota fiscal

- `[EXISTE]` Anexar NF (XML ou DANFE em PDF) lê o número e os boletos e muda o Pedido para "NF emitida".

#### FR-23: Parcelas e pagamentos

- `[EXISTE]` Cada Parcela tem valor, vencimento e status: pendente, pago ou parcial.
- `[ASSUMPTION]` "Parcial" guarda o valor recebido e o saldo.

#### FR-24: Alertas de Pedido parado

- `[EXISTE]` O sistema destaca:
  - Pedido em "pedido gerado" há 3 dias ou mais (alerta alto depois de 7 dias);
  - Pedido em "NF emitida" há 5 dias ou mais sem entrega;
  - Parcela vencida;
  - Pedido sem movimento há 10 dias ou mais.
- `[MUDA]` A regra dos alertas sai do front e passa ao back.
- `[MUDA]` Parcela paga em parte e vencida também alerta.
- `[MUDA]` O Admin configura os prazos; os valores acima são o padrão.

#### FR-45: Alertas criados por pessoas

- `[NOVO]` O Vendedor cria os próprios alertas.
- `[NOVO]` O Admin cria alertas de monitoramento dos Vendedores.
- `[NOVO]` O alerta do Vendedor é um lembrete com data, ligado a Conta ou Oportunidade. O alerta de monitoramento avisa o Admin quando um Vendedor passa de N dias sem movimentar uma Oportunidade.

#### FR-25: Checklist de entrega no Pedido

- `[MUDA]` A passagem técnica vira o Checklist de entrega do Pedido, com responsável obrigatório e validação de Organização.
- `[MUDA]` O Admin configura os itens do checklist por tipo de venda. Os 5 itens atuais são o padrão. Mudar o modelo não altera checklists já criados.
- `[NOVO]` Os tipos de venda são hardware, software e serviços.
- `[ASSUMPTION]` Venda mista junta os itens dos tipos presentes.
- `[EXISTE]` O termo de aceite em PDF continua. `[MUDA]` Ele passa a ser gerado no servidor.

Em todo o módulo: `[MUDA]` falhas mostram o motivo real, não uma mensagem genérica.

### 4.7 Comissões, metas e planejamento [SIMPLIFICAR]

#### FR-26: Metas por Vendedor

- `[EXISTE]` Admin define Metas por Vendedor e período. Vendedor vê só as próprias.
- `[NOVO]` O sistema mostra quanto da Meta foi atingido, contando a venda na data em que é fechada.

#### FR-27: Regras de comissão

Admin configura as regras de cada Vendedor.

- `[EXISTE]` A fórmula atual é o critério de aceite:
  - margem = (preço − custo) × quantidade, × 12 se o Item for mensal;
  - margem líquida = margem × (1 − dedução);
  - Comissão = margem líquida × alíquota.
- `[EXISTE]` A alíquota depende da categoria (hardware, software, serviços) e da classificação da Conta (nova ou base).
- `[EXISTE]` A dedução padrão é 21%. Ela varia com o imposto; 21% fica como padrão por enquanto.
- `[MUDA]` Quando não há regra, a alíquota é 10% (hoje 2%). Não é um piso.
- `[MUDA]` Vale a regra do dia da venda: mudar regras depois do fechamento não altera a Comissão daquele Pedido.
- `[MUDA]` Cliente novo é o que está na primeira compra; o sistema determina isso sozinho.
- `[MUDA]` O arredondamento é no centavo, meio centavo para cima, só no resultado final.

#### FR-28: Extrato de comissões

Realiza UJ-3.

- `[EXISTE]` Vendedor vê o próprio extrato; Admin e Operações veem o de todos.
- `[MUDA]` O extrato substitui a aba Comissões de Vendas, que duplicava este conteúdo.

#### FR-29: Fonte única da Comissão

Realiza UJ-2 e UJ-3.

- `[MUDA]` A Comissão é calculada por Pedido, com as regras do dono da Oportunidade, não as de quem está logado.
- `[MUDA]` Existe um único registro de "paga". Hoje há dois, um na Oportunidade e outro no Pedido, que podem divergir.
- `[MUDA]` A Comissão fica elegível quando o cliente paga a primeira NF.
- `[MUDA]` Operações ou Admin marcam como paga, depois que o Distribuidor paga a Infodive.
- `[MUDA]` A Comissão é paga inteira, de uma vez, mesmo com Parcelas do cliente em aberto.
- `[EXISTE]` Marcar como paga congela o valor; mudar as regras depois não o altera.

#### FR-41: Comissão prevista

Realiza UJ-1.

- `[MUDA]` A Oportunidade e o cabeçalho do funil mostram a Comissão prevista. Ela usa o mesmo cálculo do FR-29 e as regras do dono da Oportunidade.

#### FR-39: Campanhas

- `[EXISTE]` Admin cria Campanhas com período e objetivo. Vendedores acompanham o progresso.
- `[MUDA]` A tabela de Campanhas passa a ser criada pelas migrations.
- `[MUDA]` A Campanha soma na Comissão conforme a regra dela: percentual extra num Produto ou bônus em dinheiro por bater um objetivo.
- `[EXISTE]` O Vendedor vê só a própria contribuição.

#### FR-40: Planejamento financeiro

- `[EXISTE]` Admin monta Cenários (custos, headcount, Metas) e aplica um Cenário para distribuir Metas entre Vendedores por pesos.
- `[MUDA]` O cálculo sai do front e passa ao back.

### 4.8 Painel [FUNDIR dashboard e relatórios]

#### FR-30: Painel único

Realiza UJ-3.

- `[EXISTE]` O Painel mostra:
  - indicadores do período;
  - funil;
  - previsão de 3 meses (valor × probabilidade);
  - desempenho por Vendedor;
  - motivos de perda;
  - os 5 Produtos mais vendidos;
  - tarefas.
- `[MUDA]` Cada papel vê o escopo definido no FR-3.
- `[MUDA]` Os números usam FR-10 (período), FR-15 e FR-29, e são calculados no servidor, sem recálculo no navegador.

#### FR-31: Exportação CSV

- `[EXISTE]` O CSV é exportado com proteção contra fórmulas maliciosas, no escopo do FR-3.

### 4.9 Atividades [SIMPLIFICAR]

#### FR-32: Tarefas e lembretes

- `[MUDA]` Vendedor vê e apaga só as próprias Atividades.
- `[MUDA]` As sugestões geradas por regra (data de fechamento vencida, Oportunidade estagnada) aparecem como **lembretes**, sem rótulo de IA.
- `[EXISTE]` Aceitar um lembrete cria a Atividade, e lembretes expiram.

### 4.10 E-mail [SIMPLIFICAR]

#### FR-33: Caixa de e-mail do Outlook

- `[EXISTE]` O Usuário lê e responde e-mails do Outlook dentro do CRM. O conteúdo não é gravado no banco.
- `[MUDA]` Há um único ponto de conexão, que reaproveita o login Microsoft quando possível.
- `[MUDA]` Desconectar revoga o acesso, não só apaga cookies.
- `[MUDA]` Toda rota de e-mail confere a origem da requisição.
- `[NOTE FOR PM]` Se o Outlook bastar, esta funcionalidade sai inteira, junto com FR-7 (P6).

### 4.11 Catálogo e tabela de custo [MANTER + FUNDIR]

#### FR-34: Catálogo com referência de custo

Admin mantém o catálogo e importa a Tabela de custo do fornecedor numa mesma área.

- `[EXISTE]` A importação aceita até 500 linhas, em BRL ou USD, e é idempotente.
- `[EXISTE]` O histórico das importações não pode ser alterado.
- `[MUDA]` As cinco ações legadas de Produto que só respondem "desabilitado" saem.

### 4.12 Configurações [SIMPLIFICAR]

#### FR-35: Configurações enxutas

Admin edita os dados da Organização (nome, logo e identidade usados na Proposta) numa só tela.

- `[MUDA]` Saem o botão "Alterar logo" sem ação, a aba Segurança vazia e a gravação em dobro.
- `[MUDA]` "Último acesso" mostra o último login real.

### 4.13 IA [RELEASE 2]

#### FR-36: IA desligada na release 1

- `[MUDA]` Nenhuma funcionalidade chama IA externa. As flags `CRM_ALLOW_EXTERNAL_*` ficam desligadas, e as rotas de IA ficam inacessíveis.
- `[MUDA]` Cada uso atual de IA sai ou ganha um caminho manual (FR-6, FR-12).
- `[MUDA]` Nenhuma tela chama de "IA" algo que é regra fixa.

### 4.14 Automações [SIMPLIFICAR]

#### FR-37: Criação automática de tarefas

- `[EXISTE]` Quando uma Oportunidade é criada ou muda de etapa, o sistema cria uma Atividade, sem duplicar.
- `[MUDA]` Gatilhos e ações declarados que não existem saem da interface.
- Automação por tempo fica para a release 2.

### 4.15 Auditoria [MANTER]

#### FR-38: Trilha de auditoria

Ações sensíveis são registradas com quem, quando e o quê: login, mudança de papel, arquivamento, regras de Comissão, Comissão paga, fechamento, cancelamento de venda, transferência de Conta e exclusões.

- `[MUDA]` O registro é gravado na mesma transação da ação e não pode ser alterado nem excluído.
- `[EXISTE]` Só Admin consulta a auditoria.

### 4.16 Fora da release 1

Os itens abaixo saem da interface, do menu e das rotas e ficam registrados no backlog da release 2:

- Service Desk;
- omnichannel;
- gamificação;
- integrações, chaves de API e webhooks;
- contratos legais como módulo (o aceite do cliente acontece pela Proposta assinada);
- conciliação bancária e toda a IA;
- automação por tempo;
- pós-venda da Conta (P4).

Antes de retirar cada módulo:

- confirmar com os 6 Usuários que ninguém o usa;
- listar quais tabelas dele têm dados em produção.

`[ASSUMPTION]` Tabelas com dados não são apagadas na release 1. Código sem dados (`design-preview`, `/debug`, redirects antigos) é removido. `/api/health` fica.

## 5. Requisitos transversais

### 5.1 Segurança

- **NFR-1: Isolamento por Organização.**
  - Toda tabela tem RLS ligado, com política por Organização e grants mínimos.
  - O acesso a dados feito em nome do Usuário não usa a chave que ignora RLS. Exceções (scripts de operador, rotinas sem Usuário) ficam listadas e justificadas.
  - Um teste prova que um Usuário de outra Organização não lê nem grava nada.
- **NFR-2: Autorização em toda escrita.**
  - Toda rota e toda função do banco que grava verifica papel e dono conforme o FR-3.
  - Para cada domínio, um teste mostra um papel sem permissão sendo recusado.
- **NFR-3: Limite de requisições.** Excesso responde 429. `[ASSUMPTION]` Limites:
  - login: 10 tentativas por 15 minutos por IP.

  O limite é implementado sem serviço pago.
- **NFR-4: Entrada validada.**
  - Toda rota aceita só os campos do contrato.
  - Toda escrita autenticada confere a origem da requisição.
  - IP vindo de cabeçalho só é aceito de proxy confiável.
- **NFR-5: Chave vazada — ação imediata, fora do ciclo da release.** É feita por pessoa, não por agente, e precisa estar concluída antes de qualquer outro trabalho da release:
  - ~~pausar o projeto antigo~~ feito em 2026-12-07; os dados foram levados para a conta da empresa. Projeto pausado pode ser reativado: ele só é reativado depois de trocar a chave, e é excluído depois do aceite do banco novo;
  - confirmar que a Vercel usa só a chave do projeto novo;
  - pedir ao GitHub a remoção das refs de PR e dos caches que contêm a chave;
  - avaliar se houve acesso indevido no período da exposição.

  Nenhum segredo fica no repositório, em logs ou em fixtures.
- **NFR-6: Dependências.** Uma auditoria de dependências roda no CI e não pode apontar vulnerabilidade alta sem decisão registrada. O `xlsx` 0.18.5 precisa dessa decisão.
- **NFR-20: Funções privilegiadas.**
  - Toda função `SECURITY DEFINER` está inventariada e justificada.
  - Cada uma tem `search_path` fixo, filtra por Organização e não pode ser executada por `anon` nem `public`.
  - Uma verificação no CI, pelo catálogo do Postgres, não encontra função privilegiada fora do inventário.
- **NFR-21: Escrita só pelo back.** Os papéis `anon` e `authenticated` perdem INSERT, UPDATE e DELETE direto nas tabelas comerciais, depois que o código passar a gravar só pelo back. Um teste tenta gravar com `authenticated` e falha.

### 5.2 Banco de dados

- **NFR-7: Banco remodelado e reproduzível.**
  - As migrations do repositório criam do zero o schema-alvo completo, sem depender do fixture de QA.
  - Isso inclui as tabelas usadas pelo código que hoje não têm migration: Leads, Campanhas, documentos, versões de Proposta e passagem técnica, entre outras.
  - O schema-alvo corrige o modelo: chaves estrangeiras, constraints, índices, `organization_id` obrigatório, vínculo obrigatório entre usuário de autenticação e perfil, e papéis do FR-3.
- **NFR-8: Conferência pelo catálogo do banco.** O CI cria o banco pelas migrations e confere:
  - nenhuma tabela sem RLS;
  - nenhuma versão de migration duplicada;
  - nenhum perfil sem Organização possível.

  O banco de produção da release 1 é um **Postgres novo no Railway**, criado do zero só pelas migrations do repositório. Por isso o schema de produção é igual ao do repositório desde o primeiro dia. Depois de cada migration nova aplicada, o schema de produção é exportado e comparado, e a diferença precisa ser zero.
- **NFR-9: Correção de dados por script.** Depois da entrada em produção, toda correção de dados é feita por script com quatro etapas: planejar, aplicar, verificar e desfazer. Nunca à mão.
- **NFR-22: Banco novo começa limpo.** O banco atual só tem dados de teste (decisão do dono em 2026-12-08). Não há migração de dados: o banco novo nasce das migrations mais um seed idempotente com a Organização Infodive e os 6 perfis (nome, e-mail e papel). O seed roda em homologação e produção pelo humano, como `crm_ops`.

Nota: a estratégia de baseline e de aplicação em produção (sem reaplicar o histórico e sem editar migration aplicada) é decisão da arquitetura. Ver o `addendum.md`.

### 5.3 Qualidade e arquitetura

- **NFR-10: Uma fonte por regra.** Valor da oportunidade, preço por margem, Comissão, alertas de Pedido, probabilidades e métricas do Painel são calculados só no back. Onde a regra hoje vive numa função do banco, fica uma única implementação; ver o `addendum.md`.
- **NFR-11: Testes de comportamento.**
  - Toda regra do §4 tem teste que chama a função ou renderiza a tela.
  - Os testes que só procuram texto em código ou YAML são substituídos.
- **NFR-12: Erros honestos.**
  - A interface nunca mostra sucesso quando o servidor falhou.
  - Erro nunca aparece como lista vazia.
  - Estado vazio legítimo tem mensagem própria.
- **NFR-13: Design aplicado.**
  - Toda tela mantida segue o `DESIGN.md` e o `EXPERIENCE.md`.
  - O `tokens.css` é reescrito para refletir esse design.
  - Cada tela tem uma ação primária; ações de linha ficam no `RowActionsMenu`.
  - Botão sem ação não existe.
  - O dono aprova cada tela comparando com o protótipo.
  - `npm run lint:design-system` não pode piorar.
- **NFR-14: Acessibilidade.** Todo elemento interativo tem rótulo acessível e funciona pelo teclado nos fluxos de UJ-1 a UJ-3.
- **NFR-15: Plataforma.** Aplicação web para computador.
- **NFR-18: Fronteira entre back e front.**
  - Continua um único deploy na Vercel.
  - O front importa do back só `contracts/`.
  - `route.ts` só adapta a requisição.
  - Componentes e rotas não têm regra de negócio.
  - Tipos não são duplicados no front.
  - Uma verificação automática no CI barra violações.
- **NFR-19: Testes de caracterização antes de mexer no núcleo.** Antes de alterar FR-11, FR-13, FR-15, FR-27 e FR-29, testes congelam a saída atual com casos sintéticos representativos. Recalcular os Pedidos e Comissões existentes gera uma lista de diferenças para o dono revisar.

### 5.4 Operação e custo

- **NFR-16: Backup.** Existe backup do banco de produção, restaurado com sucesso ao menos uma vez antes da entrada em produção. O backup é um `pg_dump` agendado mais a cópia dos arquivos, enviados ao Backblaze B2.
- **NFR-17: Custo.** A arquitetura-alvo não adiciona serviço pago além dos já contratados (Vercel, Railway e Backblaze) sem aprovação do dono. A release 1 deixa de usar o Supabase.
- **NFR-23: Desempenho e feedback de carregamento.** Com o volume esperado da release 1 multiplicado por 10 (dados sintéticos), as listas, o Painel e a busca global respondem em até 1 s no servidor (p95, Postgres local). Toda tela mostra um estado de carregamento enquanto busca dados, e todo botão que grava fica desabilitado e indica o progresso até o servidor responder. Erro do servidor aparece como erro (NFR-12), nunca como lista vazia. (Incluído em 2026-12-14, `sprint-change-proposal-2026-12-14.md`.)

### 5.5 Checklist de correção de más práticas

Entregável para os épicos: cada item vira ao menos uma história, com teste.

| ID | Má prática atual | Corrigida por |
| --- | --- | --- |
| MP-1 | Chave `service_role` de produção vazada; projeto antigo no ar | NFR-5 |
| MP-2 | Schema que não pode ser recriado; tabelas só no fixture ou em lugar nenhum | NFR-7, NFR-8 |
| MP-3 | Migration que desliga RLS; versões duplicadas; arquivo "REVIEW ONLY" na pasta de migrations | NFR-7, NFR-8 |
| MP-4 | Acesso a dados do Usuário com chave que ignora RLS; isolamento só por filtro manual | NFR-1 |
| MP-5 | Escritas que só exigem sessão; menu sem filtro por papel; `PermissionGate` sem uso | FR-3, NFR-2 |
| MP-6 | `createLead` grava qualquer campo com a chave admin | FR-8, NFR-4 |
| MP-7 | Sem limite de requisições | NFR-3 |
| MP-8 | Origem da requisição conferida só no e-mail | NFR-4 |
| MP-9 | Funções `SECURITY DEFINER` sem revisão | NFR-20 |
| MP-10 | Escrita direta nas tabelas comerciais por `authenticated` | NFR-21 |
| MP-11 | Perfil sem Organização; divergência entre usuário de autenticação e perfil | NFR-7, FR-1 |
| MP-12 | Propostas com número e versão duplicados | FR-16 |
| MP-13 | Três regras de Valor da oportunidade; fallback ×1,5 | FR-11, FR-15, NFR-19 |
| MP-14 | Duas fontes de "comissão paga"; Comissão prevista com regras de quem está logado | FR-29, FR-41 |
| MP-15 | Regra de negócio em componentes e rotas (alertas, Painel, Planejamento) | NFR-10, NFR-18 |
| MP-16 | Front importa o back inteiro; ~25 re-exports de uma linha | NFR-18 |
| MP-17 | Erros mistos (exceção, `{success,error}`, lista vazia silenciosa) | NFR-12 |
| MP-18 | Testes que fazem grep em código e YAML | NFR-11 |
| MP-19 | Telas de fachada, botões sem ação, código morto, dependências sem uso | §4.16, NFR-13 |
| MP-20 | Token de acesso em cookie legível e cabeçalho sem uso; logout que não encerra a sessão | FR-2 |
| MP-21 | Senha mínima de 6 caracteres; proteção contra senhas vazadas desligada | FR-1 (a senha deixa de existir) |
| MP-22 | Sem backup comprovado | NFR-16 |
| MP-23 | Histórico de migrations divergente entre repositório e produção | NFR-8, NFR-22 (banco novo limpo) |

## 6. Restrições de trabalho

- **Reescrever por partes, nunca do zero.** O código pode ser reescrito para corrigir, simplificar ou rearquitetar, mas sempre a partir do que existe e preservando a regra de negócio que já funciona (NFR-19). O que está bom fica.
- **Banco atual é descartável.** O inventário de 2026-12-08 confirmou que o banco atual (Supabase, conta da empresa) só tem dados de teste. Ele não é origem de nada e é desligado na entrada em produção.
- **Produção é humana.** Agentes nunca aplicam migration nem rodam SQL em banco hospedado. A entrada em produção segue estes passos:
  1. criar os papéis (`bootstrap-roles.sql`) e aplicar as migrations como `crm_migrator`;
  2. conferir RLS, grants e funções privilegiadas pelo catálogo (NFR-8, NFR-20);
  3. rodar o seed (NFR-22) e conferir que os 6 entram pela Microsoft;
  4. criar o projeto novo na Vercel, apontado para o banco novo, e publicar;
  5. desligar o Supabase.

  Depois da virada, cada migration nova segue o roteiro do `docs/OPERATIONS.md`.
- **Trabalho concorrente.** O Leandro continua mexendo no código com IA. Toda mudança segue o `AGENTS.md` e entra por PR revisado, com um assunto por PR.
- **Documentação viva.** O `docs/OPERATIONS.md` é atualizado a cada mudança de estado de produção.

## 7. Não objetivos

- Não é produto multiempresa nem será vendido.
- Não terá app para celular.
- Não fará assinatura com certificado digital (ICP-Brasil).
- Não fará integração bancária nem com sistemas de Distribuidores; o Pedido segue por planilha.
- Não terá funil configurável.
- Não separa o back em outro serviço. A stack-alvo (Next.js na Vercel, Postgres e arquivos no Railway, backup no Backblaze) está no spine de arquitetura.
- O que saiu da release 1 está em §4.16.

## 8. Escopo e entrega

### 8.1 Escopo da release 1

- §4.1 a §4.15, incluindo Campanhas e Planejamento financeiro;
- a retirada dos módulos de §4.16;
- todo o §5.

**Nada escorrega:** se o escopo não couber em fevereiro de 2027, a data muda, não o escopo (decisão do dono).

### 8.2 Ordem

0. **Imediato, fora da release:** o restante do NFR-5. O inventário (§6) foi feito em 2026-12-08.
1. Backup (NFR-16) e testes de caracterização do núcleo (NFR-19).
2. Banco novo: schema-alvo nas migrations (NFR-1, NFR-7, NFR-8, NFR-20) e seed (NFR-22). A entrada em produção acontece quando o código da release estiver pronto.
3. Login Microsoft, cadastro dos 6 Usuários e matriz de papéis (§4.1).
4. Fontes únicas (FR-15, FR-29), fronteira entre back e front (NFR-18), escrita só pelo back (NFR-21) e retiradas (§4.16).
5. Design novo, tela a tela, começando pelo funil.

## 9. Métricas de sucesso

**Principais**

- **SM-1: Todos entram com a Microsoft.** Os 6 Usuários usam só o login Microsoft, com os próprios dados intactos. Valida FR-1.
- **SM-2: Banco recriável.** O CI cria o banco do zero e passa nas conferências do NFR-8. A comparação com produção dá zero diferenças. Valida NFR-7 e NFR-8.
- **SM-3: Um número só.** Em todas as Oportunidades ganhas, o valor no funil, no Pedido, no Painel e na base da Comissão é idêntico. Valida FR-15 e FR-29.
- **SM-4: Nenhuma tela de fachada.** Cada item do menu leva a uma tela com dados reais e ações que funcionam. Valida §4.16 e NFR-12.

**Secundárias**

- **SM-5: Segurança.** Zero tabelas sem RLS, zero escritas sem verificação de papel, nenhuma função privilegiada fora do inventário e chave antiga revogada. Valida NFR-1, NFR-2, NFR-5 e NFR-20.
- **SM-6: Fim da planilha paralela.** Operações e Admin acompanham 100% dos Pedidos e Comissões no CRM. `[ASSUMPTION]` Medido em março de 2027, conferindo os Pedidos do mês e perguntando aos dois. Valida FR-20 a FR-29.

**Contramétricas (não otimizar)**

- **SM-C1: Linhas apagadas.** Remover algo que alguém usa é pior do que manter código feio. Contrabalança SM-4.
- **SM-C2: Quantidade de testes.** Vale o comportamento coberto, não a contagem. Contrabalança NFR-11.

## 10. Perguntas em aberto

Cada pergunta tem um padrão provisório, para não travar o trabalho.

| # | Pergunta | Enquanto não houver resposta |
| --- | --- | --- |
| P4 | Alguém usa o pós-venda da Conta? | Sai da release 1. |
| P5 | Quais são os formulários dos outros Distribuidores? | Só o formulário Ingram. |
| P6 | A caixa do Outlook dentro do CRM é usada? | Fica (FR-33). |
| P11 | Como converter USD em BRL nos totais (câmbio fixo por Oportunidade ou do dia)? | Mantém o comportamento atual, coberto por NFR-19. |

Respondidas em 2026-12-11: P1a (21% como padrão), P1b (10%), P1c (meio centavo para cima), P1d (Campanha soma na Comissão) e P2 (FR-15). P9 deixou de existir com a retirada do link. As dúvidas D1 a D6, abertas na mesma rodada, também foram respondidas.

P3 (IA e LGPD) e P10 (dados dos módulos retirados) estão no backlog da release 2. P7 (agendador) foi decidida: a automação por tempo fica para a release 2.

## 11. Índice de suposições

- FR-2: a sessão expira com 8 horas de inatividade, máximo de 7 dias.
- FR-3:
  - Operações edita dados de faturamento da Conta;
  - só Admin mexe no catálogo;
  - só Admin exclui, e só registro sem vínculos.
- FR-12: Item de cotação sem Produto no catálogo entra como item avulso.
- FR-15: `RiskRadar` e `DealDoctorFinal` saem se não tiverem uso comprovado.
- FR-18: assinaturas já registradas são preservadas.
- FR-25: venda mista junta os itens dos tipos presentes.
- FR-43: a opção de cancelar começa desligada.
- FR-20: Pedido fora do fechamento só por Admin.
- FR-23: Parcela "parcial" guarda o valor recebido e o saldo.
- §4.16: tabelas com dados não são apagadas na release 1.
- NFR-3: valores dos limites de requisição.
- SM-6: forma de medição em março de 2027.
