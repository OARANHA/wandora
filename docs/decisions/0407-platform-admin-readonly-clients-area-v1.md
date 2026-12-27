# ADR 0407 — Platform Admin Read-Only Clients Area V1

- Status: **CODE CANDIDATE / READ-ONLY / NO WRITE ACTIONS**
- Date: 2026-12-27
- Scope: add the first read-only operator area to the existing private
  `apps/platform-admin` runtime, covering Wandora's two products:
  **Funcionário Digital** and **ELUS360**.

## Decision

Platform Admin keeps its separate trust plane and existing operator JWT
authentication. No database credential, Stripe secret, provider credential
or customer-session secret is added to this runtime.

The operator area is exposed only when authentication is enabled:

- `GET /` and `GET /admin`: static read-only operator page (no writes);
- `GET /internal/v1/platform/session`: existing operator check;
- `GET /internal/v1/platform/clients`: normalized read-only client list,
  product subscriptions and traffic-light health, authenticated by the
  existing allow-listed Platform Operator JWT.

Every non-`GET` request to `/` and `/internal/v1/platform/*` returns `405`.
The standby runtime (`WANDORA_PLATFORM_ADMIN_AUTH_ENABLED=false`) keeps all
operator routes closed with `404`.

## Data source and boundaries

The client/billing snapshot is an operator-owned JSON file mounted read-only
into the auth runtime at `/run/secrets/platform_clients_snapshot` and
selected by `WANDORA_PLATFORM_ADMIN_CLIENTS_FILE`. Reading a file fails
closed (`503`/`500`) when absent or invalid. The runtime never talks to a
database or provider directly.

Snapshot shape:

```json
{
  "generatedAt": "2026-12-27T00:00:00.000Z",
  "clients": [
    {
      "id": "cliente-exemplo",
      "name": "Cliente Exemplo",
      "subscriptions": [
        {
          "product": "funcionario-digital",
          "plan": "Mensal",
          "status": "active",
          "billingCycle": "monthly",
          "amountCents": 29700,
          "currentPeriodEnd": "2027-01-27T00:00:00.000Z"
        }
      ]
    }
  ]
}
```

- Allowed `product` keys: `funcionario-digital` and `elus360`.
- Allowed subscription statuses: `active`, `trialing`, `past_due`, `unpaid`,
  `canceled`, `incomplete`, `incomplete_expired`, `paused`.
- Health derives deterministically when absent: red for canceled/unpaid/
  incomplete_expired, yellow for past_due/incomplete/paused/trialing or no
  subscription, green otherwise. An explicit `health` can be `green`,
  `yellow` or `red`.
- External subscription references are non-secret provider IDs only; no
  card, customer email, Stripe key or secret is part of the snapshot.
- The summary counts clients, subscriptions per product and health buckets.

## UI

`GET /` serves a dependency-free HTML page that asks for the operator JWT
in memory (never persisted), calls the read-only clients endpoint and renders
summary cards, product filters and a table with a green/yellow/red semaphore.
There are no create/edit/delete/checkout/cancel controls.

## Non-goals

- changing prices, plans, entitlement or go-live;
- charging, refunding or contacting customers;
- writing to Stripe, Paperclip, Supabase or the snapshot;
- exposing the area to tenant owners or unauthenticated users;
- activating or deploying the runtime in production.

## Validation

Local Node 22 check and tests: `node --check src/*.mjs test/*.test.mjs` and
`node --test --test-concurrency=1 test/*.test.mjs` (11/11 green). CI builds
the Docker image, verifies standby behavior and validates Compose mounts.
