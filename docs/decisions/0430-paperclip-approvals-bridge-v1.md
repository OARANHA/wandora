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
