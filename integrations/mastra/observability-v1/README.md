# Mastra observability v1 — self-hosted, allowlist-redacted

Módulo isolado de observabilidade Mastra para a Wandora, com **redaction por allowlist antes de qualquer exportação** e **exporter JSONL local/self-hosted**. Não envia prompt, resposta, argumentos/resultados de ferramenta, PII ou segredos para terceiro, não usa `MastraPlatformExporter`/`MastraStorageExporter`, não expõe Studio e não usa `@mastra/memory`.

## O que este módulo faz

- `WandoraRedactionProcessor`: processador de spans que substitui `input`, `output` e `requestContext` por `{ "redacted": true }`, descarta `tags`/identidades de entidade e filtra `attributes`/`metadata`/`errorInfo` por allowlist. Mensagem, stack e detalhes de erro nunca saem; só nome/código estáveis e seguros.
- `SensitiveDataFilter` oficial do Mastra como segunda camada (campos sensíveis conhecidos, `redactionStyle: 'full'`), executada depois do processador de allowlist.
- `SelfHostedJsonlExporter`: grava somente eventos `span_ended` já redigidos em `<directory>/spans.jsonl`, com permissão `0600`, diretório `0700`, rotação limitada (`maxBytes`, `maxFiles`) e falha fechada (conta descarte em `stats`, nunca loga o span bruto e nunca quebra a execução). Não aceita URL nem endpoint de rede.
- `createWandoraObservability({ directory })`: monta `Observability` com apenas esse exporter e os dois processadores. `serializationOptions` limita tamanho/profundidade por defesa em profundidade.
- `createWandoraTracedMastra({ workflows, directory })`: helper para instanciar `Mastra` com a observabilidade acima em testes ou futura integração aprovada.
- `MASTRA_TELEMETRY_DISABLED=true` é definido antes de carregar qualquer módulo Mastra.
- O helper não configura storage Mastra; o aviso de fallback em memória é esperado e não cria memória canônica. O Paperclip continua dono do estado durável de trabalho/execução.

## O que é preservado

Somente estrutura e correlação: `id`/`traceId`/`parentSpanId` quando seguros, `name`/`type` validados, tempos e `durationMs`, `isRootSpan`, `isEvent`, presença redigida de input/output/requestContext, `attributes` da allowlist (`usage` numérico, `model`, `modelId`, `provider`, `providerId`, `finishReason`, `stopReason`, `toolName`, `operation`, `success`, `errorCode`, `status`, `risk`, `decision`, `outcome`, `maxSteps`, `stepCount`, `maxOutputTokens`) e `metadata` da allowlist (`runId`, `workflowId`, `workflowRunId`, `workflowStepId`, `stepId`, `agentId`, `toolName`, `model`, `provider`, `finishReason`, `stopReason`, `success`, `errorCode`, `status`, `risk`, `decision`, `outcome`, `environment`, `serviceName`, `experimentId`, `source`). Valores fora do formato seguro são descartados, nunca truncados parcialmente.

## O que nunca é exportado

Prompt, instruções, resposta, mensagens, histórico, argumentos/resultados de ferramentas, `requestContext`, tags livres, identidades de entidade, contato/e-mail/telefone, tokens, chaves, senhas, stack traces, mensagens de erro e qualquer campo fora da allowlist.

## Limites e decisão pendente do Aranha (produção)

Este PR entrega o módulo e o CI próprios; **não altera `apps/core`, não ativa observabilidade em produção e não sobe collector/backend**.

Antes de ligar em produção, o Aranha precisa decidir:

1. Em qual host/volume self-hosted o diretório JSONL ficará, quem pode lê-lo e qual a retenção/rotação (`maxBytes`/`maxFiles`) aprovada.
2. Se haverá apenas leitura direta do JSONL ou um collector/UI self-hosted (por exemplo OTel Collector + backend) — este último teria custo de VPS/armazenamento e exige decisão explícita.
3. A autorização para o PR de integração em `apps/core`, que deve continuar mantendo `MASTRA_TELEMETRY_DISABLED=true`, sem Studio exposto, sem memória Mastra canônica e sem duplicar o runtime-state do Paperclip.

Enquanto isso, o módulo é uma proposta implementável e testada em CI, sem custo e sem tráfego de dados para terceiros.

## Dependências fixadas

`@mastra/core 1.66.0`, `@mastra/observability 1.25.3`, `zod 4.6.4`. Sem `@mastra/memory`, `@mastra/studio`, `@mastra/otel-exporter`, `@mastra/langfuse` ou qualquer backend/storage. CI rejeita dependência fora dessa lista e padrões proibidos.

## Verificação local

```bash
cd integrations/mastra/observability-v1
npm ci --ignore-scripts --no-audit --no-fund
npm run verify
```

Os testes bloqueiam `globalThis.fetch`, falham se houver tentativa de rede e cobrem: allowlist de redaction, processor in-place, exporter JSONL com rotação e falha fechada, integração real com workflow Mastra, ausência de Studio/memória/exporter externo e pinos do lockfile.
