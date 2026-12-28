# ADR 0438 — Canal do dono no WhatsApp (fase 1: desenho + esqueleto simulado no Core)

- Status: **DESENHO FASE 1 APROVÁVEL + ESQUELETO EM CÓDIGO (simulado, sem provedor Meta) / PR ABERTO SEM MERGE**
- Data: 2026-12-28
- Base: `main` `78a1fdb7bd4f79c7b29a0ba88797303d3d04444f` (merge do PR #440)
- Estende: ADR 0036 (Capability Authority / Reuse Gate), ADR 0168 (portabilidade), ADR 0418 (comunicação do dono), ADR 0430 (fila de aprovações), ADR 0434 (documentação viva), ADR 0437 (padrão de adapter simulado do Core)
- Desenho de produto de referência: `docs/` local da rodada (tarefa `bdbf461c`), Parte I — canal do dono pelo WhatsApp

## 1. Problema e decisão

O dono ainda não tem canal pelo WhatsApp para **vincular o próprio número** e **decidir propostas congeladas** com texto exato. A frente pede a menor fatia ponta a ponta testável **sem envio real e sem credencial Meta**:

1. O Core é dono do contrato do vínculo dono↔número (código de uso único, hash em repouso, TTL, tentativas limitadas, revogação, isolamento por empresa) e do comando de decisão (`APROVAR`/`RECUSAR <código>` ligado à intenção congelada/versão/hash já existente).
2. **Não criar segundo estado de aprovação.** A decisão do WhatsApp delega a um port (`OwnerApprovalDecider`) que, numa fatia futura, chama o caminho canônico já existente (`HumanSendProposalService` com `work_proposals`, `human-send-confirmation-v2` e `proposal-send:<id>`). Na fase 1 só existe decider simulado em memória.
3. O transporte WhatsApp (Meta Cloud API no futuro) fica atrás de `OwnerWhatsappTransportProvider`; a fase 1 só aceita `simulated`, sem rede e sem credencial.
4. Fail closed: sem provedor configurado nada envia nem aceita comando; número não vinculado, código expirado/reusado, empresa cruzada, papel errado, grupo/áudio e excesso de tentativas falham fechado com auditoria sem PII (número mascarado/hash, nunca número completo, código ou texto em auditoria).

## 2. Estado real verificado (2026-12-28, somente leitura em `main 78a1fdb7`)

Evidência sanitizada: `docs/decisions/evidence/0438-owner-whatsapp-live-state.json`.

### 2.1 Repositório e código existente

- **Não existe** módulo, rota, tabela ou ADR de canal do dono no WhatsApp em `main 78a1fdb7` (`git ls-files` com `owner-whatsapp|owner_channel|owner-channel`: 0).
- **Identidade e papéis**: `wandora.membership_role` é enum `owner|admin|member`; `wandora.users`, `wandora.organizations` e `wandora.memberships` são a base de identidade (migração 001). O app usa Supabase Auth e o Core resolve o usuário interno.
- **Aprovações já existentes**:
  - Fila real de respostas supervisionadas (#428, commit `15a7e11`): `HumanSendProposalService` em `apps/core/src/supervision/human-send-proposal.ts` com `listPendingApprovals`, `sendProposal`/`rejectProposal`, versão de confirmação `human-send-confirmation-v2` (`sha256:<hex>`), idempotência `proposal-send:<proposalId>` e registro em `wandora_private.outbound_attempts`.
  - Rotas Core em `apps/core/src/runtime/human-supervision.ts`: `/api/v1/organizations/:org/work/:workItemId/proposals/:proposalId/send|reject` e `/api/v1/organizations/:org/approvals` (fila Paperclip).
  - Ponte Paperclip Ask first (#431, `ce8344e`; #432, `1c42a58`) para escrita de CRM ELUS360, com allowlist de ferramentas e decisão nativa; o envio supervisionado e a ponte Paperclip seguem com flag desligada em produção (relatório de deploy sobre `349c1ad1`).
  - O serviço canônico existente aceita `owner` **e** `admin`; a v1 do canal do dono restringe o vínculo e a decisão a **somente `owner`**, sem alterar o contrato do app.
- **Mensageria existente**: `apps/messaging-gateway` só fala Evolution API 2.3.7 (`evolution-jwt.ts`, `normalize-evolution-inbound.ts`, `outbound.ts`), como gateway de clientes do tenant. Em `apps/core/src/runtime/gateway-ingress.ts` e `/internal/v1/gateway/inbound`, o envelope é `InboundTextEvent` com `connectionId`, `sender` E.164 e texto, por conexão da empresa; não há assinatura de webhook Meta Cloud API, verificação de número do dono nem canal 1:1 separado do canal de clientes.
- **Migrações**: 21 arquivos até `20260927_021_elus360_test_provisioning_v1.sql`; nenhuma migração nova neste PR (migração 021 e policy ELUS360 intactas).
- **Documentação viva**: `docs/vivo/CHANGELOG.md` lista canal do dono/Telegram/áudio como não iniciados; `docs/vivo/01-dono/README.md` diz que a fila unificada de Aprovações ainda não está em produção.

### 2.2 O que foi conferido como ausente (e não é reimplementado)

- Não existe `owner_channel_binding`, código de vínculo, tabela de códigos nem rota de webhook do dono: a fase 1 mantém tudo em memória no adapter, sem persistência.
- Não existe nativo do Paperclip/ELUS360 para "dono aprovar pelo WhatsApp": o pedido do desenho é explícito em não improvisar escrita de CRM por WhatsApp na v1. O canal só decide proposta canônica `send-text` pelo port do Core.
- Não usar a instância Evolution de laboratório como base multi-cliente do canal do dono (ADR 0418 e desenho de produto: número dedicado, separado do canal de clientes).

## 3. Capability Authority / Reuse Gate (ADR 0036 e ADR 0168)

1. **Capacidade faltante**: vínculo verificado dono↔número WhatsApp (com revogação) e comando de decisão `APROVAR`/`RECUSAR` sobre proposta congelada, sem criar um segundo fluxo de aprovação.
2. **Reuso obrigatório**: proposta canônica (`wandora.work_proposals` + `human-send-confirmation-v2` + `proposal-send:<id>`) e `HumanSendProposalService` já existentes; auditoria do Core; `audit_action` existente quando houver persistência futura. O Paperclip continua sendo control plane nativo de Ask first de escrita de CRM, **fora** da v1 do WhatsApp.
3. **Autoridade por camada**:

| Camada | Autoridade | Não faz |
|---|---|---|
| App (Supabase Auth) | Login, iniciar/revogar vínculo, escolher a empresa ativa, decidir no app | Não cria estado paralelo de aprovação |
| Core | Vínculo dono↔número, papel `owner`, códigos, hash, TTL, tentativas, decisão, isolamento e auditoria | Não implementa transporte WhatsApp nem clona dados do provedor |
| Messaging Gateway (futuro) | Assinatura de webhook, entrada/saída e idempotência de transporte | Não decide política, papel nem proposta |
| Provedor Meta Cloud API (futuro) | Entrega de mensagens e posse do número | Não é fonte de identidade nem de aprovação |
| Proposta canônica existente | Versão/hash/texto congelado, envio único com aprovação | Não é substituída por objeto novo do canal |

4. **Estado mínimo Wandora (fatia futura, não criado aqui)**: vínculo (empresa, usuário, hash do número, mascarado, status, revogado em), códigos de vínculo/decisão (hash, finalidade, TTL, estado, vínculo), ligação da decisão à proposta + versão + hash + id da mensagem; auditoria no padrão existente; corpo/texto congelado permanece na proposta canônica, não é duplicado nem logged.
5. **Adapter/contrato**: `apps/core/src/owner-whatsapp-channel/contracts.ts` + `adapter.ts`, sem SDK, sem ID cru de provedor no contrato público, sem topologia de rede.
6. **Falha/substituição**: sem provedor configurado ou qualquer valor diferente de `simulated` → todas as operações falham fechado (`provider-disabled`/`provider-not-configured`) auditando a negativa; provedor e decider são trocáveis por injeção; resultado incerto nunca é reenviado automaticamente.
7. **Duplicação?** **Não** construir segundo fluxo de aprovação nem transporte próprio de WhatsApp. O Core apenas define o contrato, a política e o esqueleto simulado; o transporte real e o decider real entram em fatias próprias.

## 4. Contrato do vínculo dono↔número

### 4.1 Fluxo

```text
App (dono autenticado) → Core cria código de vínculo (TTL 10 min, hash em repouso)
Dono envia no WhatsApp 1:1 "CONECTAR <código>" ao número oficial da Wandora
Core confere: código não usado/não expirado, limite de tentativas, usuário ativo, empresa ativa,
              papel owner, número ainda não vinculado, usuário sem outro vínculo ativo
Core cria binding ativo (empresa ↔ usuário ↔ hash do número) e responde confirmação (simulada na fase 1)
```

### 4.2 Regras verificáveis

- **Código**: 8 símbolos em `XXXX-XXXX` (alfabeto sem caracteres ambíguos, ~40 bits; substitui o exemplo ilustrativo de 6 dígitos do desenho para resistir a força bruta), uso único, TTL `10 min`, armazenado somente como `sha256(código)`; o texto puro aparece uma vez na resposta para o app montar o `wa.me` e nunca em auditoria.
- **Tentativas**: 5 falhas por número em janela de `10 min` bloqueiam o remetente com `rate-limited` até a janela passar, sem consumir o código pendente nem revelar existência de código/empresa.
- **Só `owner`**: criar código, concluir vínculo, revogar e decidir exigem usuário ativo, empresa ativa e membership ativo com papel `owner`; `admin`/`member` falham com `owner-role-required`. O papel é reconferido no momento do vínculo e em **toda** mensagem.
- **Um número ↔ um usuário**: um número tem no máximo um vínculo ativo; um usuário tem no máximo um vínculo ativo (uma empresa ativa por vez). Novo vínculo para número ocupado falha `number-already-bound`; usuário já vinculado a outra empresa falha `user-already-bound`. Trocar de empresa exige revogar e vincular de novo pelo app.
- **Isolamento por empresa**: binding é `organizationId`-scoped; código pertence a uma empresa/usuário; comando de outra empresa falha `cross-organization-forbidden` antes de qualquer decisão.
- **Revogação**: somente `owner` da empresa do binding; binding revogado falha `binding-revoked` em comando e em novo cartão; revogação repetida é idempotente (`alreadyRevoked: true`). Número revogado não herda acesso.
- **Mensagens**: só conversa 1:1 e só texto; grupo falha `group-not-allowed`; áudio/imagem/vídeo/documento/reação falham `unsupported-message-kind`; qualquer texto fora do comando exato falha `invalid-command`.
- **Auditoria sem PII**: número sai sempre mascarado (`+55 •••• 0001`) e como hash `sha256:`; código, texto congelado e número completo nunca entram na auditoria.

## 5. Contrato do comando de aprovação

- **Formato exato**: `APROVAR <código>` ou `RECUSAR <código>`, em maiúsculas, com um único espaço e código no formato `XXXX-XXXX`. "Ok", "pode", emoji, áudio, reação, minúsculas, espaços extras ou texto adicional não decidem.
- **Ligação à intenção congelada**: o cartão recebe `workItemId`, `proposalId`, `proposalVersion` (o `sha256:` canônico já existente, `human-send-confirmation-v2`), `exactText` e destinatário mascarado; o adapter calcula `payloadHash = sha256(exactText)` e vincula o código a empresa + binding + proposta + versão + hash.
- **Texto exato preservado**: o texto é guardado íntegro em UTF-8 (quebras de linha, acentos e emoji preservados), sem truncamento; acima de 4.096 caracteres o cartão falha fechado (`text-too-long`) e manda decidir no app. A auditoria registra apenas `payloadHash` e contagem de caracteres.
- **Código de decisão**: uso único, TTL `30 min`, hash em repouso, retornado uma vez no cartão; cartão novo para a mesma proposta invalida o código pendente anterior (`approval-code-superseded`), equivalente à edição/versão nova que invalida o código antigo.
- **Ordem de checagem (falha fechada antes de escrita)**: provedor configurado → mensagem 1:1 de texto → replay idempotente por `messageId` → limite de tentativas → formato do comando → número vinculado e binding ativo → usuário/empresa/membership `owner` → código existente, mesma empresa/binding, não expirado/superseded/reusado → só então consome o código e chama o decider uma única vez.
- **Idempotência e competição**: replay do mesmo `messageId` devolve o mesmo resultado (`replayed: true`) sem chamar o decider nem enviar de novo; mesmo código em mensagem nova falha `approval-code-already-used`; se a proposta já foi decidida no app/decider, o resultado é `already-decided` com a decisão vigente, sem reenvio nem sobrescrita; recusar não envia nada; aprovar depois de recusar devolve `already-decided`.
- **Resultado incerto**: se o decider falhar após consumir o código, o estado fica `uncertain`, o comando seguinte falha `decision-uncertain`, não há retry automático e o código não é reutilizado.
- **Decider**: port `OwnerApprovalDecider` (`approve`/`reject`) com `organizationId`, `workItemId`, `proposalId`, `proposalVersion`, `payloadHash`, `exactText`, ator `owner`, binding e `inboundMessageId`. A fase 1 implementa só `createSimulatedOwnerApprovalDecider` em memória. Na fatia real, o adapter chama `HumanSendProposalService` (mesma versão/hash e `proposal-send:<id>`) e o ator `owner` já foi validado antes da chamada.
- **Auditoria**: `owner-channel.decision-simulated` com proposta, versão, hash, decisão, `realSend: false` e `replySimulated`; nunca texto, código ou número completo. `realSend` é sempre `false` na fase 1.

## 6. Esqueleto entregue neste PR

- `apps/core/src/owner-whatsapp-channel/contracts.ts`: tipos, limites, códigos de erro, auditoria sem PII, interface de provider, port do decider e tipos simulados.
- `apps/core/src/owner-whatsapp-channel/adapter.ts`:
  - `resolveOwnerWhatsappChannelConfig` (opt-in; rejeita credenciais `WANDORA_OWNER_WHATSAPP_*`, `WANDORA_META_*` e `WANDORA_WHATSAPP_*` com sufixo de segredo no env do Core; só aceita `simulated`);
  - `createSimulatedOwnerChannelDirectory`, `createSimulatedOwnerApprovalDecider`, `createSimulatedOwnerWhatsappProvider` (100% memória, sem socket, sem credencial);
  - `createOwnerWhatsappChannelAdapter` (vínculo, revogação, cartão, decisão com todas as guardas e auditoria);
  - `createOwnerWhatsappChannelAdapterFromEnv` (desligado por padrão, falha fechada sem provedor suportado).
- `apps/core/test/owner-whatsapp-channel-adapter.test.ts`: **11 testes**, cobrindo configuração/falha fechada, vínculo e replay idempotente, expiração/reuso/grupo/áudio/papel inativo/número e usuário duplicados, força bruta e janela de tentativas, isolamento por empresa + papel + revogação sem escrita, aprovação simulada com texto exato UTF-8 e zero `fetch`, recusa/`already-decided`, replay/reuso/expiração/versão superseded, negativos de comando e payload, incerteza do decider sem retry e provider substituível sem vazar referência.
- Nenhuma rota HTTP, tabela, migração, integração de runtime, credencial, chamada de rede ou envio real.

## 7. Fora desta fatia (próximas fatias, registradas)

1. **Persistência e rota HTTP**: migração própria mínima (vínculo, códigos com hash/TTL/estado, ligação da decisão) depois de novo Reuse Gate; rota autenticada no app para iniciar/revogar vínculo e webhook assinado; sem tocar migração 021/policy ELUS360.
2. **Decider real**: conectar o port ao `HumanSendProposalService` existente (mesma versão/hash, `proposal-send:<id>`, ator `owner`, auditoria `approval-decided`) e provar aprovação/recusa no app e no WhatsApp competindo pelo mesmo estado.
3. **Provedor real em modo teste**: Meta Cloud API atrás de `OwnerWhatsappTransportProvider`, número dedicado, verificação de assinatura do webhook, custódia de credencial fora do Core (Paperclip/secret), templates/janela de 24h; só com autorização específica e envio real ainda desligado.
4. **UI do app e Escritório**: tela de conectar/revogar WhatsApp (código + `wa.me`) e ficha do Escritório mostrando "não configurado / simulado sem envio real", falhando fechado se ilegível. Não incluída aqui para não inflar o PR de Core.
5. **Custos Meta, STT/voz, notificação proativa, templates e limites comerciais**: seguem o desenho de produto e só depois de medição/autorização própria.

## 8. Riscos, limites e rollback

- O esqueleto não é canal real: nenhum número é vinculado de verdade, nenhum cartão chega ao WhatsApp, nenhuma decisão altera proposta canônica ou tabela, e `realSend` é sempre `false`. Não anunciar como disponível.
- Riscos residuais da fatia real: persistência/atomicidade das transações, custódia de credencial Meta, verificação de assinatura e replay de webhook real, templates/janela de 24h, custo por mensagem, vazamento por logs de gateway e disputa de decisão app × WhatsApp. O contrato desta fatia já fixa ordenação, hash, idempotência e auditoria sem PII para receber essa implementação.
- Rollback deste PR: reverter o commit/branch; nenhum estado de produção, banco, Paperclip, Stripe, migração 021 ou policy ELUS360 foi tocado.

## 9. Verificação

- `apps/core`: `npm run typecheck`, `npm run build`, `node --import tsx --test --test-concurrency=1 test/owner-whatsapp-channel-adapter.test.ts` — **11/11 verdes** localmente (Node 22.23.2); `git diff --check` limpo.
- CI no SHA exato, `mergeable_state=clean` e sem merge por este agente ficam registrados no relatório da rodada; deploy não faz parte desta fatia.
