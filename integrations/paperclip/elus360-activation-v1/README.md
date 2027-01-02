# Wandora ELUS360 Activation V1 (Stripe teste)

Ativador operacional do plugin `wandora.elus360-v1` por empresa no Paperclip, ligado à confirmação de pagamento Stripe. Roda **fora** do plugin instalável: o plugin não recebe credencial de Board nem cria Connections; a identidade de serviço dedicada faz as chamadas oficiais do Paperclip.

## O que faz

1. Recebe o evento Stripe assinado (`Stripe-Signature`, HMAC sobre o corpo bruto, tolerância de 300 s).
2. Aceita apenas `livemode=false` e eventos elegíveis: `checkout.session.completed`, `invoice.paid`, `customer.subscription.created`.
3. Exige a empresa alvo em `client_reference_id` ou `metadata.paperclip_company_id` (uuid), por exemplo num Payment Link com `?client_reference_id=<companyId>`.
4. Confere que o plugin `wandora.elus360-v1` está instalado e `ready` e que a empresa tem o segredo `wandora.elus360.bridge-token` em custódia. O valor do token nunca é lido; salva apenas `{ "type": "secret_ref", "secretId": "<id do segredo>" }` na config company-scoped do plugin.
5. Cria a Connection oficial do app `elus360` (método `bridge`, `auth: none`) pelo caminho de Connectors do Paperclip e finaliza com:
   - 8 leituras habilitadas (`allow`);
   - 4 escritas de CRM habilitadas em **Ask first** (`require_approval`);
   - perfil `defaultAction: deny`;
   - instalação no agente-chefe único da empresa (papel `ceo`, hoje a Ana), nunca `all_agents` por padrão.
6. Falha fechado se o catálogo não tiver exatamente as 12 ferramentas revisadas, se surgir ferramenta destrutiva/financeira/desconhecida ou se o plugin/segredo não estiverem prontos.
7. Idempotência durável pela Connection existente da empresa (replay não duplica Connection nem instalação), por `event.id` e por empresa no arquivo `/data/activation-state.json` (modo 600). O estado guarda somente hash do e-mail, nunca o e-mail puro.
8. Após ativar, envia **um único convite de acesso** pelo endpoint provider-native do Supabase Auth (`POST /auth/v1/invite?redirect_to=https://app.wandora.com.br/accept-invite`) para o e-mail do comprador (`checkout.session.completed`), usando segredo em arquivo read-only. Falha ou ambiguidade de envio não é repetida automaticamente; fica registrada para reconciliação.
9. Somente eventos marcados com `metadata.product = elus360`, `livemode=false` e checkout pago (`payment_status` `paid`/`no_payment_required`) podem ativar.

Nenhuma ferramenta financeira, de envio de mensagem ou de publicação de IA é exposta. Escrita financeira futura continua fora desta superfície.

## Execução

Servidor HTTP (todos os segredos vêm de arquivos read-only; nenhum valor vai para o repositório, log ou resposta):

```bash
PORT=8787 HOST=0.0.0.0 \
STRIPE_WEBHOOK_SECRET_FILE=/run/secrets/stripe_webhook_secret \
PAPERCLIP_API_BASE_URL=http://wandora-paperclip:3100 \
PAPERCLIP_OPERATOR_AUTH_FILE=/run/secrets/paperclip_operator_auth.json \
SUPABASE_AUTH_URL=https://supabase.wandora.com.br \
SUPABASE_SECRET_KEY_FILE=/run/secrets/supabase_secret_key \
INVITE_REDIRECT_TO=https://app.wandora.com.br/accept-invite \
ACTIVATION_STATE_FILE=/data/activation-state.json \
node integrations/paperclip/elus360-activation-v1/src/server.mjs
```

`STRIPE_WEBHOOK_SECRET`/`PAPERCLIP_API_TOKEN`/`SUPABASE_SECRET_KEY` por ambiente continuam aceitos apenas para compatibilidade local; o stack `infra/stacks/elus360-activation/compose.yaml` usa exclusivamente arquivos read-only. `GET /health` mostra apenas modo e se convite/estado durável estão configurados.

Endpoint: `POST /internal/stripe/elus360-activation` com corpo bruto e header `Stripe-Signature`. Health: `GET /health`.

Uso controlado de um evento já recebido:

```bash
STRIPE_WEBHOOK_SECRET=... STRIPE_SIGNATURE='t=...,v1=...' \
PAPERCLIP_API_BASE_URL=... PAPERCLIP_API_TOKEN=... \
node integrations/paperclip/elus360-activation-v1/scripts/process-event.mjs event.json
```

## Testes

```bash
node --test integrations/paperclip/elus360-activation-v1/test/*.test.mjs
```

Os testes usam API falsa e assinatura HMAC real; não chamam Stripe nem Paperclip de produção.

## Checkout por empresa

O Platform Admin tem a ação autenticada e auditada `POST /internal/v1/platform/actions/elus360-checkout` que cria uma Stripe Checkout Session em modo teste com `client_reference_id=<companyId>`, `metadata.product=elus360` e `subscription_data.metadata` equivalentes. O preço é validado contra o produto ELUS360 e `livemode=false` antes de criar a sessão. O endpoint público deste serviço recebe o webhook real de teste e encadeia pagamento → ativação Paperclip → convite Supabase Auth.

## Pendências explícitas

- Promover `livemode=true` só depois de revisão própria e aprovação do Aranha; este serviço rejeita eventos `livemode=true` em qualquer fase atual.
- Reenvio de convite após falha/ambiguidade exige reconciliação manual; não há retry automático.
- O endpoint público atende somente o caminho exato do webhook em `billing.wandora.com.br`, com TLS e rate-limit no Traefik; `/health` é interno ao container.

## Provisionamento Core em modo teste (opt-in)

Quando `WANDORA_CORE_PROVISIONING_URL` e `WANDORA_ELUS360_PROVISIONING_SECRET_FILE` estão configurados (overlay `compose.provisioning.yaml`) e o evento Stripe test traz `metadata.provisioning_version=elus360-v1` com o perfil `prov_*`, o ativador:

1. configura o segredo `wandora-organization-adapter-hmac` e o plugin `wandora.organization-adapter-v1` para a empresa no Paperclip (valor derivado do segredo de provisionamento; nunca persistido no estado/log);
2. chama o endpoint interno assinado do Core `POST /internal/v1/provisioning/elus360` com a chave idempotente `elus360:provision:<companyId>`;
3. o Core cria/reusa organização, membership owner, perfil, elegibilidade, Ana ativa e vínculo Paperclip↔Core; replay do mesmo evento ou novo evento da mesma empresa não duplica nada e não reenvia convite.
4. antes de preparar a Ana, o ativador exige que a empresa tenha o segredo ativo `wandora.model-api-key` na custódia do Paperclip. Se a empresa já tem o segredo ativo, ele é reutilizado sem nova cópia. Se ainda não tem e `WANDORA_MODEL_SOURCE_KEY_FILE` está configurado (overlay `compose.model-credential-source.yaml`, arquivo read-only fora do repositório), o ativador lê a fonte controlada da Wandora apenas em memória, cria o segredo `wandora.model-api-key` no cofre da empresa via Paperclip (`local_encrypted`, `paperclip_managed`) e confirma por leitura dos metadados que o segredo ativo existe e é único. O valor nunca é incluído em resultado, estado, resposta, erro ou log. O Core é chamado primeiro com `deferActivation: true`, criando a Ana **pausada**; o ativador resolve a Ana gerenciada pelo metadata estável `pluginManagedAgent.agentKey = ana-commercial-v1`, grava `adapterConfig.env.WANDORA_MODEL_API_KEY` como `secret_ref` para o segredo da empresa (preservando `adapterConfig`/`env` existentes) e confirma por leitura que o vínculo permaneceu. Só então chama o Core no modo normal para ativar a Ana e finalizar o provisionamento. Sem o segredo da empresa e sem fonte controlada configurada, o provisionamento falha antes de criar/ativar a Ana; se a cópia ou o vínculo falhar, a Ana não é ativada e o estado fica fail-closed (`failed`/`pending_model_credential`), convergindo no retry.
5. depois do Core ativar, o ativador faz o `finish` aditivo do ELUS360 incluindo os bindings existentes + Ana, sem remover vínculos. Se a Ana ainda não estiver visível após o preparo, há retry limitado; persistindo a ausência, o estado fica `pending_managed_agent` com os IDs do Core e o replay do mesmo evento conclui o vínculo sem repetir o preparo Core.

Sem essas variáveis o fluxo legado (ativação ELUS360 + convite) continua igual. Caixa de e-mail não faz parte deste passo.
