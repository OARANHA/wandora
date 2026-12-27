# Wandora Operator Consoles V1

These services expose engineering/operator consoles only after Cloudflare Access is proven on the exact hostnames. They are not customer product surfaces and do not replace Wandora Platform Admin.

## Hostnames

- `control.wandora.com.br` -> Paperclip UI (and `/escritorio/` Platform Admin) through `wandora-control-bridge`
- `runtime.wandora.com.br` -> reserved only; the legacy Mastra Studio diagnostic console was retired and has no active Compose service or Traefik route

## Retired runtime console

The legacy `integrations/mastra/operator-console-v1` console is kept only as historical source. It is not built, not smoked in CI, and not deployed. Its unpinned `mastra` dev toolchain broke on the `@mastra/core/knowledge` export and the console is not used by the active operator path. Reactivating it would require a separately reviewed build, pinned lockfile, Cloudflare Access policy on `runtime.wandora.com.br`, and the original read-only smoke contract.

## Security boundary

- Cloudflare Access must intercept both hostnames before Traefik routes are enabled.
- The VPS public origin must remain unreachable directly from the Internet.
- Traefik stays only on `wandora-edge`; it is not attached to `wandora-core`.
- The Paperclip bridge alone joins `wandora-edge` + `wandora-core` and forwards only HTTP to the existing private Paperclip service.
- The retired Mastra console is not part of the active stack; `control-bridge` has no model key, database credential, customer data, Organization Adapter HMAC, Messaging Gateway credential or outbound capability.

## Non-effects

Deploying these consoles does not apply migrations 010/011, install/configure the Organization Adapter plugin, create HMAC custody, enable Organization Adapter, enable Human Send, enable Gateway outbound or create a customer hiring route.

## Validation

Before promotion verify Cloudflare Access redirects unauthenticated requests for `control.wandora.com.br`, direct-origin 443 remains blocked, Compose renders without secrets, the bridge reaches Paperclip, and the live effect switches remain OFF after deployment. The retired Mastra console is not built or wired.
