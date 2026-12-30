# ADR 0470 — Onboarding do dono: passo 4 (catálogo e regras) e passo 5 (primeira aprovação simulada)

- Status: **EM REVISÃO (PR aberto; sem merge e sem deploy)**
- Data: 2026-12-30
- Base: `main c68d07e91475e5fcf1ade1b99f2395c2e4dc446d` (merge do #487; Web em produção `candidate-1974cdc3b6a9`, Core `candidate-c68d07e91475` com AgentMail desligado para envio)
- Estende: ADR 0466 (onboarding guiado do dono — desenho dos cinco passos) e ADR 0467 (passos 2 e 3 honestos/simulados)
- Reaproveita: leitura `GET /organizations/:id/grounding` (base oficial de fatos e regras da página Empresa, ADR 0169–0197) e a semântica de aprovação supervisionada da Ana
- Não toca: Core, Platform Admin, Paperclip, Stripe, banco/migração, nginx, rotas de API, permissões, envio real ou cobrança

## 0. Decisão em uma frase

Esta fatia conclui o fluxo de cinco passos do onboarding do dono com o passo 4 (**Catálogo e regras**, em linguagem do dono) e o passo 5 (**Primeira aprovação**, teste 100% simulado): lê as regras reais já registradas na empresa, deixa o dono preencher catálogo/regras como rascunho local e simula o ciclo propor → decidir, **sem gravar, sem chamar rota de escrita e sem enviar nada**.

## 1. O que é real, o que é simulado e o que falta para ligar de verdade

| Parte | Estado nesta fatia | Fonte/limite honesto |
|---|---|---|
| Casca `/onboarding`, indicador de 5 passos | **Real** (já em produção desde #483) | ADR 0466; sem escrita, sem API nova |
| Passos 2 e 3 (empresa e WhatsApp obrigatório) | **Em `main`** (merge do #485, ADR 0467) | Leads reais ou estado honesto; passo 3 segue bloqueado sem conexão real |
| Passo 4 — regras da casa já registradas | **Real (somente leitura)** | `GET /organizations/:id/grounding` normalizado fail-closed, só itens ativos do tipo `rule`; corte visível em 5 ("Mostrando as 5 primeiras de N"); 403/erro/malformado viram estado honesto com "Tentar novamente", nunca valor inventado |
| Passo 4 — catálogo, preço pode falar ou não, expediente e regras da casa | **Simulado local (rascunho na tela)** | Os campos ficam só na tela e o aviso diz "Nesta versão de teste, nada é salvo por esta tela" e "O catálogo ainda não é ligado ao atendimento"; a tela aponta para **Empresa** para as regras oficiais |
| Passo 4 — catálogo oficial / escrita | **Falta** | A Wandora não duplica catálogo (ADR 0466 §2.2): expor catálogo pelo plugin/ponte exige fatia própria no Core com idempotência, auditoria e persistência de progresso |
| Passo 5 — ciclo propor → decidir | **Real (tela e copy)** | Explica os três tempos do ciclo e mostra uma proposta de **exemplo simulado** (cliente, pedido e o que a Ana preparou) |
| Passo 5 — aprovar/recusar | **Simulado local** | "Aprovar (simulado)" e "Recusar (simulado)" mudam apenas o estado da tela; a mensagem de decisão diz "NADA FOI ENVIADO, GRAVADO OU EXECUTADO" e "Refazer simulação" reinicia; nenhuma proposta real é criada, aprovada ou enviada |
| Passo 5 — aprovação real | **Falta** | Já existe a fila de Aprovações (ADR 0459) com aprovação bloqueada fail-closed; ligar uma proposta real ao onboarding exige rota autenticada, persistência de progresso e autorização do dono |
| Passo 4/5 — persistência do progresso | **Falta** | Sem storage local/sessão e sem rota de progresso; recarregar volta ao passo 1 (avisado na tela) |
| Passo 3 → 4 | **Real (regra de fluxo)** | O botão **Continuar** do passo 3 só habilita quando a leitura de Meu Escritório confirma `connected`; com o WhatsApp `not-configured` ou `simulated` a etapa continua obrigatória e pendente, como antes |

## 2. Desenho técnico

### 2.1 Modelo puro (`apps/web/src/ownerOnboarding.ts`)

- `OWNER_ONBOARDING_STEPS`: passos 4 e 5 passam a `built: true`; `canSkip` segue `true` em ambos; `whatsapp` segue `canSkip: false`.
- `OWNER_ONBOARDING_PRICE_OPTIONS`: duas opções em linguagem do dono (`may-quote` "Pode falar preços" e `cannot-quote` "Não pode falar preços").
- `validateOwnerOnboardingCatalogDraft(draft)`: exige catálogo, expediente e regras da casa preenchidos e a escolha sobre preço.
- `normalizeOwnerOnboardingRules(payload)` e `loadOwnerOnboardingRules(authFetch, organizationId)`: normalização fail-closed de itens ativos do tipo `rule` e leitura só `GET`.
- `buildOwnerOnboardingTestApproval(decision)`: visão da proposta de exemplo e das mensagens de decisão simulada; nenhuma dependência de rede ou de relógio.
- Nenhuma chamada de escrita (`POST`/`PUT`/`PATCH`/`DELETE`), nenhum `fetch(` direto, nenhum `localStorage`/`sessionStorage`, nenhum nome interno nas telas.

### 2.2 Telas

- `apps/web/src/components/OwnerOnboardingCatalogStep.tsx` — passo 4 com aviso de rascunho local, leitura fail-closed das regras já registradas (corte em 5), link para **Empresa**, campos "O que você vende", "A Ana pode falar preços?", "Horário de atendimento (expediente)" e "Regras da casa", validação local, "Voltar", "Fazer depois" e "Continuar".
- `apps/web/src/components/OwnerOnboardingApprovalStep.tsx` — passo 5 com o ciclo propor → decidir, aviso explícito de simulação, proposta de exemplo, botões **Aprovar (simulado)** / **Recusar (simulado)** / **Refazer simulação**, "Voltar", "Fazer depois" e "Ir para o painel".
- `apps/web/src/pages/OwnerOnboardingPage.tsx` — fluxo local 1 → 2 → 3 → 4 → 5; o passo 3 só chama `advanceTo('catalogo-regras')` quando o próprio botão está habilitado (`connected`).
- `apps/web/src/components/OwnerOnboardingWhatsappStep.tsx` — mensagem antiga de "próxima etapa não pronta" removida; **Continuar** habilitado apenas com WhatsApp `connected` e texto atualizado; sem **Fazer depois**.
- Sem rota nova (usa `/onboarding` já existente), sem alteração de `SessionGate`, nginx, Core ou API.

### 2.3 Testes-guarda

- `apps/web/scripts/verify-owner-onboarding-v3.mjs` (novo), incluído na cadeia de `npm run build` (Web CI): cobre built flags dos passos 4 e 5, opções de preço, validação do rascunho de catálogo/regras, normalização fail-closed e loader só GET, ciclo e mensagens da aprovação simulada, ausência de escrita/`fetch` direto/storage/ELUS360/jargão nos arquivos novos, cópias obrigatórias das telas, fluxo local da página e o bloqueio do passo 3 sem conexão confirmada.
- `apps/web/scripts/verify-owner-onboarding-v2.mjs`: a asserção que esperava os passos 4 e 5 `built: false` foi atualizada para exigir `built: true` (a fatia anterior foi concluída); as demais provas dos passos 2 e 3 permanecem intactas.
- `verify-owner-onboarding-v1.mjs` continua passando sem alteração.

## 3. Verificação local (na VPS do OpenBot, trabalho leve)

- **Onde executou:** clone raso em `work/round-onboarding-45/repo` na VPS do OpenBot (Linux), Node v22.23.2. `E:\laboratorios\` está no computador do Aranha e não era acessível neste contexto; nenhum `npm ci`/build foi executado na VPS da Wandora.
- **Disco:** raiz de 15 GB com 3,2 GB livres (78% usado) antes de instalar `apps/web`; ~2,7 GB livres após `npm install` (~62 pacotes).
- **RED** na base `c68d07e9`: `verify-owner-onboarding-v3.mjs` falha com `ENOENT` em `OwnerOnboardingCatalogStep.tsx` (`work/round-onboarding-45/evidence/red-v3.out`).
- **GREEN**: `verify-owner-onboarding-v1.mjs` OK, `verify-owner-onboarding-v2.mjs` OK, `verify-owner-onboarding-v3.mjs` OK, `npm run typecheck` exit 0, `npm run build` exit 0 (tsc + 24 verificadores + vite build).
- Bundle local `dist/assets/index-BFKqrGPq.js` (`sha256=6aa4dd16f5d872be82650ae56c63c7ed6e0e610c632d41147c65589aaa50d154`, 669.547 bytes): `CATÁLOGO E REGRAS.` = 1, `PRIMEIRA APROVAÇÃO.` = 1, `Aprovar (simulado)` = 1, `Recusar (simulado)` = 1, `Nada foi enviado, gravado ou executado de verdade.` = 1, `ELUS360 · ` = 1 (intacto); `provedor`/`Paperclip`/`Mastra`/`LLM`/`plugin`/`modelo` = 0.
- Evidência versionada: `docs/decisions/evidence/0470-onboarding-catalogo-regras-aprovacao-simulada-red-green.json`.

## 4. Limites e não-objetivos

- **Sem merge e sem deploy** neste PR; o clique autenticado do Aranha segue **PENDENTE** (prova de código, teste-guarda e build, sem sessão real).
- Sem escrita em banco/Core/Paperclip/Stripe, sem rota nova de API, sem migração, sem nginx, sem catálogo real, sem proposta real, sem aprovação real e sem envio.
- O passo 3 continua obrigatório e bloqueante sem conexão real; o fluxo não marca WhatsApp como conectado sem leitura confirmada.
- Usar **Empresa** para regras oficiais; esta fatia não substitui a página Empresa nem cria persistência própria.

## 5. Rollback

Reverter o commit/branch. Nenhum estado de produção, banco, Paperclip, Stripe, migração, DNS, provedor, nginx ou conexão foi alterado.
