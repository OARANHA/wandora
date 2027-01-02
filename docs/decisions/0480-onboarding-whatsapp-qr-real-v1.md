# ADR 0480 — Onboarding passo 3: conexão real do WhatsApp por QR Code, vínculo confirmado pelo ELUS360 e auditoria

- Status: **PR candidato / sem merge e sem deploy**
- Data: 2027-01-02
- Base: `main 355e07322aa1f8f454f1281f0d582c217c21a64f` (merge do #488)
- Estende: ADR 0467 (passos 2 e 3 honestos/simulados), ADR 0470 (passos 4 e 5 simulados), ADR 0447 (Meu Escritório somente leitura)
- Não toca: os 4 PRs abertos do pacote de compatibilidade (#489/#495 na wandora, #11/#12 na WANDORA-SITE), ELUS360, Paperclip, Stripe, preço, governança de IA ou produção

## 0. Decisão em uma frase

O passo 3 do onboarding deixa de ser simulação: o Core inicia a sessão de WhatsApp via um contrato de provedor autenticado do ELUS360, devolve o QR Code real e só grava o vínculo — liberando **Continuar** — quando o ELUS360 confirmar `WORKING`; qualquer erro, timeout, credencial ausente ou ausência de vínculo mantém o passo bloqueado, e owner/admin pode revogar/desconectar com auditoria de quem conectou/quando.

## 1. Estado real conferido antes de codar

### 1.1 `office-connections` hoje (Wandora Core + Web)

- `apps/core/src/supervision/human-office-connections.ts`: leitura em transação `REPEATABLE READ READ ONLY`, vínculo ativo obrigatório, `whatsapp.state` derivado apenas de flag simulada (`simulated`) ou `not-configured`; nunca emitia `connected` real.
- `apps/web/src/officeConnections.ts`: normalizador estrito (empresa exata, quatro cartões, estados conhecidos); resposta inválida/empresa errada falha fechado.
- `apps/core/src/runtime/human-supervision.ts`: rota `GET /api/v1/organizations/:id/office-connections`; qualquer outro método 405.
- `apps/web/src/components/OwnerOnboardingWhatsappStep.tsx` (ADR 0467/0470): QR apenas simulado (`NENHUM QR REAL FOI GERADO.`), vínculo não gravado, `Continuar` desabilitado sem `connected`; passo obrigatório sem "Fazer depois".
- `apps/web/nginx.conf`: bridge exato da rota de leitura existente; `/api/` genérico fechado.

### 1.2 O que o ELUS360 já expõe de WhatsApp/WAHA por empresa

Conferido no código da `main` do ELUS360 (`08c7ebe87114c180eb1a6c25a5482baa3e77e92f`, igual à versão respondida ao vivo) e por sonda somente leitura:

| Superfície ELUS360 | Autenticação / escopo | O que permite | Limite para o onboarding da Wandora |
|---|---|---|---|
| `GET /api/v1/channel-sessions` | Sessão de navegador **ou** Bearer `dsk_…` via `resolveAuthDual`, escopo `mcp:read`, papel mínimo `viewer` (`lib/auth/portas-de-token/leitura.ts`) | Lista canais de mensagem não arquivados com `status`, `status_reason`, `last_health_check_at` | Só leitura; não inicia, não mostra QR e não desconecta |
| `GET /api/v1/channel-sessions/[id]` | Bearer `dsk_…` `mcp:read`, `viewer` | Health check ao vivo no WAHA e sincroniza status | Só leitura de um canal já existente |
| MCP `crm_get_channel_status` | Bearer `dsk_…`, papel `agent` + `mcp:read` (`lib/mcp/tools/operacao.ts`) | `id`, `display_name`, `status`, `status_reason`, datas | Só leitura; sem telefone, QR, criação ou desconexão |
| `POST /api/v1/onboarding/whatsapp/session`, `GET /api/v1/onboarding/whatsapp/qr`, `GET /api/v1/onboarding/whatsapp/session` | Cookie de sessão (`loadAuthUser`/`requireRole("admin")`), MFA e `requireSupportWrite` | Fluxo real de WAHA do onboarding do próprio ELUS360: cria/retoma sessão, faz proxy do QR PNG, consulta status | **Não aceita Bearer de integração**; rotas não estão nas portas de token |
| `POST /api/v1/channel-sessions`, `GET .../[id]/qr`, `POST .../[id]/reconnect`, `DELETE .../[id]` | Cookie de sessão + admin + MFA (`requireRole`) | Conectar, QR, reconectar e excluir/arquivar canal | **Não aceita Bearer**; em `channel-sessions` a porta de token cobre só os GETs |
| `POST /api/v1/channel-sessions/[id]/qr-risk-acceptance` e trava do QR | Sessão + admin + MFA; `aceiteDoRiscoRegistrado` exige `actor_user_id` em `api_audit_log` keyed por pessoa/sessão/hash | Registra aceite do risco por pessoa antes de emitir QR | Token de serviço não tem `actor_user_id`; exigiria decisão de segurança/auditoria própria |

Sondas ao vivo (2027-01-02 11:36 UTC, sem credencial e sem alterar estado):
- `GET https://elus.wandora.com.br/api/v1/health` → **200**, `status=healthy`, versão `08c7ebe87114c180eb1a6c25a5482baa3e77e92f`, checagens `supabase=ok`, `redis=ok`, **`waha=ok`**.
- `GET https://elus.wandora.com.br/api/v1/channel-sessions` → **401** `unauthenticated`.
- `GET https://elus.wandora.com.br/api/v1/onboarding/whatsapp/session` → **401**.
- `GET https://elus.wandora.com.br/api/v1/channel-sessions/x/qr` → **401**.
- Sem token por empresa não foi lido nenhum status/canal real; não há número nem QR de teste nesta rodada.

Conclusão: **o ELUS360 já tem WAHA saudável e leitura de status por token**, mas **não tem rota de máquina autenticada para iniciar a sessão, obter o QR e desconectar/revogar** o canal de onboarding de uma empresa. O contrato abaixo é o que falta do lado ELUS360; a Wandora foi implementada contra ele e falha fechada enquanto ele não existir.

### 1.3 Catálogo Paperclip ao vivo

- Sonda ao vivo desta rodada em `https://control.wandora.com.br/api/health` → **302** para Cloudflare Access; sem credencial de service token no host desta tarefa não foi possível reler o catálogo ao vivo agora.
- Última verificação versionada ao vivo (29/12/2026, `docs/decisions/evidence/0455-catalog-live-verification.json`, Paperclip `v2026.1221.0`): **102 apps** (101 embutidos + plugin ELUS360), `absenceChecks.whatsapp = "not-found"`; ADR 0455 registra WhatsApp como pendente/não encontrado nos três nichos.
- **Não há conector pronto de WhatsApp no Paperclip para reutilizar**; nada no Paperclip foi alterado.

## 2. Decisão e desenho

### 2.1 Contrato de provedor exigido do ELUS360 (`wandora-whatsapp-onboarding-v1`)

Origem fixa `https://elus.wandora.com.br`; `Authorization: Bearer <token da empresa>` (token `dsk_` com escopo de integração `integration:wandora`, mínimo `mcp:read` para status/QR e `mcp:write` para iniciar/desconectar, sem cookie de navegador). Nenhum token é lido de env, Git ou chat: o Core lê por empresa em arquivo montado `WANDORA_ELUS360_WHATSAPP_TOKEN_DIR/<organization-uuid>.token` (arquivo regular, sem symlink, 24–8192 caracteres, sem espaços).

| Método e caminho | Corpo/resposta | Uso |
|---|---|---|
| `POST /api/v1/integrations/wandora/whatsapp/qr/session` | Envia `{ risk_acknowledged: true, risk_text_version: "qr-ban-risk-v1" }`; responde `{ status, channel_session_id }` | Inicia/retoma a sessão de onboarding da empresa; o aceite de risco precisa ficar auditado no ELUS360 para o token/organização |
| `GET /api/v1/integrations/wandora/whatsapp/qr/session` | Responde `{ status, channel_session_id }` | Status confirmado (`WORKING`, `SCAN_QR_CODE`, `STARTING`, `STOPPED`, `FAILED`, `NOT_STARTED`) |
| `GET /api/v1/integrations/wandora/whatsapp/qr/image` | `200 image/png` (no-store) ou `404/409` sem QR pronto | Imagem do QR real; a Wandora valida PNG e tamanho e devolve data URL |
| `POST /api/v1/integrations/wandora/whatsapp/qr/disconnect` | `200 { "disconnected": true }` ou `204` | Desconecta/revoga no ELUS360; `404` é tratado como falha do provedor, nunca como sucesso |

Qualquer status fora desse conjunto, JSON inválido, `401/403`, não-2xx, timeout ou resposta grande demais é erro de provedor e **não libera** o passo.

### 2.2 Core: persistência, auditoria e fail-closed

- Migração `infra/stacks/supabase/migrations/20270102_022_office_whatsapp_connection_v1.sql`:
  - tabela `wandora.office_whatsapp_connections` (uma linha por empresa; `provider='elus360'`, `provider_channel_ref`, `connected_at`, `connected_by_user_id`, `revoked_at`, `revoked_by_user_id`, `revoke_reason`), RLS de leitura para `wandora_core_runtime` e escrita apenas por funções `SECURITY DEFINER` restritas a owner/admin ativo, empresa ativa e escopo da empresa;
  - ações de auditoria `office-whatsapp-connect-requested`, `office-whatsapp-connected`, `office-whatsapp-disconnected`, `office-whatsapp-revoked`;
  - `record_office_whatsapp_connection_v1`: só grava/reabre vínculo com ator humano e faz `append_core_audit` (`actor_id` = usuário, `occurred_at` = quando); leitura repetida com vínculo ativo não duplica auditoria;
  - `revoke_office_whatsapp_connection_v1`: revogação por `owner` (ator humano) ou `provider-disconnected` (ator `system`/`wandora-core`);
  - `audit_office_whatsapp_connect_requested_v1`: registra a tentativa aceita com versão do risco na correlação.
- Cliente `apps/core/src/elus360-whatsapp/client.ts`: origem fixa, timeout limitado, Bearer por empresa, validação estrita de status/IDs/JSON/PNG (≤ 1 MiB), sem vazar token; `disconnect` só confirma em 200/204; 404/erro é falha.
- Serviço `apps/core/src/supervision/human-office-whatsapp.ts`:
  - `GET .../whatsapp/status`: owner/admin; provedor não configurado → `not-configured`; erro/timeout/inválido → `unavailable` (nunca `connected`); `WORKING` → grava vínculo e devolve `connected`; `STOPPED/FAILED/NOT_STARTED/SCAN_QR_CODE/STARTING` → revoga vínculo ativo como `provider-disconnected` e devolve estado não conectado;
  - `POST .../whatsapp/connect`: exige corpo exato `{ riskAcknowledged: true, riskVersion: "qr-ban-risk-v1" }`; audita tentativa; chama `start`; só grava vínculo se resposta for `WORKING`;
  - `GET .../whatsapp/qr`: owner/admin; devolve `{ organizationId, imageDataUrl }` validado, ou 409/503; nunca devolve o QR em cache;
  - `POST .../whatsapp/revoke`: tenta desconectar no ELUS360; revoga o vínculo local mesmo se o provedor falhar (mantém bloqueado), mas informa `providerConfirmed: false` honestamente; se o provedor continuar `WORKING`, o polling **não** reabre vínculo revogado por owner — só um novo `connect` explícito reabre;
  - `GET /office-connections`: com provedor real configurado, `whatsapp.state = connected` somente com vínculo ativo **e** confirmação viva `WORKING`; erro do provedor → `unavailable`; sem provedor real, preserva o estado honesto legado (`simulated`/`not-configured`).
- Rotas em `apps/core/src/runtime/human-supervision.ts` + leitura de corpo em `server.ts`; nginx com bridge exato `.../office-connections/whatsapp/(status|connect|qr|revoke)$` (Authorization encaminhado, Cookie removido, `proxy_read_timeout 20s`).

### 2.3 Web: fluxo real, risco honesto e sem botão falso

- `apps/web/src/officeWhatsapp.ts`: loaders/normalizadores estritos (empresa exata, estados e combinações válidas, `connected` exige binding, PNG data URL limitado, revoke estrito), mensagens em português leigo, sem `fetch` direto, sem storage, sem jargão interno.
- `apps/web/src/components/OwnerOnboardingWhatsappStep.tsx`:
  - QR real: checkbox de entendimento do risco de bloqueio obrigatório antes de "Gerar QR Code"; após iniciar, mostra `<img>` com o QR real, estado `Aguardando leitura do QR`, polling enquanto pendente e botão de nova tentativa; nunca usa QR simulado nem texto de simulação;
  - **Continuar** só habilita com `connected` + vínculo confirmado (dupla checagem no helper e no clique);
  - **Desconectar** com confirmação em dois passos; erro/timeout mostram aviso e mantêm o passo bloqueado;
  - caminho oficial Meta permanece documentado como **"WHATSAPP OFICIAL (EM BREVE)."**, com prévia honesta dos dados e **sem botão** que simule cadastro.
- `OfficePage`/`officeConnections.ts`/`ownerFirstSteps.ts`: aceitam `unavailable` ("Não confirmado agora") sem presumir conexão.

## 3. Testes e verificação

- `apps/core/test/human-office-whatsapp.test.ts`: parser do risco; sem conexão não avança; `WORKING` grava vínculo e libera `connected`; desconectado revoga e trava; erro/timeout/credencial ausente/rejeitada não libera; start audita e só grava em `WORKING`; falha de auditoria/gravação não libera; QR apenas PNG limitado; revoke com provedor ok/falho; revogação por owner não é reaberta pelo polling; member/empresa estranha/provedor desconfigurado falham fechado.
- `apps/core/test/elus360-whatsapp-provider.test.ts`: leitura de token por empresa (rejeita ausente, curto, com espaço e symlink); contrato HTTP (Bearer, corpo de risco, status/QR/disconnect); erros nomeados (401/JSON inválido/status desconhecido/QR não pronto/PNG inválido/timeout/404 no disconnect); origem HTTPS fora de localhost.
- `apps/core/test/human-office-whatsapp-route.test.ts`: rotas GET/POST, 405/404, corpo inválido/risco não aceito, mapeamento fail-closed dos erros, respostas sem segredo.
- `apps/core/test/elus360-whatsapp-runtime-config.test.ts`: opt-in, modo banco, diretório montado absoluto, timeout limitado, origem fixa.
- `apps/core/test/human-office-whatsapp.integration.test.ts` (PostgreSQL/CI): vínculo só após `WORKING`, auditoria de quem/quando, duplicidade sem nova auditoria, erro/timeout → `unavailable`, `STOPPED` revoga como `provider-disconnected` com ator `system`, reconexão explícita, revogação por owner, RLS/tenant e member/suspensão negados. O harness `verify-organization-adapter-service-v1.sh` aplica a migração 022 duas vezes (idempotência) e roda o teste; `verify-ana-v1.sh` exclui o teste de integração do laço sem banco.
- `apps/web/scripts/verify-owner-onboarding-v5.mjs`: normalizadores fail-closed de status/QR/revoke; `connected` com binding libera e sem binding nunca libera; pendente/desconectado/não configurado/indisponível não avançam; loaders com método/URL exatos e erros honestos; componente com QR real (`<img>` + data URL), checkbox de risco, Continuar guardado, Desconectar/Confirmar, Meta "EM BREVE" sem botão, ausência de QR simulado/jargão; bridge nginx.
- Verificadores v2/v3 atualizados apenas onde a fatia anterior exigia simulação/sem escrita; `verify-office-connections-v1.mjs` continua verde; `verify-approvals-work-honesty-v1.mjs` atualizado para a copy nova do bloco de vínculo em `OfficePage.tsx`.
- Local (Node v22.23.2, host do OpenBot): `apps/web` `npm run build` (tsc + 26 verificadores + Vite) **exit 0**; `apps/core` `npm run typecheck` e `npm run build` **exit 0**; testes unitários novos/afetados **25/25** verdes; sem Docker/PostgreSQL neste host, o teste de integração Core roda no CI.
- Evidência: `docs/decisions/evidence/0480-onboarding-whatsapp-qr-real.json`.

## 4. Bloqueios exatos (ação do Aranha; nada foi simulado)

1. **Endpoint de máquina no ELUS360 (código/decisão de segurança):** hoje iniciar sessão/QR e desconectar exigem sessão de navegador admin + MFA e o aceite de risco do QR é por `actor_user_id`; não existe rota Bearer `integration:wandora` para esses atos. É preciso decidir/aprovar o contrato do §2.1 no ELUS360 (incluindo como o aceite de risco do serviço é auditado) e implementá-lo lá. Evidência: `app/api/v1/onboarding/whatsapp/session/route.ts`, `app/api/v1/onboarding/whatsapp/qr/route.ts`, `app/api/v1/channel-sessions/route.ts`, `lib/auth/portas-de-token/leitura.ts`, `lib/instalacao/aceite-do-risco-no-qr-servidor.ts` (ELUS360 `08c7ebe87114`).
2. **Credencial por empresa e ligação da flag:** provisionar o cofre montado `WANDORA_ELUS360_WHATSAPP_TOKEN_DIR/<organization-uuid>.token` (token `dsk_` da empresa no ELUS360, sem colar em chat/Git/arquivo versionado) e ligar `WANDORA_ELUS360_WHATSAPP_ENABLED=true` no deploy do Core (hoje desligado por padrão; sem flag, o passo mostra "não configurado" e não simula QR). Nenhum token foi criado, lido ou gravado nesta missão.
3. **Número de WhatsApp de teste + leitura do QR:** o WAHA do ELUS360 está saudável (`/api/v1/health` 200, `waha=ok`), mas é preciso um número de teste autorizado para escanear o QR e provar a conexão real ponta a ponta; nenhum número foi usado.
4. **Merge/deploy:** autorização exata para mergear/deployar este PR, o endpoint ELUS360 e a configuração acima; nada foi mergeado, deployado ou alterado em produção.

## 5. Limites e não-objetivos

- Sem merge, sem deploy, sem alteração em produção, ELUS360, Paperclip, Stripe, preço, governança de IA ou nos 4 PRs abertos.
- Sem gasto, sem número real, sem mensagem enviada, sem credencial/token em chat/Git/arquivo versionado; nenhum segredo foi lido.
- Rota oficial Meta permanece apenas documentada/"em breve", sem botão falso.
- Sem build/trabalho pesado na VPS da Wandora; verificação local foi feita no host do OpenBot.

## 6. Rollback

Reverter o commit/branch. Nenhum estado de produção, banco, ELUS360, Paperclip, Stripe, DNS, migração aplicada ou conexão foi alterado.
