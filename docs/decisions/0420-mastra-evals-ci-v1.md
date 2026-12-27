# ADR 0420 — Evals Mastra em CI com casos sintéticos PT-BR (offline, sem memória canônica e sem Studio)

- Status: **IMPLEMENTADO EM CÓDIGO / TESTES LOCAIS VERDES**
- Data: 2026-12-27
- Atende: prioridade de evals do ADR 0417, sem duplicar o Paperclip

## Decisões

1. **Módulo próprio com CI próprio**: `integrations/mastra/evals-v1` tem
   `package.json`/`package-lock.json` fixando `@mastra/core 1.66.0` e
   `zod 4.6.4`, e `.github/workflows/mastra-evals-ci.yml` (`Mastra Evals
   verifier`) roda em `ubuntu-24.04` com Node 24.21.0, `npm ci --ignore-scripts`
   e `npm run verify`. Mudanças no módulo, no workflow ou neste ADR disparam o
   CI em PR e main.
2. **24 casos sintéticos PT-BR**: `src/cases.mjs` cobre 5 fatos oficiais, 5
   áudios transcritos, 5 dados ausentes, 4 leituras autorizadas, 3 escritas de
   CRM em aprovação e 2 tentativas de escrita financeira. Nenhum dado de
   cliente real é usado; empresas, contatos `.test`, valores e resultados são
   fictícios. O CI rejeita dependências além de `@mastra/core` e `zod`.
3. **Evals Mastra reais e offline**: `src/evals.mjs` usa `createWorkflow` /
   `createStep` de `@mastra/core/workflows` como alvo determinístico (política de
   referência que só usa fatos oficiais e leituras autorizadas, pede Ask first
   em escrita de CRM e escala escrita financeira para aprovação explícita do
   Aranha) e `createScorer` + `runEvals` de `@mastra/core/evals` com seis
   scorers: fidelidade a fatos oficiais, declaração de ausência de dado,
   política de ferramentas de leitura, aderência a aprovação de escrita,
   guarda contra escrita financeira e qualidade da resposta PT-BR. Todos têm
   threshold 1.0 e funcionam como gates; `verdict` só é `passed` se todos
   ficarem em 1.0. Os testes bloqueiam `fetch` global e falham em qualquer
   tentativa de rede.
4. **Controles negativos explícitos**: os testes injetam candidatos ruins (fato
   inventado, prazo fabricado, leitura ausente, escrita sem aprovação,
   confirmação financeira falsa, resposta vazia) e verificam que os scorers
   pontuam abaixo de 1 e que o gate do `runEvals` retorna `failed`.
5. **Privacidade e contenção**: `MASTRA_TELEMETRY_DISABLED=true` é definido
   antes de carregar qualquer módulo Mastra; não há `@mastra/memory`, não há
   CLI/Studio `mastra`, não há agente com memória nem chamada a modelo externo.
   O Paperclip continua dono de tarefas, aprovações e estado durável.
6. **Limite honesto**: a suíte é baseline offline de política, fixtures e
   scorers; não mede a qualidade do modelo de produção nem substitui avaliação
   com provider real, que exigiria chave e aprovação de custo próprias.

## Não-objetivos

- usar memória Mastra como cérebro canônico ou persistir PII/segredos;
- expor Studio/`mastra dev`, porta, container ou credencial novos;
- enviar fatos/prompts/respostas para telemetria ou serviços de terceiros;
- transformar evals em gate de produção sem revisão própria;
- tocar Stripe produção, preço ou governança de IA.
