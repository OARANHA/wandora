# ADR 0413 — Wandora Office e modelo por agente Paperclip↔Core V1

- Status: **CODE CANDIDATE / READ-ONLY OFFICE / PER-AGENT MODEL CONFIG**
- Date: 2026-12-27
- Scope: evoluir a área administrativa somente leitura para o Escritório do Aranha e permitir que cada agente defina provedor/modelo na própria ficha do Paperclip, mantendo a chave sob custódia do Paperclip e entregue apenas na execução.

## 1. Modelo por agente

Cada agente `wandora_mastra` pode declarar no `adapterConfig` do Paperclip:

```json
{
  "model": {
    "providerId": "deepinfra",
    "modelId": "deepseek-ai/DeepSeek-V4.1-Flash-1214"
  },
  "env": {
    "WANDORA_MODEL_API_KEY": {
      "type": "secret_ref",
      "secretId": "…",
      "version": "latest"
    }
  }
}
```

Fluxo assinado Paperclip → Core:

1. O adapter lê `ctx.config.model` (configuração do agente), valida a forma e a allow-list local e envia somente `{providerId, modelId}` dentro do corpo JSON já assinado por HMAC.
2. O Core valida novamente o par contra sua própria allow-list; `baseUrl` nunca vem do agente, é resolvida pelo Core (`deepinfra` → `https://api.deepinfra.com/v1/openai`; `mistral` → `https://api.mistral.ai/v1`).
3. Quando `model` está presente, o modelo selecionado usa obrigatoriamente a chave resolvida pelo Paperclip para aquela execução (`modelApiKey`, originada de `secret_ref`); o runtime não cai para a chave global de outro provedor. Sem `model`, o comportamento antigo é preservado (padrão global do operador).
4. O modelo selecionado é usado em memória na execução Mastra; o log de uso `wandora.agent-runtime.model-usage` registra `providerId`/`modelId` reais, sem chave.
5. Trocar o modelo é alterar a configuração do agente no Paperclip (`adapterConfig.model`); não exige alteração de código, rebuild ou terminal no Core.

Allow-list V1: `deepinfra/deepseek-ai/DeepSeek-V4.1-Flash-1017`, `deepinfra/deepseek-ai/DeepSeek-V4.1-Flash-1214`, `mistral/mistral-small-2603`. O `WANDORA_MODEL_ID` global continua fixado em `deepseek-ai/DeepSeek-V4.1-Flash-1017` para não ampliar o comportamento padrão de quem não tem seleção por agente.

## 2. Escritório do Aranha (Platform Admin)

O runtime `apps/platform-admin` continua separado do Core, sem credencial de banco, Stripe, provedor ou sessão de cliente. A área foi ampliada a partir do PR #407:

- `GET /internal/v1/platform/office`: snapshot somente leitura com empresas, pacotes, agentes (modelo e custódia da chave), conectores habilitados por empresa, saúde em semáforo e resumo.
- `GET /internal/v1/platform/clients`: mantido para clientes e assinaturas.
- `GET /` e `GET /admin`: página estática sem dependências externas; token de operador apenas em memória.
- Ingress privado pelo caminho `/escritorio/` no bridge autenticado do `control.wandora.com.br` (Cloudflare Access), sem publicar porta do container.

O snapshot é um arquivo operador-only montado read-only (`WANDORA_PLATFORM_ADMIN_CLIENTS_FILE`). O coletor `apps/platform-admin/scripts/collect-paperclip-snapshot.mjs` lê a API oficial do Paperclip com token de operador (nunca o grava no snapshot) e produz o JSON normalizado. O loader falha fechado para formato inválido, modelo com campos extras/URL, pacote desconhecido ou IDs duplicados. Nenhum segredo, `secretId`, token ou credencial entra no snapshot.

### Ações de escrita

Esta fatia é deliberadamente somente leitura (`GET`; qualquer outro método em `/` e `/internal/v1/platform/*` retorna `405`). Não existe ação de dinheiro ou de acesso nesta área. A regra para as próximas fatias fica registrada:

- toda ação de escrita deve gerar trilha de auditoria (operador, alvo, antes/depois sem segredos, resultado);
- ações que alterem dinheiro, cobrança, plano ou acesso (permissões, credenciais, segredos, conectores) exigem aprovação explícita adicional do operador antes de aplicar;
- modelo por agente é configuração do agente no Paperclip e, quando ganhar ação no escritório, também terá auditoria; não move dinheiro nem concede acesso por si só.

## 3. Não-objetivos

- criar cobrança, alterar preço/plano ou tocar em Stripe;
- expor segredo, `secretId` ou token no snapshot, UI, log ou Git;
- ativar ou instalar automaticamente novos conectores;
- substituir o Paperclip como autoridade de configuração de agentes;
- publicar o Platform Admin em hostname público sem a camada de acesso existente.
