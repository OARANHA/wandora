# ADR 0437 — Caixa de e-mail por funcionária atrás de adapter estreito no Core (fase 1: desenho + esqueleto simulado)

- Status: **DESENHO FASE 1 APROVÁVEL + ESQUELETO EM CÓDIGO (simulado, sem provedor real) / PR ABERTO SEM MERGE**
- Data: 2026-12-28
- Base: `main` `2e54f00fee05b81b073e93eae45a111219c315ef` (merge do PR #439)
- Estende: ADR 0036 (Capability Authority / Reuse Gate), ADR 0152/0153 (portabilidade do Paperclip), ADR 0416 (curadoria de plugins/pacotes), ADR 0418 (comunicação do dono), ADR 0435 (ficha de identidade no Escritório)

## 1. Problema e decisão

A funcionária digital (Ana e futuras) ainda não tem endereço de e-mail próprio. A frente pede identidade/e-mail da funcionária com **AgentMail como candidato de fase 1, atrás de um adapter estreito do Core**: provedor trocável, custódia de chave no Paperclip/secret, envio externo somente com aprovação **Ask first do dono**, leitura com limites e auditoria, isolamento por empresa, e **nada comprado, sem DNS, sem caixa real, sem credencial, sem envio**.

Decisão:

1. O Core define o contrato **Wandora-owned** de caixa de e-mail de funcionária (`EmployeeMailboxAdapter`) e é dono de identidade, vínculo empresa↔funcionária↔caixa, autorização, aprovação do dono, limites e auditoria.
2. O provedor (AgentMail na fase 2, ou outro) fica atrás de uma interface pequena (`EmployeeMailboxProvider`) e pode ser trocado sem mudar o contrato do produto.
3. **Fase 1 (este PR)** entrega apenas o desenho e o esqueleto executável: contrato, adapter e provedor **simulado em memória** (endereços no domínio reservado `simulado.wandora.invalid`, sem rede), com testes de isolamento, falha fechada sem provedor, auditoria de intenção de envio sem envio real e negativos.
4. Qualquer provedor real (incluindo AgentMail) permanece **não configurado e desligado** nesta fase; a flag é opt-in, o seletor aceita somente `simulated` e qualquer outro valor falha fechado. Chave de provedor não entra em env do Core.

## 2. Estado real verificado (2026-12-28, somente leitura)

### 2.1 Repositório e desenho existente

- Em `main 2e54f00f`, **não existe** design/ADR de caixa de e-mail de funcionária nem módulo de e-mail no Core. As menções anteriores tratam a caixa como fora de escopo: ADR 0422 (provisionamento pós-checkout, "caixa de e-mail da funcionária" fora), ADR 0431 (perfil no checkout, fora), ADR 0416/0418 (AgentMail/Resend fora dos pacotes). `docs/vivo` lista "caixa de e-mail própria da Ana" como não ativa.
- O Escritório (ADR 0435) mostra identidade por funcionária/agente em blocos (quem é, alma/instruções, pode/não pode, modelo, custo, estado, última atividade), mas **não tem campo nem estado de e-mail** no coletor (`collect-paperclip-snapshot.mjs`), no loader (`office.mjs`) nem no snapshot vivo.

### 2.2 Paperclip ao vivo (`v2026.1221.0`, commit `f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7`)

Consulta somente leitura no container de produção `wandora-paperclip` (banco embedded), sem escrita:

- **Empresa Wandora** `b98e1128-54df-42ce-ac38-823162af3741`: 3 conexões de ferramentas, nenhuma de e-mail (`Wandora ELUS360 Read-Only V1`, plugin `ELUS360`, `Stripe for the organization`). `company_secrets` com nome/descrição de e-mail: **0**.
- Tabelas de canal de e-mail nativas: `email_endpoints=0`, `email_sends=0`, `email_messages=0`. Nenhuma caixa, envio ou recebimento.
- Agentes (estado pós-merge do #439): Ana `ceo`/`idle` com `canCreateAgents=true`; Vendas e General `paused`, `canCreateAgents=false`, `canAssignTasks=false` persistido, `canCreateSkills=true`.
- Entradas descobertas no catálogo de ferramentas com nome/título de e-mail/Gmail: **0** (nada conectado).

### 2.3 Catálogo do Paperclip: conectores de e-mail que existem de fato

Fonte fixada `v2026.1221.0` (`f5ed6c4`) e catálogo observado vivo em 2026-12-28 em `apps/platform-admin/src/packages.mjs` (101 apps nativos + 1 plugin = 102 entradas):

- **AgentMail** — app `agentmail`, método `email-agent`, propósito **channel**, transporte `rest_api`, auth `api_key`, risco `S3`, posse `customer`, filtro de recurso `inbox`. É um **canal de e-mail nativo do Paperclip** com rotas próprias em `server/src/routes/email.ts`: `GET/POST /companies/:companyId/email/connections`, `POST .../connections/:connectionId/inspect`, `POST .../check-address`, `GET /companies/:companyId/email/inboxes`, `POST /companies/:companyId/email/inspect`, `POST /companies/:companyId/email/inboxes`, `POST /email/inboxes/:endpointId/control`, `POST /email/inboxes/:endpointId/reconnect`, `POST /companies/:companyId/email/send`, `GET /companies/:companyId/email/deliveries/:publicationId`, `POST .../deliveries/:publicationId/resolve`, `GET /companies/:companyId/email/tasks/:issueId`, `POST /api/chat-webhooks/agentmail/:publicId`. Tabelas: `email_endpoints`, `email_sends`, `email_messages`. Nada disso está ativo/configurado em produção hoje.
- **Resend** — app `resend`, método `mcp-oauth`, transporte `mcp_remote`, auth OAuth, risco `S4`, escopo `full_access` (inclui envio e remoção). Excluído dos pacotes (ADR 0416).
- **Gmail** — métodos `customer-read-oauth`/`customer-draft-oauth`/`customer-archive-oauth` e equivalentes `paperclip-*`, riscos `S3`/`S4`. Excluído/limitado na curadoria (ADR 0416/OAuth do cliente); não é caixa da funcionária.
- `packages.mjs` já exclui `agentmail`, `resend` e Gmail dos pacotes por segmento ("envio de mensagens exige gate próprio e não entra no pacote inicial").

## 3. Capability Authority / Reuse Gate (ADR 0036)

1. **Capacidade faltante**: identidade de e-mail da funcionária com leitura limitada e envio sob aprovação do dono, isolada por empresa, auditada e com provedor trocável.
2. **Componentes existentes**: o Paperclip v2026.1221.0 tem canal de e-mail nativo (AgentMail), conexões, caixa, webhook e envio; é um control plane operacional válido para transporte/estado de provedor. Mas esse canal é acoplado ao fluxo de tarefas/chat do Paperclip e à política de ações dele, não ao contrato do produto Wandora: aprovação canônica do dono (Ask first no Core, payload congelado com versão/hash, papéis `owner`/`admin`/`member`), isolamento por empresa, limites de leitura e auditoria do produto continuam sendo semântica Wandora.
3. **Autoridade por camada**: semântica e política = Wandora/Core; estado durável mínimo = vínculo empresa↔funcionária↔caixa, intenção de envio congelada, aprovação e auditoria no Core; custódia de chave = Paperclip/secret (ou arquivo de segredo do host), nunca no Core; execução de transporte = provedor (AgentMail candidato) atrás do adapter.
4. **Estado mínimo Wandora (fase 2)**: mapeamento estável (empresa, funcionária, endereço, status), referência opaca ao provedor (sem expor ID/segredo), intenção de envio + hash + aprovação + resultado/auditoria. Corpo de e-mail e threads continuam no provedor; não clonar a caixa no PostgreSQL da Wandora. Nesta fase 1 não há migração nem tabela nova.
5. **Adapter/contrato**: `apps/core/src/employee-mailbox/contracts.ts` + `adapter.ts` — tipos neutros de provedor, sem SDK, sem ID cru de provedor no contrato público, sem credencial em env do Core.
6. **Falha/substituição**: sem provedor configurado ou desligado → toda operação falha fechada (`provider-disabled`/`provider-not-configured`), auditando a negativa; provedor futuro lê credencial no momento da chamada via custódia; resultado incerto nunca é reenviado automaticamente.
7. **Duplicação?** **Não** construir caixa/MTA/SMTP próprio. O Core não implementa transporte de e-mail; apenas o adapter/contrato e a política. AgentMail nativo do Paperclip **não** é ativado nesta fase; a fase 2 decide se o provedor AgentMail será chamado pelo adapter do Core com chave em custódia do Paperclip (recomendado para manter semântica no Core) em vez de ativar o canal nativo como fluxo principal.

## 4. Desenho da fase 1

### 4.1 Contrato do adapter (Core)

Operações (todas exigem `organizationId` e `employeeId` válidos; toda negativa é auditada quando há escopo):

| Operação | Efeito na fase 1 | Garantias |
|---|---|---|
| `provisionSimulatedMailbox` | Cria caixa simulada em memória (`<local>@simulado.wandora.invalid`); idempotente para mesma empresa+funcionária+endereço | Recusa colisão de endereço entre empresas; `view` não expõe referência do provedor |
| `getMailbox` | Estado (`simulated`) ou `null` | Falha fechado se provedor não configurado/desligado |
| `readMessages` | Lê mensagens do provedor com `limit` padrão 20 e teto 50; cursor opaco; prévia limitada a 280 caracteres | Auditoria `mailbox.read`; empresa/funcionária confere no vínculo; provedor não pode devolver mais que o limite |
| `createSendIntention` | Congela destinatário único, assunto e texto exato em uma intenção `v1` com hash SHA-256; idempotência por chave | Sem aprovação nada sai; chaves extras (anexo, cópia, múltiplos destinatários) são recusadas (`unsupported-feature`); conflito de idempotência falha fechado |
| `confirmSend` | Só com aprovação de **dono** (`approverRole=owner`) da mesma empresa, mesmo `intentionId`, mesma versão e mesmo hash; uso único | Sem aprovação: `approval-required`; papel errado: `owner-approval-required`; hash/versão/empresa errados: `approval-mismatch`/`cross-organization-forbidden`; sucesso é auditado como `send-simulated` com `realSend=false` |

Códigos de erro tipados em `contracts.ts`; limites em constantes explícitas. O adapter nunca chama `fetch` na fase 1 e o provedor simulado não tem credencial.

### 4.2 Provedor trocável e fase 2

- Interface `EmployeeMailboxProvider`: `provisionMailbox`, `readMessages`, `deliverMessage`. O adapter só conhece essa interface; os testes provam substituição por um provedor customizado em memória.
- Provedor simulado: `createSimulatedEmployeeMailboxProvider` — 100% memória, domínio `.invalid`, sem socket, sem credencial; desaparece com o processo.
- Provedor real (fase 2, **não implementado aqui**): módulo próprio implementando a interface, escolhido por configuração explícita e revisado em PR separado; AgentMail é o candidato inicial por já ser canal suportado no Paperclip v2026.1221.0 (fatos §2.3). Nenhum SDK/HTTP de provedor entra no Core sem essa revisão.

### 4.3 Custódia da chave (Paperclip/secret)

- A chave do provedor **nunca** fica em variável de ambiente do Core, arquivo do repo, log, auditoria, snapshot ou banco Wandora. `resolveEmployeeMailboxConfig` **rejeita** qualquer variável `WANDORA_EMPLOYEE_MAILBOX_*_KEY|_TOKEN|_SECRET` preenchida.
- Na fase 2, a custódia fica no Paperclip (company secret / `secret_ref` já existente no control plane) ou em arquivo de segredo do host; o provider real resolve a credencial no momento da chamada por um resolvedor injetado e escopado por empresa. A chave não cruza o contrato retornado ao Web/app nem entra na auditoria.
- Provedor simulado não usa chave; rotação/revogação de chave será operação da fase 2 com pré-condição de revogar a anterior.

### 4.4 Envio somente com aprovação Ask first do dono

- O envio nasce como **intenção congelada** (destinatário único, assunto, texto exato, versão `v1`, hash). A aprovação é do papel `owner` daquela empresa, registrada com `approvalId`, `intentionId`, versão, hash e horário; qualquer alteração de um caractere muda o hash e invalida a aprovação anterior.
- Em fase 1 o "envio" confirmado é **simulado e não sai do processo** (`status: simulated-not-sent`, `realSend: false`); a auditoria registra a intenção, o hash, o destinatário mascarado e a decisão, nunca o corpo ou o assunto completos.
- Fora da fase 1 e do desenho mínimo: reenvio automático, retry após incerteza, aprovação por `admin`/`member`, delegação de aprovador, envio em lote, anexos, CC/BCC, templates e campanhas.

### 4.5 Leitura com limites e auditoria

- `limit` padrão 20, máximo 50; valor acima do teto é negado com auditoria (`read-limit-exceeded`); valor inválido falha (`invalid-payload`); cursor inválido do provedor falha (`invalid-cursor`); a resposta do provedor é truncada defensivamente ao limite e a prévia a 280 caracteres.
- Cada leitura bem-sucedida audita `mailbox.read` com empresa, funcionária, caixa, limite e quantidade devolvida. Conteúdo recebido é **dado não confiável**, nunca comando; sem exportação em massa, sem anexos e sem busca ampla nesta fase.

### 4.6 Isolamento por empresa

- Caixa é vinculada a `(organizationId, employeeId)`; toda operação resolve a caixa dentro desse escopo.
- Acesso de outra empresa → `cross-organization-forbidden` (auditado); mesma empresa, outra funcionária → `mailbox-not-in-scope`; caixa inexistente → `mailbox-not-found`. Aprovação de outra empresa também é recusada.
- Endereço simulado é único entre empresas no registro em memória; não há caixa global compartilhada nem fallback entre empresas. Em fase 2, credencial e conta do provedor serão escopadas por empresa.

### 4.7 O que fica fora da fase 1 (explícito)

- Qualquer chamada real a provedor (AgentMail, Resend, Gmail, SMTP/IMAP), compra de plano, domínio, DNS, verificação de domínio, caixa real, webhook de entrada, resposta automática.
- Ativar o canal nativo de e-mail do Paperclip ou instalar o conector AgentMail nos pacotes das empresas.
- Persistência durável/migração (tabela nova), rotas HTTP, integração com runtime/execução da Ana, anexos/CC/BCC/lote, exportação.
- Mudança na ficha do Escritório (fica para a fatia seguinte, §6), deploy, preço ou governança de IA, Stripe/caixa, migração 021 e policy ELUS360.

## 5. Esqueleto entregue neste PR

- `apps/core/src/employee-mailbox/contracts.ts`: tipos, limites, erros tipados, interface do provedor e formato de auditoria.
- `apps/core/src/employee-mailbox/adapter.ts`: `resolveEmployeeMailboxConfig` (opt-in, rejeita segredo em env, só `simulated`), `createSimulatedEmployeeMailboxProvider` (memória, sem rede), `createEmployeeMailboxAdapter` (adapter estreito com escopo, limites, aprovação e auditoria) e `createEmployeeMailboxAdapterFromEnv` (desligado por padrão, falha fechada sem provedor).
- `apps/core/test/employee-mailbox-adapter.test.ts` — 8 testes, 8 verdes localmente (Node 22.23.2), cobrindo:
  - configuração opt-in, provedor real/ausente falhando fechado e segredo em env proibido;
  - provisionamento simulado idempotente, endereço `.invalid` e view sem referência de provedor;
  - isolamento entre empresas e entre funcionárias, inclusive em leitura e aprovação;
  - leitura com limite padrão/teto, cursor, prévia truncada, auditoria e provedor substituível;
  - intenção congelada, ausência de aprovação, papel não-owner, hash/versão/intenção divergentes, uso único e confirmação simulada sem rede (`realSend=false`, `fetch` com contagem zero);
  - idempotência (mesma chave+payload reusa; payload diferente conflita);
  - negativos de destinatário, assunto, corpo, anexo/CC, escopo inválido e aprovação inválida;
  - estado simulado em memória e auditoria sem corpo/assunto/segredo.
- Nenhuma alteração em produção, Paperclip, Stripe, banco, migração 021, policy ELUS360, preço ou governança de IA; nenhuma credencial; nenhum gasto.

## 6. Próxima fatia registrada (não implementada aqui)

1. **Ficha do Escritório**: mostrar "E-mail da funcionária: não configurado" (ou "simulado, sem envio real") na ficha de identidade, falhando fechado se o dado não for legível. Exige coletor lendo estado de e-mail (somente GET no Paperclip ou projeção do adapter do Core), campo no snapshot e teste no loader/UI; fica fora deste PR para não inflar um PR de desenho/esqueleto de Core.
2. **Estado durável e rota**: aplicar o Reuse Gate antes de qualquer migração; persistir apenas vínculo mínimo, intenção, aprovação e auditoria, reutilizando o padrão canônico de proposta/aprovação existente; rota só depois de revisão própria.
3. **Provedor real em modo teste**: com autorização específica, chave em custódia do Paperclip/secret, resolvedor por empresa, sem compra/domínio/DNS e com envio real ainda desligado; depois avaliar ativação do envio com Ask first do dono em janela própria.

## 7. Riscos, limites e rollback

- O esqueleto não é uma caixa de e-mail real e não pode ser anunciado como disponível. Sem provedor configurado, o Core falha fechado; sem aprovação de dono com hash exato, nenhum envio é confirmado; mesmo confirmado, nada sai do processo na fase 1.
- Riscos residuais da fase 2 (fora deste PR): custo/plano do provedor, verificação de domínio/DNS, entregabilidade, webhook de entrada, vazamento de conteúdo em logs/auditoria, rotação de chave e comportamento de provedor em falha parcial (tratado como incerto, sem retry automático).
- Rollback deste PR: reverter o commit/branch; nenhum estado de produção, banco ou provedor foi tocado.

## 8. Verificação

- `apps/core`: `npm run typecheck`, `npm run build` e `node --import tsx --test --test-concurrency=1 test/employee-mailbox-adapter.test.ts` — **8/8 verdes** localmente (Node 22.23.2); `git diff --check` limpo.
- CI no SHA exato e `mergeable_state=clean` ficam para a rodada seguinte do Atlas; sem merge por este agente e sem deploy.
