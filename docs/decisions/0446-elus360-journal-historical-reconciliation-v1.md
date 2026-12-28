# ADR 0446 — Reconciliação histórica auditada do journal ELUS360 v1 (dry-run por padrão)

- Status: **EM REVISÃO — PR ABERTO, SEM MERGE E SEM APLICAÇÃO EM PRODUÇÃO**
- Data: 2026-12-28
- Base: `main` `3dd297e49965a7f52e0503173544110cc1834431` (merge do PR #450)
- Estende: ADR 0416, ADR 0419, ADR 0444, ADR 0445

## 1. Contexto e problema

Antes do #450, o toggle de ELUS360 no Escritório alterava apenas a conexão viva no Paperclip e não gravava evento no journal `activation-state.json` v1. Depois do deploy do #450 (28/12 20:19 UTC), novos toggles passam a gravar o journal, e a projeção somente leitura do console do dono foi ligada no Core. Restam estados históricos divergentes: por exemplo, a empresa Paperclip `b98e1128…` tem o plugin ELUS360 habilitado ao vivo e nenhum evento no journal. A projeção responde `unavailable` (fail-closed correto, mas incompleto) para esse caso.

Corrigir isso manualmente no arquivo do journal não é aceitável: perderia trilha de auditoria, poderia apagar histórico e não teria garantia de escrita atômica nem de idempotência.

## 2. Decisão

Criar um mecanismo de reconciliação no Platform Admin, executado por script versionado (`apps/platform-admin/scripts/reconcile-elus360-journal.mjs`) com lógica pura testável em `apps/platform-admin/src/elus360-reconcile.mjs`:

1. **Somente leitura por padrão (dry-run)**: sem `--apply`, o script lê o journal e o estado vivo do Paperclip (`GET /api/companies` e `GET /api/companies/:id/tools/connections`), valida tudo com o mesmo parser estrito do Core (ADR 0444/0445), lista as divergências e ambiguidades e **não escreve** o journal nem a auditoria.
2. **Classificação das divergências** (por empresa, usando a conexão ELUS360 não arquivada):
   - `enabled_without_journal_event`: plugin habilitado ao vivo e nenhum estado no journal;
   - `journal_active_live_disabled`: journal prova `active`, mas a conexão viva está desabilitada;
   - `journal_inactive_live_enabled`: journal prova `inactive` (`deactivated`), mas a conexão viva está habilitada.
   - Estado já coerente (`active`+habilitado, `inactive`+desabilitado, ou desabilitado sem evento) não gera escrita.
3. **Aplicação explícita e auditada (`--apply`)**: exige ator (`--actor-subject` e `--actor-email`) e arquivo de auditoria (`--audit-file` ou `$WANDORA_OFFICE_DATA_DIR/audit.jsonl`). Para cada divergência grava um evento `processed` no journal v1 com `source=reconcile`, empresa, conexão, status (`already_active` para habilitar/confirmar ativo, `deactivated` para desativar) e `updatedAt` via o mesmo escritor atômico do #450 (temp no mesmo diretório, `0600`, `fsync`, `rename`); nunca apaga eventos, convites ou provisionamento existentes. Depois do commit, acrescenta entrada no `audit.jsonl` com ator (`subject`, `email`), horário (`at`), alvo, antes/depois, `journalEventId` e `source=reconcile`.
4. **Idempotência**: a segunda execução relê o journal atualizado, não encontra mais divergências e não grava evento nem auditoria.
5. **Fail-closed em ambiguidade**: journal inválido/ilegível, JSON ou formato inválido, evento com data/UUID/status inválido, empate no último `updatedAt`, status processado desconhecido, empresa do journal ausente do Paperclip, conexão ausente com estado no journal, múltiplas conexões ELUS360 ativas, `enabled` não booleano ou empresa arquivada com estado ativo **abortam o apply inteiro antes de qualquer escrita** (código de saída 2), reportando o plano no stderr. O dry-run apenas lista as ambiguidades.
6. **Sem alteração do estado vivo**: a reconciliação não faz `PATCH` no Paperclip, não muda permissões, políticas, Stripe, migração 021 ou qualquer outro recurso; apenas registra no journal canônico o estado que já está vivo no Paperclip.

## 3. Operação

```sh
# Dry-run (padrão; não escreve)
node apps/platform-admin/scripts/reconcile-elus360-journal.mjs \
  --journal /run/elus360-activation/activation-state.json \
  --api-base http://wandora-paperclip:3100 \
  --auth-file /run/secrets/paperclip_operator_auth.json

# Apply (somente após revisão do dry-run; o journal precisa ser gravável pelo processo)
node apps/platform-admin/scripts/reconcile-elus360-journal.mjs --apply \
  --journal /run/elus360-activation/activation-state.json \
  --api-base http://wandora-paperclip:3100 \
  --auth-file /run/secrets/paperclip_operator_auth.json \
  --audit-file /data/audit.jsonl \
  --actor-subject <subject> --actor-email <email>
```

No container do Platform Admin, as variáveis `WANDORA_ELUS360_ACTIVATION_STATE_FILE`, `WANDORA_PAPERCLIP_API_BASE`, `WANDORA_PAPERCLIP_AUTH_FILE` e `WANDORA_OFFICE_DATA_DIR` já cobrem journal, API, autenticação e auditoria; o script não precisa de segredo em argumento de linha de comando.

## 4. Testes e evidências

`apps/platform-admin/test/elus360-reconcile.test.mjs` cobre: dry-run sem escrita no journal/auditoria, apply gravando eventos `processed` com `source=reconcile` e auditoria de ator/horário, idempotência (segunda execução sem evento nem auditoria novos), divergência nas três direções, journal inválido (JSON, formato e empate), ambiguidade de estado vivo (múltiplas conexões), preservação de `invites`/`provisioning`/eventos antigos, modo `0600` e leitura estrita do Paperclip. O CI `platform-admin-verifier` roda `npm run verify` no SHA exato do PR.

## 5. Limites e não-objetivos

- **Sem aplicação em produção neste PR**: a execução real (dry-run e apply) fica para decisão/janela do Aranha após revisão e merge.
- Não cria rotina automática nem cron; é um comando operacional explícito.
- Não altera o Paperclip nem sua conexão viva; se o estado vivo estiver ambíguo, o operador precisa resolvê-lo antes.
- Não resolve empates ou eventos inválidos do journal; eles exigem intervenção humana.
- A projeção do console do dono continua somente leitura; a reconciliação apenas completa o histórico canônico. Sem preço, cobrança, venda ou gasto; Stripe permanece somente teste.
