# ADR 0468 — E-mail da funcionária: inventário da fase 1 e primeira fatia AgentMail atrás do adapter (configuração desligada)

- Status: **DESENHO APROVÁVEL + PRIMEIRA FATIA EM CÓDIGO COM INTEGRAÇÃO DESLIGADA POR PADRÃO / PR ABERTO SEM MERGE**
- Data: 2026-12-30
- Base: `main` `3077b69d7e1efd6e46975ff221dd7f522ecb5338`
- Estende: ADR 0437 (desenho e esqueleto simulado da caixa de e-mail), ADR 0036 (Capability Authority / Reuse Gate), ADR 0442 (projeção somente leitura da ficha de identidade)

## 1. Missão e decisão

O pedido recebido (Atlas, contexto do Aranha em 2026-12-30) é: inventariar o adaptador de e-mail simulado existente e desenhar/entregar a primeira fatia da integração **AgentMail atrás dele**, com **fail-closed**, **envio somente com aprovação do dono**, **assinatura declarando funcionária digital supervisionada** e **auditoria sem PII**, em PR com CI verde, sem merge, sem deploy, sem envio real fora do teste e sem gasto.

Decisão desta fatia:

1. O contrato do produto continua **Wandora-owned** (`EmployeeMailboxAdapter` + `EmployeeMailboxProvider`) e a semântica de escopo, aprovação, limites e auditoria continua no Core.
2. O provedor real **AgentMail** entra como módulo próprio (`apps/core/src/employee-mailbox/agentmail-provider.ts`) implementando a interface existente, sem SDK e sem tipo de provedor vazando para o contrato público.
3. A integração fica atrás de **configuração desligada por padrão**: dois interruptores explícitos (habilitar AgentMail e habilitar envio) e um resolvedor de credencial injetado por empresa. Sem credencial em custódia, nada é chamado; envio desligado recusa antes de qualquer requisição.
4. A assinatura de funcionária digital supervisionada é **anexada pelo adapter antes de congelar a intenção** (entra no texto exibido ao dono e no hash SHA-256 aprovado) e também é gravada como assinatura da caixa no AgentMail, como defesa em profundidade. O provedor recusa enviar texto sem essa assinatura.
5. Auditoria não recebe corpo, assunto, endereço completo, nome de exibição, token, referência de provedor ou ID de mensagem do provedor; destinatário é mascarado como `x***@***`.
6. Nesta fatia **não há chamada real ao AgentMail**: a chave não está disponível na via aprovada de custódia deste agente no momento da execução. Os testes usam transporte falso injetado e chave sintética; `globalThis.fetch` real é proibido nos testes.

## 2. Inventário do adaptador simulado existente (estado real em `main 3077b69d`)

Arquivos em `main`:

- `apps/core/src/employee-mailbox/contracts.ts`: contrato neutro de provedor.
- `apps/core/src/employee-mailbox/adapter.ts`: configuração, provedor simulado em memória e adapter.
- `apps/core/test/employee-mailbox-adapter.test.ts`: 8 testes da fase 1.
- `docs/decisions/0437-employee-mailbox-agentmail-phase1-v1.md`: desenho da fase 1.
- Consumo atual: `apps/core/src/runtime/main.ts` cria o adapter a partir de env com auditoria no-op para a projeção interna; `apps/core/src/supervision/owner-console-services.ts` e `apps/core/src/office-identity-services/projection.ts` só aceitam caixa `simulated` com endereço `.invalid`.

Contrato da fase 1 (tudo em memória, sem rede e sem credencial):

| Operação | Garantia existente |
|---|---|
| `provisionSimulatedMailbox` | Cria `<local>@simulado.wandora.invalid`; idempotente para mesma empresa+funcionária+endereço; colisão de endereço entre empresas é recusada; `view` não expõe referência do provedor |
| `getMailbox` | Devolve `simulated` ou `null`; falha fechado sem provedor |
| `readMessages` | `limit` padrão 20, teto 50; cursor opaco; prévia limitada a 280 caracteres; audita `mailbox.read` com limite e quantidade devolvida |
| `createSendIntention` | Congela destinatário único, assunto e texto em intenção `v1` com hash SHA-256; idempotência por chave; anexos/CC/BCC e campos extras recusados |
| `confirmSend` | Só com aprovação `owner` da mesma empresa, mesmo `intentionId`, versão e hash; uso único; na fase 1 só simula (`realSend=false`) |
| `listSimulatedMailboxes` | Projeção somente leitura das caixas `.invalid` para a ficha do Escritório |

Configuração da fase 1: `WANDORA_EMPLOYEE_MAILBOX_ENABLED` (padrão `false`), `WANDORA_EMPLOYEE_MAILBOX_PROVIDER` aceitando somente `simulated`; qualquer variável `WANDORA_EMPLOYEE_MAILBOX_*_KEY|_TOKEN|_SECRET` preenchida é rejeitada. Qualquer provedor real cai em `provider-not-configured`.

Lacunas que esta fatia resolve para o provedor real:

1. Não havia implementação de provedor real nem seleção fail-closed de `agentmail`.
2. O provisionamento simulado fixava endereço `.invalid`; era preciso separar o provisionamento gerenciado (endereço definido pelo provedor) sem quebrar o caminho simulado.
3. Não havia assinatura obrigatória de funcionária digital supervisionada no corpo congelado.
4. A auditoria mascarava apenas o início do local-part e preservava o domínio completo; o destinatário mascarado passa a ser `x***@***`.
5. Resultado incerto de envio podia ser reconfirmado manualmente; agora a intenção incerta fica bloqueada para nova tentativa.

## 3. Fatos do AgentMail conferidos em documentação oficial (2026-12-30)

Fontes lidas: `https://docs.agentmail.to/llms.txt`, `quickstart.md`, `api-reference/inboxes/create.md`, `api-reference/inboxes/get.md`, `api-reference/inboxes/messages/list.md`, `api-reference/inboxes/messages/send.md` e `openapi.json`.

- API em `https://api.agentmail.to`, versão `/v0`, autenticação `Authorization: Bearer <token>`.
- Criar caixa: `POST /v0/inboxes` com `username`, `domain` (opcional; padrão `agentmail.to`, exige domínio verificado), `display_name`, `client_id`, `signature` (`InboxSignature.text`, até 1.000 caracteres; o AgentMail não duplica a assinatura quando o corpo já a contém) e `metadata`; resposta traz `inbox_id` e `email`.
- Enviar: `POST /v0/inboxes/{inbox_id}/messages/send` com `to`, `subject`, `text` (e opcionais `cc`, `bcc`, `html`, `attachments`, `headers`, `track_opens`, `labels`); resposta traz `message_id` e `thread_id`.
- Listar mensagens: `GET /v0/inboxes/{inbox_id}/messages` com `limit` e `page_token`; resposta traz `messages`, `next_page_token`; cada item traz `message_id`, `from`, `to`, `subject`, `preview`, `timestamp`, `labels`, entre outros.
- O endpoint de envio **não declara `Idempotency-Key`** no OpenAPI (a chave aparece só em `rotate-secret` e delete de evento de calendário). Portanto não há garantia de idempotência do provedor para envio; a proteção contra duplicidade fica no adapter: intenção de uso único, decisão registrada e bloqueio de nova tentativa após resultado incerto, sem retry automático.

## 4. Desenho da integração AgentMail

### 4.1 Configuração fail-closed (desligada por padrão)

| Variável | Padrão | Efeito |
|---|---|---|
| `WANDORA_EMPLOYEE_MAILBOX_ENABLED` | `false` | Interruptor mestre; `false` → `provider-disabled` em toda operação |
| `WANDORA_EMPLOYEE_MAILBOX_PROVIDER` | vazio | `simulated` mantém a fase 1; `agentmail` exige o próximo flag; outro valor → `provider-not-configured` (`provider-unsupported`) |
| `WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_ENABLED` | `false` | Sem `true`, `agentmail` fica `provider-not-configured` (`agentmail-disabled`) |
| `WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SEND_ENABLED` | `false` | Sem `true`, `deliverMessage` recusa com `provider-send-disabled` antes de qualquer chamada; provisionar/ler continuam possíveis se o restante estiver configurado |
| Resolvedor de credencial injetado (`resolveAgentMailCredential`) | ausente | Sem resolvedor, o adapter falha fechado em `provider-not-configured`; o resolvedor recebe `{ organizationId }` e é chamado no momento da requisição (custódia Paperclip/secret por empresa) |

Variáveis `AGENTMAIL_*` ou `WANDORA_EMPLOYEE_MAILBOX_*` com sufixo `_KEY`, `_TOKEN`, `_SECRET` ou `_PASSWORD` são rejeitadas na resolução de configuração (`employee_mailbox_secret_in_env_forbidden`). A chave nunca entra em env do Core, arquivo do repositório, log, auditoria, snapshot ou banco Wandora.

### 4.2 Provisionamento gerenciado

Novo método `provisionManagedMailbox({ organizationId, employeeId, localPart, domain?, displayName? })`:

- valida escopo, local-part, domínio e nome de exibição;
- exige provedor não simulado; o caminho `provisionSimulatedMailbox` recusa explicitamente o provedor `agentmail` com `unsupported-feature`;
- envia `username`, `domain` (quando informado), `display_name` (quando informado), `client_id` determinístico derivado de hash de empresa+funcionária+local-part+domínio (sem UUID cru no corpo) e `signature: { text: EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE }`;
- aceita apenas resposta com `inbox_id` e `email` válidos, recusa endereço `.invalid` e colisão de endereço entre empresas/funcionárias; a referência do provedor fica só no registro interno e não aparece em `view`, retorno ou auditoria;
- a caixa criada aparece como `status: 'configured'`; `listSimulatedMailboxes()` continua devolvendo apenas caixas simuladas, então a projeção atual do Escritório não anuncia caixa real.

### 4.3 Leitura limitada

- `GET /v0/inboxes/{inbox_id}/messages?limit=<1..50>&page_token=<cursor>`; o teto e o cursor continuam validados no adapter.
- Direção (`inbound`/`outbound`) é derivada comparando o endereço de `from` com o endereço da própria caixa; nada é adivinhado por rótulo.
- A resposta é truncada defensivamente no adapter: prévia 280, assunto 998, `from`/`to` 320, `messageId` 256, `receivedAt` 64, até 10 destinatários.
- Falha do provedor vira erro estático sem corpo de resposta; o corpo upstream nunca é lido em resposta não-2xx.

### 4.4 Envio somente com aprovação e assinatura supervisionada

- `createSendIntention` continua congelando destinatário único, assunto e texto exato em `v1` com SHA-256 e idempotência. Antes de calcular hash/texto, o adapter anexa a assinatura fixa se ela ainda não estiver no texto:

  `—`
  `Esta mensagem foi escrita por uma funcionária digital supervisionada. O envio foi aprovado pelo responsável da empresa.`

- O dono vê e aprova exatamente o texto com a assinatura; qualquer alteração muda o hash e invalida a aprovação anterior.
- `confirmSend` continua exigindo `approverRole=owner`, mesma empresa, mesmo `intentionId`, versão `v1` e hash idêntico, com uso único.
- No provedor, `deliverMessage` recusa antes de qualquer chamada se `sendEnabled` não for `true` (`provider-send-disabled`) ou se o texto não contiver a assinatura (`invalid-payload`).
- A chamada real usa somente `{ to, subject, text }` (sem `cc`, `bcc`, `html`, anexos, `track_opens` ou `headers`).
- Falha de rede, resposta ilegível ou resposta 2xx sem `message_id` é tratada como incerto (`delivery-uncertain`); a intenção fica marcada como incerta e nova tentativa é bloqueada. Não há retry automático nem retry manual após incerteza.
- Sucesso real só é registrado depois de resposta 2xx com `message_id`; o resultado é `{ status: 'sent', realSend: true, intentionId, payloadHash, approvalId, approvedByRole: 'owner' }` sem ID do provedor.

### 4.5 Auditoria sem PII

- Eventos novos: `mailbox.send-sent` (sucesso real, `outcome=allowed`, `detail={ intentionId, payloadHash, approvalId, realSend: true }`) e o bloqueio `mailbox.send-blocked` com razão `provider-send-disabled`.
- `mailbox.provisioned`/`mailbox.provision-reused` de caixa gerenciada registram apenas `{ simulated: false, provider: 'agentmail' }`.
- `mailbox.send-intention-created` mantém apenas `intentionId`, `payloadHash` e `recipientMasked`; o mascaramento agora é `letra_inicial***@***`, sem domínio.
- `mailbox.read` mantém apenas `{ limit, returned }`.
- Erros do provedor são mensagens estáticas; corpo de erro upstream, nome de exibição, endereço completo, assunto, texto, token, `inbox_id` e `message_id` do provedor não entram em auditoria, retorno do adapter ou mensagem de erro.
- Testes varrem o JSON serializado da auditoria e falham se qualquer um desses valores aparecer.

## 5. O que esta fatia entrega em código

- `apps/core/src/employee-mailbox/contracts.ts`: assinatura fixa, status `configured`, resultado `sent` (`realSend: true`), códigos novos, ações de auditoria, entradas de provedor com `organizationId`/`localPart`/`domain`/`displayName`/`inboxAddress`.
- `apps/core/src/employee-mailbox/agentmail-provider.ts`: provedor AgentMail REST com transporte injetável, resolvedor de credencial por empresa, timeout de 15 s, `redirect: 'error'`, validação estrita de resposta, sem SDK, sem log de segredo/PII e sem leitura de corpo de erro.
- `apps/core/src/employee-mailbox/adapter.ts`: configuração estendida, `provisionManagedMailbox`, assinatura no texto congelado, bloqueio de retry após incerteza, provedor injetado e flag de envio.
- `apps/core/test/employee-mailbox-agentmail.test.ts`: 5 testes novos (configuração/segredo em env/falha fechada; provisionamento/leitura/auditoria sem PII; envio aprovado uma única vez com assinatura; incerteza sem retry e erro sem vazamento; fronteira do provedor exigindo assinatura e envio ligado).
- `apps/core/test/employee-mailbox-adapter.test.ts`: expectativas atualizadas para configuração AgentMail desligada, assinatura no texto congelado e mascaramento `x***@***`.
- CI existente: o job `Ana Core verifier` (`apps/core/scripts/verify-ana-v1.sh`) executa `test/*.test.ts` não integração; o novo arquivo `employee-mailbox-agentmail.test.ts` entra automaticamente na lista, sem workflow novo.

## 6. Limites explícitos e pendências

- **Chave AgentMail ainda não disponível na via aprovada deste agente.** Nada foi chamado de verdade: nenhum `POST /v0/inboxes`, nenhum envio, nenhum e-mail, nenhum gasto. A chave deve chegar por custódia aprovada (Paperclip company secret/arquivo de segredo do host) e ser exposta apenas ao resolvedor injetado; nunca por chat, Git ou arquivo do repositório.
- A execução local da validação foi feita na VPS do OpenBot (Linux, trabalho leve: clone raso + `npm ci` de `apps/core`), porque `E:\laboratorios` está no computador do Aranha e a Computer Use não está disponível nesta tarefa. Detalhes de disco na evidência JSON.
- Sem merge, sem deploy, sem produção alterada, sem caixa real, sem domínio/DNS, sem webhook, sem migração/tabela, sem rota HTTP, sem tela do Escritório, sem ativação do canal nativo de e-mail do Paperclip, sem Stripe e sem compra.
- Fora desta fatia: persistência durável de vínculo/intenção/aprovação/auditoria, rota autenticada, integração com o runtime da Ana, webhook de entrada, resposta automática, anexos/CC/BCC/lote/templates, UI e ativação em produção.
- Próxima fatia sugerida: ligar o resolvedor de credencial à custódia aprovada, rodar uma janela de teste sem envio externo real (somente caixa de teste sob domínio de teste) e depois avaliar envio real com aprovação do dono em PR/janela próprios.

## 7. Verificação local (VPS do OpenBot, Node v22.23.2)

- RED na base `3077b69d`: `employee-mailbox-agentmail.test.ts` falha por ausência do módulo do provedor (`evidence/red-agentmail.out`).
- GREEN com as mudanças: `npm run typecheck` exit 0; `npm run build` exit 0; testes focados (agentmail + adapter + office identity) 19/19; suíte unitária completa do Core (51 arquivos, 225 testes) 225/225; `git diff --check` limpo.
- Testes de integração com banco não foram executados localmente (sem PostgreSQL local); o CI Core os executa com banco do job.
- Nenhuma chamada de rede a `api.agentmail.to`; `fetch` global substituído por espião nos testes e transporte falso injetado.
