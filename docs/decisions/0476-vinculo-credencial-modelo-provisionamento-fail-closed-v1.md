# ADR 0476 — Vínculo fail-closed da credencial de modelo no provisionamento da Ana

- Status: **PR candidato / sem merge e sem deploy**
- Data: 2027-01-02
- Escopo: corrigir a causa do RED da entrega `4fde7e0f` (Ana nova ativa no Core/Paperclip, mas trabalho falha com `409 execution_uncertain` / `model-credential-unavailable`) sem copiar ou duplicar a chave DeepInfra existente e sem chamada real paga.

## Causa raiz verificada

- O plugin `wandora.organization-adapter-v1` declara a Ana no manifesto com `agents[].adapterConfig` ausente.
- `agents.managed.reconcile()` do Paperclip cria o agente gerenciado com `adapterConfig: {}` e não aplica configuração dinâmica por empresa.
- O provisionamento Core chamava `ensureCatalogEmployee` (cria a Ana pausada) e em seguida `activateCatalogEmployee` (retoma e marca ativa no Core) na mesma requisição, antes de qualquer vínculo de credencial.
- O ativador ELUS360 só resolvia a Ana gerenciada depois que o Core já a tinha declarado ativa e nunca escrevia `adapterConfig.env.WANDORA_MODEL_API_KEY`.
- No `wandora_mastra`, a chave é resolvida por execução a partir de `adapterConfig.env.WANDORA_MODEL_API_KEY` como `secret_ref`; sem esse vínculo o bridge não envia `modelApiKey` e o Core responde `409 model-credential-unavailable`, sem custo de modelo.

## Decisão

1. **Pré-requisito fail-closed de custódia:** antes de preparar a Ana, a empresa precisa ter um segredo ativo `wandora.model-api-key` na custódia do Paperclip. O ativador lê apenas metadados (`id`, `key`, `status`); o valor da chave nunca é lido, copiado, gravado em estado/log/resposta ou enviado ao Git.
2. **Provisionamento em duas fases:** o Core aceita `deferActivation: true` na requisição assinada e, nesse modo, cria/reusa organização, perfil, membership, vínculo e a Ana **pausada**, sem ativar nem finalizar o journal. O ativador resolve a Ana gerenciada, confirma o `secret_ref` via `PATCH /api/agents/:id` preservando `adapterConfig`/`env` existentes e lê de volta o agente para exigir `adapterConfig.env.WANDORA_MODEL_API_KEY = { type: "secret_ref", secretId, version: "latest" }`. Só depois disso chama o Core novamente no modo normal para ativar a Ana e finalizar o provisionamento.
3. **Nunca Ana ativa sem credencial:** se o segredo de modelo da empresa não existir/for ambíguo, o provisionamento falha antes de chamar o Core ou criar a Ana. Se o vínculo ou a leitura de confirmação falhar, a Ana permanece pausada, o Core não é chamado para ativar e o estado fica `pending_model_credential`. O retry é idempotente e converge sem repetir o preparo.
4. **Não duplicar a chave:** o código não cria o segredo `wandora.model-api-key` nem copia a chave da empresa Wandora. A origem da chave de cada empresa nova depende de decisão do Aranha.

## Decisão necessária do Aranha (linguagem leiga)

Hoje a chave que paga o modelo da Ana está guardada só na custódia da empresa Wandora. Cada empresa nova precisa ter uma credencial de modelo própria guardada no cofre do Paperclip daquela empresa; o código agora só ativa a Ana depois que essa credencial existir e estiver ligada à Ana. Sem isso, o provisionamento para antes de ativar a Ana e ninguém fica "ativo" sem conseguir trabalhar.

Qual caminho você autoriza para as empresas novas?

1. **Modelo pago pela Wandora:** autorizar uma cópia controlada da mesma chave DeepInfra no cofre de cada empresa nova (uma custódia por empresa; a conta/custo do modelo continua sendo da Wandora); ou
2. **Chave do cliente (BYOK):** cada cliente coloca a própria chave da DeepInfra no cofre da empresa dele antes do provisionamento; ou
3. **Outra política** (por exemplo provedor/orçamento diferente por empresa).

Até essa decisão, o PR fica pronto e seguro: empresa nova sem segredo de modelo não ativa a Ana.

## Verificação

- Ativador (`node --test integrations/paperclip/elus360-activation-v1/test/*.test.mjs`): **33/33** — inclui falha fechada sem segredo, vínculo antes da ativação, falha de vínculo sem ativar no Core com retry convergente, `prepare` assinado com `deferActivation: true`, e integração com mocks + adapter real provando `provisionamento → secret_ref → execução admitida` e contraprova `adapterConfig={}` → `409`.
- Core: `npm run typecheck`, `npm run build` e **232/232** testes não-integração; inclui handler aceitando `deferActivation`, e execução retornando `409 model-credential-unavailable` sem chave / admitindo com `modelApiKey`.
- Teste de integração PostgreSQL do Core (`apps/core/test/elus360-provisioning.integration.test.ts`) cobre preparo pausado → replay sem reativar → ativação única; executado no CI.
- Nenhuma chamada real a Stripe, DeepInfra ou Paperclip de produção; nenhum segredo real em Git/chat/log/arquivo.

## REDs e limites restantes

- Sem merge e sem deploy; imagens/overlays/estado de produção intactos.
- `#488` e site `#8` não foram tocados.
- A empresa de teste já provisionada antes desta correção (Ana ativa com `adapterConfig={}`) não é reparada automaticamente por este código; depois do deploy e da decisão de custódia, precisa receber o segredo da empresa e o vínculo `secret_ref`.
- Sem a decisão do Aranha sobre a origem da credencial, empresas novas ficam bloqueadas antes da ativação da Ana por desenho (fail-closed).
