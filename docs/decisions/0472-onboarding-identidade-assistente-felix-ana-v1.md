# ADR 0472 — Onboarding do dono: identidade da assistente a partir dos dois mascotes oficiais (Ana = Wandora verde-lima; Félix = escritório azul/roxo)

- Status: **EM REVISÃO (PR #488 atualizado; sem merge e sem deploy)**
- Data: 2027-01-02 · **Revisão 2** (02/01/2027): alinhada às duas artes oficiais anexadas pelo Aranha — mascote da **Wandora** (verde-lima) e mascote do **escritório/ELUS** (azul/roxo)
- Base: `main c68d07e91475e5fcf1ade1b99f2395c2e4dc446d`
- Estende: ADR 0466 (onboarding guiado), ADR 0467 (passos 2 e 3) e ADR 0470 (passos 4 e 5)
- Fonte da planta:
  - artes oficiais dos dois mascotes enviadas pelo Aranha em 02/01/2027 (`d69ed0d0-…png`, `00c907c1-…png`, `48f90319-…png`, `96520d51-…png`): mascote **Wandora** verde-lima com emblema **W**; mascote **ELUS** azul/roxo com emblema infinito;
  - `public/escritorio/index.html` do branch `feat/escritorio-3d-20261221` (`OARANHA/elus360-landing`), onde o Félix aparece no escritório interativo 3D.
- Não toca: Core, Platform Admin, Paperclip, Stripe, banco/migração, nginx, rotas de API, permissões, envio real ou cobrança

## 0. Decisão em uma frase

A identidade visual da assistente no onboarding é a **mesma planta dos dois mascotes oficiais da casa**: a **Ana é o mascote verde-lima da Wandora** (emblema **W**) e o **Félix é o mascote azul/roxo do escritório** (emblema infinito) — mesma geometria de robô, mudando apenas a paleta e a marca no peito. **Não há robô novo inventado.**

## 1. O que é real, o que é decisão visual e o que não mudou

| Parte | Estado nesta fatia | Fonte/limite honesto |
|---|---|---|
| Planta do personagem | **Real (código do app)** | `apps/web/src/components/AssistantCharacter.tsx`: um único SVG com cabeça arredondada, visor escuro, dois olhos brilhantes, sobrancelhas, bochechas, boca, touca de três fios, orelhas em disco, tronco branco, braços com luvas, quadril/articulações escuras, pernas brancas e botas robustas com solado escuro |
| Variante `ana` | **Real (mascote Wandora, verde-lima)** | Cores extraídas das artes oficiais: touca/sobrancelhas/olhos/orelhas `#d9ff08` / `#d4fa03`, lado/segundo tom `#b4e800` / `#c0f000`, botas esquerda/direita `#e0f808` / `#c0f000`, emblema **W** `#e0f808` sobre disco escuro, casco claro `#f7f5f0` / `#e3e0d9`, articulações `#17181c` |
| Variante `felix` | **Real (mascote do escritório, azul/roxo)** | Cores extraídas das artes oficiais: touca central/olhos/orelhas `#008ffe`, lados/orelha direita/bota direita `#a532fb`, botas esquerda/direita `#008ffe` / `#a532fb`, olhos `#c4f8ff → #4fe4ff → #139fe8`, emblema infinito com gradiente `#00e8f8 → #008ffe → #d13dff`, casco claro `#f7f5f0` / `#e3e0d9`, articulações `#14151a` |
| Uso no onboarding | **Real (visual)** | Passo 1 (**Conheça a Ana**) mostra a Ana (Wandora verde-lima, emblema W) com a identidade; passo 5 (**Primeira aprovação**, simulado) reaproveita a mesma personagem em tamanho menor e decorativo. A variante `felix` fica disponível no componente, mas não é exibida no onboarding |
| Dependência externa / arquivo de imagem | **Nenhuma** | Sem `<img>`, sem URL externa, sem novo pacote, sem asset binário; SVG inline com contorno `#0a0a0c` no estilo do onboarding |
| Escrita, conexão, envio | **Nenhum** | Componente puramente visual; não faz `fetch`, não usa storage e não grava nada |

## 2. Desenho técnico

- `apps/web/src/components/AssistantCharacter.tsx` — componente `AssistantCharacter` com `ASSISTANT_CHARACTER_PALETTES` (`felix` e `ana`), `variant = 'ana'` por padrão, `decorative` para uso sem rótulo acessível e `useId()` para os gradientes dos olhos, da boca e do emblema infinito. A geometria do robô existe **uma única vez**; a paleta e a marca no peito (`palette.brand`: `'wandora'` → **W**, `'elus'` → **infinito**) são as únicas diferenças entre variantes — a marca é a identidade de cada mascote, não uma geometria nova.
- `apps/web/src/pages/OwnerOnboardingPage.tsx` — passo 1 passa a exibir a personagem Ana (`data-testid="owner-onboarding-assistant-identity"`) ao lado do título **CONHEÇA A ANA.**
- `apps/web/src/components/OwnerOnboardingApprovalStep.tsx` — o aviso da simulação ganha a mesma Ana em tamanho pequeno (`decorative`), reforçando a identidade sem mudar o texto nem a decisão local.
- `apps/web/scripts/verify-owner-onboarding-v4.mjs` — teste-guarda incluído na cadeia de `npm run build` (Web CI): exige um único SVG/planta, mesma geometria nas duas variantes, paleta `felix` com as cores oficiais azul/roxo, paleta `ana` com as cores oficiais verde-lima, emblema W na Ana e infinito no Félix, `palette.brand` usado só para escolher o emblema, ausência de imagem externa/URL, ausência de escrita/fetch/storage/jargão/ELUS360, uso apenas da variante `ana` no onboarding e o verificador na cadeia de build.

## 3. Verificação local (na VPS do OpenBot, trabalho leve)

- **Onde executou:** clone raso em `work/round-onboard-e2e/repo-wandora` na VPS do OpenBot (Linux), Node v22.23.2. Nenhum build foi feito na VPS da Wandora.
- **RED** na base `ac34629f` (sem o componente novo): `verify-owner-onboarding-v4.mjs` falha com `ENOENT` em `AssistantCharacter.tsx` (`work/round-onboard-e2e/evidence/red-v4.out`).
- **GREEN** no head atualizado: `verify-owner-onboarding-v1.mjs`, `v2`, `v3` e `v4` OK; `npm run typecheck` exit 0; `npm run build` exit 0 (tsc + 25 verificadores + vite build).
- Bundle local `dist/assets/index-LllmpCJz.js` (`sha256=b0698c4ef6514dbb7b07bce695e0dcc913b5b916f806f4403a9072cd31277297`, 678.193 bytes): `assistant-character-` = 1, `owner-onboarding-assistant-identity` = 1, `Ana, assistente comercial digital` = 1, `Félix, assistente do escritório` = 1, `CATÁLOGO E REGRAS.` = 1, `PRIMEIRA APROVAÇÃO.` = 1, `Aprovar (simulado)` = 1, `ELUS360 · ` = 1 (intacto); `provedor`/`Paperclip`/`Mastra`/`LLM`/`plugin`/`modelo` = 0.
- Preview visual das duas variantes renderizado fora da VPS (`work/round-onboard-e2e/pw/assistant-preview.png`), sem alterar o bundle de produção: Ana verde-lima com W; Félix azul/roxo com infinito; mesma planta.
- Evidência versionada: `docs/decisions/evidence/0472-onboarding-identidade-felix-ana-red-green.json`.

## 4. Limites e não-objetivos

- **Sem merge e sem deploy** neste PR; o clique autenticado do Aranha segue **PENDENTE** (prova de código, teste-guarda, build e preview local).
- As artes oficiais são ilustrações raster; esta fatia as traduz num vetor 2D coerente com o estilo do onboarding, preservando proporções, silhueta, touca de três fios, visor, olhos, orelhas em disco, emblema do peito e botas — sem inventar outro personagem.
- O teste de ponta a ponta do onboarding em modo teste (e-mail `teste@equipe.wandora.com.br`) é reportado à parte, com evidência própria; esta fatia não altera fluxo, rotas, persistência, WhatsApp, Stripe, Paperclip ou Core.

## 5. Rollback

Reverter o commit da identidade (componente, uso nas telas, verificador v4, docs/ADR/evidência). Nenhum estado de produção, banco, Paperclip, Stripe, migração, DNS, provedor, nginx ou conexão é alterado.
