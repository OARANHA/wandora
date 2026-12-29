# ADR 0462 — Leituras honestas de Empresa e Equipe (v1)

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main` `3c893f46a59f1c4a2a4cd00893aa07501cfecb18` (merge do #477; o app web do #477 foi implantado nesta rodada, ETAPA 1, com bundle `index-BfB-gDdI.js` verificado sem sessão)
- Fecha: as duas ressalvas honestas registradas na auditoria do #477 (citadas no ADR 0461, seção 1)
- Não toca: Escritório do super admin, Core, rotas, payloads, permissões, envio, escrita, Stripe, migração 021, policies ELUS360, prefixo `ELUS360 · {toolLabel}`

## 1. Contexto: dois achados confirmados na base `3c893f46`

Os dois achados registrados no #477 foram confirmados no código atual, com arquivo, linha e caminho na tela do dono:

| Achado | Evidência na base `3c893f46` | Caminho na tela do dono |
|---|---|---|
| (a) 404 e 403 de `/profile` viram o mesmo `null` | `CompanyPage.tsx:128-129` (`if (response.status === 404) return null;` e `if (response.status === 403) return null;`) e `CompanyPage.tsx:358` (`if (!profile) return null;` — o resumo simplesmente some) | **Empresa**: o dono vê "sem dados" quando na verdade é "sem permissão" ou "não confirmado"; cadastro pendente e falha de leitura são indistinguíveis |
| (b) Equipe não valida `work.available` antes de oferecer trabalho | `TeamPage.tsx` faz `await response.json() as DigitalEmployeesResponse` (cast cego, sem validar envelope) e oferece "Dar trabalho para {name}" (`TeamPage.tsx:299`) e a gaveta de trabalho (`TeamPage.tsx:370`) com base nesse campo | **Equipe**: uma leitura malformada poderia oferecer trabalho sem confirmação |

Contraste que motivou o corte: o cartão de primeiros passos do #477 (`ownerFirstSteps.ts`) já é fail-closed (`normalizeFirstStepsProfile` exige envelope coerente; 403 → `forbidden`, `profile: null` → `missing`); as duas telas acima não eram. A API nunca devolve 404 em `/profile` com cadastro pronto (`human-supervision.ts:402-403` devolve `200 { profile }` com `profile: null` quando não há registro; `requireManager` devolve 403), ou seja: os três estados possíveis são **pendente**, **não confirmado** e **pronto**.

## 2. Decisão

1. **Novo módulo puro** `apps/web/src/ownerScreenReads.ts`, somente leitura (nenhum POST/PUT/PATCH/DELETE):
   - `readCompanyProfile(authFetch, organizationId)` → `CompanyProfileRead`: 403 → `{ kind: 'forbidden' }`; 404 ou `profile: null` → `{ kind: 'missing' }`; envelope malformado, empresa errada, JSON ilegível ou status inesperado → lança erro em linguagem simples. Os três estados nunca viram "sem dados" disfarçado.
   - `normalizeDigitalEmployeesResponse(payload)` → exige `items` (lista ≤ 100) e `hire` presentes e, por funcionária, `work.available` **booleano explícito** + `work.state` conhecido + `activation` coerente + papel/autonomia/status conhecidos. Qualquer desvio lança: leitura quebrada nunca oferece trabalho.
2. **`CompanyPage.tsx`** passa a usar `readCompanyProfile` e o resumo de Empresa mostra estados honestos: *conferindo* (carregando), **não confirmado** (erro de leitura e 403, com botão "Tentar novamente") e **pendente** (404/`profile: null`: "DADOS CADASTRAIS AINDA NÃO CONCLUÍDOS."). O resumo pronto só aparece com `ready`.
3. **`TeamPage.tsx`** normaliza a leitura antes de renderizar: cast cego removido; leitura malformada cai em "A EQUIPE NÃO CHEGOU." com o motivo em linguagem simples e botão de nova tentativa. O botão "Dar trabalho para {name}" continua atrás de `employee.work.available`, agora garantido booleano pela normalização.
4. **Cache do cartão**: as consultas de `OwnerFirstStepsCard` (`organization-profile` e `digital-employees`) ganham sufixo `'first-steps'` na chave, para não compartilhar cache com Empresa/Equipe, que esperam formas de resultado diferentes na mesma chave.
5. **Copy de 403** reaproveita a família do cartão de #477: "Só o dono ou administrador pode conferir os dados cadastrais."
6. **Teste-guarda** `apps/web/scripts/verify-owner-screen-honesty-v1.mjs` entra na cadeia de `npm run build` (após `verify-approvals-work-honesty-v1.mjs`); a guarda de jargão passa a cobrir `ownerScreenReads.ts`.

## 3. Prova local (RED → GREEN, fora da VPS)

- **RED**: `node apps/web/scripts/verify-owner-screen-honesty-v1.mjs` na base → `Error: ENOENT: no such file or directory, open '.../apps/web/src/ownerScreenReads.ts'` (exit 1).
- **GREEN**: mesmo comando após o corte → `WANDORA_WEB_OWNER_SCREEN_HONESTY_V1_OK` (exit 0). Cobre: 403 → forbidden, 404 → missing, `profile: null` → missing, ready com empresa conferida, falha 500 → erro, corpo malformado/JSON ilegível → erro, empresa errada → erro, caminho da leitura; envelope da equipe, `work.available` booleano, `work.state`/`activation` conhecidos, `hire` obrigatório; wiring das duas telas; entrada do verificador na cadeia de build.
- **Build completo**: `npm run build` verde (tsc + 19 verificadores web, o novo entre eles + vite build) com Node v22.23.2; bundle local `dist/assets/index-BfB-gDdI.js` com `ELUS360 · ` = 1 (intacto) e `provedor`/`Paperclip` = 0. Evidência: `docs/decisions/evidence/0462-leituras-honestas-empresa-equipe-red-green.json`.

## 4. Limites

- **Sem merge e sem deploy** neste corte (Atlas verifica e mescla).
- Sem rota nova, sem escrita, sem envio, sem aprovação: as leituras continuam GET; nenhuma mutação mudou.
- Sem redesenho de layout: só o conteúdo dos estados de Empresa muda (o cartão de #477 segue intacto).
- O clique autenticado do Aranha segue **PENDENTE**.
