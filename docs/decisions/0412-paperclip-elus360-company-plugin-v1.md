# ADR 0412 — ELUS360 como plugin instalável por empresa no Paperclip (V1)

- Status: **CI VERDE / INSTALADO E ATIVADO EM TESTE NA WANDORA / PRODUÇÃO DE COBRANÇA DESLIGADA**
- Data: 2026-12-27
- Depende de: ADR 0406 (ponte ELUS360 read-only) e do modelo oficial de plugin connectors do Paperclip `v2026.1221.0`.

## Contexto

O ELUS360 já é lido pela Ana da Wandora por um MCP `local_stdio` read-only, com 8 tools e token `dsk_` em custódia do Paperclip. Para vender como módulo por empresa, o acesso precisa:

1. ser instalável por empresa pelo caminho oficial de Connectors do Paperclip, sem credencial de admin no prompt nem conector global implícito;
2. expor as leituras de conversas/leads/casos e uma escrita supervisionada (agente propõe, dono aprova no Paperclip, execução ocorre uma vez);
3. manter financeiro sempre sob aprovação;
4. ligar a ativação ao pagamento Stripe **em modo teste primeiro**, com `livemode=true` desligado.

## Decisão

Criar o plugin `wandora.elus360-v1` em `integrations/paperclip/plugins/elus360-v1/` usando o contrato oficial `apps` + `transport: "plugin"` do Paperclip.

O plugin instalado apenas adiciona um tipo de connector ao catálogo (slug namespaced pelo host). Ferramentas só chegam a um agente quando existe uma Connection da empresa, com grant/credencial e instalação para agente ou empresa. Assim, “instalável por empresa” usa a autoridade nativa do Paperclip: Connection + grant + install + profile/políticas. Não há segundo registro de conexões nem cofre na Wandora.

### Superfície V1

- 8 leituras (mesmo catálogo/projeções da ponte read-only comprovada): conversas, histórico, contagem/lista de leads, casos humanos.
- 4 escritas de CRM: `elus360_assign_conversation`, `elus360_create_task`, `elus360_update_lead`, `elus360_move_lead_stage`.
- Todas as escritas são `risk: write`, com descrição explícita de aprovação do dono; a instalação deve colocá-las em Ask first (`askFirstCatalogEntryIds`). O Tool Gateway do Paperclip é quem intercepta, mostra argumentos e executa uma única vez após aprovação.
- Nenhuma ferramenta financeira, de cobrança/comanda/honorário/estorno, de envio de mensagem, de publicação de agente ou de configuração de IA é exposta. Financeiro permanece na tela do ELUS360, sob ação humana. Futura escrita financeira exigiria `risk: destructive` + aprovação formal e revisão própria.
- `reviewedTools` e `quarantineNewEntries: true` no manifesto para classificação de risco e revisão de novas entradas.

### Credencial e isolamento

O método `bridge` usa `auth: "none"` e `ownershipModes: ["customer"]`. O plugin declara `secrets.read-ref` e `instanceConfigSchema` company-scoped com o campo `bridgeToken` no formato `secret-ref`; a configuração da empresa aponta para o segredo `wandora.elus360.bridge-token` já custodiado pelo Paperclip. O worker guarda apenas a referência, chama `ctx.secrets.resolve(ref, { companyId, configPath: "bridgeToken" })` a cada execução e não cacheia nem devolve o valor. O Paperclip registra o vínculo em `company_secret_bindings` e só resolve o segredo com contexto explícito da empresa. Origem fixa `https://elus.wandora.com.br`; chamador não escolhe URL, tenant ou nome upstream.

### Ativação Stripe

O pagamento confirma o direito de ativação; a ativação em si usa o caminho oficial de API de Connectors do Paperclip para a empresa alvo. O contrato:

- endpoint receptor verifica a assinatura Stripe sobre o corpo bruto (`Stripe-Signature`, tolerância curta) e rejeita o que não for `livemode=false` nesta fase;
- evento elegível: `checkout.session.completed` / `invoice.paid` / `customer.subscription.created`, com `paperclip_company_id` em `client_reference_id` ou metadata da assinatura/sessão;
- idempotência pelo ID do evento Stripe e por conexão existente da empresa para o app `elus360` (replay não duplica Connection/instalação);
- a empresa alvo precisa ter o segredo `wandora.elus360.bridge-token` já custodiado; o ativador salva a config do plugin com `bridgeToken` como `secret_ref` apontando para esse segredo e referencia o vínculo existente, sem receber nem imprimir o token;
- a Connection é finalizada com leituras + escritas habilitadas e as 4 escritas em Ask first; instalação preferencialmente por agente (Ana), nunca `all_agents` por padrão;
- `livemode=true` e `STRIPE_MODE=production` falham fechado nesta fase; não há cobrança real nem ativação de produção.

A implementação de referência/teste de ativação vive fora do plugin, em `integrations/paperclip/elus360-activation-v1/` (servidor HTTP privado, CLI e testes com HMAC real), porque o SDK de plugin não expõe criação genérica de Connections e não se deve dar credencial de Board a plugin. Ela usa a API oficial do Paperclip com identidade de serviço dedicada e escopo mínimo, nunca o token pessoal do Aranha. Em produção, o endpoint público Stripe, o segredo de assinatura e a identidade de serviço ainda são gates operacionais explícitos.

## Validação executada (2026-12-27)

- Plugin `wandora.elus360-v1` `0.1.0` instalado no Paperclip fixado via CLI oficial: `ready`, `healthy`; artefato de CI SHA-256 `7c2d492a543bcd5aaa16fd074f74b3fc8daeed2b42d3e2ed536ec756d8577ca1` (run `52073164339`).
- Ativação real de teste na empresa Wandora pelo ativador `integrations/paperclip/elus360-activation-v1/` com evento Stripe de teste assinado (`livemode=false`): Connection `ELUS360` `db8fd179-c63d-4eb2-821b-b2c685b0e4b2` ativa, config `bridgeToken` como `secret_ref` para `wandora.elus360.bridge-token`, perfil deny com 12 tools, 4 escritas em `require_approval`, install somente na Ana. Replay retornou `already_active`; `livemode=true` foi rejeitado.
- Leitura real pelo plugin como Ana via Tool Gateway: `elus360_count_conversations` retornou `total=4`/`open=3`/`ai_handling=1` com `decision=allowed`.
- A entrega de webhook real pelo Stripe e o checkout com `client_reference_id` por empresa continuam pendentes; nenhum Stripe de produção foi acessado.

## Não-decisões / pendências

- Não cria endpoint público nem registra webhook real no Stripe nesta entrega; o fluxo é qualificado com eventos assinados de teste e, quando aplicável, uma execução controlada em modo teste.
- Não altera a ponte MCP read-only existente; o novo connector é adicional e pode ser removido sem afetar a Ana atual.
- Não promove cobrança de produção, preço anual ELUS360, CTA anual do site, webchat ou divulgação.
- Não builda na VPS: artefato instalável vem do CI fixado no commit Paperclip de `compatibility.json`.
- `minimumHostVersion` fica ausente no manifesto: o host `v2026.1221.0` informa a versão com prefixo `v` e o `compareSemver` do paperclip-loader rejeita o prefixo, quebrando o install; a compatibilidade efetiva continua fixada em `compatibility.json` e validada no CI contra o commit `f5ed6c43…`.
