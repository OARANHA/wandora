# ADR 0463 — Resumo honesto do dia no painel inicial do dono (v1)

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main` `caa69f5088366a9437619cc914ec20c7a6f2c88e` (merge do #478; app web `candidate-caa69f508836` implantado nesta rodada, ETAPA 1, às 11:05 UTC)
- Estende: ADR 0443 (console do dono), ADR 0461 (primeiros passos do dono), ADR 0462 (leituras honestas de Empresa e Equipe)
- Não toca: Escritório do super admin, Core, rotas, payloads, permissões, envio, escrita, Stripe, migração 021, policies ELUS360, prefixo `ELUS360 · {toolLabel}`

## 1. Auditoria da base `caa69f50`: o que o painel inicial já responde e o que falta

| Pergunta do dono | O que existe na base `caa69f50` | Situação |
|---|---|---|
| O que já está pronto e o que falta para começar | `OwnerFirstStepsCard` (ADR 0461, `ownerFirstSteps.ts`): 7 passos fixos com **Pronto / Pendente / Não confirmado** e aviso fail-closed. Reusa `profile`, `digital-employees`, `office-connections`, `owner-console` | **existe e é honesto** |
| O que a funcionária fez | `DashboardPage.tsx:315-356` mostra o trabalho mais recente e mais 3 (`recentWork`), **sem recorte de hoje**; o card "trabalhos recentes" (`:213`) conta `recentWork.length` da leitura do Core (`LIMIT 20`, `human-owner-console.ts:253-254`), **sem dizer que pode haver mais**; leitura vazia por erro não vira "não confirmado" (o painel inteiro cai na tela de erro) | **lacuna**: não há "trabalhos de hoje" |
| O que espera você hoje | `DashboardPage.tsx:164,214,359-400` conta `pendingApprovals` do `owner-console` (`LIMIT 20` no Core, `:297-300`), que é a tabela `wandora.work_items` com `status = 'attention-required'`. A fila da página Aprovações lê `/approvals` (`human-send-proposal.ts:294` propostas + `paperclip-approvals.ts:685` aprovações de ferramenta), que pode ter itens além daqueles e sinaliza `paperclipUnavailable`; para membro, `owner-console` exige `owner`/`admin` no Core | **lacuna**: o número do painel não cobre a fila real de aprovações e pode ser parcial |
| Estado da funcionária | `DashboardPage.tsx:211-215` ("funcionárias digitais", "X trabalhando agora") e `:232-303` (nome, Trabalhando/Pausada, regras) | **existe**, mas misturado aos outros cards |

Conclusão: **não havia um resumo único do dia** ("o que a funcionária fez hoje / o que espera você hoje / estado da funcionária") com números tirados só do que a leitura confirma. Havia peças parciais e contadores que apresentavam recorte de leitura como se fosse total.

## 2. Decisão

1. Novo cartão **somente leitura** no painel inicial (`DashboardPage.tsx`), logo antes de `OwnerFirstStepsCard`: `OwnerDaySummaryCard.tsx`, alimentado por `ownerDaySummary.ts`. O cartão de primeiros passos continua intacto.
2. **Três linhas fixas**, em linguagem leiga:
   - **O que a funcionária fez hoje**: trabalhos de `recentWork` (console do dono) atualizados **no dia local do navegador** (mesma regra de fuso que o painel já usa em `dayLabel`).
   - **O que espera você hoje**: contagem da **fila real de aprovações** (`GET /api/v1/organizations/:id/approvals`, já em `nginx.conf`), não apenas de `pendingApprovals` do console.
   - **Estado da funcionária**: funcionária ativa ("trabalhando") ou pausada; pausada nunca conta como trabalhando; nenhuma funcionária é ausência legítima, não erro.
3. **Números só do que a leitura confirma (fail-closed)**:
   - leitura ausente, com erro ou malformada → **Não confirmado agora**, nunca zero;
   - `recentWork.length >= 20` (limite do Core) com todos os itens de hoje → **20 ou mais**, nunca contagem exata; o mesmo para a fila de aprovações no limite de 100 itens (`human-send-proposal.ts:362` e a fila da página Aprovações);
   - `paperclipUnavailable: true` na fila → **Não confirmado agora** (a fonte de aprovações de ferramenta não respondeu; o zero seria disfarçado);
   - item malformado na fila (sem `employeeName` ou `source` desconhecido) → leitura recusada e **Não confirmado agora**;
   - zero confirmado só aparece quando a leitura inteira chegou e disse zero.
4. **Simulado/teste nunca conta como real**: o resumo não lê caixa de e-mail, WhatsApp nem `simulated`; usa apenas trabalho registrado, aprovações pendentes e status da funcionária.
5. **Reuso puro, sem rota nova, sem escrita**: `owner-console` (mesma query key do painel), `digital-employees` com sufixo `'first-steps'` (mesma leitura já usada pelo cartão de primeiros passos, que filtra auxiliares internos e valida `work.available`) e `/approvals` (GET já existente em `nginx.conf`). O cartão não chama API diretamente; `loadDaySummaryApprovals` no módulo puro faz um único GET. Sem `useMutation`, sem formulário, sem `fetch` cru, sem POST/PUT/PATCH/DELETE. A query de aprovações usa chave própria (`['approvals-summary', id]`) para não compartilhar cache com a página Aprovações, que espera outro formato de item validado.
6. **Auxiliares internos invisíveis**: `loadFirstStepsEmployees` já aceita só `role: 'commercial-assistant'`, então auxiliares não entram no estado da funcionária.
7. **Sem jargão**: copy visível passa na guarda de `verify-approvals-work-honesty-v1.mjs` (o cartão e o módulo entram em `plainCopyFiles` e `requiredPlainCopy`) e na varredura própria do teste novo. Nenhum termo de bastidor (`provedor`, `Paperclip`, `Mastra`, `plugin`, `token`, `modelo`, `LLM`) aparece.
8. **Teste-guarda** `apps/web/scripts/verify-owner-day-summary-v1.mjs` entra na cadeia de `npm run build` (o `Web CI` já roda esse build no runner, fora da VPS).

## 3. Prova local (RED → GREEN, fora da VPS, Node v22.23.2)

- **RED** (base `caa69f50` + só o teste novo): `node scripts/verify-owner-day-summary-v1.mjs` → `ENOENT .../src/ownerDaySummary.ts` (exit 1).
- **GREEN**: `node scripts/verify-owner-day-summary-v1.mjs` → `WANDORA_WEB_OWNER_DAY_SUMMARY_V1_OK` (exit 0). Cobre: só leitura (helper e cartão); limites reais do Core (20/100); fila vazia = zero confirmado; `paperclipUnavailable` = não confirmado; fila no limite = "100 ou mais"; payload malformado/401/403/404/500 = fail-closed; trabalhos filtrados pelo dia local (singular/plural/zero honesto/lista truncada "20 ou mais"/data inválida); aprovações (zero, 1, 2, parcial, não confirmado); estado (ativa, pausada fora da contagem, todas pausadas, nenhuma funcionária, duas ativas); simulado fora do resumo; cartão reusa as leituras existentes e não chama API; copy obrigatória; entrada na cadeia de build; ausência de jargão.
- **Guardas irmãs**: `verify-approvals-work-honesty-v1.mjs`, `verify-owner-first-steps-v1.mjs`, `verify-owner-console-v1.mjs`, `verify-owner-screen-honesty-v1.mjs`, `verify-home-greeting-company-drawer-v1.mjs`, `verify-work-result-rendering.mjs`, `verify-business-density-v1.mjs` → todos OK.
- **Typecheck**: `npm run typecheck` → exit 0.
- **Build completo**: `npm run build` → exit 0 (tsc + 27 verificadores, o novo entre eles + vite build). Bundle local `dist/assets/index-DWiYM-V3.js`: `ELUS360 · ` = 1 (intacto), `DADOS CADASTRAIS AINDA NÃO CONCLUÍDOS.` = 1 (#478 preservado), `provedor`/`Paperclip`/`Mastra`/`LLM`/`plugin`/`modelo` = 0.
- Evidência versionada: `docs/decisions/evidence/0463-resumo-honesto-do-dia-red-green.json`.

## 4. Limites e não-objetivos

- **Sem merge e sem deploy** neste corte (Atlas revisa e mescla na próxima rodada).
- Sem rota nova, sem escrita, sem envio, sem aprovação: as leituras são as GET existentes.
- Sem redesenho de layout: os indicadores, "Minha funcionária", "O que ela fez" e o cartão de primeiros passos continuam como estão; o cartão novo é acrescentado antes deles.
- **Clique autenticado do Aranha segue PENDENTE**: a prova é de código, teste local e bundle; nenhuma sessão real foi aberta nesta rodada.
- O recorte "hoje" usa o dia local do navegador; um trabalho registrado perto da meia-noite pode aparecer em dias diferentes para pessoas em fusos diferentes. Isso está dito no item 2 e é a mesma regra já usada pelo painel.

## 5. Rollback

Reverter o commit/branch. Nenhum estado durável, banco, provider, imagem ou deploy é tocado.
