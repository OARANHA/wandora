# ADR 0411 — Paperclip org role enum, Ana CEO manifest correction and hierarchy contract V1

- Status: **Implemented; pending production promotion**
- Date: 2026-12-27
- Scope: fix the managed catalog employee declaration to use an official Paperclip role and preserve Core's internal employee role contract.

## Problem

Paperclip's official agent role enum is `ceo`, `cto`, `cmo`, `cfo`, `security`, `engineer`, `designer`, `pm`, `qa`, `devops`, `researcher`, `general`. The Organization Adapter plugin manifest declared Ana as `commercial-assistant`. The plugin manifest's role field is typed `AgentRole | string` and validated as a free string, so installation succeeded, but the agent PATCH/YAML editor rejects `commercial-assistant` and the org chart has no official label/icon for it. Core's private Paperclip identity verifier also required `role === 'commercial-assistant'`.

## Decision

1. The managed catalog employee declaration in canonical `main` (`wandora.organization-adapter-v1` 0.4.1) uses the official Paperclip role `ceo` for Ana. The production 0.6.x line receives the same one-line manifest correction as 0.6.2 while preserving all 0.6.1 capabilities and behavior.
2. Core continues to map the Paperclip org agent to the Wandora internal employee role `commercial-assistant` (domain/catalog contract unchanged). The private run-identity verifier accepts Paperclip role `ceo` and keeps accepting the legacy `commercial-assistant` value for existing tenants during migration; any other role is rejected.
3. Paperclip org hierarchy is built from the `reportsTo` tree, not from role names. The org chart renders every agent under its manager; the CEO/root agent has `reportsTo=null`. Sector heads are agents whose `reportsTo` is Ana; specialists are agents whose `reportsTo` is the sector head. `role` chooses the role label/icon and delegation hint; `title` is the visible custom title.
4. Existing Wandora Ana is updated from the legacy value to `role=ceo` through the official Paperclip API after the Core identity update and the production 0.6.2 plugin package are in place.

## Non-effects

No new capability, webhook, outbound authority, model credential access, or financial effect is added. Other tenants with legacy `commercial-assistant` managed agents remain accepted by Core until separately migrated.
