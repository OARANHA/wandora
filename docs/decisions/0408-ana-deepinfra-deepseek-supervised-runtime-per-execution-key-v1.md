# ADR 0408 — Ana DeepInfra/DeepSeek supervised runtime with per-execution model key V1

- Status: **Implemented / pending production rollout and real execution proof**
- Date: 2026-12-27
- Scope: move the Wandora Core/Mastra supervised runtime from the legacy mounted-file Mistral configuration to DeepSeek served by DeepInfra's OpenAI-compatible endpoint, keeping the model API key in Paperclip company secret custody and delivering it per execution.

## Baseline (recorded before change)

- Paperclip `Ana` (`96aa56f8-2b85-4585-92ce-540d5e890daf`, company Wandora `b98e1128-54df-42ce-ac38-823162af3741`): `paused`, `adapterType=wandora_mastra`, `adapterConfig={}`, no model/provider field.
- Core/Mastra production: `WANDORA_AGENT_RUNTIME_MODE=mastra-supervised-model`, `WANDORA_MODEL_PROVIDER=mistral`, `WANDORA_MODEL_ID=mistral-small-2603`, `WANDORA_MODEL_BASE_URL=https://api.mistral.ai/v1`, key mounted read-only from `/opt/wandora/stacks/core/secrets/wandora_model_provider_api_key` into `/run/secrets/wandora/model-provider.api-key`.
- Repository config parser accepted only Mistral and required a mounted API-key file.
- Wandora company was not mapped to a Wandora Core organization; `resolve_paperclip_execution_organization('b98e1128-…')` was `NULL`.

## Decision

1. Add `deepinfra` as a pinned provider for `mastra-supervised-model`, using `https://api.deepinfra.com/v1/openai` and `deepseek-ai/DeepSeek-V4.1-Flash-1017` (the ELUS360-proven custom OpenAI-compatible DeepSeek path). The DeepInfra path refuses `WANDORA_MODEL_API_KEY_FILE`; no key is mounted or stored in Core.
2. Paperclip owns the key in company secret custody. The managed agent's `adapterConfig.env.WANDORA_MODEL_API_KEY` is a `secret_ref` resolved by Paperclip at run time. The `wandora_mastra` adapter forwards the resolved value only inside the HMAC-signed bridge JSON as `modelApiKey`; it is never logged, placed in URLs/headers, or persisted in Paperclip issue/result fields.
3. Core accepts `modelApiKey` only from the authenticated bridge request, uses it in memory for that execution, and maps a missing/invalid credential to HTTP `409 model-credential-unavailable`. Provider, model, base URL, logical model, output cap and timeout remain operator-owned Core configuration.
4. For the DeepInfra path, Mastra sends `reasoning_effort: "none"` via the OpenAI-compatible provider options so DeepSeek thinking is disabled, matching the ELUS360 cost/latency control.
5. The legacy Mistral mounted-file path remains supported in code for rollback only; production compose overlay switches to DeepInfra and removes the Mistral key mount.

## Capability authority / reuse

- Existing Paperclip company secret custody, `secret_ref` runtime resolution, external-adapter bridge HMAC, and run identity verification are reused. No new secret store, model gateway or billing engine is introduced.
- Existing Mastra `Agent`/`createTool` runtime and Tool Gateway read bridge are reused; only the model object and credential source changed.
- No outbound messaging, issue/payment write, or customer communication authority is added.

## Verification

- Adapter contract tests cover forwarding the resolved key only in the signed body, rejecting malformed keys before the bridge, and preserving existing fast-read/customer-work behavior.
- Core tests cover the DeepInfra pinned config, refusal of a mounted key in DeepInfra mode, per-execution key use, `reasoning_effort=none`, missing-credential `409`, and bridge body validation.
