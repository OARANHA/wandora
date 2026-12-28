# ADR 0429 — DeepSeek-V4.1-Flash-1214 como modelo oficial padrão do Core

- Status: **ACEITO / CI E DEPLOY EM PRODUÇÃO**
- Data: 2026-12-27
- Escopo: tornar `deepinfra/deepseek-ai/DeepSeek-V4.1-Flash-1214` o modelo padrão global do runtime supervisionado do Core, mantendo 1017 na allow-list para rollback e para seleção explícita por agente.

## Decisão

- O Compose revisado `infra/stacks/core/compose.agent-runtime-model.yaml` passa a declarar `WANDORA_MODEL_PROVIDER=deepinfra` e `WANDORA_MODEL_ID=deepseek-ai/DeepSeek-V4.1-Flash-1214`.
- `apps/core/src/runtime/config.ts` aceita apenas `deepseek-ai/DeepSeek-V4.1-Flash-1017` ou `deepseek-ai/DeepSeek-V4.1-Flash-1214` para o provedor `deepinfra`; qualquer outro ID continua rejeitado fail-closed, a `baseUrl` continua fixa em `https://api.deepinfra.com/v1/openai` e `WANDORA_MODEL_API_KEY_FILE` continua proibido no caminho DeepInfra (chave resolvida por execução na custódia do Paperclip).
- O modelo por agente no Paperclip continua tendo precedência sobre o padrão global; a allow-list do runtime e do adapter não muda (`1017`, `1214`, `mistral-small-2603`).
- O teste de runtime cobre explicitamente os dois IDs DeepInfra aceitos e rejeita um ID não aprovado; o CI do Operator/Compose valida o novo valor do overlay.

## Motivo

O Aranha definiu `DeepSeek-V4.1-Flash-1214` como modelo oficial. O 1017 era o default legado; usá-lo apenas como opção explícita de rollback evita que agentes sem seleção por agente continuem herdando o modelo antigo.

## Não-objetivos

- alterar a allow-list de provedores;
- remover 1017 da allow-list;
- afetar a configuração por agente já definida no Paperclip;
- tocar em Stripe, segredos ou dados de clientes.
