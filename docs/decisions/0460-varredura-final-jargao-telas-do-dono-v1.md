# ADR 0460 — Varredura final de jargão nas telas do dono: `neste build` e `contas provisionadas` (v1)

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main` `5c04ec6cfff7ca57bef823fc6a1aa63282e726a9` (merge do #475; app web `candidate-5c04ec6cfff7` implantado em 29/12 07:37 UTC)
- Estende: ADR 0459 (sessão inválida em `auth.ts`), ADR 0458 (convite e recuperação), ADR 0457 (telas do dono), ADR 0456 (Aprovações)

## 1. Contexto: varredura final de jargão em `apps/web`

Varredura estática de todas as páginas, componentes, helpers e do `index.html` do cliente (`apps/web/src`, 38 arquivos `.ts/.tsx`), sem sessão autenticada e sem tocar na VPS. Para cada termo pedido (`Paperclip`, `provedor`, `tenant`, `webhook`, `token`, `API`, `owner`, `admin`, `canônica/canônico`, `modelo de linguagem/LLM`, `prompt`, `embedding`, `RAG`, `Mastra`, `Core`, `stack`, `deploy`, `endpoint`, `payload`, `journal`, `policy/policies`) e mais `política`, `build` e `provisionadas`, o scanner local da rodada (fora do repositório, artefato do agente) extrai a copy visível (literais, templates, texto JSX e atributo JSX string via AST TypeScript) e faz a varredura bruta linha a linha, classificando cada ocorrência como visível ao dono ou interna (identificador, rota, comentário, chave).

Na `main 5c04ec6c`, os termos já fechados nos #472–#475 não têm nenhuma ocorrência visível restante: `provedor`, `tenant`, `webhook`, `canônica/canônico`, `LLM`, `prompt`, `embedding`, `RAG`, `Mastra`, `Core`, `stack`, `deploy`, `endpoint`, `journal`, `policy/policies` = 0 no código; `Paperclip`, `token`, `API`, `owner`, `admin`, `payload`, `canônic*` só aparecem como identificador interno (tipos, checagem de papel, rota `/api/v1/...`, campo `paperclipUnavailable`, `Bearer`, função `canonicalDescription`), nunca em copy visível.

Três ocorrências visíveis foram encontradas, todas em caixas de erro ou texto de tela:

| Arquivo | Copy visível na `main 5c04ec6c` | Onde aparece ao dono |
|---|---|---|
| `apps/web/src/auth.ts:30` | `A autenticação da Wandora ainda não foi configurada neste build.` (código `configuration`) | login, convite, recuperação e restauração de sessão (mesmos caminhos do ADR 0459) |
| `apps/web/src/groundingSourceStorage.ts:58` | `O envio de arquivos ainda não está configurado neste build.` (código `configuration`) | validação/erro de anexo de arquivo em **Empresa** (`CompanyPage.tsx:163`, `273`, `457`, `650`, `770`, `816`) |
| `apps/web/src/pages/LoginPage.tsx:52` | `Acesso somente para contas provisionadas` | tela de login |

`neste build` é jargão de construção de software e `provisionadas` é termo de infraestrutura; ambos aparecem para o dono. `fase beta`/`durante o beta` em `LoginPage.tsx` não é jargão técnico de bastidor e ficou intocado.

## 2. Decisão

1. Trocar **apenas a copy visível**:
   - `auth.ts:30`: `A autenticação da Wandora ainda não foi configurada neste build.` → `O acesso à Wandora ainda não foi configurado.`
   - `groundingSourceStorage.ts:58`: `O envio de arquivos ainda não está configurado neste build.` → `O envio de arquivos ainda não foi configurado.`
   - `LoginPage.tsx:52`: `Acesso somente para contas provisionadas` → `Acesso somente para contas liberadas pela Wandora`
2. **Nenhuma mudança de comportamento**: mesmos códigos de erro (`configuration`), mesmas rotas, payloads, permissões, fluxo de login/arquivos, fail-closed e identificadores internos (`requirePublishableKey`, `AuthClientError`, `GroundingSourceFileError`).
3. **Teste-guarda estendido** em `apps/web/scripts/verify-approvals-work-honesty-v1.mjs`: `groundingSourceStorage.ts` e `LoginPage.tsx` entram no conjunto de copy visível guardado contra jargão; a lista de termos ganha `tenant*`, `webhook*`, `api`, `stack`, `deploy*`, `endpoint*`, `payload*`, `journal`, `policy/policies`, `prompt*`, `embedding*`, `rag`, `build` e `provisionad*`; os três textos novos passam a ser exigidos. `payload` já existia na guarda e continua só como identificador interno.
4. **Prefixo `ELUS360 · {toolLabel}` intocado** por decisão de produto do Aranha. Sem mudança de layout, rota, payload, permissão, envio ou escrita.

## 3. Prova local RED → GREEN

- Execução na máquina do OpenBot (Node 22.23.2 em `work/node`, **nada executado na VPS Wandora**).
- **RED** antes da correção (base `5c04ec6c` com o teste estendido): `node apps/web/scripts/verify-approvals-work-honesty-v1.mjs` falhou com `owner_screen_jargon_leaked:auth.ts:build:A autenticação da Wandora ainda não foi configurada neste build.`
- **GREEN** depois da correção: o mesmo comando imprimiu `WANDORA_WEB_APPROVALS_WORK_HONESTY_V1_OK`; `npm run typecheck` e `npm run build` em `apps/web` (todos os verificadores web + `vite build`) terminaram com código 0; o bundle local `dist/assets/index-DXhL3DjS.js` tem `neste build` = 0, `provisionadas` = 0, os três textos novos presentes e `provedor` = 0, `Paperclip` = 0.
- Evidência versionada: `docs/decisions/evidence/0460-jargon-final-red-green.json`.

## 4. Arquivos desta fatia

- `apps/web/src/auth.ts`, `apps/web/src/groundingSourceStorage.ts`, `apps/web/src/pages/LoginPage.tsx`: um texto visível em uma linha cada.
- `apps/web/scripts/verify-approvals-work-honesty-v1.mjs`: guarda estendida de jargão e textos novos exigidos.
- `docs/decisions/0460-varredura-final-jargao-telas-do-dono-v1.md` e `docs/decisions/evidence/0460-jargon-final-red-green.json`.
- `docs/vivo/01-dono/README.md`, `docs/vivo/CHANGELOG.md` e `docs/vivo/README.md`: registro em **Em revisão**.

## 5. Limites e não-objetivos

- Sem merge e sem deploy; a imagem web em produção (`candidate-5c04ec6cfff7`, `5c04ec6c`) mantém `neste build` = 2 e `provisionadas` = 1 no bundle servido até uma janela futura.
- Sem escrita em produção, banco, migração, Supabase, Paperclip, Stripe, VPS, Portainer, Cloudflare ou DNS.
- **Clique autenticado do Aranha continua PENDENTE**; a prova é de código, teste local e bundle público sem sessão.

## 6. Rollback

Reverter o commit/branch. Nenhum estado durável, banco, provider, imagem ou deploy foi tocado.
