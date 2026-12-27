# ADR 0421 — Observabilidade Mastra self-hosted com redaction por allowlist V1

- Status: **Proposta implementável em PR próprio; não ativada em produção**
- Data: 2026-12-27
- Escopo: módulo isolado `integrations/mastra/observability-v1`, CI próprio, sem alterar `apps/core`, Paperclip, Stripe, governança de IA ou runtime de produção.
- Referência: ADR 0417 (revisão Mastra; observabilidade média prioridade com exportador próprio/self-hosted e redaction antes de qualquer adoção; sem Studio; sem memória canônica; sem conteúdo de cliente).

## Decisão

1. Adotar, para a futura instrumentação Mastra da Wandora, **spans redigidos por allowlist** com `WandoraRedactionProcessor` + `SensitiveDataFilter` oficial, nessa ordem. `input`, `output` e `requestContext` são substituídos por `{ "redacted": true }`; `attributes`, `metadata` e `errorInfo` passam por allowlist. Prompt, resposta, mensagens, argumentos/resultados de ferramenta, PII, tokens e stack nunca entram no registro exportado.
2. Usar somente um exporter self-hosted de arquivo JSONL local (`SelfHostedJsonlExporter`), com permissão `0600`, rotação limitada e descarte fail-safe; **sem endpoint de rede, sem exportador de terceiro/OTel/Langfuse/Datadog/PostHog/Braintrust, sem `MastraPlatformExporter` e sem `MastraStorageExporter`**. Só spans `span_ended` são persistidos.
3. Dependências fixadas e mínimas: `@mastra/core 1.66.0`, `@mastra/observability 1.25.3` e `zod 4.6.4`. Sem `@mastra/memory`, sem Studio, sem libsql/duckdb/storage e sem pacote de exporter externo.
4. `MASTRA_TELEMETRY_DISABLED=true` permanece definido antes de importar módulos Mastra. O helper `createWandoraTracedMastra` existe para teste e futura integração aprovada; o PR não liga nada em `apps/core` nem em produção.
5. Paperclip continua dono do estado durável de trabalho/execução/uso por agente. Esses spans não criam segundo estado de tarefas nem duplicam o runtime-state do Paperclip; são um sinal técnico opcional e redigido. O helper não configura storage Mastra (o fallback em memória é esperado e não é memória canônica).

## Verificação

- Testes de unidade cobrem allowlist de spans sintéticos (prompt/resposta/argumentos/resultado/erro/PII/segredo), processor in-place, metadata/attributes seguros, JSON malformado e spans inválidos.
- Exporter: apenas `span_ended`, JSONL com schema `wandora.mastra.observability.v1`, `0600`, rotação limitada, falha fechada sem lançar erro ao runtime e rejeição de caminhos/arquivos inválidos.
- Integração real com `Mastra` + `Observability` + workflow determinístico, bloqueando `fetch` global; verifica que nenhum prompt/resposta/PII aparece no JSONL e que o span tem `input`/`output` redigidos.
- CI `Mastra Observability CI` (`Mastra Observability verifier`): Node 24.21.0, `npm ci --ignore-scripts`, checagem de dependências e padrões proibidos (memória, Studio, exporters externos, OTel, `fetch`, URLs, módulos de rede), `npm run verify`.

## Fora de escopo / decisão do Aranha

- Ligar a observabilidade em `apps/core` exige PR próprio e autorização.
- Escolher host/volume/retensão/permissão de leitura do arquivo self-hosted e eventual collector/UI (ex.: OTel Collector + backend) exige decisão do Aranha; collector/UI tem custo de VPS/armazenamento e não é criado aqui.
- Não há promessa de custo zero para backend futuro; o módulo em si não faz chamada externa nem gasta créditos.
