# ADR 0461 — Primeiros passos do dono no painel inicial (v1)

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main` `bcc19fc0d5b233da4ae30bf53122aac61eba6243` (merge do #476; app web `candidate-bcc19fc0d5b2` implantado em 29/12 08:04 UTC)
- Estende: ADR 0443 (console do dono), ADR 0447 (Meu Escritório), ADR 0448 (Minha funcionária), ADR 0451 (checklist do Escritório)
- Não toca: Escritório do super admin, Core, rotas, payloads, permissões, envio, escrita, Stripe, migração 021, policies ELUS360, prefixo `ELUS360 · {toolLabel}`

## 1. Contexto: auditoria tela a tela do app do cliente (`apps/web`, base `bcc19fc0`)

Critério: o dono leigo entra uma vez e depois comanda pelo WhatsApp; ele precisa enxergar, em linguagem simples, o que já está pronto e o que falta para a funcionária começar a trabalhar. Há peças honestas espalhadas, mas **não existe visão única** de primeiros passos no app do cliente. O checklist do ADR 0451 existe só no Escritório do super admin (`apps/platform-admin/src/company-checklist.mjs`), que esta rodada não podia alterar nem duplicar.

| Passo pedido pelo Atlas | O que já cobre hoje (arquivo/linha na base) | Situação |
|---|---|---|
| Visão única / resumo do que falta | nenhum componente nem rota em `apps/web/src` mostra "primeiros passos", "o que falta" ou resumo por passos | **lacuna** |
| Dados da empresa | cadastro só é pedido no primeiro acesso (`CompanyOnboardingPage.tsx`, `SessionGate.tsx:52-54`); depois, `CompanyPage.tsx:123-134` lê `/profile` e `CompanyPage.tsx:278,354-382` só mostra o resumo **dentro de Empresa**, sem passo nem estado "pronto/falta" em lugar nenhum | existe leitura, **lacuna de visão** |
| Contratar / ativar a Ana | `TeamPage.tsx:36-43,49-60` lê `digital-employees`; `TeamPage.tsx:145-183,236-306,317-327` mostra contratar, ativar e `Dar trabalho para Ana` | existe ação, **sem passo único** |
| Falar com a Ana / dar trabalho | `TeamPage.tsx:145-156,282-295` + `DigitalEmployeeWorkPanel`; `WorkPage.tsx:136` lê `attention-required` | existe ação, **sem passo único** |
| Conexão de canais (Meu Escritório) | `OfficePage.tsx:94-101,182-253` mostra 4 cartões com estado honesto (`Conectado`/`Não configurado`/`Simulado`); texto explica que a tela só informa | existe tela, **sem passo único** e sem dizer se aquilo está "pronto" |
| Aprovações | `ApprovalsPage.tsx:81-90,167-262` lê `/approvals`; `DashboardPage.tsx:164,213,356-397` só mostra a contagem de pendentes | existe fila, **sem passo único** |
| E-mail da funcionária | `DashboardPage.tsx:282-291` mostra "Em preparação" + `serviceStateDetail[employee.mailbox.state]`; `ownerConsole.ts:10-13,128-143` normaliza fail-closed | existe leitura, **sem passo único** |

Ressalvas honestas da base: `CompanyPage.tsx:128-129` trata 404/403 de `/profile` como `null` (o que confunde "não cadastrado" com "sem permissão"); `DigitalEmployeesResponse` (`TeamPage.tsx:36-43`) não valida `work.available` na tela de Equipe; e o cartão de Aprovações de `DashboardPage` lê `owner-console` (que exige `owner`/`admin` no Core) — membro pode ver o painel falhar antes de chegar ao cartão. Nada disso é alterado por este corte.

## 2. Decisão

1. Novo cartão **somente leitura** no painel inicial (`DashboardPage.tsx`), logo abaixo dos três indicadores: `OwnerFirstStepsCard.tsx`, alimentado por `ownerFirstSteps.ts`.
2. **Sete passos fixos**, na ordem em que o dono prepara a empresa: 1) Dados da empresa, 2) Funcionária contratada, 3) Funcionária ativa para trabalhar, 4) Falar com a Ana e dar trabalho, 5) WhatsApp do dono, 6) E-mail da funcionária, 7) Aprovações pendentes. Cada passo tem um estado e uma explicação em linguagem simples, com link para a tela onde a ação já existe (`/company`, `/team`, `/office`, `/approvals`).
3. **Reuso puro, sem rota nova**: usa as quatro leituras que o app já faz — `/api/v1/organizations/:id/profile` (GET, já em `nginx.conf`), `/api/v1/organizations/:id/digital-employees` (GET, já em `nginx.conf`), `/api/v1/organizations/:id/office-connections` (GET, já em `nginx.conf`, via `loadOfficeConnections`) e `/api/v1/organizations/:id/owner-console` (GET, já em `nginx.conf`, via `loadOwnerConsole`). Mesmas chaves de consulta do TanStack Query usadas por Empresa, Equipe, Meu Escritório e Início, então o cache é compartilhado e nada é lido duas vezes por engano.
4. **Estado honesto, fail-closed**:
   - `Pronto` só com evidência na leitura: perfil concluído e pertencente à empresa pedida; funcionária presente; funcionária `active`; funcionária `active` e `work.available === true`; WhatsApp `connected`; caixa `connected`; zero aprovações pendentes.
   - `Pendente` para ausência legítima (perfil `null`, nenhuma funcionária, funcionária pausada, WhatsApp `not-configured`/`simulated`, caixa `not-configured`/`simulated`, aprovações > 0), com texto próprio.
   - `Não confirmado` (`indisponivel`) para qualquer leitura que falhou, não carregou, veio malformada ou não pôde ser lida pelo papel do usuário: 403 em `/profile` vira `Não confirmado` com "Só o dono ou administrador pode conferir os dados cadastrais" e sem link de edição; 404 em `/profile` vira `Pendente` (cadastro não concluído). Envelope malformado (empresa errada, `completedAt` ausente/inválido, `items` não-lista, `status` desconhecido, `work.available` não-booleano) lança e a consulta cai em `Não confirmado`.
   - `simulated` e endereço de teste **nunca** contam como conectado; `email`/`assistente`/`outros apps` continuam fora do cartão porque o que importa para a funcionária começar é o e-mail dela e o WhatsApp do dono.
   - Quando ao menos um passo está `Não confirmado`, o cartão avisa: "Não foi possível confirmar tudo agora. Nada foi marcado como pronto sem confirmação."
   - Nenhum auxiliar interno aparece (normalização aceita só `role: 'commercial-assistant'`).
   - Durante o carregamento o cartão mostra "Conferindo o que já está pronto" e não afirma nada.
5. **Somente leitura**: sem `useMutation`, sem formulário, sem `fetch` cru, sem POST/PUT/PATCH/DELETE. A única ação são links `Link` para telas existentes.
6. **Sem jargão**: copy visível passa na mesma guarda de `verify-approvals-work-honesty-v1.mjs` (o cartão entra em `plainCopyFiles`); o teste novo tem sua própria varredura da lista de termos.
7. **Sem tocar no Escritório do super admin**, sem mudar `ELUS360 · {toolLabel}`, sem mudar layout/nav existente.

## 3. Prova local RED → GREEN (host OpenBot, Node 22.23.2; nada executado na VPS)

- **RED** antes do código (base `bcc19fc0` com apenas o teste novo): `node apps/web/scripts/verify-owner-first-steps-v1.mjs` falhou com `ENOENT ... apps/web/src/ownerFirstSteps.ts`.
- **GREEN** depois: `node apps/web/scripts/verify-owner-first-steps-v1.mjs` → `WANDORA_WEB_OWNER_FIRST_STEPS_V1_OK`; `node apps/web/scripts/verify-approvals-work-honesty-v1.mjs` → `WANDORA_WEB_APPROVALS_WORK_HONESTY_V1_OK`; `npm run typecheck` e `npm run build` em `apps/web` (25 verificadores + `vite build`) código 0. Evidência versionada: `docs/decisions/evidence/0461-primeiros-passos-dono-red-green.json`.
- O teste novo é agregado a `npm run build` (`apps/web/package.json`), então o `Web CI` o executa.

## 4. Arquivos desta fatia

- Novo: `apps/web/src/ownerFirstSteps.ts` (normalização fail-closed e construtor dos 7 passos), `apps/web/src/components/OwnerFirstStepsCard.tsx` (cartão somente leitura), `apps/web/scripts/verify-owner-first-steps-v1.mjs` (teste-guarda RED→GREEN).
- Alterados: `apps/web/src/pages/DashboardPage.tsx` (importa e renderiza o cartão; 3 linhas), `apps/web/package.json` (inclui o teste novo no `build`), `apps/web/scripts/verify-approvals-work-honesty-v1.mjs` (o cartão entra na guarda de jargão e exige três textos), `docs/vivo/01-dono/README.md`, `docs/vivo/CHANGELOG.md`, `docs/vivo/README.md` (Em revisão) e este ADR + evidência.

## 5. Limites e não-objetivos

- Sem merge e sem deploy; a imagem web em produção segue `candidate-bcc19fc0d5b2` (sem o cartão) até a janela do Atlas.
- **Clique autenticado do Aranha continua PENDENTE**: a prova é de código, teste local e leitura real no banco feita nesta rodada (6 empresas; só `28PRO` tem perfil cadastrado; 6 de 7 funcionárias `active`), sem sessão.
- Nenhuma rota, payload, permissão, envio, escrita, caixa, preço, plano, governança de IA, Stripe, Supabase, Paperclip, VPS, Portainer, Cloudflare ou DNS foi tocado.
- Não há teste de Core/Postgres novo; o contrato das rotas vem da leitura do código e dos testes existentes na `main bcc19fc0`.
- O cartão mostra 7 passos fixos; "convidar pessoas da equipe" e "canais de clientes (Conversas)" ficaram fora porque não há leitura única e confiável para eles no app do cliente hoje (registrado, não inventado).

## 6. Rollback

Reverter o commit/branch. Nenhum estado durável, banco, provider, imagem ou deploy é tocado.
