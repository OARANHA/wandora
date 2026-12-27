# ADR 0417 — Revisão de capacidades Mastra para o produto Wandora (sem duplicar o Paperclip; Studio permanece desligado)

- Status: **ANÁLISE CONCLUÍDA / SEM RELIGAR STUDIO / SEM NOVA DEPENDÊNCIA**
- Data: 2026-12-27
- Fontes oficiais consultadas: `https://mastra.ai/docs/memory/overview`, `https://mastra.ai/docs/observability/overview`, `https://mastra.ai/docs/evals/overview`, `https://mastra.ai/docs/workflows/overview` (HTTP 200 em 2026-12-27), além do código local.

## O que já usamos (evidência no repositório)

- `apps/core/package.json`: dependência única `@mastra/core` `1.66.0`; sem `@mastra/memory`, sem pacote de observabilidade/evals/Studio.
- `apps/core/src/agent-runtime/mastra-deterministic.ts`: `Mastra`, `createTool`, `createWorkflow`/`createStep` e execução de workflow determinístico de proposta supervisionada.
- `apps/core/src/agent-runtime/mastra-supervised-model.ts`: `Agent` + `createTool` para trabalho interno supervisionado; `process.env.MASTRA_TELEMETRY_DISABLED = 'true'` é definido antes de importar qualquer módulo Mastra, por privacidade de dados do cliente.
- `integrations/mastra/operator-console-v1` é legado aposentado (ADR 0414); o CI `operator-consoles-ci` garante que ele não seja religado no control bridge.

## O que falta e vale usar

| Capacidade Mastra | Situação atual | Recomendação | Limite para não duplicar o Paperclip |
|---|---|---|---|
| **Workflows** | Já usado no caminho determinístico | **Usar mais** como orquestração determinística de playbooks aprovados (ex.: qualificação → rascunho → aprovação → envio) | Paperclip continua dono de tarefas, fila, atribuição e aprovações; workflow Mastra só orquestra passos puros e testáveis, sem criar segundo estado durável de trabalho |
| **Evals / scorers** | Não usado | **Alta prioridade** para CI offline: avaliar fidelidade a fatos oficiais, uso correto de ferramentas de leitura, aderência a aprovação e recusa de escrita financeira, com fixtures sintéticas e sem dados de cliente | Evals rodam em CI/artefatos, não em runtime de cliente; não viram gate de produção sem revisão própria; não guardam dados reais de clientes |
| **Observability** | Desligada explicitamente | **Média prioridade** com exportador próprio/self-hosted e redaction antes de qualquer adoção; primeiro padronizar spans Wandora (correlation/run id, tool read, duração) sem conteúdo de cliente | Não enviar telemetria para terceiros; não duplicar o runtime-state/uso que o Paperclip já registra por agente; nenhum segredo/prompt/conteúdo do cliente em span |
| **Memory** | Não usada de propósito | **Não adotar como memória canônica agora**. Se necessário no futuro, apenas scratchpad curto por conversa com TTL, subordinado ao grounding canônico da Wandora e sem virar fato oficial | Fatos da empresa continuam em `organization_grounding`/owner statement; histórico de trabalho no Paperclip; memória Mastra não pode criar segundo cérebro nem persistir PII/segredos |
| **Studio** | Aposentado | **Não religar agora**; fica como bancada futura somente por decisão explícita do Aranha | Sem container/porta/credencial nova no control bridge; sem reabrir a dívida de build do console legado |

## Próximo passo vendável (proposto)

1. Criar suíte de evals Mastra em CI com 20–30 casos sintéticos do atendimento comercial (PT-BR, áudio transcrito, fatos oficiais, ausência de dado, tentativa de escrita financeira).
2. Instrumentar spans Wandora redigidos e comparar com runtime-state do Paperclip sem adicionar exportador externo.
3. Só depois avaliar memória de conversa curta e, por último, Studio como bancada local/privada com aprovação do Aranha.
