# ADR 0440 — E-mail e canal do dono no WhatsApp na ficha do Escritório (v1)

- Status: **IMPLEMENTADO EM CÓDIGO (v1 somente leitura no Escritório) / PR ABERTO SEM MERGE**
- Data: 2026-12-28
- Base: `main` `e5bfbf0d8960f8433bac5509b9b204797d7f17ee` (merge do #443; inclui #436, #440 e #441)
- Estende: ADR 0435 (ficha de identidade única), ADR 0437 (e-mail da funcionária, fase 1), ADR 0438 (canal do dono no WhatsApp, fase 1)

## 1. Estado real conferido na base

- **Ficha do Escritório (#436)**: `apps/platform-admin/src/office.mjs` monta `agent.identity` com quem é, alma/instruções, permissões, estado, custo e atividade; `server.mjs` renderiza a ficha legível em `renderIdentitySheet`. Não havia campo de e-mail nem de canal do dono.
- **E-mail da funcionária (#440, ADR 0437)**: `apps/core/src/employee-mailbox/contracts.ts` e `adapter.ts` existem como esqueleto de fase 1. O adapter é opt-in, só aceita provedor `simulated` em memória, endereços ficam em `@simulado.wandora.invalid` e envio confirmado é `simulated-not-sent` (`realSend: false`). Não há persistência, rota HTTP de leitura/escrita, tela, migração nem ligação com o runtime (`apps/core/src/runtime` não referencia o módulo).
- **Canal do dono no WhatsApp (#441, ADR 0438)**: `apps/core/src/owner-whatsapp-channel/contracts.ts` e `adapter.ts` também são esqueleto de fase 1 em memória, com vínculo simulado, decisão simulada e `realSend: false`. Também sem persistência, rota HTTP, webhook, provedor Meta, tela ou ligação com o runtime.
- **Coletor do Escritório**: `apps/platform-admin/scripts/collect-paperclip-snapshot.mjs` lê somente GET da API do Paperclip (empresas, agentes, runtime-state, detalhe, bundle, conexões, issues, dashboard, aprovações). O Paperclip não conhece o esqueleto do Core nem guarda endereço de e-mail da funcionária ou vínculo do WhatsApp do dono. Logo, hoje não existe fonte confiável que diga "existe endereço X" ou "existe vínculo Y".

Consequência de desenho: a ficha não pode inventar endereço nem vínculo para parecer completa. O estado real de produção é **não configurado**, e a ficha precisa dizer isso em linguagem simples, mostrando o que está desligado e o que depende de decisão do Aranha.

## 2. Fatia entregue (somente leitura)

1. **Contrato opcional no snapshot** (`identityServices` por empresa), já sanitizado:
   - `employeeMailbox`: `{ state: 'not-configured' | 'simulated', mailboxes?: [{ agentId, address }] }`. Só é aceito endereço no domínio reservado `@simulado.wandora.invalid`, para agente existente da própria empresa; domínio real, agente desconhecido, duplicata, campo extra ou estado inválido fazem o bloco inteiro falhar fechado para "não configurado".
   - `ownerWhatsappChannel`: `{ state: 'not-configured' | 'simulated' }`. Nenhum telefone, usuário, binding ou credencial é aceito ou exibido; campo extra ou estado inválido falha fechado para "não configurado".
   - Ausência do campo = `not-configured` legível. O coletor atual não preenche `identityServices` porque não há fonte confiável; quando o Core expuser uma projeção somente leitura, o coletor poderá preencher sem mudar a ficha.
2. **Normalizador fail-closed** (`apps/platform-admin/src/identity-services.mjs`): valida a projeção, deriva a visão por funcionária/agente e devolve mensagens em português simples. Nunca devolve telefone; nunca expõe endereço fora de `@simulado.wandora.invalid`; nunca afirma caixa real, vínculo real ou envio real (`realMailbox`, `realBinding`, `realSend` e `enabled` sempre `false`).
3. **Ficha no Escritório** (`office.mjs` + `server.mjs`): novo bloco **E-mail e WhatsApp do dono** em `renderIdentitySheet`, com dois cartões:
   - **E-mail da funcionária**: estado ("Não configurado" ou "Simulado · sem caixa real"), endereço previsto/definido, fatos ligado/desligado, aviso honesto quando o dado é ilegível e lista do que falta decisão do Aranha.
   - **Canal do dono no WhatsApp**: estado ("Não configurado" ou "Simulado · sem vínculo real"), fatos ligado/desligado, aviso de dado ilegível e lista do que falta decisão do Aranha.
   - O canal do dono é da empresa e aparece na ficha de qualquer agente daquela empresa; o e-mail é vinculado ao `agentId` dentro da empresa. Nenhum dado cruza empresas.
4. **Decisões pendentes do Aranha (texto exibido)**:
   - E-mail: escolher provedor e domínio próprio; autorizar a guarda da chave no cofre do sistema; autorizar ativação em modo de teste e depois o envio real.
   - WhatsApp do dono: escolher número dedicado; autorizar conta do provedor e guarda da credencial no cofre; autorizar a ligação de retorno do provedor e a ativação em modo de teste antes de qualquer envio real.
   - Nota fixa: "Nada é ligado de verdade sem decisão explícita do Aranha."

## 3. Permissões, Access e isolamento

- A ficha continua servida somente pela rota interna `/internal/v1/platform/office`, que exige token de superadmin da allow-list atrás do Cloudflare Access. O HTML da página (`/`) é casca estática e não contém dados do snapshot.
- Sem token válido → 401; token de outro papel/tenant → 403; nenhum dos dois recebe endereço simulado ou estado do canal.
- O loader monta os serviços por empresa e por `agentId` daquela empresa. Empresa sem projeção permanece `not-configured` mesmo que outra empresa tenha projeção simulada, inclusive com o mesmo `agentId` em fixtures de isolamento.
- Segredos continuam proibidos no snapshot (`assertSecretless`); a projeção rejeita qualquer campo fora da allowlist e descarta telefones/domínios reais.

## 4. O que fica fora desta fatia

- Qualquer caixa de e-mail real, provedor AgentMail/Resend/Gmail/SMTP, domínio, DNS, compra, chave ou envio real.
- Qualquer número real, provedor Meta/Cloud API, credencial, webhook, template, vínculo real ou envio real de WhatsApp.
- Persistência/migração, rota HTTP de escrita, tela no app do cliente, alteração no Paperclip ou no Core, mudança de preço/governança de IA, migração 021 e policy ELUS360.
- Projeção automática do Core para o snapshot: próxima fatia (rota interna somente leitura com autenticação de serviço ou projeção persistida mínima, depois de decisão de arquitetura).

## 5. Prova e limites

- Testes em `apps/platform-admin/test/office.test.mjs`: padrão sem projeção (não configurado, nenhum endereço inventado), projeção simulada válida com isolamento entre empresas e funcionárias, falha fechada para domínio real/telefone/agente desconhecido/duplicata/estado inválido, negativos de auth (401/403 sem vazamento) e cadeia coletor → loader mostrando não configurado quando o coletor não tem fonte.
- Sem merge e sem deploy nesta rodada; CI no SHA exato e revisão ficam para a rodada seguinte do Atlas.
- Nenhum estado de produção, Paperclip, Core, banco, Stripe ou infraestrutura foi alterado; nenhum gasto.
