# ADR 0467 — Onboarding do dono: passo 2 (empresa) e passo 3 (WhatsApp obrigatório) em estado honesto/simulado

- Status: **EM REVISÃO (PR aberto; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main 3077b69d7e1efd6e46975ff221dd7f522ecb5338` (merge do #483; Web `candidate-3077b69d7e1e` em produção desde 29/12 19:30 UTC)
- Estende: ADR 0466 (onboarding guiado do dono — inventário, desenho e passo 1)
- Reaproveita: leituras já existentes (`GET /profile`, `GET /grounding`, `GET /office-connections`), a página **Empresa** (ADR 0190/0197) e os estados honestos de **Meu Escritório** (ADR 0447) e do vínculo simulado do WhatsApp do dono (ADR 0438, #441)
- Não toca: Core, Platform Admin, Paperclip, Stripe, banco/migração, nginx, rotas de API, permissões, envio real ou cobrança

## 0. Decisão em uma frase

Esta fatia entrega as telas e o fluxo dos passos 2 (**Sua empresa**) e 3 (**Conectar o WhatsApp**, obrigatório) do onboarding do dono em estado honesto/simulado: lê dados reais já existentes, deixa o dono preencher e comparar os dois caminhos em linguagem simples, mas **não grava, não conecta, não gera QR real, não envia nada à Meta e não manda mensagem**.

## 1. O que é real, o que é simulado e o que falta para ligar de verdade

| Parte | Estado nesta fatia | Fonte/limite honesto |
|---|---|---|
| Casca `/onboarding`, indicador de 5 passos, passo 1 **Conheça a Ana** | **Real** (em produção desde 29/12 19:30 UTC, #483) | ADR 0466; sem escrita, sem API nova |
| Passo 2 — nome e ramo da empresa | **Real (somente leitura)** | `readCompanyProfile` (`GET /organizations/:id/profile`), a mesma leitura da página Empresa; preenche quando o perfil está pronto; 404/403/erro viram estado honesto com "Tentar novamente", nunca valor inventado |
| Passo 2 — informações já registradas | **Real (somente leitura)** | `loadOwnerOnboardingGrounding` (`GET /organizations/:id/grounding`) normalizado fail-closed; mostra até 5 fatos ativos e avisa quando há mais ("Mostrando as 5 primeiras de N") |
| Passo 2 — "o que vende" e "expediente" e edição de nome/ramo | **Simulado local (rascunho na tela)** | Os quatro campos são preenchidos/editados só na tela; nada é salvo. A tela diz: "Nesta versão de teste, nada é salvo por esta tela" e aponta para **Empresa** para alterar dados oficiais. Validação local exige os 4 campos para avançar; "Fazer depois" volta ao painel sem gravar |
| Passo 2 — persistência do rascunho/progresso | **Falta** | Sem storage local/sessão e sem rota de progresso; recarregar volta ao passo 1 (avisado na tela) |
| Passo 2 — gravar nome/ramo e fatos pelo onboarding | **Falta** | Existe `PUT /profile` e `POST /grounding` com idempotência/auditoria no Core e na página Empresa, mas esta fatia não cria escrita nova pelo onboarding; a integração futura precisa de idempotência, auditoria e persistência de progresso próprias (ADR 0466 §3.5) |
| Passo 3 — duas opções lado a lado | **Real (tela e copy)** | Cartões **QR Code** (rápido, não oficial, com "Risco de bloqueio" explícito e confirmação obrigatória de entendimento antes da simulação) e **WhatsApp oficial** (caminho oficial da Meta, cadastro incorporado e formulários pré-preenchidos) |
| Passo 3 — estado atual do WhatsApp | **Real (somente leitura)** | `loadOfficeConnections` (`GET /office-connections`), mesma query e contrato de **Meu Escritório**; estados conhecidos: conectado / simulado / não configurado; falha ou leitura ausente vira **Não confirmado agora**, nunca conectado. Link "Abrir Meu Escritório" |
| Passo 3 — QR | **Simulado** | Nenhum QR real é gerado (bloco rotulado "QR SIMULADO — NENHUM QR REAL FOI GERADO"); explica onde o QR apareceria e avisa que nada foi conectado |
| Passo 3 — caminho oficial Meta | **Simulado** | Prévia somente leitura dos formulários pré-preenchidos com nome/ramo/telefone/e-mail reais do perfil (ou "Não confirmado agora" quando a leitura falha); "PRÉVIA DO CADASTRO OFICIAL (NÃO ENVIADO)"; nada é aberto, enviado ou cadastrado na Meta |
| Passo 3 — vínculo simulado | **Reaproveita a semântica do #441** | O #441 é um adaptador em memória do Core (código de uso único, TTL 10 min, `APROVAR`/`RECUSAR`, `realSend: false`), sem rota HTTP; a tela mostra o estado **Simulado** vindo de Meu Escritório e não cria código nem envio real |
| Passo 3 — obrigatoriedade | **Real (regra de fluxo)** | Sem "Fazer depois" no passo 3; "Continuar" fica desabilitado com aviso de que o WhatsApp ainda não está conectado e a etapa permanece obrigatória/pendente. Sem conexão confirmada, não avança |
| Passo 3 — conexão real | **Falta** | Provedor real atrás de contrato Wandora, rota autenticada, webhook assinado, custódia de segredo, consentimento/revogação e auditoria; escolha explícita entre QR não oficial e Meta oficial; sem isso o passo continua bloqueante |
| Passos 4 e 5 | **Falta** | Catálogo/regras e primeira aprovação simulada seguem desenhados no ADR 0466, não construídos |

## 2. Desenho técnico

### 2.1 Modelo puro (`apps/web/src/ownerOnboarding.ts`)

- `OWNER_ONBOARDING_STEPS`: passos 2 e 3 passam a `built: true`; passos 4 e 5 seguem `built: false`; `whatsapp` segue `canSkip: false`.
- `buildOwnerOnboardingCompany(profileRead)` e `validateOwnerOnboardingCompanyDraft(draft)`: prefill honesto de nome/ramo e validação local dos quatro campos, com mensagens para perfil pronto/ausente/403/erro.
- `normalizeOwnerOnboardingGrounding(payload)` e `loadOwnerOnboardingGrounding(authFetch, organizationId)`: normalização fail-closed (item malformado invalida a leitura) e só `GET`.
- `OWNER_ONBOARDING_WHATSAPP_OPTIONS` e `buildOwnerOnboardingWhatsappView(connections, profileRead)`: duas opções na ordem `qr` e `meta`, cópia do risco de bloqueio no QR, estado do WhatsApp vindo de Meu Escritório com fallback `unavailable` = **Não confirmado agora**, e pré-preenchimento a partir do perfil real apenas quando `ready`.
- Nenhuma chamada de escrita (`POST`/`PUT`/`PATCH`/`DELETE`), nenhum `fetch(` direto, nenhum `localStorage`/`sessionStorage`, nenhum nome interno nas telas.

### 2.2 Telas

- `apps/web/src/components/OwnerOnboardingCompanyStep.tsx` — passo 2 com os quatro campos (Nome da empresa, Ramo ou segmento, O que a empresa vende, Horário de atendimento/expediente), aviso de rascunho local, link para **Empresa**, leitura fail-closed das informações já registradas (corte visível em 5), "Voltar", "Fazer depois" e "Continuar".
- `apps/web/src/components/OwnerOnboardingWhatsappStep.tsx` — passo 3 com estado atual, cartões lado a lado (`md:grid-cols-2`), risco de bloqueio no QR, prévia simulada do QR (com checkbox de entendimento do risco), prévia dos formulários pré-preenchidos do caminho oficial, link para **Meu Escritório** e "Continuar" desabilitado com o motivo. **Sem "Fazer depois"**.
- `apps/web/src/pages/OwnerOnboardingPage.tsx` — fluxo local entre passos 1 → 2 → 3 com `completedKeys` da sessão; avisa que o progresso não é salvo e recarregar volta ao passo 1.
- Sem rota nova (usa `/onboarding` já existente do #483), sem alteração de `SessionGate`, nginx ou Core.

### 2.3 Teste-guarda

- `apps/web/scripts/verify-owner-onboarding-v2.mjs`, incluído na cadeia de `npm run build` (Web CI): cobre built flags, prefill/validação do passo 2, normalização fail-closed do grounding, loader só GET, duas opções e cópias obrigatórias do passo 3, risco explícito de bloqueio, fallback fail-closed, ausência de escrita/`fetch` direto/storage/ELUS360/jargão, ausência de "Fazer depois" no WhatsApp, ausência de QR real/URL externa de conexão e o fluxo local de passos na página.
- `verify-owner-onboarding-v1.mjs` continua passando sem alteração.

## 3. Verificação local (fora da VPS, Node v22.23.2)

- **RED** na base `3077b69d`: `verify-owner-onboarding-v2.mjs` falha com `ENOENT` no componente novo e, no helper da base, `buildOwnerOnboardingCompany`, `buildOwnerOnboardingWhatsappView` e `normalizeOwnerOnboardingGrounding` são `undefined` (`work/round-onboarding/evidence/red-v2.out`).
- **GREEN** no head: `verify-owner-onboarding-v1.mjs` OK, `verify-owner-onboarding-v2.mjs` OK, `npm run typecheck` exit 0, `npm run build` exit 0 (tsc + 23 verificadores + vite build).
- Bundle local `dist/assets/index-D4iMJpzU.js` (`sha256=c540c9f10aa45e4af14fffda60599bdbb104b8c7ad89d34fa1cceb970e1cfa6e`): `SUA EMPRESA.` = 4, `CONECTAR O WHATSAPP.` = 1, `Risco de bloqueio` = 1, `NENHUM QR REAL FOI GERADO.` = 1, `Formulários pré-preenchidos` = 1, `PRÉVIA DO CADASTRO OFICIAL (NÃO ENVIADO).` = 1; `ELUS360 · ` = 1 (intacto); `provedor`/`Paperclip`/`Mastra`/`LLM`/`plugin`/`modelo` = 0.
- Evidência versionada: `docs/decisions/evidence/0467-onboarding-empresa-whatsapp-red-green.json`.

## 4. Limites e não-objetivos

- **Sem merge e sem deploy** neste PR; o clique autenticado do Aranha segue **PENDENTE** (prova de código, teste-guarda e build, sem sessão real).
- Sem escrita em banco/Core/Paperclip/Stripe, sem rota nova de API, sem migração, sem nginx e sem provedor/conexão/envio real.
- O passo 3 continua obrigatório e bloqueante: a tela nunca marca o WhatsApp como conectado sem leitura confirmada de Meu Escritório, e mesmo conectado não avança porque o passo 4 não existe.
- Usar **Empresa** para dados oficiais; esta fatia não substitui a página Empresa nem cria persistência própria.

## 5. Rollback

Reverter o commit/branch. Nenhum estado de produção, banco, Paperclip, Stripe, migração, DNS, provedor, nginx ou conexão foi alterado.
