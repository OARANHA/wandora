# ADR 0465 — Aviso honesto de corte na lista de Trabalho (v1)

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main` `023e985ac6ff6793a712bdcfa083e4a0f5d63c38` (#480)
- Estende: ADR 0463 (resumo honesto do dia), ADR 0464 (contadores honestos e fila real de aprovações)
- Não toca: Escritório do super admin, Core, rotas, payloads, permissões, envio, escrita, Stripe, migração 021, policies ELUS360, prefixo `ELUS360 · {toolLabel}`

## 1. Auditoria de honestidade das telas restantes na base `023e985a`

Critério dos ADRs 0463/0464: limite de lista sem aviso ao dono, falha de leitura virando zero/vazio, estado da Ana divergente entre telas e jargão técnico em texto de tela.

| Tela / área | O que foi verificado | Situação |
|---|---|---|
| **Trabalho** (`WorkPage.tsx`, `workOverview.ts`) | Lista principal cortada por `filteredWork.slice(0, 50)` sem avisar que existem outros itens; contadores `supervisedWorkCounts` falham fechado quando alguma funcionária não carrega; erros de leitura viram cartão de erro explícito; jargão já coberto pela guarda `verify-approvals-work-honesty-v1.mjs` | **achado real**: corte silencioso em 50; além disso, a fila de atenção humana do Core tem `LIMIT 100` e a tela não avisa quando o limite é atingido |
| **Aprovações** (`ApprovalsPage.tsx`, `approvalsQueue.ts`) | `paperclipUnavailable: true` mostra aviso, mas quando `items` vem vazio a tela ainda exibe `NENHUMA APROVAÇÃO PENDENTE.`; a fila do Core tem `LIMIT 100` sem aviso de corte na página; `loadApprovalsQueue` valida só `Array.isArray(items)`, sem validar o formato de cada item; jargão já coberto pela guarda | **achados reais** registrados, não corrigidos neste PR |
| **Conexões / Meu Escritório** (`OfficePage.tsx`, `officeConnections.ts`) | Leitura normalizada fail-closed: erro, payload inválido, empresa errada ou estado desconhecido viram tela de erro, nunca "não configurado"; não há lista limitada; copy visível sem jargão técnico | **sem achado real no critério atual**; observação: os cartões de e-mail, assistente e outros aplicativos têm texto fixo de "não configurado" mesmo se o contrato evoluir para `connected` |
| **Minha funcionária** (`DashboardPage.tsx`, `OwnerDaySummaryCard`) | Estado da funcionária vem de `digital-employees` no cartão do dia e de `owner-console` no bloco "minha funcionária"; status exibidos são consistentes (`ativa`/`Trabalhando`/`Pausada`) e leitura ausente vira "Não confirmado", nunca zero; jargão já coberto pela guarda | **sem divergência comprovada de estado**; observação: "o que ela fez" mostra 1 + até 3 trabalhos e "O QUE ESPERA VOCÊ" mostra até 5 aprovações sem dizer que há mais itens na leitura |

Conclusão: há mais de um achado real, e o menor deles é o corte silencioso em 50 itens na lista principal de **Trabalho**, corrigido neste PR. Os demais achados ficam registrados para rodadas seguintes, sem misturar escopo.

## 2. Decisão

1. `workOverview.ts` ganha o helper puro `visibleWorkList(items, limit = 50)`, que devolve `visible`, `total`, `capped` e `hiddenCount`, sem alterar a fonte nem a consulta.
2. `WorkPage.tsx` passa a renderizar `workList.visible` e, quando `capped` é verdadeiro, mostra aviso em linguagem leiga: "Mostrando os 50 trabalhos mais recentes deste filtro. Pode haver mais trabalhos além destes; use a busca ou troque o filtro para ver outros."
3. O contador lateral passa a dizer "trabalhos encontrados" (total filtrado), e não "trabalhos visíveis", porque nem todos os encontrados cabem na tela quando há corte.
4. Teste-guarda `apps/web/scripts/verify-work-list-limit-honesty-v1.mjs` entra na cadeia de `npm run build` (`Web CI` roda fora da VPS). Ele cobre: abaixo do limite, no limite, acima do limite, limite customizado, ausência do `slice(0, 50)` silencioso, uso do helper, aviso e rótulo honesto.
5. Sem rota nova, sem escrita, sem mudança de payload ou permissão. Nada de Core, banco, deploy ou merge.

## 3. Prova local (RED → GREEN, fora da VPS, Node v22.23.2)

- **RED** na base `023e985a` + teste novo (cópia isolada): `node scripts/verify-work-list-limit-honesty-v1.mjs` → `Error: visibleWorkList helper must exist in workOverview.ts` (exit 1). A base contém `filteredWork.slice(0, 50)` em `WorkPage.tsx:334` e o rótulo `trabalhos visíveis` em `:328`.
- **GREEN** no head: `node scripts/verify-work-list-limit-honesty-v1.mjs` → `verify-work-list-limit-honesty-v1: OK` (exit 0); `npm run typecheck` → exit 0; `npm run build` → exit 0 (tsc + 28 verificadores + vite build).
- Bundle local `dist/assets/index-Id90M880.js`: `ELUS360 · ` = 1 (intacto); `Mostrando os 50 trabalhos mais recentes` = 1; `trabalhos encontrados` = 1; `provedor`/`Paperclip`/`Mastra`/`LLM`/`plugin`/`modelo` = 0.
- Evidência versionada: `docs/decisions/evidence/0465-aviso-de-corte-lista-trabalhos-red-green.json`.

## 4. Limites e não-objetivos

- **Sem merge e sem deploy** neste PR.
- **Clique autenticado do Aranha segue PENDENTE**: a prova é de código, teste local e bundle; nenhuma sessão real foi aberta nesta rodada.
- O corte de 50 é só de exibição; a leitura por funcionária e a fila de atenção do Core continuam com seus limites próprios. Os achados de Aprovações e os cortes de 1+3/5 no painel inicial ficam fora deste PR.
