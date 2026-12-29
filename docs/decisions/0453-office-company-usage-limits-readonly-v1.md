# ADR 0453 — Uso e limites por empresa e funcionária no Escritório (somente leitura, fail-closed)

- Status: **IMPLANTADO** — PR #467 mergeado em `c463bae4`; deploy 29/12 03:36 UTC em `wandora/platform-admin:office-v10-c463bae44985` (backup `/opt/wandora/backups/deploy-0330-20261229T033639Z`, rollback `office-v9-3f9aeafbfe1c`).
- Data: 2026-12-29
- Base: `main` `3f9aeafbfe1c03ad64a4f5813d572dccd0b46838` (pós-#466, `office-v9-3f9aeafbfe1c`)
- Estende: ADR 0452 (histórico de auditoria), ADR 0451 (checklist), ADR 0450 (console único da empresa)
- Pedido: Atlas-nuvem (rodada 03:00), após a janela de deploy do #466 em `office-v9-3f9aeafbfe1c`.

## 1. Problema

O `Console da empresa` já mostrava um resumo de uso (`companyConsole.usage`) e alguns dados por funcionária, mas ainda não deixava claro, em linguagem leiga, **o que é uso registrado**, **o que seria limite** e **o que simplesmente não foi registrado ou não foi configurado** na última leitura. Em dados reais, `costSummary` e `budget` chegam com zeros que não provam custo zero nem limite configurado; sem uma regra explícita, a tela poderia sugerir números que a fonte não sustenta.

## 2. Decisão

1. **Fonte existente, nenhuma coleta nova:** a visão deriva apenas do snapshot já normalizado que o Escritório usa em `GET /internal/v1/platform/office` (`companyConsole`), mais as capacidades de pacotes de nicho já calculadas por `evaluateCompanyNichePackages` para a mesma resposta. Nenhum arquivo novo é lido, nenhuma rota nova é criada, nenhum provedor é chamado e nada é gravado.
2. **Módulo puro `src/company-console.mjs` (`buildCompanyConsole`):** o bloco `usage` da resposta existente ganha:
   - `title: 'Uso e limites (somente leitura)'` e `readOnly: true`;
   - `limitRows` com allowlist fixa de seis linhas: `recorded-tokens`, `recorded-cost`, `recorded-tasks`, `monthly-budget`, `monthly-spend`, `usage-cap`;
   - `employees` com, por funcionária visível da empresa: `name`, `tokensRecordedLabel`, `costRecordedLabel`, `monthlyLimitLabel`, `monthlySpentLabel`.
3. **Regra fail-closed para não inventar número:**
   - **Tokens:** só exibe total quando `tokens.total` é inteiro não negativo; `0` vira `nenhum consumo registrado`; ausente/inválido vira `não registrado`.
   - **Custo:** só exibe valor quando o número é finito e maior que zero; `0` ou ausente vira `não registrado`, porque a coleta atual grava `0` quando ainda não há preço calculado. Quando há funcionárias sem custo calculado, a linha informa `N funcionária(s) ainda sem custo calculado` e não completa o valor.
   - **Trabalhos:** só exibe contagem quando `openTasks` e `doneTasks` são inteiros válidos; senão `não registrado`.
   - **Limite de gasto mensal:** `monthBudgetCents` finito e maior que zero mostra `US$ X`; `0` vira `não configurado` (sem limite/verba informada); ausente/inválido vira `não registrado`.
   - **Gasto no mês:** só exibe quando `monthSpendCents` é maior que zero; senão `não registrado`.
   - **Limite mensal por funcionária:** `budget.monthlyCents` maior que zero mostra `US$ X`; `0` vira `não configurado`; ausente/inválido vira `não registrado`. Gasto por funcionária só aparece quando maior que zero.
   - **Teto de uso de tokens/execuções (`usage-cap`):** sem capacidades informadas fica `não registrado`; com todas as capacidades de nicho ainda pendentes fica `não configurado`; se o backend informar que o teto existe mas não trouxer o valor, a linha diz `definido no backend (valor não informado nesta leitura)`, sem inventar número.
4. **Sem escrita, sem rota nova, sem botão:** o bloco é anexado na resposta existente de `GET /internal/v1/platform/office`. `POST /office` continua `405`; rota nova continua `404`. Não há botão, formulário ou ação para alterar preço, plano, teto, orçamento, governança de IA ou envio.
5. **Renderização no console:** `renderCompanyConsole` passa a renderizar o painel `Uso e limites (somente leitura)` com selo somente leitura, linhas `data-usage-limit-row` e bloco `Por funcionária` com linhas `data-usage-employee`, sempre em linguagem leiga. O restante do console (funcionárias, canais, aprovações, pacotes/plugins, checklist e histórico de auditoria) permanece igual.
6. **Sem expor chave ou segredo:** a saída usa allowlist de campos e nunca copia `apiKey`, `instructions`, tokens de sessão, e-mail ou qualquer segredo do snapshot.

## 3. Limites honestos

- A leitura reflete a última coleta do Escritório; não consulta o Core, o Paperclip ou o Stripe em tempo real e não afirma que o valor é a cobrança final.
- Custo `0` na coleta atual não é tratado como “de graça”: fica `não registrado` até existir custo calculado maior que zero. Limite `0` é mostrado como `não configurado`.
- O teto de uso de pacotes de nicho continua sem valor comercial definido no backend; a tela apenas mostra esse estado, sem propor preço, plano ou teto.
- Preço, plano, teto, governança de IA e envio real continuam decisão do Aranha; nada disso é alterado por este corte.
- Merge e deploy ficam fora deste PR: fica em revisão para verificação do Atlas/Aranha.

## 4. Testes

- `apps/platform-admin/test/company-console.test.mjs`: cobertura de uso registrado (tokens, custo, trabalhos), limites (`monthly-budget`, `monthly-spend`, por funcionária), casos fail-closed (`não registrado`/`não configurado`, custo `0`, tokens ausentes/zero, orçamento ausente/zero, sem `costSummary`), teto pendente e teto informado sem valor, ausência de `apiKey`/instruções no JSON, rota `/office` com `usage.limitRows`/`usage.employees`, `POST /office` 405, rota nova 404, snapshot inalterado e página renderizável com os marcadores do bloco sem botão.
- `npm run verify` em `apps/platform-admin`: 89/89 localmente (Node 22.23.2); CI no head exato da PR.
