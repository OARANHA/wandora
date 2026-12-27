# Wandora ELUS360 — Paperclip Plugin V1

Conector **oficial de plugin do Paperclip** para instalar o acesso ao ELUS360 por empresa, com leitura de conversas e escrita de CRM supervisionada pelo dono.

- plugin id: `wandora.elus360-v1`
- versão: `0.1.0`
- app do catálogo (namespaced pelo host): `plugin-<hex>-elus360`
- método: `bridge` (`transport: "plugin"`, `auth: "none"`, `ownershipModes: ["customer"]`)
- credencial: configuração company-scoped do plugin com `bridgeToken` no formato `secret-ref` → segredo `wandora.elus360.bridge-token` na custódia do Paperclip; o plugin guarda só a referência e resolve o valor apenas na chamada (`ctx.secrets.resolve`)
- origem fixa em código: `https://elus.wandora.com.br` (nunca vem de argumento)

## Por que plugin connector

O Paperclip instala o plugin uma vez na instância, mas **não dá ferramentas a ninguém só por instalar**. A empresa ganha acesso quando um operador configura a custódia da empresa (config do plugin com `secret_ref`), cria uma Connection do app `elus360` para ela e instala essa Connection para a empresa ou para agentes escolhidos. Credenciais, grants, catálogo, políticas, instalação e auditoria continuam sendo autoridade nativa do Paperclip.

## Catálogo V1 (12 ferramentas)

Leitura (`risk: read`, 8):
`elus360_count_conversations`, `elus360_list_conversations`, `elus360_get_conversation`, `elus360_get_conversation_history`, `elus360_count_leads`, `elus360_list_leads`, `elus360_list_human_cases`, `elus360_get_human_case`.

Escrita supervisionada (`risk: write`, 4):
`elus360_assign_conversation`, `elus360_create_task`, `elus360_update_lead`, `elus360_move_lead_stage`.

Os nomes upstream saem de uma tabela fixa; o chamador nunca escolhe tool upstream, URL ou tenant. Projeções por allowlist continuam sem telefone/e-mail, `contact_id`, `custom_fields`, `media_url`/`media_signed_url`; históricos e listas têm teto.

### Escrita: propõe → dono aprova

Toda ferramenta de escrita declara `risk: write`. Na instalação da Connection, **as quatro escritas precisam entrar em `askFirstCatalogEntryIds`** (Ask first), com as leituras em `enabledCatalogEntryIds`. O Tool Gateway do Paperclip intercepta a chamada, mostra os argumentos para aprovação humana e só executa depois do aceite; a chamada aprovada executa uma única vez. O plugin nunca guarda o argumento nem o token em log/estado.

### Financeiro sempre em aprovação

Nenhuma ferramenta financeira é exposta nesta versão: não há criação/balanço/estorno de lançamento, comanda, cobrança ou honorário, nem envio de mensagem. Ações financeiras continuam na tela do ELUS360, sob ação humana. Se uma versão futura expuser alguma escrita financeira, ela precisará de `risk: destructive` e aprovação formal do Paperclip, além de revisão própria — nunca entra como `Allowed`.

Essa ausência é verificada no build (`verify-artifact.mjs`) e nos testes; não é só documentação.

## Instalação por empresa (caminho oficial)

1. Instale o pacote do plugin na instância pelo instalador oficial do Paperclip (`plugin install` / `upgrade`) e confirme `status=ready`.
2. Na empresa, garanta o segredo company-scoped `wandora.elus360.bridge-token` na tela **Secrets** (valor colado pelo dono) e salve a configuração do plugin vinculando `bridgeToken` a esse segredo via `secret_ref`: `POST /api/plugins/:pluginId/config` com `{"companyId": "...", "configJson": {"bridgeToken": {"type": "secret_ref", "secretId": "..."}}}`. O Paperclip grava o vínculo e resolve o valor só na chamada.
3. Abra **Connectors** (ou use a API oficial) e conecte o app **ELUS360** pelo método `Conectar ELUS360 pela custódia do Paperclip` (sem credencial na Connection; a custódia é a configuração da empresa).
4. Finalize a Connection com:
   - `enabledCatalogEntryIds`: as 8 leituras + as 4 escritas;
   - `askFirstCatalogEntryIds`: **as 4 escritas**;
   - `access`: `{"agentIds": ["<id do agente>"]}` (preferir agente específico; nunca `all_agents` por padrão);
   - `reviewedCatalogEntryIds`: os IDs de catálogo revisados (o app usa quarentena inicial).
5. Confirme catálogo 12/12, perfil default-deny, escritas com política `require_approval`, leituras `allow` para o agente instalado.

A API oficial usada nessa instalação é a mesma do caminho de Connectors:
`POST /api/companies/:companyId/tools/apps/connect` → `GET /api/tool-connections/:connectionId/catalog` (ou `/catalog/refresh`) → `POST /api/companies/:companyId/tools/apps/:connectionId/finish`.
O `galleryKey` do plugin é o slug namespaced devolvido por `GET /api/companies/:companyId/tools/gallery` em `pluginApps[]`.

## Segurança e limites

- Token nunca aparece em prompt, Git, arquivo do plugin, configuração (`secret_ref` é só a referência), log ou resposta de ferramenta; o valor é resolvido a cada chamada via `ctx.secrets.resolve` e a falha vira mensagem normalizada (`provider-unauthorized`, `provider-error`, …).
- `fetch` usa o cliente HTTP do host (`ctx.http.fetch`, capability `http.outbound`), com timeout e `redirect: "error"`.
- Escrita usa apenas handlers de CRM já existentes no MCP do ELUS360 (`mcp:write`, papel `agent`).
- `quarantineNewEntries: true` e `reviewedTools` declarados no manifesto para o host classificar risco e exigir revisão de novas entradas.
- Não há envio de mensagem, publicação de agente, configuração de modelo/prompt (a IA incluída do ELUS360 continua oculta) nem operação financeira.

## Ativação ligada ao pagamento Stripe (modo teste, produção desligada)

O desenho de ativação é separado do conector e está descrito em `docs/decisions/0412-paperclip-elus360-company-plugin-v1.md`. Em resumo: um evento Stripe **de teste** (`livemode=false`) assinado e idempotente confirma o pagamento e chama o caminho oficial de Connection acima para a empresa indicada, usando um segredo de ponte ELUS360 já custodiado para aquela empresa. Nada é ativado em `livemode=true` nesta fase.

## Build e verificação

O build roda em CI (Node 24.21.0) contra o Paperclip fixado em `compatibility.json` (`v2026.1221.0`, commit `f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7`). Não há build pesado na VPS.

```bash
integrations/paperclip/plugins/elus360-v1/scripts/verify-package.sh /path/to/paperclip
```

Gera `paperclip-plugin-wandora-elus360-0.1.0.tgz` reproduzível, com SHA-256 em `artifacts/package-sha256.txt`.
