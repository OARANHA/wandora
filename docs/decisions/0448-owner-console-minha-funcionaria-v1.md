# ADR 0448 — Console do dono: cartão "Minha funcionária" somente leitura v1

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-28
- Base: `main` `204e8d7f8948dd99237e33052b0d2fc8b2d15cc4` (merge do #454)
- Estende: ADR 0443 (console do dono somente leitura), ADR 0444 (plano/ELUS360 fail-closed), ADR 0442 (projeção de identidade simulada do Core), ADR 0435 (fonte da alma por dono), ADR 0433 (auxiliares internos ocultos)

## 1. Estado real conferido antes de codar

- **Produção (leitura pública, 28/12):** `https://app.wandora.com.br/healthz` → 200; `GET /api/v1/organizations/:id/owner-console` sem sessão → 401; `GET /api/v1/me` sem sessão → 401; `GET /api/anything` → 404 (bridge genérico fechado).
- **Último snapshot vivo do deploy anterior (28/12 21:08 UTC):** Core `organization-adapter-candidate-3dd297e49965` saudável com `WANDORA_OFFICE_IDENTITY_PROJECTION_ENABLED=true` e `WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE=/run/elus360-activation/activation-state.json` montado `ro`; projeção do Escritório (#447) respondeu 200 com 0 organizações (nenhum estado simulado configurado); projeção do console do dono resolveu `active` para a empresa reconciliada; console sem token 401. Web `candidate-3dd297e49965` saudável.
- **Código em `main`:** #447/#448/#449 já estão em produção; o PR #455 (Meu Escritório, ADR 0447) continua aberto e não foi tocado nem usado como base.
- **Onde vive cada identidade (ADR 0435):**
  - **Funcionária visível (Ana):** nome, papel, status e autonomia vivem no **Core/Wandora** (`wandora.digital_employees`) e a política de aprovação vive em `apps/core/src/ana/policy.ts`. O console do dono lê essa fonte, não o Paperclip.
  - **Auxiliares internos:** vivem apenas no **Paperclip** (`reportsTo` abaixo da Ana). Eles não existem em `wandora.digital_employees` e o console do dono não tem cliente Paperclip; portanto não aparecem e não podem vazar por esta projeção. O Web ainda descarta qualquer entrada de funcionária com papel fora de `commercial-assistant`.
  - **E-mail da funcionária e canal do dono:** só existem como esqueletos simulados em memória no Core (#440/#441) e já eram projetados para o Escritório (#447). Em produção não há estado simulado configurado, então o estado honesto é **não configurado**.

## 2. Lacuna e decisão

O console do dono v1 já mostrava nome, papel, status e autonomia da funcionária, mas não respondia em linguagem de leigo: o que ela pode fazer, o que não faz sem aprovação do dono, o ELUS360 na própria ficha e a situação de e-mail/canal. Também não havia prova explícita de que auxiliares internos ficam fora.

Decisão desta fatia, em um PR e sem escrita:

1. **Core** estende a projeção somente leitura `GET /api/v1/organizations/:id/owner-console` com:
   - `employees[].approvalRequiredFor`: lista canônica exportada de `apps/core/src/ana/policy.ts` (`discount`, `special-price`, `delivery-deadline`, `payment-terms`, `contractual`), a mesma usada por `evaluateProposal`;
   - `employees[].mailbox`: `{ state: 'not-configured' | 'simulated' | 'unavailable', address: string | null }`, derivada da mesma fonte simulada da projeção #447, por empresa e por funcionária;
   - `ownerWhatsappChannel`: `{ state: 'not-configured' | 'simulated' | 'unavailable' }`, derivado da mesma fonte simulada da projeção #447;
   - `plan`: inalterado (#449), reutilizado pelo Web na ficha.
2. **Projeção de serviços fail-closed** (`apps/core/src/supervision/owner-console-services.ts`): reutiliza os contratos/validadores da projeção #447 (`@simulado.wandora.invalid`, ids seguros, UUID) e os mesmos adapters opt-in de fase 1. Endereço real, domínio real, duas caixas para a mesma funcionária, entrada malformada, organização sem escopo, fonte ausente, exceção ou configuração inválida nunca viram `simulated`: viram `unavailable` ou `not-configured`. Nenhum telefone, usuário, credencial, referência de provedor, provedor ou id Paperclip atravessa o contrato.
3. **Web**: o cartão **Minha funcionária** passa a mostrar em linguagem simples:
   - nome, função e status (**Trabalhando** / **Pausada**);
   - **o que ela pode fazer**: ler o que o cliente escreve, organizar o atendimento comercial e preparar respostas/propostas para revisão;
   - **o que ela não faz sem sua aprovação**: lista legível derivada de `approvalRequiredFor`;
   - **ELUS360**: ativo, desativado, não informado ou indisponível, lido de `plan.state`;
   - **e-mail da funcionária** e **canal do dono no WhatsApp**: sempre com o selo **Em preparação** (nunca "ativo", "conectado" ou "ligado"), com texto honesto de não configurado, simulado ou indisponível; endereço de teste só aparece quando é `@simulado.wandora.invalid`.
4. **Auxiliares internos**: não são listados. O Core não os lê e o Web descarta papel desconhecido; há teste negativo com um auxiliar fictício no payload.
5. **Sem escrita**: nenhuma rota de escrita, nenhuma alteração de aprovações, envio, Paperclip, Stripe, plano/preço, governança de IA, migração 021 ou policy ELUS360.

## 3. Contrato adicionado ao `owner-console` (somente leitura)

```json
{
  "employees": [{
    "id": "uuid",
    "name": "Ana",
    "role": "commercial-assistant",
    "status": "active|paused",
    "autonomy": "supervised",
    "approvalRequiredFor": ["discount", "special-price", "delivery-deadline", "payment-terms", "contractual"],
    "mailbox": { "state": "not-configured|simulated|unavailable", "address": "string|null" }
  }],
  "plan": { "state": "not-configured|active|inactive|unavailable" },
  "ownerWhatsappChannel": { "state": "not-configured|simulated|unavailable" }
}
```

- `approvalRequiredFor`, quando ausente ou com código desconhecido no Web, vira `null` e a tela diz que não foi possível confirmar; nunca inventa regra.
- `mailbox.state` simulado exige endereço válido no domínio reservado; qualquer outro valor ou endereço real vira `unavailable` com `address: null`.
- `ownerWhatsappChannel` só aceita os três estados; qualquer outro valor vira `unavailable`.
- Resposta antiga (sem os campos novos) continua abrindo com estados `unavailable`/`null`, sem prometer serviço.

## 4. Capability Authority / Reuse Gate (ADR 0036)

| Pergunta | Resposta |
|---|---|
| Capacidade faltante | Explicar em linguagem de leigo a funcionária, seus limites de aprovação, ELUS360 e e-mail/canal no console do dono. |
| Reuso obrigatório | Rota e transação somente leitura do #448, projeção de plano/ELUS360 do #449, política de aprovação de `ana/policy.ts`, contratos/validadores e adapters simulados da projeção #447, normalização fail-closed do Web. |
| Autoridade por camada | Core é dono do contrato e do estado (Core/Wandora para a funcionária, fontes simuladas para serviços); Web só exibe e normaliza; não lê env, provedor, Paperclip ou banco. |
| Estado durável mínimo | **Nenhum**. Sem tabela, migração, cache ou escrita. |
| Duplicação? | Não. A lista de aprovação vem da política existente; a projeção de serviços estende os mesmos contratos da #447; o plano vem da projeção existente. Paperclip continua dono dos auxiliares internos e não é consultado. |

## 5. Revisão adversarial (antes da execução)

- **“Deveria ler o Paperclip para pegar a alma/capacidades da Ana e esconder os auxiliares?”** Rejeitado: a alma da Ana é Core/Wandora (ADR 0435), e os auxiliares internos são Paperclip. Ler o Paperclip duplicaria fonte, criaria nova credencial/cliente e arriscaria expor auxiliares. O console segue sem cliente Paperclip; auxiliares ficam fora por construção.
- **“Deveria mostrar o endereço simulado como conectado?”** Rejeitado: é endereço `.invalid` em memória, sem caixa real e sem envio. A tela usa **Em preparação** e nunca um selo ativo/conectado.
- **“Deveria auditar a leitura?”** Não nesta fatia: o padrão atual das rotas de leitura do console/Conversas não grava auditoria e a transação é `READ ONLY`; introduzir escrita exigiria contrato próprio. Nenhuma escrita foi adicionada.
- **“Pode reaproveitar a projeção #447 inteira?”** Ela resolve empresa/agente por `providerCompanyRef`/`catalogKey` para o Escritório; o console já tem o id da empresa e da funcionária no escopo Core. Reutilizamos os mesmos contratos, validadores e fontes simuladas com uma leitura por empresa/funcionária, sem duplicar fonte nem consultar o Paperclip.
- **“Se o estado simulado ligar em produção, vaza telefone?”** Não: a fonte de canal do dono só expõe ids de organização ativos; nenhum telefone, usuário ou vínculo entra no contrato. Testes negativos cobrem.

## 6. Arquivos desta fatia

- `apps/core/src/ana/policy.ts`: exporta a lista canônica `EMPLOYEE_APPROVAL_COMMITMENTS`.
- `apps/core/src/office-identity-services/contracts.ts`, `projection.ts`, `postgres-scope-repository.ts`: validadores simulados compartilhados (mesmo comportamento da #447).
- `apps/core/src/supervision/owner-console-services.ts`: projeção fail-closed de e-mail/canal e fábrica a partir do ambiente.
- `apps/core/src/supervision/human-owner-console.ts`: estende o snapshot e valida a saída da projeção.
- `apps/core/src/runtime/main.ts`: liga a projeção de serviços ao serviço do console do dono.
- `apps/core/test/owner-console-services.test.ts`: política, fail-closed, isolamento, ambiguidade, domínio real e configuração inválida com segredo.
- `apps/core/test/human-owner-console-route.test.ts` e `human-owner-console.integration.test.ts`: contrato novo, isolamento entre empresas e ausência de vazamento.
- `apps/web/src/ownerConsole.ts`: tipos e normalização fail-closed dos novos campos.
- `apps/web/src/pages/DashboardPage.tsx`: cartão **Minha funcionária** em linguagem simples.
- `apps/web/scripts/verify-owner-console-v1.mjs`: provas de contrato, negativos e copy sem termos proibidos.
- `docs/vivo/CHANGELOG.md` e `docs/vivo/01-dono/README.md`: registrado como **Em revisão**, sem anunciar disponível.

## 7. Prova e limites

- Executado localmente (máquina do OpenBot, Node 22.23.2 em `work/node`; **nada executado na VPS**):
  - Core: `npm run typecheck`, `npm run build`, testes focados `owner-console-services.test.ts`, `human-owner-console-route.test.ts`, `human-owner-console-plan.test.ts`, `office-identity-services.test.ts`, `employee-mailbox-adapter.test.ts`, `owner-whatsapp-channel-adapter.test.ts` → 36/36 verdes.
  - Web: `npm run typecheck`, `verify-owner-console-v1.mjs`, `verify-app-shell-design-system.mjs`, `verify-grounding-api-bridge.mjs` verdes; build completo executado localmente.
  - Integração Postgres (`human-owner-console.integration.test.ts`): não roda localmente (sem Docker/Postgres no host do OpenBot); roda no CI pelo harness `verify-organization-adapter-service-v1.sh`.
- CI no SHA exato do PR registrado no relatório da rodada; sem merge e sem deploy.
- Fora desta fatia: qualquer caixa real, Gmail/OAuth, WhatsApp real, provedor Meta, webhook, persistência, migração, escrita, aprovação pelo painel, Stripe, preço/plano, alteração de Paperclip, do conector Atlas ou do Portainer. Sem gasto, venda real ou envio real.

## 8. Rollback

Reverter o commit/branch. Nenhum estado de produção, banco, Paperclip, Stripe, migração, caixa, DNS ou provedor foi tocado.
