# ADR 0433 — Auxiliares ocultos v1: visibilidade e regra no Escritório

- Status: **IMPLEMENTADO EM CÓDIGO (fatia somente leitura) / TESTES LOCAIS VERDES / PR ABERTO SEM MERGE**
- Data: 2026-12-28
- Base: `main` `1097f93bac73ecc6708f63f3ebd3b1a682310f85` (merge do #434)
- Estende: ADR 0413 (Escritório e modelo por agente), ADR 0415 (painel super admin v3), ADR 0432 (curadoria de plugins e cards)
- Decisão do Aranha (2026-12-27): cada funcionária contratada (Ana como CEO) pode ter até **2 auxiliares internos** sob ela no Paperclip, faz-tudo flexíveis moldados pelo ramo do cliente, não papéis fixos; visíveis para o Aranha no Escritório, invisíveis no app do cliente; teto de uso + auditoria; além do teto/sobrecarga, Ana sugere contratar uma funcionária visível; auxiliares nunca falam com dono/cliente final; Ana assina; se perguntarem, responder com verdade que existe ajuda interna.

## 1. Verificação viva do Paperclip (2026-12-28)

- Instância de produção `wandora-paperclip`, `GET /api/health` → `v2026.1221.0`, commit `f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7`.
- Tabela `agents` e resposta `GET /api/companies/:id/agents` expõem: `id`, `companyId`, `name`, `role`, `title`, `status`, `reportsTo` (coluna `reports_to`, UUID), `capabilities`, `adapterType`, `adapterConfig`, `metadata`, `orgChainHealth`; o detalhe `GET /api/agents/:id` também traz `chainOfCommand`. As tabelas `agent_instruction_heads`/`agent_instruction_revisions` existem, mas estão vazias em produção; a "alma/instruções" disponível hoje é `capabilities` (ou `metadata.pluginManagedAgent.instructions`, quando houver).
- O Paperclip já valida o vínculo de reporte: `orgChainHealth` aponta `missing_manager` (inclusive gerente de outra empresa), `cycle` e `terminated_ancestor`, e a retomada de agente com cadeia inválida é bloqueada.
- **Não existe no Paperclip flag nativa de "auxiliar", "oculto" ou "invisível"**. O vínculo confiável disponível hoje é `reportsTo` dentro da mesma empresa.
- Estado real na empresa Wandora (`b98e1128-54df-42ce-ac38-823162af3741`): Ana (`96aa56f8-2b85-4585-92ce-540d5e890daf`, `role=ceo`, raiz) com **2 agentes reportando diretamente a ela**:
  - `General` (`55053206-823e-4dc2-be61-23e1722af630`, `paused`, adapter `process`, sem `capabilities`, `metadata.setupAdapterPending=true`);
  - `Vendas` (`f3436782-2f14-4c7d-8c0b-08927c122c01`, `paused`, adapter `process`, `title=Especialista em Vendas`, `capabilities` com descrição do setor supervisionado, `metadata.mode=supervised`/`sector=vendas`).
  - Ambas com `reportsTo` = Ana e `orgChainHealth=healthy`.
- Não há `reports_to` cruzando empresas no banco vivo. As demais empresas têm apenas a Ana raiz (ou Ana E2E no fixture de teste), sem subordinados.

## 2. Identificação confiável e falha fechada (fatia v1)

- O coletor (`scripts/collect-paperclip-snapshot.mjs`) só marca `hierarchyObservable=true` quando **todos** os agentes válidos daquela empresa vieram do backend com a chave `reportsTo` presente e com valor `null` ou identificador seguro. Campo ausente ou inválido → `hierarchyObservable=false`.
- O loader do Escritório (`src/office.mjs`) deriva `auxiliaries` por empresa somente quando `hierarchyObservable=true`:
  - **funcionária** = agente raiz (`reportsTo=null`) da empresa;
  - **auxiliar interno** = agente da mesma empresa cujo `reportsTo` aponta diretamente para a funcionária;
  - **teto** = `AUXILIARY_CAP = 2`; `count > 2` marca `overCap=true` (sem esconder nem truncar a lista);
  - **não identificável** (nunca inferido): `reportsTo` apontando para agente ausente ou de outra empresa, ciclo na cadeia, profundidade maior que 1 (fora do modelo auxiliar direto) ou hierarquia não observável no snapshot.
- Se a identificação confiável não existir no backend, a lista de auxiliares fica vazia, o contador não é inventado e a UI mostra explicitamente "não identificável" com o motivo.
- Testes negativos cobrem: auxiliar fora do teto sinalizado; agente de outra empresa apontando para a funcionária de outra empresa não é contado nela; órfão, ciclo e profundidade 2 em lista de não identificados; snapshot sem `reportsTo` não infere vínculo; rota `/internal/v1/platform/office` sem token 401, token comum 403 e superadmin 200 com isolamento entre empresas.

## 3. Escritório (v1, somente leitura para superadmin)

- Na ficha da empresa, o painel **Funcionários** passa a mostrar, sob cada funcionária (raiz), uma seção **Auxiliares internos**:
  - nome, função/descrição (`title`/`role`), alma/instruções **resumidas** (até 160 caracteres de `capabilities`, com aviso honesto quando não há instrução registrada), modelo (herdado/omitido quando `null`) e estado (`idle`/`paused`/`error` etc.);
  - contador **x/2** com o teto explícito ("teto de 2 por funcionária") e selo "acima do teto" quando exceder;
  - nenhum botão de criar, editar, pausar ou ocultar auxiliar nesta fatia.
- Agentes em vínculo não identificável aparecem em bloco próprio **Vínculos não identificáveis** com o motivo, sem serem atribuídos a uma funcionária.
- O organograma só desenha a árvore quando a hierarquia é observável; caso contrário informa que a hierarquia não é identificável.
- Acesso continua sendo o do Escritório: Cloudflare Access em `control.wandora.com.br` + login de superadmin com JWT ES256 e subject na allow-list; a rota `/internal/v1/platform/office` já exige esse operador e o snapshot rejeita campos secretos (`secretId`, tokens, senha etc.). Nenhum token ou segredo entra em UI, log ou Git.

## 4. Desenho completo (próximas fatias, ainda NÃO implementado)

### 4.1 Criação de auxiliar (guardada, nunca automática)

- Somente superadmin, por ação auditada no Escritório (ou operação administrativa equivalente), nunca por criação automática da Ana ou de outra funcionária.
- Validações antes de criar no Paperclip: empresa e funcionária existem e estão ativas; funcionária é raiz identificável; `reportsTo` da funcionária é `null`; contagem atual de auxiliares diretos < 2; nenhum ciclo; mesma empresa; funcionária com pacote/plano que autorize a capacidade; nome/função/alma/modelo dentro dos limites; chave de modelo por referência de segredo do Paperclip, nunca em texto.
- Criação no Paperclip com `reportsTo` = id da funcionária e marcador explícito proposto em `metadata` (ex.: `wandora.auxiliary.v1` com funcionária, autor, data e empresa), para permitir reconhecer auxiliares mesmo se no futuro existirem outros subordinados comuns. Enquanto esse marcador não estiver implementado e verificado, a leitura continua usando `reportsTo` e qualquer ambiguidade falha fechada.
- Se o Paperclip recusar ou a guarda faltar, a ação para antes de escrever e informa o motivo; auditoria registra tentativa negada sem segredo.

### 4.2 Invisibilidade no app do cliente

- O Paperclip não tem flag de invisibilidade; a invisibilidade precisa ser garantida pela projeção/API do app do cliente (Wandora Core/Web), nunca apenas por CSS.
- Toda listagem, organograma, conversa, notificação, autoria e resposta exposta ao cliente deve excluir agentes marcados como auxiliares internos (e qualquer agente que não seja a funcionária contratada daquela empresa).
- Se a projeção não conseguir classificar com segurança (marcador ausente/ambíguo, vínculo inválido ou backend sem `reportsTo`), o app do cliente exclui o agente por padrão (fail-closed) e registra a inconsistência para o Escritório; jamais expõe um auxiliar por falta de dado.
- O Escritório e o Paperclip (admin) continuam vendo os auxiliares; o cliente final vê apenas a funcionária visível.

### 4.3 Nunca falar com dono/cliente final; Ana assina

- Auxiliares não têm conversa própria, não recebem mensagens externas e não podem usar ferramentas de envio (WhatsApp, Telegram, e-mail, etc.) nem escrita externa direta; ferramentas de mensageria e escrita ficam bloqueadas por política para auxiliares no gateway.
- Auxiliares só executam trabalho interno por delegação/orquestração da funcionária; toda resposta ao dono/cliente sai pela funcionária, que assina e assume a entrega.
- Se o dono/cliente perguntar se há ajuda interna, a funcionária responde com a verdade que existe apoio interno, sem fingir que é só ela nem expor dados internos do auxiliar.
- Ações de auxiliares que exijam aprovação continuam passando pela aprovação existente; auxiliar não aprova em nome do dono.

### 4.4 Teto de uso, sobrecarga e auditoria

- Teto de quantidade: no máximo 2 auxiliares diretos por funcionária; criação ou reativação além do teto é bloqueada e sinalizada no Escritório.
- Teto de uso: cada auxiliar tem orçamento/limite mensal (ex.: `budgetMonthlyCents` no Paperclip + medição de tokens/custo no Escritório/Core) e limite de execuções concorrentes; ao atingir o teto, o auxiliar para de aceitar novo trabalho e o Escritório mostra o estouro.
- Sobrecarga ou teto atingido: a funcionária não cria outro auxiliar sozinha; ela sinaliza ao Aranha e sugere contratar uma funcionária visível adicional.
- Auditoria append-only com quem (ator superadmin/funcionária), o quê (criar, editar alma/modelo, pausar, retomar, tentativa negada, estouro de teto, acesso), quando, empresa, funcionária e auxiliar; sem token, senha, `secretId` ou conteúdo de chave.

## 5. Não-objetivos desta fatia

- Não criar, editar, ocultar nem pausar auxiliares pelo Escritório nesta rodada.
- Não alterar o Paperclip, o schema do banco, a migração 021 ou a policy ELUS360.
- Não implementar ainda a projeção de invisibilidade no app do cliente nem o bloqueio de mensageria para auxiliares (desenho acima; próxima fatia com guardas e testes próprios).
- Não mergear nem implantar nesta rodada; CI verde no SHA exato e revisão/merge ficam para a rodada seguinte.
