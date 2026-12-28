# ADR 0435 — Ficha de identidade única no Escritório (v1)

- Status: **IMPLEMENTADO EM CÓDIGO (v1 no Escritório) / DESENHO PARA IDENTITY DO PAPERCLIP E RUNTIME / PR ABERTO SEM MERGE**
- Data: 2026-12-28
- Base: `main` `d6e7fd2ab45f066e5e325e6c0ac335726e679dca` (merge do #435; antes #434 `1097f93b`)
- Estende: ADR 0413 (Escritório e modelo por agente), ADR 0415 (painel super admin v3), ADR 0432 (curadoria de plugins e cards), ADR 0433 (auxiliares ocultos v1)

## 1. Correção de desenho do Aranha: fonte por dono, não no Escritório

A ficha do Escritório é **espelho somente leitura**, nunca uma segunda fonte de alma/identidade. A fonte depende de quem é o agente:

| Agente | Exemplo | Dono da alma/identidade | Quem consome no runtime | Onde aparece |
|---|---|---|---|---|
| Funcionária visível | Ana | Core / Wandora | Core/Wandora (alma da funcionária e orientações aprovadas) | App do cliente, ficha no Escritório (espelho); Paperclip continua organizando a empresa |
| Setor interno / auxiliar oculto | Vendas, General, futuros auxiliares | Paperclip (pacote de instruções gerenciado + `capabilities`/metadata do agente) | Adapter `wandora_mastra` entrega o pacote ao Core na execução; Core lê e usa sem persistir cópia na Wandora | Aba Identity do Paperclip, ficha no Escritório (somente super admin) |
| Escritório do Aranha | — | Nenhum (somente leitura) | Snapshot do Paperclip (e projeção do Core quando existir) | Ficha única legível para superadmin |

Consequências:

- A alma da equipe interna subordinada à Ana mora no **Paperclip**, não na Wandora. É a equipe dela lá dentro; a aba **Identity** do Paperclip tem que mostrá-la.
- A alma da Ana segue no **Core/Wandora**, com ficha no app do cliente; o Paperclip apenas organiza a presença dela na empresa.
- O **Escritório enxerga os dois mundos** (funcionária visível e agentes internos/ocultos) com a mesma ficha legível, para o superadmin.
- Nenhum texto de alma é copiado para o snapshot como "segunda fonte"; o snapshot leva apenas o texto legível e a origem para exibição.

## 2. Estado real verificado (2026-12-28, somente leitura)

Paperclip: `v2026.1221.0`, commit `f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7`. Empresa Wandora `b98e1128-54df-42ce-ac38-823162af3741`:

- **Ana** (`96aa56f8-2b85-4585-92ce-540d5e890daf`): raiz (`reportsTo=null`), `role=ceo`, `title=Comercial Digital`, `status=idle`, `adapterType=wandora_mastra`, modelo `deepinfra/deepseek-ai/DeepSeek-V4.1-Flash-1214`, `lastHeartbeatAt=2026-12-27T11:41:06.215Z`, `lastRunStatus=succeeded`, 271.616 tokens de entrada + 6.728 de saída, custo 0, `permissions={canCreateAgents:true, canCreateSkills:true}`, `access={canAssignTasks:true, taskAssignSource:ceo_role}`, `budgetMonthlyCents=0`, `capabilities="Atendimento comercial supervisionado pela Wandora."`, `metadata.pluginManagedAgent.pluginKey=wandora.organization-adapter-v1`, bundle `mode=null, files=[]`.
- **Vendas** (`f3436782-2f14-4c7d-8c0b-08927c122c01`): reporta à Ana, `role=general`, `title=Especialista em Vendas`, `status=paused`, `pauseReason=manual`, `adapterType=process`, `budgetMonthlyCents=0`, `permissions={canCreateAgents:true, canCreateSkills:true}`, `access={canAssignTasks:true, taskAssignSource:agent_creator}`, `metadata={mode:supervised, sector:vendas, reportsToRole:chefe-administrativa, runtimePending:wandora_mastra_sector_binding}`, `lastHeartbeatAt=null`, `capabilities="Setor de Vendas supervisionado: qualifica oportunidades, organiza propostas e recomenda próximo passo. Não envia mensagens, não promete desconto e não altera preço sem aprovação humana."`, bundle `mode=null, files=[]`.
- **General** (`55053206-823e-4dc2-be61-23e1722af630`): reporta à Ana, `paused`, `pauseReason=setup`, `adapterType=process`, `budgetMonthlyCents=0`, `permissions={canCreateAgents:true, canCreateSkills:true}`, `metadata={setupAdapterPending:true}`, sem `capabilities`, bundle vazio.

Por que a aba Identity do Paperclip vem vazia hoje:

1. A aba **Identity** do agente é a view `instructions` (`agent-detail-navigation.ts`: `{ value: "instructions", label: "Identity" }`).
2. Em `AgentDetail.production.tsx`/`AgentDetail.tsx`, a view só renderiza o editor de pacote quando `isLocal = getCapabilities(agent.adapterType).supportsInstructionsBundle` é verdadeiro; caso contrário mostra "Instructions bundles are only available for local adapters."
3. O adapter externo `wandora_mastra` não declara `supportsInstructionsBundle` em `createServerAdapter()`, então o servidor expõe `false`. Os agentes `process` (Vendas/General) também não declaram a capacidade.
4. Não há pacote materializado nesses agentes (`mode=null, files=[]`; `agent_instruction_heads` vazio em produção). O que existe hoje de alma legível é `capabilities`/metadata, que a UI não mostra na aba Identity.

## 3. Caminho mínimo para Identity e runtime sem duplicar fonte

### 3.1 Opções avaliadas

| Caminho | Como funciona | Prós | Contras | Veredito |
|---|---|---|---|---|
| **A. `wandora_mastra` declara `supportsInstructionsBundle: true` e lê o pacote para o Core** | O pacote gerencia `AGENTS.md` no Paperclip. O contrato de adapter externo já aceita `supportsInstructionsBundle`/`instructionsPathKey`; `buildAdapterCapabilities` passa a expor `true`; o heartbeat prepara a cópia de trabalho e injeta `runtimeConfig.instructionsFilePath`; a UI Identity mostra o editor. O adapter lê o arquivo indicado, calcula hash e envia no corpo HMAC `identity: {entryFile, contentHash, content}` (limite de tamanho) ao Core, que usa como instrução do agente na execução sem gravar cópia na Wandora. | Usa mecanismo nativo do Paperclip v2026.1221.0 (sem fork); Paperclip continua dono; Core executa lendo do pacote; Identity deixa de ficar vazia; hash/versão dão rastro de qual alma rodou. | Exige mudança no pacote do adapter e no contrato HMAC/Core em PR próprio; só vale para agentes com motor `wandora_mastra`; precisa validar limite de tamanho, hash e compatibilidade do payload assinado. | **Recomendado para agentes com motor** (próxima fatia). |
| **B. Patch upstream pequeno para separar "identidade no Paperclip" de "injeção no runtime"** | Em vez de `supportsInstructionsBundle` significar as duas coisas, adicionar uma capacidade/condição de identidade no Paperclip (ou tornar a aba Identity sempre legível para o agente) que mostre o pacote gerenciado mesmo quando o adaptador não o injeta, com aviso explícito "identidade registrada no Paperclip; sem motor que injete hoje". | Resolve Vendas/General/auxiliares sem motor sem trocar `adapterType`, sem fingir execução e sem duplicar fonte; mantém a alma no Paperclip; permite editar/versionar o pacote antes de existir motor. | Exige patch versionado em `integrations/paperclip/patches` sobre a fonte fixada `f5ed6c4`, revisão de testes da UI/servidor e futura avaliação upstream; não pode ir para produção sem autorização. | **Recomendado para agentes sem motor** (próxima fatia). |
| **C. Shim local / projeção apenas no Escritório** | Ler `capabilities`/bundle via API e mostrar na ficha externa; ou exibir `capabilities` na Identity sem pacote. | Zero patch no Paperclip; útil para o espelho do Escritório (esta v1). | Não cria pacote gerenciado/versionado; se virar fonte, mistura campos e é gambiarra; não resolve a aba Identity do Paperclip. | **Aceito só como espelho de leitura** (esta v1), nunca como fonte. |
| **D. Trocar Vendas/General para `wandora_mastra`** | Mudar `adapterType` para forçar a UI a mostrar o bundle. | Nenhum patch de UI. | Finge motor onde não há binding de setor; muda estado/execução e risco; não resolve permissões nem identidade. | **Rejeitado**. |

### 3.2 Desenho recomendado (A + B)

- **Paperclip é dono** do pacote gerenciado (`AGENTS.md` + arquivos versionados) dos agentes internos/auxiliares. A Identity do Paperclip mostra esse pacote em texto legível e permite edição conforme permissão; nada de `capabilities` como fonte paralela.
- **Core executa lendo do Paperclip**: o adapter `wandora_mastra` recebe a cópia de trabalho do pacote via `runtimeConfig.instructionsFilePath`, lê a entrada e envia `{entryFile, contentHash, content}` no corpo já autenticado por HMAC. O Core valida tamanho/hash e usa o texto como instrução do agente (base do runtime atual + identidade do agente), sem persistir alma na Wandora. Em falha de leitura/hash, falha fechado e não executa com alma velha ou vazia.
- **Agentes sem motor** (`process`, como Vendas/General hoje) têm a mesma identidade no Paperclip via opção B (aba Identity lê o pacote; execução não ocorre porque não há motor/binding), preservando o estado real "sem motor" na ficha.
- **Escritório espelha**: lê o snapshot (bundle quando houver, senão `capabilities` com origem declarada) e mostra a mesma ficha para funcionária visível e agentes internos/ocultos; não escreve alma.

## 4. Ficha única no Escritório (v1 implementada neste PR)

Para **todo agente da empresa**, a ficha em `Funcionários` mostra, em blocos legíveis e sem bloco `<pre>`/TXT cru:

1. **Quem é**: nome, papel (`title`/`role`), a quem reporta (nome do gestor no snapshot ou "sem gestor (funcionária raiz)"), selo de tipo (`Funcionária visível` / `Agente interno`) e de origem (`Core/Wandora` ou `Paperclip`).
2. **Alma/instruções em texto legível**: texto do pacote do Paperclip quando existir, senão `capabilities`/identidade de plugin, com a origem explícita; ausência vira mensagem honesta, nunca texto inventado.
3. **Pode / não pode**: permissões reais do snapshot (`canCreateAgents`, `canAssignTasks`) e regras de setor interno (não fala com cliente final, não envia mensagens externas, não aprova em nome do dono). Quando falta o dado, diz que não foi informado.
4. **Modelo, ferramentas/plugins e custo**: modelo/adapter, custódia da chave, tokens/custo/orçamento e conectores/plugins ativos da empresa (com aviso de que o vínculo individual por agente não é inferido no snapshot).
5. **Estado real**: `Ativo · ocioso`, `Ativo · executando`, `Pausado`, `Pausado · sem motor`, `Sem motor (process)` etc., com motivos em linguagem simples: pausa manual, orçamento mensal US$ 0,00, sem binding de setor no Core (`wandora_mastra_sector_binding`), setup do adaptador pendente, empresa pausada.
6. **Última atividade**: último sinal (heartbeat), último resultado de run e atualização da ficha; sem atividade registrada quando é o caso.

Regras de segurança e visibilidade:

- A rota `/internal/v1/platform/office` continua exigindo o operador superadmin (JWT ES256 + allow-list) atrás do Cloudflare Access; a ficha não cria rota pública nem nova ação de escrita.
- Auxiliares ocultos (ADR 0433) recebem a mesma ficha no Escritório, integrada à seção **Auxiliares internos** sob cada funcionária, visível apenas ao superadmin; nunca no app do cliente.
- O snapshot continua rejeitando campos secretos (`secretId`, tokens, senha etc.); nenhum token, segredo ou caminho interno do Paperclip entra na ficha ou no snapshot.
- Enquanto o pacote do Paperclip estiver vazio, a ficha usa `capabilities` e declara a origem; não afirma que existe bundle versionado.

## 5. Revisão de permissões do Vendas (achado desta rodada)

Estado vivo: `permissions.canCreateAgents=true`, `permissions.canCreateSkills=true`, `access.canAssignTasks=true` com `taskAssignSource=agent_creator`, em setor `paused`, supervisionado, com orçamento 0 e sem binding de setor no Core (`runtimePending=wandora_mastra_sector_binding`).

Recomendação:

- Setor interno supervisionado **não deve criar agentes nem atribuir tarefas**. Criar agente e definir escopo passa pela Ana (ou superadmin) e respeita o teto de 2 auxiliares por funcionária (ADR 0433); atribuir tarefa a um setor interno deve passar pela Ana/superadmin.
- Remedição proposta (em fatia autorizada própria, nunca silenciosa nesta PR): aplicar `canCreateAgents=false` e `canAssignTasks=false` no Paperclip, revogar `agents:create`/`tasks:assign` do principal e confirmar o estado efetivo lido de volta. Atenção: em `v2026.1221.0`, `buildAgentAccessState` ainda reporta `canAssignTasks=true` por `simple_default` para membro ativo sem grant explícito; se o valor efetivo continuar verdadeiro, é necessário patch upstream de negação explícita (ou ajuste de membership) antes de declarar a restrição aplicada.
- Enquanto a correção não for aplicada, a ficha **sinaliza** `permissionReview.needed=true` com o alerta "Revisar permissões: setor interno supervisionado não deve criar agentes nem atribuir tarefas; isso passa pela Ana e pelo teto de auxiliares." O estado real e a permissão atual continuam visíveis; nada é escondido.
- Ana (`role=ceo`) mantém `canCreateAgents`/`canAssignTasks` verdadeiros como funcionária visível; a contratação de auxiliares continua limitada pelo teto e pela ação auditada do Escritório.

## 6. Prova desta v1

- Testes locais (`apps/platform-admin`, Node 22.23.2, **39/39 verdes** após rebase sobre o #435) cobrem:
  - ficha da **Ana** (fonte Core, ativa/ociosa, tokens 278.344, último sinal/run, permissões de CEO, sem alerta de revisão);
  - ficha do **Vendas** (fonte Paperclip, interna, alma legível de `capabilities`, estado `Pausado · sem motor`, motivos pausa manual + orçamento US$ 0,00 + sem binding de setor no Core + adapter process, alerta de permissão excessiva, sem atividade);
  - coletor lendo detalhe/permissões/acesso/orçamento/sinais/bundle do Paperclip sem vazar segredo ou caminho interno;
  - snapshot com bundle gerenciado usando o texto do pacote como alma e `instructionsOrigin=paperclip-bundle`;
  - página do Escritório contendo a ficha e sem bloco `<pre>` de TXT cru.
- Nenhuma alteração em produção, Paperclip, adapter, Core, permissões, Stripe ou banco; nenhum gasto.

## 7. Limites e próximos passos (não implementados nesta PR)

- Não alterar o adapter `wandora_mastra`, o Core, o fork do Paperclip nem dados vivos nesta rodada; as opções A e B ficam desenhadas para PRs próprios com testes e autorização.
- Não criar/editar/hierarquizar auxiliares ocultos aqui; isso pertence à ADR 0433 e à fila de revisão do Atlas.
- Não projeto ainda a alma da Ana a partir do Core via API dedicada; a v1 mostra o resumo espelhado disponível no snapshot com origem declarada. A projeção Core → Escritório entra quando houver adapter/rota de leitura autorizada.
- Sem merge e sem deploy; CI verde no SHA exato e revisão ficam para o Atlas.
