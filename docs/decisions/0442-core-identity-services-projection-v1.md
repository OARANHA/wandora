# ADR 0442 — Projeção somente leitura do Core para a ficha de identidade (e-mail e canal do dono simulados v1)

- Status: **IMPLEMENTADO EM CÓDIGO (v1 somente leitura, simulada) / PR ABERTO SEM MERGE**
- Data: 2026-12-28
- Base: `main` `8653e6588729ae762da900ad4c58b717d29a4dc4` (merge do #446; inclui #440, #441, #444)
- Estende: ADR 0437 (e-mail da funcionária, fase 1), ADR 0438 (canal do dono no WhatsApp, fase 1), ADR 0440 (ficha do Escritório com `identityServices`), ADR 0441 (pacotes de nicho)

## 1. Problema e decisão

A ficha de identidade do Escritório (#444, ADR 0440) já valida e exibe `identityServices` por empresa, mas em produção mostra **Não configurado** porque os esqueletos simulados de e-mail (#440) e canal do dono (#441) vivem apenas em memória no Core e o coletor do Escritório só lê o Paperclip. Não há fonte confiável ligando os dois lados.

Decisão desta fatia:

1. O Core expõe uma rota interna **somente leitura**, restrita à rede privada `wandora-core` e autenticada por token de serviço (`Bearer`) montado em arquivo, para o Escritório coletar o estado **simulado** por empresa/agente.
2. O contrato é o mesmo `identityServices` que o #444 valida: só endereços `@simulado.wandora.invalid` de agente da própria empresa e `ownerWhatsappChannel` só com `state: not-configured | simulated`. `realMailbox`, `realBinding`, `realSend` e `enabled` continuam sempre `false` na ficha.
3. Nenhum telefone, credencial, PII, referência de provedor, mensagem ou vínculo real atravessa a projeção. O Core devolve apenas `providerCompanyRef`, `employeeId`/`catalogKey`/`address` simulados e o estado booleano do canal.
4. Qualquer ausência, erro (401/403/500), dado fora do contrato, domínio real, campo extra, empresa sem vínculo, agente desconhecido/ambíguo ou falha de banco falha fechado para **Não configurado**, sem exibir o dado.
5. Sem caixa real, sem provedor, sem compra, sem DNS, sem webhook, sem vínculo real, sem envio real, sem escrita e sem migração nova. A migração 021 e a policy ELUS360 ficam intactas.

## 2. Estado real verificado na base `8653e65`

- Core: `apps/core/src/employee-mailbox/` e `apps/core/src/owner-whatsapp-channel/` existem como esqueletos em memória, sem rota HTTP, sem wiring no runtime e sem persistência.
- Escritório: `apps/platform-admin/src/identity-services.mjs` normaliza `identityServices` fail-closed; `scripts/collect-paperclip-snapshot.mjs` lê somente GET do Paperclip; `src/refresh.mjs` grava o snapshot bruto e valida com `loadOfficeSnapshot`.
- Core DB: a função já existente `wandora_private.resolve_paperclip_execution_organization(text)` resolve referência de empresa do Paperclip apenas para organização ativa. Sob `wandora_core_runtime`, `control_plane_provider_bindings` e `digital_employee_hire_operations` têm leitura por RLS escopada a `wandora.current_core_organization_id()`; a projeção usa transação `READ ONLY` + `set_config` por organização, sem consulta global e sem novo privilégio.
- Mapeamento empresa/agente: a empresa do Escritório é identificada pelo id do Paperclip; o Core conhece a mesma referência em `control_plane_provider_bindings` (`provider = paperclip`). O agente é casado pelo `catalogKey` contratado em `digital_employee_hire_operations` (`status = completed`) com o `signals.agentKey` do snapshot do Escritório; sem par exato e único, o e-mail não é mostrado.

## 3. Contrato e implementação

### Core (`apps/core`)

- `src/employee-mailbox/adapter.ts`: método somente leitura `listSimulatedMailboxes()` retorna apenas caixas simuladas em memória; devolve vazio quando o provedor está desligado/não configurado e nunca expõe referência de provedor.
- `src/owner-whatsapp-channel/adapter.ts`: método somente leitura `listActiveSimulatedOrganizationIds()` retorna só ids de organização com vínculo simulado ativo; nunca expõe telefone, hash, usuário ou id de vínculo.
- `src/office-identity-services/contracts.ts`: tipos da projeção (organização → `providerCompanyRef`, `employeeMailbox` simulado com `employeeId`/`catalogKey`/`address`, `ownerWhatsappChannel` só `state`).
- `src/office-identity-services/projection.ts`: monta a projeção; valida UUID, domínio `@simulado.wandora.invalid`, catálogo único por empresa e omite organização/agente sem mapeamento ou em erro.
- `src/office-identity-services/postgres-scope-repository.ts`: resolução escopada e somente leitura do vínculo Paperclip e dos `catalogKey` contratados.
- `src/office-identity-services/handler.ts`: exige `Authorization: Bearer <token>` com comparação em tempo constante; sem token ou token inválido → 401; falha ao montar → 503.
- `src/runtime/config.ts` e `src/runtime/main.ts`: rota desligada por padrão; só existe com `WANDORA_OFFICE_IDENTITY_PROJECTION_ENABLED=true` e token em arquivo absoluto montado (`WANDORA_OFFICE_IDENTITY_PROJECTION_TOKEN_FILE`), com 32–8192 caracteres, distinto dos demais segredos HMAC. Em standby é rejeitada. Os adaptadores simulados são instanciados do opt-in já existente (`WANDORA_EMPLOYEE_MAILBOX_*`, `WANDORA_OWNER_WHATSAPP_*`); qualquer credencial nesses envs continua rejeitada.
- `src/runtime/server.ts`: rota `GET /internal/v1/office/identity-services`, 404 quando não configurada, 405 para outro método, 401 sem token.

### Escritório (`apps/platform-admin`)

- `src/core-identity-services.mjs`: busca a rota privada com `Bearer`, valida o contrato estritamente e faz o merge apenas em `identityServices`; qualquer status diferente de 200, JSON inválido ou campo extra descarta a projeção inteira. O e-mail só entra se o `catalogKey` casar exatamente um agente da mesma empresa; ambíguo/ausente é ignorado.
- `src/refresh.mjs`: após o coletor do Paperclip, busca a projeção opcional quando `WANDORA_CORE_IDENTITY_SERVICES_URL` e `WANDORA_CORE_IDENTITY_SERVICES_TOKEN_FILE` estão configurados; falha na projeção não quebra o refresh e a ficha permanece **Não configurado**.
- `src/config.mjs`: o par é obrigatório junto e a URL só aceita a rota canônica `http://wandora-core:8788/internal/v1/office/identity-services`.
- `README.md`: variáveis e comportamento documentados.

## 4. Permissões, Access e isolamento

- A rota do Core não é pública: o Core não publica porta (`expose` apenas na rede `wandora-core`) e a rota exige token de serviço; sem token ou com token errado → 401. A rota do Escritório continua atrás do Cloudflare Access e do superadmin: sem token → 401; subject fora da allow-list → 403; nenhum dos dois recebe endereço ou estado simulados.
- Empresas são isoladas duas vezes: o Core resolve o escopo por empresa em transação escopada e o Escritório só aplica a projeção na empresa cujo id bate com `providerCompanyRef`; agente de outra empresa nunca é usado.
- Nenhum telefone, hash de telefone, usuário, id de vínculo, credencial ou PII entra no contrato, no snapshot ou na tela.

## 5. O que fica fora desta fatia

- Qualquer caixa de e-mail real, provedor AgentMail/Resend/Gmail/SMTP, domínio, DNS, compra, chave ou envio real.
- Qualquer número real, provedor Meta/Cloud API, credencial, webhook, template, vínculo real ou envio real de WhatsApp.
- Rota de escrita/provisionamento simulado no runtime, persistência, migração e tela no app do cliente.
- Deploy: em produção a rota do Core e as variáveis do Escritório seguem desligadas; a ficha continua **Não configurado** até decisão e janela próprias. Nada aqui é anunciado como disponível.

## 6. Prova e limites

- Testes novos do Core cobrem listas simuladas sem vazamento, projeção com isolamento/mapeamento/falha fechada, handler 401/503, rota 404/401/405/200 e config opt-in com token montado.
- Testes novos do Escritório cobrem contrato estrito, 401/403/500/resposta inválida, merge por empresa/agente/catálogo, ambiguidade, cadeia coletor → Core → snapshot renderizado e configuração canônica.
- Sem migração nova, sem alteração na migração 021 ou na policy ELUS360, sem Stripe, sem Paperclip e sem escrita em produção.
