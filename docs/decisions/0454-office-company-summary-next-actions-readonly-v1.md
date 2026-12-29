# ADR 0454 — Resumo da empresa e próximas ações no Escritório (somente leitura, fail-closed)

- Status: **EM REVISÃO (PR aberto; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main` `c463bae449852b57cf42b7e47e34de073d40b077` (pós-#467, `office-v10-c463bae44985`)
- Estende: ADR 0453 (uso e limites), ADR 0452 (histórico de auditoria), ADR 0451 (checklist), ADR 0450 (console único da empresa)
- Pedido: Atlas-nuvem (rodada 00:30), após a janela de deploy do #467 em `office-v10-c463bae44985`.

## 1. Problema

O `Console da empresa` já expõe, na mesma resposta de `GET /internal/v1/platform/office`, quatro blocos somente leitura por empresa: `companyConsole` (incluindo pacotes/plugins ativos e uso e limites), `companyChecklist`, `companyAuditHistory` e `companySummary` ainda não existia. O `companyConsole.packagesPlugins` já mostra os plugins e conexões ativas (incluindo `ELUS360` quando ligado), então não faltava esse bloco. Faltava um resumo curto em linguagem leiga que juntasse o que já existe e respondesse "como está a empresa e o que fazer agora" sem obrigar o administrador a cruzar quatro painéis, e sem criar coleta nova.

## 2. Decisão

1. **Fonte existente, nenhuma coleta nova:** o resumo deriva exclusivamente de três objetos já calculados para a mesma empresa na resposta existente do Escritório: `companyChecklist`, `companyAuditHistory` e `companyConsole.usage` (uso e limites). Não lê arquivos novos, não chama provedores, não consulta o Paperclip, o Core ou o Stripe, não cria rota e não grava nada.
2. **Módulo puro `src/company-summary.mjs` (`buildCompanySummary`):**
   - **Linhas de resumo com allowlist fixa:** `setup-checklist` (contagem do checklist), `last-audit` (última ação auditada já permitida pelo histórico), `usage-cost`, `usage-budget` e `usage-cap` (valores já calculados pelo uso e limites).
   - **Próximas ações:** derivadas somente dos itens do checklist com status `pending` ou `not-configured`, primeiro os pendentes e depois os não configurados, no máximo 6, cada uma com `title`, `detail` (texto em linguagem leiga já existente no checklist), `statusLabel`, `source: 'checklist'` e `readOnly: true`. Itens `ready` não viram ação. Nenhuma ação é executada, aprovada, enviada ou cobrada.
   - **Fail-closed:** checklist ausente/inválido devolve `não registrado` e nenhuma próxima ação sugerida; auditoria indisponível devolve `não registrado` (histórico legível vazio informa "Nenhuma ação registrada ainda"); uso e limites ausentes ou sem a linha devolvem `não registrado`. Contagem inválida não é convertida em número.
   - **Allowlist estrita e sem segredo:** o módulo só lê campos conhecidos (`counts`, `summaryLabel`, `items[title/detail/status/statusLabel/key]`, `items[actionLabel/resultLabel/actorLabel]`, `limitRows[key/value/detail]`); qualquer campo extra (chave, token, instrução, e-mail) é descartado antes de sair. Texto com e-mail é mascarado como `endereço oculto` e caracteres de controle são rejeitados.
3. **Sem rota nova e sem escrita:** o servidor anexa `companySummary` por empresa na resposta existente de `GET /internal/v1/platform/office`. `POST`/`PUT` em `/office` seguem `405`; rota nova continua `404`; snapshot e `audit.jsonl` não são alterados por essa leitura.
4. **Renderização no console:** `renderCompanySummary` adiciona o painel `Resumo da empresa e próximas ações (somente leitura)` no topo da aba `Console da empresa`, com selo somente leitura, linhas `data-summary-line`, bloco `Próximas ações` com linhas `data-next-action`, sem botão, formulário, toggle ou ação.
5. **Sem alterar governança:** nenhuma mudança em preço, plano, teto, orçamento, aprovações, `Ask first`, envio real, Stripe, Cloudflare, DNS, Core, Paperclip, migração 021 ou policies ELUS360.

## 3. Limites honestos

- O resumo reflete a última leitura do Escritório; não é tempo real nem promete que a empresa está "pronta para vender" fora do que o checklist já informa.
- As próximas ações são apenas os itens não prontos do checklist; não há recomendação além da fonte nem priorização inventada (pendentes aparecem antes dos não configurados).
- O resumo não executa nada, não abre chamado, não aprova e não envia; botões e ações ficam fora deste corte.
- Merge e deploy ficam fora deste PR: fica em revisão para verificação do Atlas/Aranha.

## 4. Testes

- `apps/platform-admin/test/company-summary.test.mjs`: allowlist de campos do resumo, linhas e ações; ordenação pendentes antes de não configurados; limite de 6 ações; exclusão de itens prontos; fail-closed para checklist, auditoria e uso/limites ausentes ou inválidos; histórico vazio; checklist completo; uso com linha ausente; ausência de chave, token, instrução e e-mail completo; isolamento entre duas empresas na função pura e na rota `/office`; `POST /office` 405; rota nova 404; snapshot e `audit.jsonl` inalterados; página com os marcadores do bloco renderizável e sem botão.
- `npm run verify` em `apps/platform-admin`: 94/94 localmente (Node 22.23.2); CI no head exato da PR.
