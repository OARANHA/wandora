# ADR 0446 — Reconciliação histórica auditada do journal ELUS360 v1 (dry-run por padrão)

- Status: **ACEITO / MERGEADO NO PR #451 / APLICADO EM PRODUÇÃO EM 28/12 21:06 UTC**
- Data: 2026-12-28
- Base: `main` `3dd297e49965a7f52e0503173544110cc1834431` (merge do PR #450); deploy do Platform Admin em `main dd997cf97710eeda27af2e2895479e1bd47c045c` em 28/12 21:05 UTC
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

- **Sem aplicação em produção neste PR**: na entrega do PR #451 a execução real ficou para a janela autorizada; ela ocorreu em 28/12 21:06 UTC (ver §6).
- Não cria rotina automática nem cron; é um comando operacional explícito.
- Não altera o Paperclip nem sua conexão viva; se o estado vivo estiver ambíguo, o operador precisa resolvê-lo antes.
- Não resolve empates ou eventos inválidos do journal; eles exigem intervenção humana.
- A projeção do console do dono continua somente leitura; a reconciliação apenas completa o histórico canônico. Sem preço, cobrança, venda ou gasto; Stripe permanece somente teste.

## 6. Execução real em produção (28/12/2026, 21:06 UTC)

- **Deploy**: `main dd997cf97710eeda27af2e2895479e1bd47c045c`; apenas o Escritório foi recriado (`wandora/platform-admin:office-v3-dd997cf97710`, healthy, restarts 0, started `2026-12-28T21:05:21.374045065Z`). Core, Web, Paperclip e o ativador não foram recriados; imagem do Escritório construída fora da VPS a partir do commit exato e da base Node 22-bookworm-slim fixada.
- **Dry-run** (somente leitura, sem `PATCH` no Paperclip): `companies=6`, `journalCompanies=1`, `divergences=1`, `ambiguities=0`, `inSync=5`. A única divergência foi `enabled_without_journal_event` para `b98e1128-54df-42ce-ac38-823162af3741`, conexão `db8fd179-c63d-4eb2-821b-b2c685b0e4b2`, `liveEnabled=true`, `desiredJournalState=active`, `plannedActivationStatus=already_active`. Journal (sha256 `820f80746c0d6b364afa487a693d9b1f71663afd499365abab70e494313df39d`) e auditoria (sha256 `6a46c61e473567e1309d2b7b44a8b30b4115e46dbb665fd89b1d9edbfdb17ba1`) permaneceram byte a byte inalterados.
- **Backup prévio do apply**: `/opt/wandora/backups/reconcile-1800-20261228T210627Z` (modo `700`, root), com `activation-state.json` e `audit.jsonl` em modo `600` (uid/gid 1000:1000); sha256 do journal de backup idêntico ao da produção antes do apply.
- **Apply**: executado pelo script versionado dentro do container do Escritório, com auditoria em `/data/audit.jsonl` e ator `elus-nexus` (`elus-nexus@wandora.test`). Resultado: 1 evento `processed` gravado pelo escritor atômico (`reconcile_995cf70f-b763-4be5-a0d6-c072208831e3`), empresa `b98e1128-54df-42ce-ac38-823162af3741`, conexão `db8fd179-c63d-4eb2-821b-b2c685b0e4b2`, `activation.status=already_active`, `activation.source=reconcile`, `updatedAt=2026-12-28T21:06:28.221Z`; auditoria `09da72c9-7854-442a-b255-bdd38cc906e0`, `at=2026-12-28T21:06:28.228Z`, `action=elus360.journal.reconcile`. O journal passou de 2 para 3 eventos; os 2 eventos anteriores e o convite existente foram preservados (comparação estrutural), sem apagar histórico.
- **Estado final do journal**: sha256 `f55ee292d8b9f83ecf814798fee0ce9fcf926b78450e4244fb597de68db8a529`, tamanho 3353 bytes, modo `0600`, uid/gid 1000:1000, diretório `2700`; auditoria final sha256 `57d467902220b83a7c984688dc66d7b4c54eba7001e0e5ef737064d10e01b362`, modo `0600`.
- **Idempotência**: segunda execução de `--apply` retornou `divergences=0`, `ambiguities=0`, `inSync=6`, `applied=[]`; hashes e mtime do journal e da auditoria permaneceram idênticos.
- **Projeção do console do dono**: a classe do Core `OwnerConsoleElus360FileProjection`, executada em transação `REPEATABLE READ READ ONLY` com escopo `wandora.organization_id`, resolve a organização `5c150649-d3bb-43d3-ba75-6f851c3fe743` (vínculo Paperclip `b98e1128…`) como `plan.state=active`. As organizações sem evento no journal seguem `not-configured` (fail-closed).
- **Intactos**: contagens do Core/Postgres, migração 021 (tabela, RLS e hashes de função), Projeção de identidade #447 (401/401/200), contagens do Paperclip, 8 policies com hash `79418bbd…` e Stripe somente teste; journal montado `rw` no Escritório e `ro` no Core.
- **Não verificado**: UI humana autenticada atrás do Cloudflare Access/Supabase; a rota HTTP do console do dono segue 401/401 sem sessão humana válida. A verificação da projeção usou o código compilado do Core e transação somente leitura, sem vazar token.
