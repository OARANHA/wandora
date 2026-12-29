# ADR 0457 — Telas do dono: linguagem leiga sem jargão de bastidor (v1)

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main` `914b059affbd016ed7b0d00ad2a1c367074c9dfe` (merge do #472)
- Estende: ADR 0456 (Aprovações sem nome interno), ADR 0443 (console do dono), ADR 0447 (Meu Escritório), ADR 0448 (Minha funcionária em linguagem simples)

## 1. Contexto e achados provados no código

A auditoria da tela do cliente leigo registrou, além do defeito corrigido no ADR 0456, termos de bastidor visíveis ao dono em outras telas. Nesta rodada eles foram conferidos um a um no código da `main 914b059a`, antes de qualquer alteração:

| Arquivo | Termo visível encontrado na `main 914b059a` | Onde aparece para o dono |
|---|---|---|
| `apps/web/src/pages/CompanyPage.tsx` | `nada criado pelo modelo vira regra oficial sozinho` e `reconciliar com segurança` | página Empresa (regras da casa e informações da empresa) |
| `apps/web/src/customerGroundingOperation.ts` | `precisa de reconciliação segura` (2 ocorrências) | erro de retomada do registro em Empresa |
| `apps/web/src/pages/OfficePage.tsx` | `já existem no servidor` e `provedor real` | cartão WhatsApp do dono em Meu Escritório |
| `apps/web/src/pages/WorkPage.tsx` | `owner ou admin`, `confirmação canônica`, `texto canônicos`, `emitida pelo Core`, `reconciliação segura` | página Trabalho (erro, estados e diálogo de confirmação) |
| `apps/web/src/pages/StartPage.tsx` | `Somente owner ou admin` (2 ocorrências) | página Início / contratação da Ana |
| `apps/web/src/pages/ApprovalsPage.tsx` | `owner ou admin`, `confirmação canônica`, `reconciliação segura` | página Aprovações (rodapé e erros) — o prefixo `ELUS360 · {item.toolLabel}` não foi tocado (decisão de produto do Aranha) |
| `apps/web/src/pages/TeamPage.tsx` | `reconciliada antes`, `contrato canônico` | página Equipe (erro de ativação e bloco de autonomia) |
| `apps/web/src/components/TeachEmployeeFromWork.tsx` | `owner ou admin`, `reconciliada antes` | card de aprendizado na página Trabalho |
| `apps/web/src/components/DigitalEmployeeDevelopmentPanel.tsx` | `owner ou admin`, `reconciliada antes` | ficha de desenvolvimento na página Equipe |
| `apps/web/src/components/DigitalEmployeeWorkPanel.tsx` | `reconciliação`, `reconciliar com segurança` | pedido de trabalho na página Equipe |
| `apps/web/src/customerWorkOperation.ts` | `precisa de reconciliação` (2 ocorrências) | erro de retomada de pedido nas páginas de trabalho |
| `apps/web/src/pages/ConversationsPage.tsx` | `conversas canônicas`, `mensagens canônicas`, `conversa canônica`, `provedor de mensagens`, `takeover` | página Conversas do dono |

## 2. Decisão

1. **Só copy visível ao dono**, trocada por linguagem de negócio: `dono ou administrador`, `conferido/conferida com segurança`, `confirmação anterior`, `destinatário e texto exatos`, `assistente`, `conexão real com o WhatsApp`, `conversas registradas`.
2. **Nenhuma mudança de comportamento**: mesmas rotas, payloads, permissões, envio, escrita, fail-closed, flags e ausência de ação nova. Identificadores internos intactos (`source: 'paperclip'`, `paperclipUnavailable`, `owner`/`admin` em checagens de papel, `reconciliation-required`, chaves de idempotência e `ELUS360 · {item.toolLabel}`).
3. **Teste-guarda estendido** no mesmo padrão do #472, em `apps/web/scripts/verify-approvals-work-honesty-v1.mjs`: extrai copy visível (literais, templates e texto JSX) dos 12 arquivos acima e falha se reaparecer `paperclip`, `mastra`, `owner`, `admin` (palavra isolada, não `administrador`), `canônic*`, `reconcilia*`, `modelo`, `provedor`, `servidor`, `core`, `plugin`, `token` ou `llm`; exige os textos novos e confere que os identificadores internos citados seguem iguais.
4. **Sem redesenho de layout, sem feature nova e sem tocar no Escritório do super admin.**

## 3. Prova local RED → GREEN

- Execução na máquina do OpenBot (Node 22.23.2 em `work/node`, **nada executado na VPS Wandora**).
- **RED** antes da correção (base `914b059a` com apenas o teste estendido): `node scripts/verify-approvals-work-honesty-v1.mjs` falhou com `owner_screen_jargon_leaked:ApprovalsPage.tsx:reconcilia:Entrega incerta. A Wandora bloqueou o reenvio automático até existir reconciliação segura.`
- **GREEN** depois da correção: `node scripts/verify-approvals-work-honesty-v1.mjs` → `WANDORA_WEB_APPROVALS_WORK_HONESTY_V1_OK`.
- `npm run typecheck` e `npm run build` em `apps/web` (inclui todos os verificadores web e `vite build`) → código 0.
- Evidência versionada: `docs/decisions/evidence/0457-plain-copy-red-green.json`.

## 4. Arquivos desta fatia

- 12 arquivos de copy visível listados na tabela (6 páginas, 3 componentes, 2 helpers de operação e `ConversationsPage.tsx`).
- `apps/web/scripts/verify-approvals-work-honesty-v1.mjs`: guarda estendida de jargão + textos novos + identificadores internos.
- `docs/decisions/0457-linguagem-leiga-telas-do-dono-v1.md` e `docs/decisions/evidence/0457-plain-copy-red-green.json`.
- `docs/vivo/reavaliacao-tela-cliente-2026-12-29.md`, `docs/vivo/01-dono/README.md`, `docs/vivo/CHANGELOG.md` e `docs/vivo/README.md`: atualização em **Em revisão**, sem anunciar como disponível.

## 5. Limites e não-objetivos

- Sem merge, deploy, escrita em produção, banco, migração, Supabase, Paperclip, Stripe, VPS, Portainer, Cloudflare ou DNS.
- **Clique autenticado do Aranha continua PENDENTE**; a prova é de código e teste local.
- Nenhum teste de Core/Postgres foi executado nesta rodada; os contratos vêm da leitura dos testes existentes na `main 914b059a`.
- `InviteAcceptancePage.tsx` e `RecoveryAccessPage.tsx` ainda dizem `provedor` no fluxo de senha/convite; não estavam no conjunto auditado nem nos achados registrados e ficam fora deste corte, registrados aqui como observação.

## 6. Rollback

Reverter o commit/branch. Nenhum estado durável, banco, provider, imagem ou deploy foi tocado.
