# ADR 0447 — Meu Escritório no app do cliente (v1 somente leitura, estado honesto)

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-28
- Base: `main` `dd997cf97710eeda27af2e2895479e1bd47c045c` (sincronizado com `main` `204e8d7f` após o merge do #454; o diff do #454 era apenas documentação viva)
- Estende: ADR 0438 (canal do dono no WhatsApp, fase 1 simulada), ADR 0440/0442 (ficha de identidade e projeção somente leitura), ADR 0443 (console do dono somente leitura), ADR 0434 (documentação viva)
- Direção do Aranha (2026-12-28): sidebar atual é a SEDE; abaixo dela, nova seção **MEU ESCRITÓRIO** para o dono conectar as coisas dele em linguagem simples. WhatsApp do dono, conectores gentis (leitura primeiro, revogáveis, auditados), e-mail/Gmail e outros aplicativos do pacote, cada um com estado honesto: conectado, não configurado ou simulado. Nunca fingir conexão real.

## 1. Inventário do app do cliente antes desta fatia (main `dd997cf9`)

### 1.1 Rotas e páginas reais do Web (`apps/web/src/router.tsx`)

| Rota | Página/componente | O que faz hoje | Fonte de dados |
|---|---|---|---|
| `/` | `DashboardPage` | Painel inicial do dono: funcionária, trabalho recente, aprovações pendentes, plano/ELUS360; somente leitura, sem botões de enviar/aprovar/pagar. | `GET /api/v1/organizations/:id/owner-console` |
| `/team` | `TeamPage` | Equipe, contratação/ativação da Ana e ficha de desenvolvimento. | rotas Core de `digital-employees`, `starter-workforce`, `development` |
| `/work` | `WorkPage` + `DigitalEmployeeWorkPanel`, `DigitalEmployeeWorkDrawer`, `WorkResultContent`, `TeachEmployeeFromWork` | Acompanhar trabalho supervisionado e resultados; criar pedido de trabalho; explica que resultado é interno e nada é enviado para cliente/WhatsApp/e-mail. | rotas Core de `work`, `development`, `grounding` |
| `/conversations` | `ConversationsPage` | Lista e histórico das conversas canônicas de clientes da empresa (até 100 mais recentes), com aviso explícito de **somente leitura**: sem responder, editar, enviar ou assumir. | `GET /api/v1/organizations/:id/conversations` e `.../conversations/:conversationId` |
| `/approvals` | `ApprovalsPage` | Fila de aprovações (propostas de envio supervisionado e ponte Paperclip) com decisão no app quando o contrato canônico permite; envio real desligado em produção. | `GET/POST` em `.../approvals`, `.../work/:id/proposals/:id/send|reject` |
| `/company` | `CompanyPage`, `CompanyOnboardingPage` | Regras da Casa, informações da empresa, grounding e onboarding; o onboarding público coleta `Telefone / WhatsApp` da empresa (campo cadastral, não é vínculo de canal). | rotas Core de `profile`, `grounding`, `onboarding` |
| `/start` | `StartPage` | Primeiro dia/onboarding no app. | rotas Core de onboarding/equipe |
| `/login`, `/accept-invite`, `/recover-access` | `LoginPage`, `InviteAcceptancePage`, `RecoveryAccessPage` | Entrar por convite, aceitar convite e recuperar acesso. | Supabase Auth + Core `/api/v1/me` |

### 1.2 Sidebar e navegação (`AppShell.tsx`)

- Uma única seção chamada `painel`, com seis links: **Início, Equipe, Trabalho, Conversas, Aprovações, Empresa**. A barra inferior móvel mostra os quatro primeiros e um menu completo.
- **Não existe** seção "Meu Escritório", rota `/office`, página de conexões nem qualquer tela do app para o dono inserir/vincular o próprio número de WhatsApp, conectar e-mail/Gmail, conectar assistente pessoal ou ver aplicativos do pacote.
- **Onde WhatsApp/conversas aparecem hoje no Web**: apenas (a) a página **Conversas**, que é o histórico canônico de conversas de **clientes** da empresa, somente leitura, separada do canal do dono; (b) o campo cadastral `Telefone / WhatsApp` do onboarding da empresa; (c) um aviso no painel de trabalho de que nada é enviado a WhatsApp/e-mail. Ou seja, o dono não tinha onde encontrar o próprio canal.

### 1.3 Core e operação interna

- `apps/core/src/owner-whatsapp-channel/` (PR #441, ADR 0438) é o contrato e o adapter **simulado em memória** do canal do dono: código de vínculo `XXXX-XXXX` (TTL 10 min, hash em repouso, 5 tentativas/10 min), `CONECTAR <código>`, `APROVAR/RECUSAR <código>` sobre proposta congelada (TTL 30 min, uso único), revogação, um número/um usuário, só `owner`, auditoria sem PII. Não há rota HTTP, persistência, webhook nem provedor real.
- `apps/core/src/office-identity-services/` (PR #447) expõe uma projeção interna tokenizada `/internal/v1/office/identity-services` consumida apenas pelo Escritório (Platform Admin), com `not-configured`/`simulated`; o Web do cliente não pode chamar `/internal/` (nginx devolve 404).
- Em produção, `WANDORA_OWNER_WHATSAPP_ENABLED` está ausente: o canal do dono resolve como desligado e a ficha do Escritório mostra **Não configurado**. O mesmo vale para caixa de e-mail da funcionária. Não há Gmail do dono, OAuth, assistente pessoal/Muse nem conector de aplicativos do pacote.

## 2. Lacuna e decisão

**Lacuna do cliente**: o dono não tem um lugar único, em linguagem simples, para ver e futuramente conectar as próprias ferramentas (WhatsApp, e-mail/Gmail, assistente pessoal, aplicativos do pacote) e não encontra nem o desenho do vínculo do seu WhatsApp.

**Decisão desta fatia (v1 construível, somente leitura)**:

1. Nova seção **MEU ESCRITÓRIO** abaixo de `painel` na sidebar, com o item **Meu Escritório** (`/office`), também acessível no menu móvel.
2. Página `/office` com quatro cartões (WhatsApp do dono, E-mail/Gmail, Assistente pessoal ex.: Muse, Outros aplicativos do pacote), cada um com selo de estado **Conectado / Não configurado / Simulado**, texto simples do que está ligado/desligado e link para **Conversas** (onde ficam as conversas com clientes, que não são o canal do dono).
3. O fluxo de vínculo do WhatsApp do dono (ADR 0438) aparece no cartão de WhatsApp em linguagem simples: código de uso único de 10 min, envio `CONECTAR XXXX-XXXX` em conversa individual, checagem de dono/número/empresa ativa, `APROVAR`/`RECUSAR <código>` por 30 min e revogação. Sem botão de gerar código nesta fatia, porque ainda não existe rota persistente/webhook/provedor: o texto deixa explícito que é fase 1 simulada e que nada é enviado.
4. Nova rota Core **somente leitura** `GET /api/v1/organizations/:id/office-connections`, em transação `REPEATABLE READ READ ONLY` com escopo de empresa e vínculo ativo obrigatório, que devolve o estado honesto derivado do que existe de verdade: `whatsapp` é `simulated` apenas quando a configuração explícita da fase 1 simulada está ligada no servidor; caso contrário `not-configured`. `email`, `personalAssistant` e `otherApps` são sempre `not-configured` hoje. `connected` fica reservado no contrato para um provedor revisado futuro e nunca é inventado pelo servidor atual. Se a resposta for inválida ou de outra empresa, o Web falha fechado e não presume conexão.

## 3. Capability Authority / Reuse Gate (ADR 0036)

| Pergunta | Resposta |
|---|---|
| Capacidade faltante | Lugar do dono para ver o estado das próprias conexões e encontrar o fluxo de vínculo do seu WhatsApp. |
| Reuso obrigatório | Sessão e vínculo ativo (`HumanSupervisionReadService` + mesma checagem de membership do console do dono), padrão de rota somente leitura do #448, configuração do canal do dono do #441 (`resolveOwnerWhatsappChannelConfig`), página **Conversas** existente, bridge exato do nginx e normalização fail-closed do Web. |
| Autoridade por camada | Core é dono do contrato e do estado (derivado de configuração real, nunca do navegador). Web apenas exibe e normaliza; não chama provedor, não lê env, não decide conexão. |
| Estado durável mínimo | **Nenhum**. Sem tabela, migração, cache ou escrita. |
| Falha/substituição | Sem configuração → `not-configured`; resposta malformada/empresa errada → erro na tela e nenhum cartão presumido; rota sem serviço/invalidada → 404; método não-GET → 405. |
| Duplicação? | Não cria segundo modelo de vínculo/aprovação nem transporte; reusa o desenho do #441 e deixa a persistência/webhook para a fatia já registrada no ADR 0438 §7. |

## 4. Revisão adversarial (antes da execução)

- **“Deveria estender `/owner-console` em vez de criar rota?”** Estender misturaria o contrato do painel inicial com conexões e exigiria mexer no normalizador e nos testes do console; uma rota somente leitura dedicada, com o mesmo padrão de autorização e bridge exato, é menor em superfície e mais clara para a página própria.
- **“Deveria colocar botão de gerar código já, chamando o adapter do #441?”** Rejeitado nesta fatia: o adapter é em memória, sem persistência, sem webhook de entrada e sem provedor/número oficial. Um botão geraria um código que não pode ser concluído nem sobrevive a restart, parecendo conexão real. O fluxo aparece explicado e rotulado como simulação; a rota persistente + webhook + decider real seguem no ADR 0438 §7 e exigem revisão própria.
- **“Deveria conectar Gmail/Muse de verdade?”** Fora de escopo e não autorizado: exigem OAuth, custódia de credencial, escopo de leitura, revogação, auditoria e provedor escolhido. Nada disso existe; os cartões ficam `not-configured`.
- **“Mostrar ‘conectado’ se o servidor mandar?”** O contrato aceita `connected` para o futuro revisado, mas o serviço atual nunca o emite; qualquer estado desconhecido no Web invalida a resposta inteira em vez de virar selo bonito.
- **“Exige role owner para ver?”** A leitura acompanha o console do dono (qualquer vínculo ativo com a empresa), mas a tela avisa em linguagem simples que só o dono pode conectar/revogar serviços quando o papel não é `owner`. Nenhuma ação de escrita existe aqui.

## 5. Arquivos desta fatia

- `apps/core/src/supervision/human-office-connections.ts`: serviço somente leitura e contrato do snapshot.
- `apps/core/src/runtime/human-supervision.ts`: rota `GET /api/v1/organizations/:id/office-connections`, 405 para outros métodos, 404 para UUID inválido/serviço ausente.
- `apps/core/src/runtime/main.ts`: wiring com `resolveOwnerWhatsappChannelConfig` (falha fechada para `false`), sem credencial nem provedor.
- `apps/core/test/human-office-connections-route.test.ts`, `apps/core/test/human-office-connections.test.ts` e `apps/core/test/human-office-connections.integration.test.ts`: rota, empresa cruzada, transação somente leitura, estados honestos, papel inativo, token inválido e identidade não vinculada. O teste de integração foi incluído no harness Postgres existente (`verify-organization-adapter-service-v1.sh`) e excluído do laço sem banco de `verify-ana-v1.sh`.
- `apps/web/src/officeConnections.ts`: contrato e normalizador fail-closed (empresa exata, quatro cartões obrigatórios, estados válidos, GET apenas).
- `apps/web/src/pages/OfficePage.tsx`: página `/office` em linguagem simples, cartões honestos e bloco do fluxo simulado do WhatsApp.
- `apps/web/src/components/AppShell.tsx`, `apps/web/src/router.tsx`, `apps/web/nginx.conf`: seção **MEU ESCRITÓRIO** na sidebar, rota `/office` e bridge exato sem Cookie/Idempotency-Key.
- `apps/web/scripts/verify-office-connections-v1.mjs`, `apps/web/package.json`, `.github/workflows/web-ci.yml`: verificação local e prova do bridge no CI.
- `docs/vivo/CHANGELOG.md` e `docs/vivo/01-dono/README.md`: registrado como **Em revisão**, sem anunciar disponível.

## 6. Verificação

- Executado na máquina do OpenBot (Linux), com Node 22.23.2 baixado localmente em `work/node`; **nada executado na VPS da Wandora**, sem build em `E:\laboratorios\` (máquina do Aranha não acessível nesta tarefa).
- Core local: `npm run typecheck`, `npm run build` e testes focados `human-office-connections-route.test.ts`, `human-office-connections.test.ts`, `owner-whatsapp-channel-adapter.test.ts`, `human-owner-console-route.test.ts` verdes; `git diff --check` limpo.
- Integração Postgres: o teste `human-office-connections.integration.test.ts` não rodou localmente (sem Docker/Postgres no host do OpenBot); roda no CI pelo harness `verify-organization-adapter-service-v1.sh`, junto com o `human-owner-console.integration.test.ts` existente.
- Web local: `npm run typecheck`, `node scripts/verify-office-connections-v1.mjs`, `verify-owner-console-v1.mjs`, `verify-app-shell-design-system.mjs`, `verify-grounding-api-bridge.mjs` e `npm run build` (cadeia completa de verify + Vite) verdes.
- CI no SHA exato do PR registrado no relatório da rodada; sem merge e sem deploy.

## 7. Limites e próximas fatias

- Sem conexão real, OAuth real, envio real, provedor Meta, webhook, persistência, migração, gasto ou alteração de Stripe; sem tocar migração 021/policies ELUS360.
- Próximas fatias (em ordem registrada no ADR 0438 §7): persistência mínima + rota autenticada de vínculo/revogação + webhook assinado (para então trocar o texto do fluxo por botão real, mantendo o selo de simulado quando for o caso); decider real na fila canônica; provedor Meta em teste com custódia; conectores gentis de leitura (Gmail/assistente) com OAuth, revogação e auditoria somente após revisão de segurança própria.

## 8. Rollback

Reverter o commit/branch. Nenhum estado de produção, banco, Paperclip, Stripe, migração, caixa, DNS ou provedor foi tocado.
