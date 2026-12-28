# ADR 0446 — Reconciliação histórica do journal v1 do ELUS360 com o estado vivo do Paperclip

- Status: **IMPLEMENTADO EM CÓDIGO / PR ABERTO SEM MERGE E SEM APLICAÇÃO EM PRODUÇÃO**
- Data: 2026-12-28
- Base: `main` `3dd297e49965a7f52e0503173544110cc1834431` (merge do PR #450)
- Estende: ADR 0416, ADR 0444, ADR 0445

## 1. Problema

O toggle do Escritório passou a gravar no journal v1 `activation-state.json` (`source=office-toggle`), mas o histórico anterior pode ter conexões ELUS360 vivas no Paperclip sem o evento correspondente no journal (e vice-versa: evento ativo no journal com a conexão desligada no Paperclip). O console do dono não deve adivinhar estado: a projeção somente leitura precisa de um journal reconciliado e auditável, sem alterar conexões no Paperclip nem dados de clientes.

## 2. Decisão

1. **CLI versionada e dry-run por padrão**: `apps/platform-admin/scripts/reconcile-elus360-journal.mjs` (lógica em `src/elus360-reconcile.mjs`). Sem `--apply`, apenas lê o journal e faz `GET` no Paperclip (`/api/companies` e `/api/companies/:id/tools/connections`), lista divergências nos dois sentidos e não grava journal, auditoria ou qualquer recurso no Paperclip.
2. **Apply auditado e idempotente**: com `--apply` exige arquivo de auditoria (`--audit-file` ou `WANDORA_ELUS360_RECONCILE_AUDIT_FILE`/`WANDORA_OFFICE_DATA_DIR/audit.jsonl`) e ator válido (`--actor-subject`/`--actor-email` ou `WANDORA_RECONCILE_ACTOR_SUBJECT`/`WANDORA_RECONCILE_ACTOR_EMAIL`). Para cada divergência acionável grava um evento no journal v1 com a mesma escrita atômica do #450 (temporário no mesmo diretório, `0600`, `fsync`, `rename`), usando `source=reconcile`, chave `reconcile_<uuid>` e `activation.status=activated|deactivated`. Depois da escrita, registra uma entrada `company.plugin.reconcile` no `audit.jsonl` com ator, alvo, antes/depois, `journalEventId` e `source=reconcile`. Nunca envia `PATCH` nem altera conexões no Paperclip. Rodar novamente sobre o mesmo estado não cria eventos nem auditoria (idempotente).
3. **Fail-closed**: lê e valida o journal antes da rede. Journal inexistente/ilegível, JSON/formato inválido, evento processado inválido, status desconhecido, UUID/data inválidos ou empate no timestamp mais recente bloqueiam tudo antes de qualquer escrita. Também bloqueiam: mais de uma conexão ELUS360 não arquivada na mesma empresa, `enabled` não booleano, conexão viva com id inválido, empresa do journal ausente da lista viva, journal ativo sem conexão viva, e erro/resposta inválida do Paperclip. O apply valida o plano inteiro antes do primeiro evento: qualquer bloqueio gera `elus360-reconcile-ambiguous` e nenhuma escrita. O dry-run continua listando o plano com `action: blocked` e sai com código 2; o apply bloqueado sai com erro sem escrever.
4. **Escopo restrito**: sem migração nova, sem alteração no ativador, sem Stripe, sem policies, sem flags reais e sem escrita em produção nesta entrega. O PR não aplica a reconciliação em produção; a operação exige rodar primeiro o dry-run e depois o apply com ator e auditoria explícitos.

## 3. Prova e testes

- Novo `apps/platform-admin/test/elus360-reconcile.test.mjs` (6 testes): dry-run lista divergências nos dois sentidos e não grava journal/auditoria; CLI sem `--apply` é dry-run; apply grava eventos `reconcile_<uuid>` com `source=reconcile`, preserva `invites`/`provisioning`/eventos anteriores, grava auditoria e é idempotente na segunda execução; journal inválido/ambíguo/ausente falha antes de qualquer escrita; ambiguidade no estado vivo bloqueia sem escrita; apply exige auditoria e ator válidos.
- Testes existentes do journal e do toggle (#450) preservados; o prefixo de evento continua `office_toggle` por padrão.

## 4. Limites

- Sem lock distribuído entre processos (mesmo resíduo do ADR 0445): o webhook do ativador e a reconciliação/toggle usam `rename` atômico e não devem rodar simultaneamente sobre o mesmo arquivo.
- Se a escrita do evento no journal der certo e a auditoria falhar, o comando retorna erro honesto (`elus360-reconcile-audit-failed`); o journal não é revertido automaticamente e a próxima execução já vê o estado alinhado.
- Não aplicado em produção neste PR; não altera o serviço do ativador nem cria fonte de plano/preço/cobrança.
