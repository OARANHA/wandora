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
7. Idempotência durável pela Connection existente da empresa (replay não duplica Connection nem instalação) e por `event.id` na instância do serviço.

Nenhuma ferramenta financeira, de envio de mensagem ou de publicação de IA é exposta. Escrita financeira futura continua fora desta superfície.

## Execução

Servidor HTTP privado (exige segredo de assinatura e token de serviço do Paperclip fora do arquivo/repo):

```bash
PORT=8787 HOST=127.0.0.1 \
STRIPE_WEBHOOK_SECRET_FILE=/run/secrets/stripe_whsec \
PAPERCLIP_API_BASE_URL=http://127.0.0.1:3100 \
PAPERCLIP_API_TOKEN_FILE=/run/secrets/paperclip_service_token \
node integrations/paperclip/elus360-activation-v1/src/server.mjs
```

> Nota: esta V1 lê `STRIPE_WEBHOOK_SECRET` e `PAPERCLIP_API_TOKEN` do ambiente; os exemplos com `_FILE` são o destino operacional recomendado antes de expor o endpoint. Não coloque segredo em arquivo do repositório.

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

## Pendências para produção

- Endpoint público/privado com TLS, identidade de serviço dedicada no Paperclip (não token pessoal) e registro do webhook real no Stripe (primeiro em modo teste).
- Persistir `event.id` processados (tabela/arquivo durável) para auditoria; a Connection existente já impede duplicação de estado.
- Definir o preço/diferença do módulo ELUS360 e configurar `client_reference_id` por empresa no fluxo de compra (hoje os Payment Links de teste são compartilhados e não carregam empresa).
- Promover `livemode=true` só depois de revisão própria e aprovação do Aranha.
