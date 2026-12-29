# ADR 0451 — Checklist de implantação por empresa no Escritório (somente leitura, fail-closed)

- Status: **ACEITO E EM PRODUÇÃO (PR #465 mergeado em `e57c8b5f`; deploy em `office-v8-e57c8b5f384d`, 29/12 02:35 UTC)**
- Data: 2026-12-29
- Base: `main` `0c77008ae8e9844cdbc7cfcd9b29130e06a19b40` (pós-#464)
- Estende: ADR 0450 (console único da empresa), ADR 0449 (service token somente leitura), ADR 0441 (pacotes de nicho fail-closed)
- Pedido: Atlas-nuvem (rodada 23:00), após o deploy do #464 em `office-v7-0c77008ae8e9`.

## 1. Problema

O `Console da empresa` mostra funcionárias, canais, aprovações, pacotes/plugins e uso, mas ainda não responde diretamente, por empresa, **o que falta para vender e atender**. Era necessário derivar um checklist de implantação em linguagem leiga sem adicionar coleta, escrita, aprovação, envio ou cobrança.

## 2. Decisão

1. **Módulo puro `apps/platform-admin/src/company-checklist.mjs`** (`buildCompanyChecklist`), no mesmo padrão do `company-console.mjs`: recebe a empresa já normalizada do snapshot do Escritório e devolve itens com status `ready` (Pronto), `pending` (Pendente) ou `not-configured` (Não configurado), com resumo e lista do que falta.
2. **Itens derivados apenas do que o Escritório já lê:**
   - Funcionária contratada e funcionária ativa (exigem hierarquia legível; auxiliares internos não contam como funcionárias).
   - ELUS360 ativo (exige pacote ELUS360 e conexão ativa; pacote sem conexão ou conexão sem pacote fica pendente).
   - Canal de e-mail das funcionárias e canal WhatsApp do dono (conectado, simulado, não configurado ou leitura indisponível; simulado e estado sem confirmação de envio real ficam pendentes).
   - E-mail da funcionária configurado ou não (só pronto com caixa real confirmada; simulado fica pendente).
   - Pacote liberado e plugins liberados.
   - Aprovações pendentes (apenas contagem/leitura; nenhuma é aprovada ou recusada).
3. **Fail-closed:** fonte ausente, não array ou ilegível vira `not-configured`, nunca `ready`. Canais em estado `connected`/`active` sem `realSend === true` ficam pendentes. O resumo só fica `ready` quando todos os itens estão prontos; qualquer item não configurado torna o resumo `not-configured`.
4. **Sem rota nova e sem escrita:** o servidor apenas anexa `companyChecklist` por empresa na resposta existente de `GET /internal/v1/platform/office`. `POST`/`PUT` em `/office` continuam `405`; rota nova inexistente continua `404`; o snapshot em arquivo não é alterado.
5. **Renderização no console:** `renderCompanyChecklist` adiciona o bloco `Checklist de implantação` dentro da aba `Console da empresa`, com selo somente leitura, resumo e itens com `data-checklist-item`/`data-checklist-status`, sem botões de ação.
6. **Sem coleta nova, sem aprovar/recusar, sem envio, sem billing**, sem alteração em `actions.mjs`, Paperclip, Core, Stripe, aprovações ou governança de IA.

## 3. Fora deste corte

- Executar qualquer pendência (contratar, ligar canal, aplicar pacote, aprovar, enviar, cobrar).
- Novo coletor, novos campos no snapshot, notificações ou mudança de UI fora da aba do console.
- Merge e deploy: este PR fica em revisão para decisão do Atlas/Aranha.

## 4. Testes

- `apps/platform-admin/test/company-checklist.test.mjs`: cenário todo pronto (9/9), falha fechada com hierarquia ilegível/fontes ausentes (9/9 `not-configured`, nunca pronto), pendências de simulação/aprovação/envio sem confirmação, ausência de segredos/contatos no resultado, rota `/office` com `companyChecklist`, `POST`/`PUT` 405, rota nova 404, snapshot em arquivo inalterado e página com o bloco renderizável.
- `npm run verify` em `apps/platform-admin`: 84/84 localmente; CI no head exato da PR.
- Verificação com o snapshot real de produção (6 empresas, 3 reais e 3 de teste): módulo derivou os 9 itens por empresa sem erro; empresas reais ficam com canais/e-mail `not-configured` e nunca `ready`.
