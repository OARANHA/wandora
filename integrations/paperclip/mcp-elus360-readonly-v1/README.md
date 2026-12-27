# mcp-elus360-readonly-v1 — ponte Ana (Wandora) ↔ ELUS360, etapa 1

Adapter MCP `local_stdio` somente-leitura, no mesmo trilho qualificado do
`mcp-vendaerp-readonly-v1`. A Ana lê o estado do atendimento no ELUS360
(contagens, conversas, histórico de uma conversa, leads, casos humanos);
não envia mensagem, não move lead, não publica agente, não vê
provider/modelo/prompt da IA incluída.

- **Catálogo exato (8):** `elus360_count_conversations`,
  `elus360_list_conversations`, `elus360_get_conversation`,
  `elus360_get_conversation_history`, `elus360_count_leads`,
  `elus360_list_leads`, `elus360_list_human_cases`,
  `elus360_get_human_case` — tradução 1:1 fixa para as `crm_*` de leitura
  (`category: read`, `requiresRole: agent`, `requiresScope: mcp:read`).
- **Secret único:** `ELUS360_BRIDGE_TOKEN` — token `dsk_` próprio por
  tenant, escopo `mcp:read`, papel `agent`, revogável, em custódia do
  Paperclip. Nunca reusar token admin.
- **Origem fixa** `https://elus.wandora.com.br`; toda chamada envia
  `Accept: application/json, text/event-stream` (sem isso `/api/mcp`
  responde 406) e trata resposta SSE.
- **DTOs por allowlist:** telefone/e-mail não existem no upstream dessas
  tools; `contact_id`, `custom_fields`, `media_url` e
  `media_signed_url` são removidos no adapter mesmo quando o upstream
  devolve (pela API, o histórico inclui link assinado de mídia).
  Tetos: lista ≤ 20, histórico ≤ 30 mensagens, prévia ≤ 160 chars,
  corpo ≤ 1000 chars/msg.
- **Este módulo é só leitura.** A escrita supervisionada de cadastro
  (Ana propõe, dono aprova, só então grava) entrou na etapa 1 por decisão
  do Aranha em 2026-12-26, mas vive fora daqui: escrita pelo Tool Gateway
  segue NO-GO até ADR próprio.

Estado (2026-12-26): token `ana-wandora` criado pelo Aranha
(`mcp:read` + `mcp:write`, papel `agent`, sem config/admin) e as 8
leituras provadas ao vivo contra a produção — 7 com dado real;
`crm_get_human_case` respondeu `case_not_found` (não há caso ainda, e o
erro prova que o escopo passa). Instalação depende de: Connection +
secret na custódia do Paperclip pela mão do Aranha, install só na Ana,
tenant da prova. Decisão registrada no ADR 0406.
