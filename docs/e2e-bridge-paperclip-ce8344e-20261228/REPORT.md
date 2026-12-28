# E2E da ponte de aprovações nativas (#431) sobre `main ce8344e` — BLOQUEADO/RED na origem

Data: 2026-12-28. Resultado: **BLOQUEADO/RED na primeira etapa**. A ponte foi ligada só na janela de teste, o app carregou a fila, mas **as 4 escritas ELUS360 em Ask first não geram `request_board_approval` no Paperclip real**; geram apenas `tool_action_requests` + interações `request_confirmation`, que a ponte do #431 não lê. Nada foi aprovado, recusado, executado ou enviado; auditoria de decisão = 0. Fixture sintética limpa e produção restaurada.

## 1. Imagens e verificação de origem (sem build na VPS)

- `main` / merge do #431: `ce8344e195cf75d6a36c79a0d5f783ff58a4fc92`.
- Core: `wandora/core:organization-adapter-candidate-ce8344e195cf`
  - artefato CI `core-organization-adapter-candidate-ce8344e195cf75d6a36c79a0d5f783ff58a4fc92` (id `18024581895`), archive sha256 `b67f95a7f8e6f0a62dbfd5973431b2ae3c3e3a114a72fae94159d09a38055ab5`, verificado por `verify-organization-adapter-candidate-archive-v1.py` (`PORTABLE_CANDIDATE_ARCHIVE_V1_OK`); config digest `sha256:8b0d4caa...` / manifest digest `sha256:ac044300...`; revision label `ce8344e195cf...`, user `node`.
- Web: `wandora/web:candidate-ce8344e195cf`
  - artefato CI `web-candidate-ce8344e...` (id `18023573870`), `web-image.tar` sha256 `16f31319d37eca80d37030c6645d7287bd2a68b73800458f7793a8e016b404f9`, `SHA256SUMS` OK; image id `sha256:d048612e5deb69de831551adbfe80b8717f0dfaea5c89e707a832a9416af2b9d`.
- Escritório: `wandora/platform-admin:office-v3-ce8344e`
  - montada localmente pelo método offline (base Node fixada no Dockerfile + camada própria `COPY` de `apps/platform-admin`, sem dependências npm e sem build na VPS); config digest `sha256:54aca48ce779...`; tar local `a729...`, tar.gz `20bdd1e3...`; revision label `ce8344e195cf...`, user `node`.

## 2. Janela de teste

- Core recriado com o overlay `compose.paperclip-approvals.yaml` (arquivo temporário em `/opt/wandora/deploy-ce8344e`, nunca incorporado ao compose base):
  - `WANDORA_PAPERCLIP_APPROVALS_BRIDGE_ENABLED=true`
  - `WANDORA_PAPERCLIP_APPROVALS_API_BASE=http://wandora-paperclip:3100`
  - auth file do operador montado read-only em `/run/secrets/paperclip_operator_auth.json`
  - `WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false` (envio real desligado)
  - `WANDORA_MODEL_ID=deepseek-ai/DeepSeek-V4.1-Flash-1214`
  - `/healthz` 200 e `/readyz` 200.
- Web candidate ce8344e healthy.
- Escritório: **instância de teste separada** `wandora-platform-admin-e2e` com a mesma imagem candidata, diretório de dados copiado e allow-list temporária com um superadmin sintético; o container de produção `wandora-platform-admin` (`office-v3-1910c054`) não foi alterado.
- Fixture Core:
  - Org A `9e0d1f42-7b6b-4f6a-9c1e-2f4a8b7c6d5e` vinculada à empresa Paperclip `32784eba-1410-4c8e-b271-ab0f828797a1`.
  - Org B `8b7a6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d` sem vínculo.
  - 3 memberships (`owner` A, `member` A, `owner` B) e 4 usuários Auth sintéticos (`owner_a`, `member_a`, `owner_b`, operador do Escritório), todos `@example.test`.

## 3. Bloqueio real encontrado

Empresa `32784eba-...` já tinha o plugin ELUS360 `0.1.0`, conexão ativa `c17e0305-cae9-4106-878d-cae359b7aaf2` e 4 políticas `require_approval` (8 leituras liberadas, 4 escritas Ask first). Criei a issue sintética `12428b50-969d-4ccf-bb15-4242054001a1` (`WANAAA-1`) e uma run `heartbeat_runs` de teste `380a0a66-bad1-4e3e-998a-d2d53425b007`; por sessão de gateway chamei as 4 escritas reais:

- `elus360_create_task` → 409 `approval_required`, ação `b5cd8fb8-ffe4-4c0e-b3ea-c3b077213218`
- `elus360_update_lead` → 409 `approval_required`, ação `417d78d0-bc02-45da-9f07-cc0dbf5bf572`
- `elus360_move_lead_stage` → 409 `approval_required`, ação `d91056bb-00f9-40f6-b824-f8f823987516`
- `elus360_assign_conversation` → 409 `approval_required`, ação `431c2546-a538-4965-ac2e-87ed320aa708`

Estado Paperclip antes da limpeza (`evidence/paperclip-fixture-before-cleanup.json`):

- `tool_action_requests`: 4 pendentes, **`approval_id = null` nas 4**.
- `approvals`: **0 linhas** (`GET /api/companies/32784eba.../approvals?status=pending` → `[]`).
- `tool_invocations`: 4 `awaiting_approval` / `approval_state=pending`.
- `issue_thread_interactions`: 4 `request_confirmation` pendentes.
- `tool_call_events`: 4 eventos `approval_requested` com `details.approvalId = null`.

Causa confirmada no código do Paperclip em execução (`v2026.1221.0`, commit `f5ed6c43`): `/app/server/dist/services/tool-gateway.js:633`:

```js
function toolRequiresFormalApproval(tool) {
  return tool.risk === "destructive";
}
```

As 4 escritas ELUS360 têm risco `write` (não `destructive`), então o Paperclip **não cria** `request_board_approval`. A ponte do #431 lê apenas `/api/companies/:id/approvals` e exige `type='request_board_approval'`, `payload.source='tool_gateway'` e `payload.tool` exatamente no allowlist; portanto a fila fica vazia.

Segundo desalinhamento observado para a correção futura: no gateway, o nome da ferramenta é prefixado (`app.app-gallery-plugin-...:elus360-create-task`), tanto em `payload.tool` quanto em `details.tool`/`toolName` do audit; `details.upstreamToolName` é que traz `elus360_create_task`. Mesmo que houvesse aprovação formal, o parser atual do Core não a aceitaria sem normalizar pelo nome upstream.

## 4. Resultado no app e no Escritório

Evidências em `evidence/core-api-results.json`, `evidence/app-ui-empty-queue.json`, `evidence/office-test-results.json`:

- **API Core** como `owner_a` em `GET /api/v1/organizations/{orgA}/approvals` → **200 `{"items":[]}`** com a ponte ligada e 4 ações nativas pendentes.
- **UI `/approvals`** carregou sem 404, logada como owner A, e mostrou **`NENHUMA APROVAÇÃO PENDENTE.`** (`SEM APROVAÇÃO INVENTADA.`).
- Negativos antes de qualquer escrita:
  - `member_a` na fila → **403 `forbidden`**;
  - `owner_b` na fila da org A → **403**;
  - `owner_a` na fila da org B → **403** (não é membro);
  - `owner_b` na própria org B → **200 `items=[]`**;
  - `member_a` no approve → **403**;
  - `owner_b` no approve da org A → **403**;
  - sem token → **401 `unauthorized`**;
  - approve/reject usando o `actionRequestId` como se fosse `approvalId` → **404 `not-found`** (não existe aprovação formal).
- **App não conseguiu aprovar nem recusar**: não há cartão; as chamadas diretas retornam 404; nenhuma ação foi executada, nenhum audit `approval-decided` foi criado (audit sintético = 0).
- **Escritório teste**: login sintético 200; `/internal/v1/platform/office` retornou a empresa `32784eba-...` com `approvals: []`; `POST /internal/v1/platform/actions/approval-reject` com o `actionRequestId` → **404 `not-found`**; auditoria do Escritório vazia. Portanto **não foi possível provar a recusa pelo Escritório** enquanto não houver uma aprovação formal nativa ou a ponte não passar a ler `tool_action_requests`.
- Nenhum envio real de mensagem foi feito; `WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false`; Stripe de produção não foi tocado.

## 5. Limpeza e rollback

- **Paperclip** (`evidence/paperclip-cleanup.json`): removidos por transação os dados sintéticos exatos: 1 issue, 1 run, 3 sessões de gateway, 4 `tool_action_requests`, 4 `tool_invocations`, 4 interações, 4 deliveries, 8 eventos de chamada e 10 linhas de activity; `issue_counter` restaurado a 0. Depois: `approvals=0`, `issues=0`, `action-requests=0`, `agents=1` (original), política/conexão/plugin intactos, empresa 32784eba preservada.
- **Core/Auth**: orgs A/B, memberships, binding, 4 usuários Core/identidades e 4 usuários Supabase Auth removidos (DELETE Auth 200 nos 4). Contagens finais iguais à linha de base: `organizations 6 | memberships 6 | profiles 1 | employees 7 | control bindings 5 | employee bindings 5 | work_proposals 94 | audit 111 | auth.users 4`; `bridge-e2e-%` = 0.
- `activation-state.json` hash inalterado `820f80746c0d6b364afa487a693d9b1f71663afd499365abab70e494313df39d`.
- **Rollback**: Core `586373acbb51` healthy (`/readyz` 200, `WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false`, `WANDORA_MODEL_ID=...1017`, sem `WANDORA_PAPERCLIP_APPROVALS_*`); Web `candidate-4e67366fbf5a` healthy; Escritório de produção `office-v3-1910c054` healthy e intocado; `wandora-elus360-activation` `v1-d2fe2136`, Paperclip e Traefik healthy. Overlay temporário de modelo 1017 removido; container/dados do Escritório de teste e servidor temporário de senha removidos; sessão do navegador limpa e aba em `/login`.
- Backups em `/opt/wandora/backups/bridge-e2e-ce8344e-20261228T0610Z` (0600): dump PostgreSQL pré-janela (817.403 bytes), `activation-state.json`, `web.env`, `platform-admin.env`. Disco VPS ao final: **86% (29G livres)**.
- Evidências anexadas em `evidence/` nesta pasta e copiadas para o backup da VPS.

## 6. Ponto exato e próximo passo

**Parou antes de qualquer decisão**: o Paperclip não cria `request_board_approval` para ferramentas `risk=write`; cria `tool_action_requests` e interações. Para a ponte funcionar de verdade é necessário PR próprio (fora desta janela, não iniciado) para uma destas rotas:

1. Ler `GET /api/companies/:companyId/tools/action-requests` + `canonicalArgumentsSummary` / interações no Core e decidir por `action-requests/:id/approve|decline`, mantendo a mesma auditoria e isolamento; ou
2. Alinhar o contrato com o Paperclip para aprovações formais (`request_board_approval`) apenas se o risco `destructive` for o desejado, o que mudaria a policy ELUS360 e não é autorizado.

Nenhum passo seguinte (perfil no checkout, plugins/pacotes, auxiliares ocultos) foi iniciado.
