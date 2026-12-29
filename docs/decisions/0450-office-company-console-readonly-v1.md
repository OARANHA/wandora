# ADR 0450 — Console único da empresa no Escritório (primeiro corte somente leitura, fail-closed)

- Status: **ACEITO E EM PRODUÇÃO (PR #464 mergeado em `0c77008ae8e9`; deploy em `office-v7-0c77008ae8e9`, 29/12 02:08 UTC)**
- Data: 2026-12-29
- Base: `main` `4166875ff65f14d54b40ea54d67da21deef6e99b` (pós-#463)
- Estende: ADR 0415 (Platform Admin como plano de controle do operador), ADR 0433/0440 (ficha de identidade, auxiliares e canais), ADR 0441 (pacotes de nicho fail-closed), ADR 0449 (service token somente leitura)
- Pedido: Atlas-nuvem (rodada 22:30), a partir do RED da revisão de três áreas (admin da empresa não tem um console único para o dono).

## 1. Problema

A revisão de três áreas marcou como **RED** o admin da empresa: as funções do dono estão espalhadas entre o app, o Paperclip (em inglês e técnico) e o Escritório. No Escritório, a ficha da empresa tinha abas técnicas separadas (visão geral, pessoas, canais, conectores, aprovações/histórico), sem uma leitura única em linguagem leiga que responda: quem são as funcionárias, qual o estado dos canais, o que está pendente de aprovação, quais pacotes/plugins estão ativos e qual o uso.

## 2. Decisão

1. **Novo primeiro corte vertical: `Console da empresa`**, uma aba da ficha da empresa no Escritório, **somente leitura**, escolhida como aba inicial da ficha. As cinco abas existentes continuam iguais.
2. **Agregação pura e derivada:** `apps/platform-admin/src/company-console.mjs` recebe a empresa já normalizada do snapshot e devolve uma visão em linguagem leiga com:
   - **Funcionárias:** apenas funcionárias visíveis quando a hierarquia é confiável (auxiliares internos contados e marcados acima do teto, sem virar funcionária); quando a hierarquia não é legível, lista todos os agentes com aviso explícito e sem inferir vínculo.
   - **Canais:** estado de e-mail das funcionárias e WhatsApp do dono (simulado, não configurado ou leitura indisponível), sempre com `Envio real: desligado` e sem caixa, número, vínculo ou envio real.
   - **Aprovações pendentes:** somente itens `pending`, com marcação explícita de financeiro (`aprovação do Aranha`); as regras de aprovação (`Ask first`) permanecem intactas e, quando a leitura informa a contagem, ela é exibida sem alterar política.
   - **Pacotes e plugins ativos:** pacotes da empresa, plugins ligados (conexões ativas com origem `plugin-*`) e demais conexões ligadas, sem ativar/desativar nada.
   - **Uso:** tokens, custo, funcionárias ainda sem custo calculado e trabalhos abertos/concluídos; ausente ou inválido vira "não informado".
3. **Sem rota nova e sem escrita nova:** o servidor apenas anexa `companyConsole` na resposta existente de `GET /internal/v1/platform/office` (rota já coberta pelo operador e pelo service token somente leitura). Não há rota de escrita, botão de ação, chamada externa, mudança de snapshot ou alteração em `actions.mjs`, Paperclip, Core, Stripe, aprovações ou envio real.
4. **Página:** `renderCompanyConsole` renderiza a visão em blocos com `data-company-console`/`data-console-block`, usando apenas leitura do estado em memória já carregado. A aba `Console da empresa` é a primeira e padrão ao abrir a ficha; as demais abas seguem funcionando.
5. **Fail-closed:** campos ausentes, canais ilegíveis, hierarquia não observável, ausência de pacotes/plugins ou de resumo de uso não são presumidos: aparecem como "não informado"/"não configurado"/"indisponível", em linguagem simples. O módulo não copia instruções, tokens, endereços simulados, segredos nem campos fora da allow-list.

## 3. O que fica fora deste primeiro corte

- Edição de qualquer dado (perfil, funcionárias, canais, pacotes, aprovações ou uso).
- Ações de aprovar/recusar dentro do console; continuam nas abas/rotas existentes e auditadas.
- Unificação visual do app do cliente, gestão de usuários/papéis, billing no app, envio real, provedores de e-mail/WhatsApp e mudanças no Paperclip.
- Deploy, merge ou coleta nova de dados: a visão usa o snapshot existente do Escritório.

## 4. Testes e limites

- `apps/platform-admin/test/company-console.test.mjs`: agregação com hierarquia confiável, canais simulados/não configurados/ilegíveis, aprovações financeiras e `Ask first`, pacotes/plugins, uso, fallback fail-closed sem dados, ausência de segredos/endereços no resultado, página com a nova aba renderizável, `GET /office` retornando `companyConsole`, `POST /office` 405, rota inexistente 404, snapshot em arquivo inalterado.
- `npm run verify` em `apps/platform-admin`: 80/80 localmente (3 testes novos) e CI da PR no head exato.
- **Não feito:** nenhum merge, deploy, rebuild de imagem, escrita na VPS, alteração no Paperclip/Core/Supabase/Stripe, envio real ou mudança de governança de IA.
