# ADR 0475 — Intake da Ana custodia o segredo do bridge e só gera link com perfil completo

- Status: **EM REVISÃO (PR aberto; sem merge e sem deploy)**
- Data: 2027-01-02
- Base: `main` `9efb706e2dfff341fe191296becb20fbbfa72124` (pós #490/#491)
- Estende: ADR 0422 (provisionamento pós-compra), ADR 0473 (link por empresa), ADR 0474 (intake da Ana)

## 1. Causa raiz

No fechamento do E2E de 02/01/2027, o intake do site (`POST /internal/v1/platform/intake/elus360-hire`) fazia apenas:

1. `POST /api/companies` no Paperclip;
2. `createElus360PaymentLink` sem `companyProfile` e sem o segredo `wandora.elus360.bridge-token` na empresa.

Por isso o link saía com `provisioningProfile:false` (sem `provisioning_version`/`prov_*`) e o primeiro webhook real do Stripe respondia `409 secret-missing`. Mesmo após custódia manual do segredo e replay, o ativador não tinha perfil para chamar o Core, e a Ana não era criada (`digital_employees=0`, `agents=0`).

## 2. Correção fail-closed

- **Segredo do bridge em custódia antes de cobrar:** `WANDORA_ELUS360_BRIDGE_TOKEN_FILE` (arquivo absoluto 0600, nunca em env/chat/Git/log) é lido pelo Platform Admin. A ação `elus360-payment-link` (usada pelo intake e pelo operador) consulta `/api/companies/:id/secrets` e, se não existir segredo ativo `wandora.elus360.bridge-token`, cria em custódia do Paperclip (`provider=local_encrypted`, `managedMode=paperclip_managed`) antes de chamar o Stripe. O valor nunca vai para auditoria, resposta, ledger ou log.
- **Perfil completo obrigatório no link:** `createElus360PaymentLink` exige `companyProfile` completo; `provisioningMetadata` valida todos os campos obrigatórios, entidade, CPF/CNPJ, CEP, UF, fuso e e-mail de contato igual ao e-mail de cobrança. O intake valida o perfil e a configuração do segredo antes de criar empresa; se qualquer peça faltar, responde 400/503 sem criar empresa nem gerar link.
- **Metadados completos:** o link e a assinatura saem com `provisioning_version=elus360-v1` e os campos `prov_*` divididos. O resultado e a auditoria registram apenas `provisioningProfile:true`, `bridgeSecretCustodied` e `bridgeSecretCreated` (sem PII nem segredo).
- **Retry seguro:** falha de custódia/link não marca o pedido como concluído; o replay pelo mesmo `requestKey` reusa a empresa já criada (sem segundo `POST /api/companies`), reusa segredo ativo se existir e só então gera o link.
- **Painel:** o botão de link de pagamento exige o perfil completo na interface antes de chamar a rota; o checkout por sessão avulso mantém o contrato anterior.
- **Overlay de exemplo:** `infra/stacks/platform-admin/compose.intake.yaml` monta `WANDORA_ELUS360_BRIDGE_TOKEN_HOST_FILE` em `/run/secrets/elus360_bridge_token:ro`.

## 3. Verificação local (Node 22.23.2; nada executado na VPS da Wandora)

- `apps/platform-admin`: `npm run verify` → **102/102** (check + testes), incluindo:
  - link R$ 297/mês com `prov_*` e `provisioning_version` no link e na assinatura;
  - segredo do bridge criado em custódia no Paperclip, valor ausente de resposta/auditoria/ledger/metadados;
  - segredo ativo reutilizado sem recriação; falha de custódia sem link e retry sem empresa duplicada;
  - perfil ausente/inválido, preço divergente e segredo não configurado falham antes de criar empresa/gerar link;
  - integração local completa: intake → link → evento Stripe assinado → ativação sem `409 secret-missing` → provisionamento Core (mock) → Ana criada e vinculada ao ELUS360.
- `integrations/paperclip/elus360-activation-v1`: `node --test` → **28/28**.
- Nenhum Stripe real, Paperclip real, Core real ou cobrança foi chamado nesta verificação.

## 4. Pendências para repetir o E2E após merge/deploy autorizado

1. Montar no host o arquivo 0600 do segredo do bridge em `WANDORA_ELUS360_BRIDGE_TOKEN_HOST_FILE` (em teste, token sintético gerado no host; em produção futura, token `dsk_` por tenant do ELUS360) e aplicar o overlay `compose.intake.yaml`.
2. Deployar Platform Admin + site (PR irmão no `OARANHA/WANDORA-SITE` que coleta o perfil completo antes do pagamento) com `WANDORA_STRIPE_FUNCIONARIO_PRICE_ID` de teste.
3. Repetir o E2E: site → dados da empresa → link com `client_reference_id` + perfil → Stripe teste pago → webhook 200 sem 409 → convite PT → login → onboarding 1–5 → Ana ativa (`digital_employees`/`agents`).
4. Continuam fora deste PR: merge/deploy (exigem autorização exata do Aranha), token `dsk_` real por tenant ELUS360 em produção, e dados reais de cliente.
