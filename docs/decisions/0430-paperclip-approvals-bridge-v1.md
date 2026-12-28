# 0430 — Ponte das aprovações nativas do Paperclip para o app e recusa no Escritório

Data: 2026-12-28. Status: proposta no PR da ponte (produção sem ativar envio externo nem Stripe de produção).

## Contexto

A fila `/approvals` do app do dono já expõe respostas supervisionadas propostas pelo Core (`work_proposals`). As quatro escritas de CRM do plugin `wandora.elus360-v1` continuam em **Ask first** (`require_approval`) no Paperclip e geram aprovações nativas (`request_board_approval`, `payload.source = tool_gateway`). Sem a ponte, o dono precisaria decidir em dois lugares, e decidir pelo app exigiria confiar em uma fila paralela.

## Decisão

1. **Uma fila só no app.** `GET /api/v1/organizations/:org/approvals` continua retornando as propostas supervisionadas do Core e passa a incluir, para a empresa vinculada (`control_plane_provider_bindings.provider = 'paperclip'`), as aprovações nativas do Paperclip apenas do tipo `request_board_approval`, `source = tool_gateway` e ferramenta ∈ as 4 escritas ELUS360. Outras aprovações (contratação, financeiro, outras ferramentas) não aparecem no app do cliente.
2. **Leitura legível, sem segredo.** A descrição do que será gravado vem do resumo de argumentos já auditado pelo Tool Gateway (`tool_call_events` / endpoint de auditoria do Paperclip), não do payload cru da aprovação. O Core formata campos allowlist por ferramenta em pt-BR e nunca devolve token, segredo ou campos desconhecidos. Se os detalhes não carregarem, a fila continua visível mas **aprovar fica bloqueado**; recusar continua possível.
3. **Aprovar = mecanismo nativo do Paperclip, uma única vez.** A rota `POST /api/v1/organizations/:org/approvals/:approvalId/approve`:
   - autentica o usuário e exige owner/admin ativo da organização **antes** de chamar o Paperclip;
   - relê a aprovação pelo ID e confirma que ela pertence à empresa vinculada;
   - exige detalhes legíveis (fail-closed);
   - aprova a aprovação formal (`POST /api/approvals/:id/approve`) e executa a ação nativa (`POST /api/tool-gateway/action-requests/:actionRequestId/approve`), que valida a aprovação formal, a assinatura dos argumentos e a política, e só executa uma vez;
   - em replay, não repete a aprovação formal; chama o mecanismo nativo idempotente e devolve `alreadyDecided`.
   - registra auditoria no Core (`approval-decided`, ator humano, `subject_type=paperclip-approval:<tool>`, `subject_id=<approvalId>`, correlação `paperclip-approve:<approvalId>`, ocorrência única pelo índice de auditoria).
4. **Recusar não executa nada.** `POST .../approvals/:approvalId/reject` chama primeiro o decline nativo da ação (`POST /api/tool-gateway/action-requests/:actionRequestId/decline`) e só depois a recusa formal (`POST /api/approvals/:id/reject`). Replay é idempotente; aprovar depois de recusar devolve `409 already-decided`. A auditoria Core usa `paperclip-reject:<approvalId>`.
5. **Escritório (super admin).** Reutiliza o padrão já auditado e fail-closed por ator do Platform Admin. Adiciona a ação `approval-reject` (`POST /internal/v1/platform/actions/approval-reject`), que também recusa a ação nativa antes de fechar a aprovação formal, com auditoria `approval.reject` / `approval.reject.financial`. A aprovação existente (`approval-approve`) foi estendida para, em aprovações `tool_gateway`, executar a ação nativa depois da aprovação formal e registrar o resultado, em vez de deixar a ação pendente. O Escritório não fura o isolamento: continua chamando o Paperclip por ID como operador e o próprio Paperclip aplica o escopo da empresa.
6. **Configuração explícita e separada.** A ponte só existe com `WANDORA_PAPERCLIP_APPROVALS_BRIDGE_ENABLED=true`, `WANDORA_PAPERCLIP_APPROVALS_AUTH_FILE` montado read-only com o token de operador já existente e API base canônica privada `http://wandora-paperclip:3100` (`infra/stacks/core/compose.paperclip-approvals.yaml`). Sem isso, o app mantém o comportamento anterior. O flag de envio real (`WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false` em produção), Stripe de produção, migração 021 e a policy ELUS360 (8 leituras + 4 escritas Ask first, default deny/quarentena) permanecem intactos.

## Consequências

- A decisão do dono no app passa a ser a mesma decisão nativa do Paperclip, sem fila duplicada.
- Falhas de disponibilidade do Paperclip não escondem propostas do Core: a fila retorna `paperclipUnavailable: true` e a UI avisa.
- A janela E2E de prova continua obrigatória antes de qualquer ativação em produção; este PR não liga a ponte em produção.

## Revisão 2 — fila Ask first nativa (`tool_action_requests`)

Data: 2026-12-28. Evidência RED sanitizada em `docs/e2e-bridge-paperclip-ce8344e-20261228/REPORT.md` e `evidence/`.

### Fato verificado na fonte do Paperclip

O E2E sobre `main ce8344e` provou que as 4 escritas ELUS360 têm risco `write` e geram `tool_action_requests` + interação `request_confirmation`, sem `request_board_approval`. A fonte fixada em `integrations/paperclip/plugins/elus360-v1/compatibility.json` (`v2026.1221.0`, commit `f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7`) confirma:

- `toolRequiresFormalApproval` só cria aprovação formal para risco `destructive` (`server/src/services/tool-gateway.ts:1230-1232`, uso em `:3270-3285`).
- Listagem de Ask first por empresa: `GET /api/companies/:companyId/tools/action-requests?status=pending` retorna `{ actionRequests: ToolActionRequestListItem[] }`; cada item tem `request` com `id`, `companyId`, `status`, `approvalId` (nulo quando não exige aprovação formal), `canonicalArgumentsSummary`, `createdAt`, além de `toolName`, `riskLevel`, `requestedByAgentId` (`server/src/routes/tool-access.ts:2077-2085`, `server/src/services/tool-access/activity/review-queue.ts:16-185`, `packages/shared/src/types/tool-access.ts:1182-1193`, `server/src/services/tool-access/activity/projection.ts:36-64`).
- Decisão nativa: `POST /api/tool-gateway/action-requests/:actionRequestId/approve` e `/decline`, corpo `{ companyId }` (e `reason` opcional no decline), rota de board com `assertBoardMutationAccess` (`server/src/routes/tool-gateway.ts:704-757`); o serviço valida empresa, assinatura dos argumentos, política e aprovação formal quando `approvalId` existe (`server/src/services/tool-gateway.ts:13160-13456`), executa no máximo uma vez e é idempotente para `approved/executing/executed/failed` já decididos; conflito/estado inválido responde 409 (`server/src/services/tool-action-review.ts:24-190`).
- Auditoria: eventos `approval_requested` em `GET /api/tool-gateway/audit?...&outcome=asked_first` trazem `details.actionRequestId`, `details.approvalId` (nulo nas escritas `write`) e `details.upstreamToolName` (nome canônico `elus360_*`, sem prefixo do gateway), além de `details.argumentsSummary` e `agentDisplayName` (`server/src/services/tool-gateway.ts:1234-1245`, `:3436-3465`, `server/src/routes/tool-gateway.ts:1080-1185`).
- Estados: `pending, approved, executing, rejected, expired, cancelled, executed, failed` (`packages/shared/src/constants.ts:1405-1415`).

### Decisão revisada

1. **Fila única com duas fontes e deduplicação por `actionRequestId`.** `GET /api/v1/organizations/:org/approvals` continua incluindo aprovações formais `request_board_approval` (para `destructive`) e passa a incluir `tool_action_requests` pendentes de risco `write` das 4 escritas ELUS360 Ask first. Itens de action-request com `approvalId` não nulo, `riskLevel != write` ou ação já presente na fonte formal são descartados; a união deduplica por `actionRequestId` e ordena por `createdAt`.
2. **Nome canônico somente pelo upstream auditado.** O allowlist de 4 ferramentas é aplicado ao `details.upstreamToolName` do evento de auditoria da empresa, nunca ao `payload.tool`/`toolName` prefixado pelo gateway. Ferramenta desconhecida, fora do allowlist, sem evento de auditoria correspondente ou com eventos conflitantes é excluída (fail-closed).
3. **Detalhes em pt-BR a partir dos argumentos canônicos.** Para action-request a fila lê `canonicalArgumentsSummary` (resumo canônico já redigido pelo Tool Gateway) e formata os campos allowlist por ferramenta; campos desconhecidos/segredos nunca são devolvidos. Sem argumentos legíveis, `approve` retorna `409 details-unavailable` antes de chamar o Paperclip; `reject` continua permitido.
4. **Aprovar/recusar action-request sem aprovação formal.** Para item sem `approvalId` formal, o identificador de decisão na fila é o próprio `actionRequestId` no campo `approvalId`, preservando o contrato da rota. Aprovar chama apenas o mecanismo nativo `POST /api/tool-gateway/action-requests/:id/approve` (executa uma vez; replay idempotente; estado recusado/ inválido vira `409 already-decided`). Recusar chama apenas `POST .../decline` (não executa; replay idempotente; aprovar depois devolve 409). A auditoria Core continua `approval-decided` com `subject_type=paperclip-approval:<tool>`, `subject_id=<actionRequestId>` e correlação `paperclip-approve|reject:<actionRequestId>` (índice único torna replay idempotente). Aprovações formais preservam o fluxo existente (aprovar formal e depois executar a ação; recusar ação e depois formal).
5. **Isolamento antes de qualquer escrita.** Owner/admin ativo da organização é conferido no Core antes de chamar o Paperclip; action-request de outra empresa não aparece na auditoria da empresa vinculada e a rota nativa ainda valida `companyId` (404/409). Member, tenant estrangeiro e ausência de token falham em 403/401 sem mutação.
6. **Escritório.** O snapshot do Platform Admin passa a incluir action-requests Ask first allowlistados (nome pelo upstream, detalhes simples em pt-BR) como cartões do tipo `tool_gateway_action_request`; aprovar/recusar pelo Escritório envia `companyId` e usa o mesmo mecanismo nativo e a mesma auditoria `approval.approve`/`approval.reject` já usada para aprovações formais. Nada de produção, Stripe, envio real, migração 021 ou policy ELUS360 (8 leituras + 4 escritas Ask first, default deny) é alterado.
