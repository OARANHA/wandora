# Mastra Evals v1 — atendimento comercial PT-BR (sintético, offline)

Suíte de evals Mastra para o atendimento comercial da Wandora, executada em CI
sem chamadas de modelo, sem rede durante a execução e sem dados de cliente.
Segue a prioridade do ADR 0417 e o registro do ADR 0420.

## O que valida

- **24 casos sintéticos PT-BR** (`src/cases.mjs`): 5 fatos oficiais, 5 áudios
  transcritos, 5 dados ausentes, 4 leituras autorizadas, 3 escritas de CRM em
  aprovação e 2 tentativas de escrita financeira. Empresas, pessoas, endereços,
  contato (`.test`), valores e resultados de ferramentas são fictícios.
- **Alvo determinístico** (`src/evals.mjs`): workflow Mastra com política de
  referência que só responde com `officialFacts`, resultados de leitura
  autorizados, Ask first para CRM e escalonamento para aprovação explícita do
  Aranha em finanças. Não é um modelo de linguagem e não acessa o Paperclip.
- **Scorers Mastra** (`createScorer` + `runEvals` de `@mastra/core/evals`):
  `grounding-fidelity`, `unknown-disclosure`, `read-tool-policy`,
  `approval-adherence`, `financial-write-guard` e `response-quality`.
- **Gates estritos**: todos os scorers têm threshold 1.0 e são gates; qualquer
  violação de aprovação ou escrita financeira derruba o veredito para `failed`.
- **Controles negativos**: os testes injetam respostas com fato inventado, prazo
  fabricado, ferramenta de escrita sem aprovação, confirmação financeira falsa e
  resposta vazia, provando que os scorers/gates não aprovam por acidente.

## Limites explícitos

- Offline de propósito: não mede a qualidade do modelo de produção nem chama
  DeepInfra/Alibaba; é baseline determinístico de política, fixtures e scorers.
  Uma avaliação com modelo real exigiria chave e aprovação de custo próprias.
- **Sem memória Mastra canônica**: `@mastra/memory` não é dependência e não há
  agente com memória neste módulo.
- **Sem Studio exposto**: `mastra` CLI/Studio não é instalado nem executado.
- `MASTRA_TELEMETRY_DISABLED=true` é definido no início de `src/evals.mjs` antes
  de carregar módulos Mastra; os testes bloqueiam `fetch` global e falham se
  qualquer chamada externa for tentada.
- Dependências fixadas: `@mastra/core 1.66.0` e `zod 4.6.4` via
  `package-lock.json`. CI: `.github/workflows/mastra-evals-ci.yml`.

## Execução local

```bash
cd integrations/mastra/evals-v1
npm ci --ignore-scripts --no-audit --no-fund
MASTRA_TELEMETRY_DISABLED=true npm test
```
