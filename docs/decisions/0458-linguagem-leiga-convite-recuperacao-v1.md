# ADR 0458 — Convite e recuperação de acesso: copy leiga sem "provedor" (v1)

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main` `ce80f270ba941505880b6458cfc0b3c7a4864f2e` (merge do #473 sobre o #472)
- Estende: ADR 0457 (linguagem leiga nas telas do dono), ADR 0456 (Aprovações sem nome interno)

## 1. Contexto e defeito provado

O ADR 0457 registrou como observação que `InviteAcceptancePage.tsx` e `RecoveryAccessPage.tsx` ainda diziam `provedor` no fluxo de senha/convite. Conferido no código da `main ce80f270`:

| Arquivo | Texto visível anterior | Onde aparece |
|---|---|---|
| `apps/web/src/pages/InviteAcceptancePage.tsx` | `A Wandora não recebe sua senha. Ela é definida diretamente no provedor de autenticação.` | primeiro acesso por convite, rodapé do formulário de senha |
| `apps/web/src/pages/RecoveryAccessPage.tsx` | `A sessão só será promovida para a Wandora depois que o provedor confirmar a nova senha.` | recuperação de acesso, etapa de nova senha |

O termo `provedor` é jargão de bastidor para um dono leigo.

## 2. Decisão

1. Trocar **apenas a copy visível** dessas duas páginas por linguagem de conta/serviço de acesso:
   - `A Wandora não recebe sua senha. Ela é definida diretamente no serviço de acesso da conta.`
   - `Sua conta só será liberada na Wandora depois que o serviço de acesso confirmar a nova senha.`
2. **Nenhuma mudança de comportamento**: mesmas rotas, fluxos, chamadas, sessão, senha, erros, permissões e fail-closed. Códigos e mensagens internas de erro (`provider-error`) não foram alterados.
3. **Teste-guarda estendido** em `apps/web/scripts/verify-approvals-work-honesty-v1.mjs`: as duas páginas entram no conjunto de copy visível já guardado contra jargão (inclui `provedor`, `owner`, `admin`, `canônic*`, `reconcilia*`, `modelo`, `servidor`, `core`, `plugin`, `token`, `llm`) e passam a exigir os textos novos.
4. **Prefixo `ELUS360 · {toolLabel}` continua intocado** por decisão de produto do Aranha.
5. Sem redesenho de layout, sem feature nova e sem tocar no Escritório do super admin.

## 3. Prova local RED → GREEN

- Execução na máquina do OpenBot (Node 22.23.2 em `work/node`, **nada executado na VPS Wandora**).
- **RED** antes da correção (base `ce80f270` com apenas o teste estendido): `node scripts/verify-approvals-work-honesty-v1.mjs` falhou com `owner_screen_jargon_leaked:InviteAcceptancePage.tsx:provedor:A Wandora não recebe sua senha. Ela é definida diretamente no provedor de autent...`.
- **GREEN** depois da correção: `node scripts/verify-approvals-work-honesty-v1.mjs` → `WANDORA_WEB_APPROVALS_WORK_HONESTY_V1_OK`.
- `npm run typecheck` e `npm run build` em `apps/web` (inclui todos os verificadores web e `vite build`) → código 0.
- Evidência versionada: `docs/decisions/evidence/0458-convite-recuperacao-red-green.json`.

## 4. Arquivos desta fatia

- `apps/web/src/pages/InviteAcceptancePage.tsx` e `apps/web/src/pages/RecoveryAccessPage.tsx`: um texto visível em cada página.
- `apps/web/scripts/verify-approvals-work-honesty-v1.mjs`: guarda de jargão + textos novos nas duas páginas.
- `docs/decisions/0458-linguagem-leiga-convite-recuperacao-v1.md` e `docs/decisions/evidence/0458-convite-recuperacao-red-green.json`.
- `docs/vivo/01-dono/README.md`, `docs/vivo/CHANGELOG.md` e `docs/vivo/README.md`: registro em **Em revisão**, sem anunciar como disponível.

## 5. Limites e não-objetivos

- Sem merge e sem deploy; a imagem web desta rodada é a de `ce80f270` (#472+#473) e não contém este PR.
- Sem escrita em produção, banco, migração, Supabase, Paperclip, Stripe, VPS, Portainer, Cloudflare ou DNS.
- **Clique autenticado do Aranha continua PENDENTE**; a prova é de código e teste local.
- `auth.ts` mantém a mensagem `A sessão recebida do provedor de identidade é inválida.` (código `provider-error`); não foi tocada por estar fora do escopo das duas páginas pedidas nesta rodada.
- Correção posterior (ADR 0459): essa mensagem de `auth.ts` **não é apenas interna**; ela aparece nas telas de login, convite e recuperação (e na restauração de sessão) quando o serviço de acesso devolve uma sessão inválida. A copy foi corrigida no ADR 0459.

## 6. Rollback

Reverter o commit/branch. Nenhum estado durável, banco, provider, imagem ou deploy foi tocado.
