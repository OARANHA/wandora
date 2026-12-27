# ADR 0416 — Checkout ELUS360 por empresa, webhook real de teste, convite de acesso e pacotes de plugins por segmento

- Status: **IMPLEMENTADO EM CÓDIGO / TESTES LOCAIS VERDES / E2E DE TESTE A REGISTRAR APÓS DEPLOY**
- Data: 2026-12-27
- Estende: ADR 0412 (plugin ELUS360), ADR 0415 (painel super admin v3)

## Decisões

1. **Checkout por empresa no Platform Admin**: ação autenticada `POST /internal/v1/platform/actions/elus360-checkout` cria uma Stripe Checkout Session em **modo teste** com `mode=subscription`, `client_reference_id=<companyId>`, `metadata.product=elus360`, `metadata.paperclip_company_id=<companyId>` e os mesmos metadados em `subscription_data.metadata`. Antes de criar a sessão, o serviço lê `/v1/prices/:id?expand[]=product` e exige `livemode=false`, preço ativo recorrente, valor positivo e produto cujo nome seja ELUS360. A URL retornada precisa ser `https://checkout.stripe.com/...` e a sessão `cs_test_...`; qualquer coisa fora de teste falha fechado. A ação é auditada (`company.checkout.elus360`) com sessão, valor, moeda e ciclo, sem URL/chave.
2. **Webhook público mínimo e dedicado**: o serviço `integrations/paperclip/elus360-activation-v1` (agora deployável em `wandora-elus360-activation`) expõe somente `POST /internal/stripe/elus360-activation` em `billing.wandora.com.br` via Traefik com TLS Let's Encrypt (DNS challenge) e rate-limit; `/health` é interno ao container. Container `read_only`, `cap_drop: ALL`, `no-new-privileges`, sem portas publicadas, redes `wandora-core` e `wandora-edge`.
3. **Salvaguardas do webhook**: assinatura HMAC `Stripe-Signature` sobre corpo bruto com tolerância de 300 s; rejeita `livemode=true`; aceita apenas `checkout.session.completed` pago (`payment_status` `paid`/`no_payment_required`), `invoice.paid` e `customer.subscription.created`; exige UUID de empresa em `client_reference_id`/metadata e `metadata.product=elus360`; corpo máximo 2 MB; resposta HTTP remove `secretId`.
4. **Ativação e idempotência duráveis**: após pagamento confirmado, chama o caminho oficial de Connectors do Paperclip (8 leituras, 4 escritas em Ask first, instalação no CEO único ou escopo revisado). Estado em `/data/activation-state.json` (modo 600, escrita atômica) registra eventos e convites por empresa; replay do mesmo evento ou novo evento da mesma empresa não duplica Connection nem convite. Os eventos são serializados no processo.
5. **Convite de acesso único**: após ativar, envia `POST {SUPABASE_AUTH_URL}/auth/v1/invite?redirect_to=https://app.wandora.com.br/accept-invite` para o e-mail do comprador presente no `checkout.session.completed`, usando segredo Supabase somente em arquivo read-only. Antes da chamada grava estado `attempted`; sucesso vira `sent`; falha/ambiguidade vira `failed`/`ambiguous` e **não é repetida automaticamente**. O estado guarda somente hash SHA-256 curto do e-mail, nunca o e-mail puro. Respostas e logs não expõem segredo nem e-mail.
6. **Custódia de segredos**: webhook secret Stripe, credencial Supabase (arquivo 600), token de operador Paperclip (auth.json existente read-only) e chave Stripe de teste do Platform Admin (arquivo 600) ficam somente em custódia do host/VPS, nunca em Git, snapshot, resposta, log ou auditoria.
7. **Catálogo curado de plugins/conectores por segmento**: a partir do catálogo vivo do Paperclip (102 apps + 2 plugins instalados), `src/packages.mjs` define três pacotes: Elétrica/Serviços, Loja/Comércio e Clínica. ELUS360 entra em todos com 8 leituras e 4 escritas em Ask first. Google só entra por métodos granulares `customer-*-oauth` com justificativa (Agenda/Sheets/Gmail) e OAuth do cliente; Gmail archive e Google Workspace Closed Beta ficam fora; na Clínica ficam fora Gmail, Sheets, Drive e Docs para proteger dados clínicos. Stripe (S4 financeiro), AWS, Supabase, 1Password, provedores de modelo (IA incluída oculta) e agregadores amplos (Zapier, Composio, Arcade, Executor) e AgentMail/Resend ficam fora dos pacotes.
8. **Área de plugins no Escritório**: página `Plugins & pacotes` exibe a relação curada e exclusões; na ficha da empresa, o superadmin aplica o pacote em teste (`company.package`, auditado), liga/desliga conectores existentes (`connector.enabled`, auditado) e gera checkout ELUS360 de teste por empresa. Ativação de conectores que exigem OAuth/API key de terceiro não é fabricada pelo painel: mostra o requisito e mantém a conexão no fluxo oficial do Paperclip.
9. **Sem Studio Mastra**: nenhuma alteração religa o operator-console Mastra; a análise de recursos Mastra fica em documento separado e o Studio permanece decisão futura do Aranha.

## Não-objetivos

- tocar Stripe de produção, `livemode=true`, criar cobrança real ou gastar dinheiro;
- ativar conectores de terceiros sem credencial do cliente;
- reenviar convite automaticamente após falha/ambiguidade;
- expor plugin interno `wandora.organization-adapter-v1` ao cliente;
- alterar dados clínicos ou misturar MedicsPro com CRM/agentes.

## Evidências iniciais

- `node --test integrations/paperclip/elus360-activation-v1/test/*.test.mjs`: 14/14 verdes, incluindo HMAC, `livemode=true` rejeitado, produto obrigatório, checkout não pago ignorado, convite único durável, falha sem reenvio, servidor HTTP sem `secretId`, config por arquivo.
- `node --test apps/platform-admin/test/*.test.mjs`: 23/23 verdes, incluindo checkout de teste com `client_reference_id`, validação de produto/preço/live, pacotes curados, ação de pacote auditada, ação de checkout auditada, UI da área nova.
- E2E real em Stripe test mode e print do painel serão anexados ao relatório após deploy do commit mergeado.
