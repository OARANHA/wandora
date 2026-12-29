# ADR 0456 — Aprovações do dono: texto leigo sem nome interno do motor (v1)

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main` `d7c8738c7ef37083ab5957fe9c6c1e7ad93c142c` (merge do #471)
- Estende: ADR 0443 (console do dono somente leitura), ADR 0448 (Minha funcionária em linguagem simples), ADR 0430 (ponte de aprovações), ADR 0455 (curadoria/catálogo — apenas contexto do vocabulário interno)

## 1. Contexto e defeito provado

A auditoria da tela do cliente na `main d7c8738c` comparou as telas do dono (Meu Escritório, Minha funcionária, Aprovações, Trabalho e os cartões de Conexões) com o critério do Aranha: dono leigo, tudo em linguagem de negócio, sem jargão de bastidor (`Paperclip`, `Mastra`, `plugin`, `token`, `modelo`, `LLM`) e com o que a funcionária pode ou não fazer, texto exato e destinatário mascarado na aprovação.

O defeito encontrado em código, na página **Aprovações** (`apps/web/src/pages/ApprovalsPage.tsx`), é que o nome interno do motor aparecia em mensagens visíveis ao dono:

- erro 502/503: `O Paperclip não respondeu de forma segura...`;
- erro genérico da decisão: `Não foi possível concluir a decisão no Paperclip.`;
- sucesso com falha de gravação: `Aprovação registrada, mas a gravação no CRM falhou no Paperclip. Verifique o Escritório.` (além do nome interno, mandava o dono para o Escritório do administrador, que não é a tela dele);
- sucesso pendente: `Aprovação registrada; a execução ainda está pendente no Paperclip.`;
- rodapé: `Aprovar executa a ação canônica uma única vez no mecanismo nativo do Paperclip... Somente owner ou admin da empresa acessa esta fila.`

Isso quebra a confiança e a legibilidade: o dono vê o nome de outro sistema e um caminho que não existe no app dele. Os identificadores técnicos do contrato (`source: 'paperclip'`, `paperclipUnavailable`) não mudam; só o texto visível.

## 2. Decisão

1. **Só copy visível da página Aprovações** passa a falar em linguagem do negócio: `CRM` para a gravação e `equipe da Wandora` para o caso em que a gravação falhou; o rodapé passa a dizer que aprovar grava a alteração uma única vez e que somente o dono ou administrador acessa a fila.
2. **Nenhuma mudança de comportamento**: mesma rota, mesmos payloads, mesma permissão, mesmo fail-closed (`409 send-unavailable` não vira envio), mesma ausência de escrita nova, mesmo `WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false` em produção.
3. **Teste de regressão** em `apps/web/scripts/verify-approvals-work-honesty-v1.mjs`: extrai os textos visíveis (literais com espaço/acento e texto JSX) de `ApprovalsPage.tsx` e falha se `Paperclip` reaparecer em copy visível; também exige os novos textos em linguagem simples.
4. **Sem redesenho de layout, sem feature nova e sem tocar no Escritório do super admin.**

## 3. Prova local RED → GREEN

- Execução na máquina do OpenBot (Node 22.23.2 em `work/node`, **nada executado na VPS Wandora**).
- **RED** antes da correção (`git` base `d7c8738c` com apenas o teste novo): `verify-approvals-work-honesty-v1.mjs` falhou com `approvals_page_internal_engine_name_leaked:O Paperclip não respondeu de forma segura...`.
- **GREEN** depois da correção: `verify-approvals-work-honesty-v1.mjs` → `WANDORA_WEB_APPROVALS_WORK_HONESTY_V1_OK`.
- `npm run typecheck` e `npm run build` em `apps/web` (inclui todos os verificadores web e `vite build`) → verdes.
- Evidência local: `docs/decisions/evidence/0456-approvals-copy-red-green.json` e cópias de saída no workspace do agente.

## 4. Arquivos desta fatia

- `apps/web/src/pages/ApprovalsPage.tsx`: cinco textos visíveis trocados por linguagem sem nome interno; nenhuma mudança de lógica.
- `apps/web/scripts/verify-approvals-work-honesty-v1.mjs`: guarda contra nome interno em copy visível + textos novos obrigatórios.
- `docs/decisions/0456-aprovacoes-texto-leigo-sem-paperclip-v1.md`: este ADR.
- `docs/decisions/evidence/0456-approvals-copy-red-green.json`: prova RED/GREEN e comandos.
- `docs/vivo/reavaliacao-tela-cliente-2026-12-29.md`: inventário tela a tela do critério do Aranha e achados restantes (não corrigidos aqui).
- `docs/vivo/01-dono/README.md`, `docs/vivo/CHANGELOG.md` e `docs/vivo/README.md`: registro honesto em **Em revisão**, sem anunciar como disponível.

## 5. Limites e não-objetivos

- Sem merge, sem deploy, sem escrita em produção, sem banco, migração, Supabase, Paperclip, Stripe, VPS, Portainer, Cloudflare ou DNS.
- **Clique autenticado do Aranha continua PENDENTE**; esta prova é de código e teste local, não de sessão humana no navegador.
- Outros termos de bastidor existentes na tela do dono foram apenas registrados no inventário (`modelo` em `CompanyPage.tsx`, `provedor real`/`no servidor` em `OfficePage.tsx`, `owner ou admin`/`confirmação canônica` em `WorkPage.tsx`, `StartPage.tsx` e no restante de `ApprovalsPage.tsx`) e ficam para um próximo corte pequeno; nada foi redesenhado.
- Nenhum preço, plano, governança de IA, envio real, caixa de e-mail, WhatsApp ou venda foi ligado.

## 6. Rollback

Reverter o commit/branch. Nenhum estado durável, banco, provider, imagem ou deploy foi tocado.
