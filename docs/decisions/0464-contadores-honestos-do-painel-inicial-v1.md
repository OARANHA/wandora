# ADR 0464 — Contadores honestos do painel inicial e fila real de aprovações (v1)

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main` `0ea423a1e55f185b813d0cf856125baa8a38b968` (merge do #479; app web `candidate-0ea423a1e55f` implantado na ETAPA 1 desta rodada, às 11:39 UTC)
- Estende: ADR 0463 (resumo honesto do dia), ADR 0461 (primeiros passos do dono)
- Não toca: Core, Escritório do super admin, rotas, payloads, permissões, envio, escrita, Stripe, migração 021, policies ELUS360, prefixo `ELUS360 · {toolLabel}`

## 1. Auditoria da base `0ea423a1`: o que ainda não era honesto

| Achado | Onde | Defeito |
|---|---|---|
| Contador "trabalhos recentes" | `DashboardPage.tsx:214` | mostra `recentWork.length` da leitura do Core limitada a 20 (`human-owner-console.ts:253-254`) como número exato, mesmo quando a lista vem cheia; e o painel some inteiro em tela de erro quando `owner-console` falha, sem dizer "não confirmado" |
| Contador "aprovações pendentes" | `DashboardPage.tsx:215` e `:370` | conta `pendingApprovals` do `owner-console` (`LIMIT 20`, `:297-300`), que é `work_items.status='attention-required'`; a fila real de `/approvals` inclui propostas e aprovações de ferramenta e sinaliza `paperclipUnavailable` |
| Duplicação | `DashboardPage.tsx` | os dois contadores repetem o cartão do dia (`OwnerDaySummaryCard`, ADR 0463) com outra fonte e outra regra, podendo divergir |
| Passo "Aprovações pendentes" | `OwnerFirstStepsCard.tsx:82` | também usava `pendingApprovals.length` do `owner-console` |
| Defeito no módulo do #479 | `ownerDaySummary.ts:86` (`countPendingApprovals`) | exigia `source` reconhecido em todo item, mas o Core devolve **propostas sem `source`** (`human-send-proposal.ts:426-438`; `ApprovalsPage.tsx:22` trata `source?` como opcional). Com qualquer proposta real pendente, a fila real virava "leitura incompleta" e o cartão do dia mostrava "Não confirmado agora" |

## 2. Decisão

1. **Fila real de aprovações é a única fonte de aprovações no painel inicial**: `DashboardPage` e `OwnerFirstStepsCard` passam a ler `GET /api/v1/organizations/:id/approvals` pela query `['approvals-summary', id]` e pelo mesmo `loadDaySummaryApprovals` do resumo do dia (a mesma query é compartilhada, sem leitura duplicada). `pendingApprovals` do `owner-console` deixa de ser contado como total no painel.
2. **Duplicação removida**: o card "aprovações pendentes" do topo sai (o cartão do dia e a seção "O QUE ESPERA VOCÊ" já respondem). O card "trabalhos recentes" vira **"histórico de trabalhos"**, com "N ou mais" quando a leitura vem no limite de 20 e "Não confirmado agora" quando a leitura não confirma, para não competir com "trabalhos de hoje" do cartão do dia.
3. **`normalizeApprovalsQueue`** (módulo `ownerDaySummary.ts`, puro, só GET): aceita proposta sem `source` (e `send-proposal` quando presente), exige `proposalId`, `workItemId`, `texto` e `employeeName`; aprovação de ferramenta exige `approvalId`; item desconhecido ou malformado lança "A leitura das aprovações veio incompleta."; `paperclipUnavailable: true` = contagem **não confirmada** (nunca zero); 100 itens = **"100 ou mais"**; zero só é zero com leitura inteira confirmada.
4. **Seção "O QUE ESPERA VOCÊ"** lista os itens da fila real em linguagem de leigo (proposta: "Ana aguarda sua decisão" + "Resposta proposta para Cliente A: …"; ferramenta: "Ana pediu autorização para uma escrita no CRM" + resumo), sem jargão; estados de leitura: conferindo, não confirmada (erro), não confirmada parcial (fonte de escrita indisponível), vazia confirmada.
5. **Contador de histórico** (`countRecentWork` / `formatRecentWorkTotal`): leitura no limite de 20 = "20 ou mais"; leitura ausente, data inválida ou item malformado = "Não confirmado agora"; abaixo do limite = número exato; zero = "Nenhum trabalho ainda".
6. **Passo 7 dos primeiros passos** (`ownerFirstSteps.ts`): aceita a contagem da fila real (`pendingApprovals?: { kind }`), com "N ou mais" no limite e "Não confirmado" quando a fila não confirma; o parâmetro antigo `pendingApprovalsCount` segue aceito para compatibilidade dos testes existentes.
7. **Sem rota nova, sem escrita**: só GETs já existentes (`owner-console`, `/approvals`, `digital-employees`, etc.). Sem `useMutation`, sem formulário, sem `fetch` cru novo no painel.

## 3. Prova local (RED → GREEN, fora da VPS, Node v22.23.2)

- **RED** na base `0ea423a1` + testes novos: `node scripts/verify-owner-day-summary-v1.mjs` → `TypeError: normalizeApprovalsQueue is not a function` (exit 1); `node scripts/verify-owner-first-steps-v1.mjs` → `Error: first_steps_partial_approvals_must_show_minimum` (exit 1). Prova direta do defeito no módulo antigo: `countPendingApprovals({items:[proposta sem source]})` lança `A leitura das aprovações veio incompleta.`
- **GREEN** no head: mesmos dois comandos → `WANDORA_WEB_OWNER_DAY_SUMMARY_V1_OK` e `WANDORA_WEB_OWNER_FIRST_STEPS_V1_OK` (exit 0). `npm run typecheck` → exit 0; `npm run build` → exit 0 (tsc + 27 verificadores + vite build).
- Bundle local `dist/assets/index-BoOivExn.js` (head `577ee5d`): `ELUS360 · ` = 1; `histórico de trabalhos` = 1; `Conferindo as aprovações pendentes na fila real` = 1; `O SEU DIA, EM RESUMO.` = 1; " ou mais" = 2; `Não confirmado agora` = 2; `provedor`/`Paperclip`/`Mastra`/`LLM`/`plugin`/`modelo` = 0.
- Evidência versionada: `docs/decisions/evidence/0464-contadores-honestos-red-green.json`.

## 4. Limites e não-objetivos

- **Sem merge e sem deploy** neste PR (a Etapa 2 não vai ao ar nesta rodada).
- **Clique autenticado do Aranha segue PENDENTE**: prova de código, teste e bundle; nenhuma sessão real foi aberta.
- A fila real de `/approvals` continua limitada a 100 itens por leitura no Core; o painel agora diz "100 ou mais" em vez de fingir total.
- Aprovações de ferramenta cujo texto venha do resumo do Core podem conter detalhes do CRM; o cartão os mostra como texto simples, sem citar nomes internos.
- `owner-console` com erro ainda derruba o painel inteiro (comportamento anterior, fora do escopo); o que mudou é que os contadores novos não dependem mais dele para aprovações nem exibem número sem confirmação.

## 5. Rollback

Reverter o commit/branch. Nenhum estado durável, banco, provider, imagem ou deploy é tocado.
