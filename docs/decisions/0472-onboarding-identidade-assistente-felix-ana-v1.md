# ADR 0472 — Onboarding do dono: identidade da assistente a partir do Félix do escritório interativo (Ana como variante de cor)

- Status: **EM REVISÃO (PR #488 atualizado; sem merge e sem deploy)**
- Data: 2027-01-02
- Base: `main c68d07e91475e5fcf1ade1b99f2395c2e4dc446d`
- Estende: ADR 0466 (onboarding guiado), ADR 0467 (passos 2 e 3) e ADR 0470 (passos 4 e 5)
- Fonte da planta: `public/escritorio/index.html` do branch `feat/escritorio-3d-20261221` (`OARANHA/elus360-landing`) — o assistente 3D do escritório interativo (geometria gerada com Bob: `bot_head`, `bot_body`, `bot_visor`, `bot_brand`/touca, orelhas em disco, emblema no peito e botas)
- Não toca: Core, Platform Admin, Paperclip, Stripe, banco/migração, nginx, rotas de API, permissões, envio real ou cobrança

## 0. Decisão em uma frase

A identidade visual da assistente no onboarding é a **mesma planta do Félix do escritório interativo 3D**, e a Ana é a **mesma planta com a cor ajustada** para a paleta da Wandora — **não há robô novo inventado**. As duas variantes compartilham exatamente a mesma geometria SVG e só mudam a paleta.

## 1. O que é real, o que é decisão visual e o que não mudou

| Parte | Estado nesta fatia | Fonte/limite honesto |
|---|---|---|
| Planta do personagem | **Real (código do app)** | `apps/web/src/components/AssistantCharacter.tsx`: um único SVG com cabeça arredondada, visor escuro, olhos brilhantes, sobrancelhas, bochechas, boca, touca de fios em dois tons, orelhas em disco, emblema no peito e botas |
| Variante `felix` | **Real (referência)** | Mantém as cores lidas dos materiais do escritório 3D: casco `#f6f3ec`, casco cinza `#e6e2d9`, visor `#04060a`, azul `#1d74ff`, violeta `#8a3dff`, orelha `#1f7dff`, olhos `#c9f7ff → #63e1ff → #2b9dff` |
| Variante `ana` | **Real (variante de cor)** | Mesma planta; cor ajustada para a paleta do onboarding: touca/orelhas/faixas/botas `#d2e823` e `#7ea814`, olhos `#f4ffb8 → #d2e823 → #86b300`, visor `#09090b`, casco claro preservado `#f6f3ec` |
| Uso no onboarding | **Real (visual)** | Passo 1 (**Conheça a Ana**) mostra a Ana com a identidade; passo 5 (**Primeira aprovação**, simulado) reaproveita a mesma personagem em tamanho menor e decorativo. A variante `felix` fica disponível no componente, mas não é exibida no onboarding |
| Dependência externa / arquivo de imagem | **Nenhuma** | Sem `<img>`, sem URL externa, sem novo pacote, sem asset binário; SVG inline com contorno `#09090b` no estilo do onboarding |
| Escrita, conexão, envio | **Nenhum** | Componente puramente visual; não faz `fetch`, não usa storage e não grava nada |

## 2. Desenho técnico

- `apps/web/src/components/AssistantCharacter.tsx` — novo componente `AssistantCharacter` com `ASSISTANT_CHARACTER_PALETTES` (`felix` e `ana`), `variant = 'ana'` por padrão, `decorative` para uso sem rótulo acessível e `useId()` para os gradientes dos olhos e da boca. A geometria existe **uma única vez**; a paleta é a única troca entre variantes.
- `apps/web/src/pages/OwnerOnboardingPage.tsx` — passo 1 passa a exibir a personagem Ana (`data-testid="owner-onboarding-assistant-identity"`) ao lado do título **CONHEÇA A ANA.**
- `apps/web/src/components/OwnerOnboardingApprovalStep.tsx` — o aviso da simulação ganha a mesma Ana em tamanho pequeno (`decorative`), reforçando a identidade sem mudar o texto nem a decisão local.
- `apps/web/scripts/verify-owner-onboarding-v4.mjs` — novo teste-guarda incluído na cadeia de `npm run build` (Web CI): exige um único SVG/planta, mesma geometria para as duas variantes, paleta `felix` com as cores de origem, paleta `ana` com a cor ajustada, ausência de imagem externa/URL, ausência de escrita/fetch/storage/jargão/ELUS360, uso apenas da variante `ana` no onboarding e o verificador na cadeia de build.

## 3. Verificação local (na VPS do OpenBot, trabalho leve)

- **Onde executou:** clone raso em `work/round-onboard-e2e/repo-wandora` na VPS do OpenBot (Linux), Node v22.23.2. Nenhum build foi feito na VPS da Wandora.
- **RED** na base `ac34629f` (sem o componente novo): `verify-owner-onboarding-v4.mjs` falha com `ENOENT` em `AssistantCharacter.tsx` (`work/round-onboard-e2e/evidence/red-v4.out`).
- **GREEN**: `verify-owner-onboarding-v1.mjs`, `v2`, `v3` e `v4` OK; `npm run typecheck` exit 0; `npm run build` exit 0 (tsc + 25 verificadores + vite build).
- Bundle local `dist/assets/index-BF5hv1wQ.js` (`sha256=ff4c1db4545527e7ca881ebfca2dc37fb0bfa6a3e683792012e62dd4c0991d6c`, 676.924 bytes): `assistant-character-` = 1, `owner-onboarding-assistant-identity` = 1, `Ana, assistente comercial digital` = 1, `Félix, assistente do escritório` = 1, `CATÁLOGO E REGRAS.` = 1, `PRIMEIRA APROVAÇÃO.` = 1, `Aprovar (simulado)` = 1, `ELUS360 · ` = 1 (intacto); `provedor`/`Paperclip`/`Mastra`/`LLM`/`plugin`/`modelo` = 0.
- Preview visual das duas variantes renderizado fora da VPS (`work/round-onboard-e2e/pw/assistant-preview.png`), sem alterar o bundle de produção.
- Evidência versionada: `docs/decisions/evidence/0472-onboarding-identidade-felix-ana-red-green.json`.

## 4. Limites e não-objetivos

- **Sem merge e sem deploy** neste PR; o clique autenticado do Aranha segue **PENDENTE** (prova de código, teste-guarda, build e preview local).
- A anatomia 3D original foi gerada proceduralmente com Bob no HTML do escritório; esta fatia a traduz num vetor 2D coerente com o estilo do onboarding, preservando proporções, silhueta, touca, visor, olhos, orelhas, emblema e botas — sem inventar outro personagem.
- O teste de ponta a ponta do onboarding em modo teste (e-mail `teste@equipe.wandora.com.br`) é reportado à parte, com evidência própria; esta fatia não altera fluxo, rotas, persistência, WhatsApp, Stripe, Paperclip ou Core.

## 5. Rollback

Reverter o commit da identidade (componente, uso nas telas, verificador v4, docs/ADR/evidência). Nenhum estado de produção, banco, Paperclip, Stripe, migração, DNS, provedor, nginx ou conexão é alterado.
