# ADR 0459 — Mensagem de sessão inválida em `auth.ts`: copy leiga sem "provedor" (v1)

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main` `d17869479b6d83d6d0077201910d95bc10919552` (merge do #474; app web `candidate-d17869479b6d` implantado em 29/12 07:04 UTC)
- Estende: ADR 0458 (copy leiga no convite e recuperação), ADR 0457 (linguagem leiga nas telas do dono)

## 1. Contexto e correção da classificação do ADR 0458

O ADR 0458 registrou a mensagem de `apps/web/src/auth.ts` (`A sessão recebida do provedor de identidade é inválida.`, código `provider-error`) como "interna". A inspeção do caminho real na `main d1786947` mostra que ela é **visível ao dono**:

| Origem | Caminho até a tela do dono |
|---|---|
| `apps/web/src/auth.ts:37` — `normalizeTokenResponse` lança `AuthClientError('provider-error', ...)` quando a resposta de token do serviço de acesso não traz `access_token` e `refresh_token` | `tokenRequest` é chamado por `signInWithPassword` e `refreshBrowserSession` |
| Login por senha | `LoginPage.tsx:31` captura `AuthClientError` e faz `setFormError(error.message)`; `LoginPage.tsx:84` renderiza `visibleError` na caixa de erro do formulário |
| Primeiro acesso por convite | `InviteAcceptancePage.tsx:63` captura `AuthClientError` e faz `setFormError(error.message)`; `InviteAcceptancePage.tsx:170-174` renderiza a caixa de erro do formulário |
| Recuperação de acesso | `RecoveryAccessPage.tsx:80` captura `AuthClientError` e faz `setFormError(error.message)`; `RecoveryAccessPage.tsx:107` renderiza `ErrorBox` |
| Sessão restaurada/renovada no carregamento | `AuthProvider.tsx:115` chama `refreshBrowserSession`; `AuthProvider.tsx:168` faz `setStatus('error')` e `setError(bootstrapError.message)`; `LoginPage.tsx:38` expõe `authError` como `visibleError` quando `status === 'error'` e `LoginPage.tsx:84` renderiza a mensagem |

Conclusão: não é apenas interno/log. A mensagem aparece em caixa de erro visível nas telas de login, convite, recuperação e falha de restauração de sessão. Por isso a copy foi corrigida nesta fatia.

## 2. Decisão

1. Trocar **apenas a copy visível** em `apps/web/src/auth.ts:37`:
   - Antes: `A sessão recebida do provedor de identidade é inválida.`
   - Depois: `A sessão recebida do serviço de acesso da conta é inválida.`
2. **Nenhuma mudança de comportamento**: mesmo código de erro `provider-error`, mesmo fluxo de login/convite/recuperação/renovação, mesmo fail-closed, mesmos identificadores internos (`access_token`, `refresh_token`, `provider-error`, `AuthClientError`) e mesma assinatura das funções.
3. **Teste-guarda estendido** em `apps/web/scripts/verify-approvals-work-honesty-v1.mjs`: `auth.ts` entra no conjunto de copy visível já guardado contra jargão (inclui `provedor`) e passa a exigir o texto novo.
4. **Prefixo `ELUS360 · {toolLabel}` continua intocado** por decisão de produto do Aranha.
5. Sem mudança de layout, rota, payload, permissão, sessão, envio ou escrita.

## 3. Prova local RED → GREEN

- Execução na máquina do OpenBot (Node 22.23.2 em `work/node`, **nada executado na VPS Wandora**).
- **RED** antes da correção (base `d1786947` com apenas o teste estendido): `node scripts/verify-approvals-work-honesty-v1.mjs` falhou com `owner_screen_jargon_leaked:auth.ts:provedor:A sessão recebida do provedor de identidade é inválida.`
- **GREEN** depois da correção: `node scripts/verify-approvals-work-honesty-v1.mjs` → `WANDORA_WEB_APPROVALS_WORK_HONESTY_V1_OK`.
- `npm run typecheck` e `npm run build` em `apps/web` (inclui todos os verificadores web e `vite build`) → código 0.
- Evidência versionada: `docs/decisions/evidence/0459-auth-provedor-red-green.json`.

## 4. Arquivos desta fatia

- `apps/web/src/auth.ts`: um texto visível em uma linha.
- `apps/web/scripts/verify-approvals-work-honesty-v1.mjs`: `auth.ts` na guarda de jargão e texto novo exigido.
- `docs/decisions/0459-copy-leiga-sessao-invalida-auth-v1.md` e `docs/decisions/evidence/0459-auth-provedor-red-green.json`.
- `docs/decisions/0458-linguagem-leiga-convite-recuperacao-v1.md`: nota de correção da classificação da mensagem de `auth.ts`.
- `docs/vivo/01-dono/README.md`, `docs/vivo/CHANGELOG.md` e `docs/vivo/README.md`: registro em **Em revisão**, sem anunciar como disponível.

## 5. Limites e não-objetivos

- Sem merge e sem deploy; a imagem web em produção (`candidate-d17869479b6d`, `d1786947`) ainda contém a mensagem antiga de `auth.ts` (`provedor` = 1 no bundle servido) até uma janela futura.
- Sem escrita em produção, banco, migração, Supabase, Paperclip, Stripe, VPS, Portainer, Cloudflare ou DNS.
- **Clique autenticado do Aranha continua PENDENTE**; a prova desta fatia é de código, teste local e bundle público sem sessão.

## 6. Rollback

Reverter o commit/branch. Nenhum estado durável, banco, provider, imagem ou deploy foi tocado.
