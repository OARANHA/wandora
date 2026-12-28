# ADR 0445 — Ligar/desligar o ELUS360 no Escritório registra no journal v1 e desativação explícita no console

- Status: **IMPLEMENTADO E DEPLOYADO EM PRODUÇÃO EM 28/12 20:19 UTC (main 3dd297); PROJEÇÃO DO CONSOLE LIGADA SOMENTE LEITURA**
- Data: 2026-12-28
- Base: `main` `984e711dd8d1758671f3bd9758dd0891f01ee1ab` (merge do PR #449)
- Estende: ADR 0416, ADR 0419, ADR 0444

## 1. Causa raiz

O toggle do plugin ELUS360 no Escritório (`company.plugin`) alterava apenas a conexão viva no Paperclip (`PATCH /api/tool-connections/:id { enabled }`) e gravava a auditoria `audit.jsonl`. O journal `activation-state.json` v1 (escrito pelo webhook de ativação/checkout) não era atualizado por esse caminho. Resultado verificado em produção antes do #449: a empresa Paperclip `b98e1128…` tinha o plugin ligado no catálogo vivo e nenhum evento de ativação no journal. O journal não era fonte canônica do estado atual, então a projeção do console do dono (ADR 0444) permanece desligada por padrão.

## 2. Decisão

1. **Escrita no journal v1 existente**: todo toggle de `ELUS360` no Escritório (`setCompanyPlugin`, ativar e desativar) passa a registrar um evento `processed` no mesmo arquivo `activation-state.json` v1, sem migração nova e sem mudar o formato dos eventos existentes:
   - chave `office_toggle_<uuid>`;
   - `activation.status`: `activated` (ligou quando estava desligado), `already_active` (confirmação de estado já ligado) ou `deactivated` (desligou);
   - `activation.source`: `office-toggle`;
   - `activation.companyId`, `activation.connectionId` (UUIDs validados), `status: processed`, `updatedAt` ISO.
   - Campos existentes (`events`, `invites`, `provisioning` e outros de topo) são preservados.
2. **Escrita atômica e fail-closed**:
   - antes do `PATCH` no Paperclip, o documento seguinte completo é gravado em arquivo temporário no mesmo diretório (`0600`, `fsync`), após validar o journal atual e os UUIDs; qualquer erro de leitura/validação/escrita aborta o toggle com 503 **sem alterar o Paperclip**;
   - só depois do `PATCH` confirmado (`enabled` igual ao pedido) o temporário é aplicado por `rename` atômico;
   - se o `rename` falhar, o serviço tenta reverter a conexão no Paperclip ao estado anterior. Se a reversão der certo, responde 503 `elus360-journal-write-failed`; se também falhar, responde 502 `elus360-journal-write-failed-rollback-failed` e registra erro na auditoria. Em nenhum caso o toggle finge sucesso;
   - sem caminho configurado (`WANDORA_ELUS360_ACTIVATION_STATE_FILE`), o toggle de ELUS360 responde 503 `elus360-journal-not-configured` antes de qualquer chamada de escrita ao Paperclip. Outros plugins não passam por esse journal.
   - o `updatedAt` do novo evento é monotônico por empresa: se o relógio empatar ou voltar, o evento novo recebe +1 ms para continuar sendo o mais recente.
3. **Auditoria preservada**: `company.plugin` no `audit.jsonl` continua registrando ator (`subject`, `email`), horário (`at`), alvo, antes/depois e resultado; opcionalmente inclui `journalEventId` para rastrear o evento no journal. Nenhum e-mail, token ou segredo é escrito no journal.
4. **Parser do console do dono** (Core): eventos `processed` são ordenados por `updatedAt` (ISO válido obrigatório) por empresa.
   - `activated`/`already_active` provam `active`; `deactivated` prova `inactive` de forma explícita; o evento mais recente vence.
   - empate no timestamp mais recente, status processado desconhecido, vínculo/connectionId inválido ou data inválida resultam em `ambiguous`/`unavailable`/erro fail-closed, nunca `active`.
   - a projeção devolve `inactive` para empresa desativada; em produção desde 28/12 20:19 UTC a projeção está ligada **somente leitura** (`WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE=/run/elus360-activation/activation-state.json`, mount `ro`); ausente/relativo mantém `not-configured`.
5. **Console Web**: aceita o estado `inactive` e mostra texto simples em pt-BR ("ELUS360 DESATIVADO.") sem preço, cobrança, botão ou escrita.
6. **Infra/config**: `WANDORA_ELUS360_ACTIVATION_STATE_FILE` é opcional e só aceita caminho absoluto; o overlay `platform-admin/compose.auth.yaml` monta o diretório de dados do ativador em `/run/elus360-activation` (rw) e aponta para `/run/elus360-activation/activation-state.json`. O mount rw é necessário porque a troca atômica usa `rename` no mesmo diretório. A variável `WANDORA_ELUS360_ACTIVATION_DATA_HOST_DIR` deve ser definida no deploy; sem ela o compose falha fechado. Deploy desta fatia em 28/12 20:19 UTC montou o diretório no Platform Admin, recriou Platform Admin/Core/Web e ligou a projeção do Core somente leitura (`ro` + `WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE=/run/elus360-activation/activation-state.json`). Nenhum toggle real de empresa foi acionado na janela; a prova foi um probe do módulo de journal com abort e hash inalterado.

## 3. Prova e testes

- Platform Admin: `apps/platform-admin/test/elus360-journal.test.mjs` cobre preparo/abort/commit atômico, preservação de `events`/`invites`/`provisioning`, modo `0600`, journal inválido, diretório ausente, sem configuração, falha de PATCH sem efeito e falha de commit com reversão bem-sucedida e com reversão falhando.
- Testes existentes de `company.plugin` atualizados para conferir evento `deactivated`/`activated` e `journalEventId` na auditoria.
- Core: `human-owner-console-plan.test.ts` cobre ativação, desativação explícita, reativação posterior, empate fail-closed, UUID/data inválidos e projeção `inactive`.
- Web: `verify-owner-console-v1.mjs` aceita `inactive` e exige o texto simples correspondente, mantendo proibições de escrita/pagamento.

## 4. Limites e não-objetivos

- Sem migração nova; migração 021, policies ELUS360, Stripe teste e envio real permanecem intocados.
- A projeção do console do dono foi habilitada somente leitura em produção em 28/12 20:19 UTC, lendo o journal v1 montado `ro` no Core; o toggle real de uma empresa ELUS360 não foi acionado na janela. O histórico de divergências do journal será tratado pelo ADR 0446 sem aplicação automática em produção.
- Escrita entre processos distintos no mesmo arquivo (webhook do ativador e toggle do Escritório) usa `rename` atômico e mescla sobre o documento lido; não há lock distribuído. O ativador deve evitar rodar o webhook em paralelo ao toggle no mesmo instante; resíduo conhecido documentado, sem alterar o serviço do ativador.
- Sem preço, cobrança, Stripe, botão ou escrita financeira no app.
