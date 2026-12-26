# ADR 0406 — Paperclip ELUS360 Read-Only MCP Adapter Candidate V1

Status: **CODE ONLY / NO PRODUCTION EFFECT**
Date: 2026-12-26

## Context

Ana (Wandora) is a supervised internal employee; the agent who actually
answers WhatsApp today is Felix inside ELUS360 (the owner's DeskcommCRM
fork-product). The bridge does not create a second attendant: Ana gains
read visibility over the attendance Felix runs, so the owner can ask her
in Trabalho "how is attendance in ELUS360 today?" without opening
ELUS360. Design and evidence: owner's lapidação records of 2026-12-26.

ADR 0210 qualified the approved `local_stdio` MCP connection as the
execution boundary for provider reads (VendaERP, proven end to end in
28PRO). This candidate reuses that exact rail for ELUS360. A direct
`mcp_remote` connection to ELUS360's `/api/mcp` was rejected for stage 1:
that transport was never qualified here (Bearer secret-ref header,
~110-tool catalog vs exact profile, risk classification unproven).

## REAL NOW

At entry:

```text
main = 6d299467cb7b95f964100fa2c8debf0cc4259d1c
ELUS360 production = v1.177.0 (Felix active/default on WhatsApp)
bridge token = ana-wandora (mcp:read + mcp:write, role agent, no config/admin)
Paperclip live = v2026.916.1 (CANONICAL_STATE still says 916.0 — reconcile pending)
Remote Ops Paperclip reads = 401 (agent token expired — operational pending)
```

No Connection, grant, install or secret exists for this candidate. No
production effect is claimed or requested by this ADR.

## Candidate

```text
integrations/paperclip/mcp-elus360-readonly-v1/
```

Stateless MCP `local_stdio` process for a future approved Paperclip
template. It owns no connection, credential, grant, employee or
business-system state. Provider origin is fixed in code
(`https://elus.wandora.com.br`); the caller supplies no URL, method or
tenant — the organization comes from the bridge token's own row.

Every upstream call is a JSON-RPC `tools/call` to `POST /api/mcp` with
`Accept: application/json, text/event-stream` (without it the endpoint
answers 406, proven live) and SSE responses are parsed.

## Exact tool surface

Exactly eight tools, one-to-one with ELUS360 read tools that are
`category: read`, `requiresRole: agent`, `requiresScope: mcp:read`:

1. `elus360_count_conversations` → `crm_count_conversations`
2. `elus360_list_conversations` → `crm_list_conversations`
3. `elus360_get_conversation` → `crm_get_conversation`
4. `elus360_get_conversation_history` → `crm_get_conversation_history`
5. `elus360_count_leads` → `crm_count_leads`
6. `elus360_list_leads` → `crm_list_leads`
7. `elus360_list_human_cases` → `crm_list_human_cases`
8. `elus360_get_human_case` → `crm_get_human_case`

Reading an individual conversation history is in stage 1 by owner
decision (2026-12-26). All tools declare `readOnlyHint = true`,
`destructiveHint = false`, `openWorldHint = true`; the annotations are
not the security boundary — the adapter contains only this fixed
allowlist, and `verify-static.mjs` fails if any write tool name appears.

## DTO limits (allowlist projection)

Upstream returns more than Ana should see, proven live: `contact_id`,
full `custom_fields` on leads, `media_url` + signed `media_signed_url`
on history, attendant ids. The adapter projects by field allowlist —
names pass (`assigned_to_user_name`, `sent_by_user_name`,
`owner_user_name`), ids, phone, e-mail and signed media URLs do not.
Caps: list ≤ 20, history ≤ 30 messages, preview ≤ 160 chars, body
≤ 1000 chars/message.

## Governance preserved

- Included AI stays hidden: the catalog exposes operational state only —
  no provider, model, system prompt or AI configuration (those require
  `config:read` + admin, outside this token).
- Bridge token is per-tenant, minimum scope, revocable, audited by token
  id; secret lives in Paperclip custody (`ELUS360_BRIDGE_TOKEN`), never
  in the prompt. The Atlas admin token is never reused here.
- Write stays NO-GO through the Tool Gateway. Supervised registration
  writes (Ana proposes, owner approves, then it writes) joined stage 1
  by owner decision but live outside this module and need their own ADR;
  note the ELUS360 MCP catalog has no product-create/price tool today
  (only `crm_search_products` read) — catalog writes depend on verifying
  a REST route and its scopes first.

## Evidence

- Live proof with the `ana-wandora` token (2026-12-26, read-only helper
  with its own allowlist): `initialize` 200 (protocol 2025-03-26,
  server `deskcomm-crm`, production v1.177.0); `tools/list` 200, 101
  tools visible; all 8 reads answered 200 — 7 with real data
  (4 conversations, 4 leads, 0 human cases open/closed, one WhatsApp
  conversation in `ai_handling`, history page of 2 with `has_more`).
  `crm_get_human_case` with a nonexistent id answered `case_not_found`:
  scope passes, error is not-found, not permission. The real shape of a
  human case remains **PENDING** until one exists.
- Module tests: 11/11 with injected fetch (zero real calls) plus
  `verify-static`, including the Accept header and SSE parsing.
- `verify-paperclip-v916.mjs` mirrors the VendaERP candidate's pinned
  Paperclip contract check (same transport invariants).

## Activation boundary (not authorized here)

Installation still requires, in order: reconcile `CANONICAL_STATE`
(916.1 live), renew the Remote Ops Paperclip agent token (401), owner
places the bridge secret in Paperclip custody, company-scoped
Connection + grant + install only on Ana + exact Tool Profile, then the
owner-asks proof in Trabalho with outbound 0 — same shape as ADR 0260.
Merge of this candidate authorizes none of those steps.
