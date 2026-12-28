# ADR 0444 — Plano e ELUS360 no console do dono: projeção canônica desligada por padrão

- Status: **IMPLEMENTADO EM CÓDIGO / PROJEÇÃO DESLIGADA POR PADRÃO / SEM FONTE CANÔNICA SEGURA LIGADA**
- Data: 2026-12-28
- Estende: ADR 0416, ADR 0419, ADR 0443

## Estado real verificado em 28/12 (antes de afirmar qualquer coisa)

- **Ativação ELUS360**: `activation-state.json` v1 em `/opt/wandora/stacks/elus360-activation/data` (fora do Core) guarda eventos processados por empresa Paperclip; a empresa de teste `32784eba-1410-4c8e-b271-ab0f828797a1` tem `activated`/`already_active` e convite enviado. É histórico de ativação por checkout, não uma autoridade de liga/desliga atual.
- **Catálogo Paperclip ao vivo**: `tool_connections` mostra `ELUS360` habilitada (`enabled=true`, `status=active`) nas empresas Paperclip `32784eba…` e `b98e1128…`, e ausente nas demais. A empresa Wandora no Core (`5c150649…`) mapeia para a empresa Paperclip `b98e1128…` por `control_plane_provider_bindings`; ela tem o plugin ativo no Paperclip mas **não** tem evento de ativação no `activation-state.json`.
- **Conclusão**: o arquivo de ativação e a conexão viva do Paperclip podem divergir (o Escritório liga/desliga o plugin por empresa sem reescrever o arquivo de ativação). Nenhum dos dois é uma fonte canônica segura e já acessível pelo Core para "plano + ELUS360 ativo/inativo"; o Core não tem credencial nem acesso ao banco/API do Paperclip, e o arquivo fica no host. Cobrança/Stripe produção e preço continuam fora de escopo.

## Decisão

1. **Não inventar plano nem preço**: o contrato `plan` aceita somente `not-configured`, `active` e `unavailable`; não há campo de valor, preço, cobrança, botão pagar/cancelar ou link financeiro.
2. **Projeção mínima opcional e desligada por padrão**: `WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE` só é lida quando for caminho absoluto. Ausente/relativo mantém o comportamento atual (`not-configured`). Em produção a variável não é definida nesta fatia.
3. **Quando habilitada**, a projeção lê o journal de ativação v1 com validação estrita, dentro da mesma transação `REPEATABLE READ READ ONLY` e escopo `wandora.organization_id` da rota do dono, e resolve a empresa pelo vínculo único `paperclip` de `control_plane_provider_bindings`.
4. **Fail-closed**: arquivo ausente/ilegível/inválido, vínculo ausente/duplicado, empresa sem evento, evento não processado/ambíguo ou status desconhecido nunca viram "ativo". Sem evento devolve `not-configured`; ambiguidade/erro devolve `unavailable`. Só evento processado com `activated`/`already_active`, mesma empresa e `connectionId` UUID válido vira `active`.
5. **Web somente leitura**: `active` mostra "ELUS360 ativo" em linguagem simples; `not-configured` e `unavailable` mantêm os textos fail-closed. Nenhum botão novo.
6. **Próxima fatia (não esta)**: para "ativo/inativo" corrente, o Core precisa de uma projeção somente leitura canônica do Paperclip (conexão habilitada + política Ask first por empresa) combinada ao journal de ativação e ao vínculo único; só então o Aranha decide ligar a flag no compose. Isso exige credencial de leitura dedicada e revisão de segurança próprias.

## Não-objetivos

- criar preço, cobrança, Stripe produção, plano comercial ou entitlement novo;
- ler Stripe, credencial Paperclip ou o arquivo de ativação em produção nesta fatia;
- alterar `activation-state.json`, Paperclip, policies, migração 021 ou o deploy do #448.
