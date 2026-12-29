# ADR 0449 — Service token do Cloudflare Access no Escritório (somente leitura, fail-closed)

- Status: **EM REVISÃO (PR aberto, CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2026-12-28
- Base: `main` `87a843dc` (PR separado do #455/#456/#458)
- Estende: ADR 0413/0414/0415 (Escritório e login de superadmin), ADR 0416/0433 (rotas internas e auditoria), ADR 0434 (documentação viva)
- Pedido: Atlas-nuvem, aprovado pelo Aranha, para acessar `control.wandora.com.br/escritorio/` programaticamente, somente leitura, com Cloudflare Access Service Token `atlas-escritorio`, sem senha do Aranha e sem depender do Chrome dele.

## 1. Estado real conferido antes de codar

- **Edge de `control.wandora.com.br` (28/12/2026):** `GET /escritorio/` sem sessão responde `302` para `https://curly-morning-9c97.cloudflareaccess.com/cdn-cgi/access/login/control.wandora.com.br...`; o JWT `meta` do login traz `hostname=control.wandora.com.br` e `aud=f6bf2c98c5c1baf4e4a5988864b6e8038b850a534394bcee96fb6b9ae60410d6`. O mesmo `aud` aparece em `/`, `/escritorio`, `/assets/brands/x.svg`, `/api/health` e `/internal/v1/platform/office`: **o app Access atual cobre o host inteiro**, não só o Escritório.
- **Certs do Access:** `https://curly-morning-9c97.cloudflareaccess.com/cdn-cgi/access/certs` respondeu duas chaves RSA (`kid 83501cdf…` e `42f9a965…`), coerente com RS256/JWKS oficial.
- **Service token:** headers `CF-Access-Client-Id`/`CF-Access-Client-Secret` inválidos em `/escritorio/` retornaram `401` com `cf-access-domain: control.wandora.com.br` e `cf-access-aud: f6bf…` (sem redirect). Pela documentação oficial, `401/403` em vez de `302` é o comportamento de strict service token authentication; isso é **inferência de edge**, não configuração lida na API.
- **API Cloudflare:** a conta tem os tokens de host `cloudflare_dns_api_token` e `recovery_ratelimit_api_token`; ambos são ativos, mas `GET /accounts/{id}/access/apps`, `/access/service_tokens`, `/access/organizations` e `/access/identity_providers` retornaram `403 Authentication error`. **Não há credencial com leitura/escrita de Access no host**; a configuração da política humana do app raiz não foi lida ao vivo (relato local: política "Wandora Operator Only", Allow com o e-mail exato do operador). Nada foi mutado no Cloudflare.

## 2. Decisão

1. **App Access dedicado ao caminho `/escritorio`**, com destinos públicos `control.wandora.com.br/escritorio` e `control.wandora.com.br/escritorio/*`. Pela herança de caminhos do Access, o app mais específico prevalece e não herda políticas do app raiz; ele recebe duas políticas: a política humana equivalente à do app raiz (Allow do operador, sem alargar) e uma política **Service Auth** (`decision=non_identity`) incluindo apenas o service token `atlas-escritorio`. O app raiz continua protegendo o Paperclip na raiz e **não** recebe Service Auth. Adicionar Service Auth no app atual daria ao token acesso a todo `control.wandora.com.br`, incluindo o Paperclip, o que viola "só para o Escritório".
2. **Backend valida o JWT oficial do Access**, não headers crus. O Cloudflare Access entrega a identidade em `Cf-Access-Jwt-Assertion`; o Platform Admin valida RS256 contra `/cdn-cgi/access/certs` do time, `iss` do time, `aud` do app dedicado, `exp/iat/nbf`, `type=app`, `sub=""` e `common_name` (Client ID) na allow-list. `CF-Access-Client-Id`/`CF-Access-Client-Secret` nunca são aceitos como prova de identidade no origin.
3. **Service token é superadmin somente leitura:** as mesmas rotas `GET` protegidas (`session`, `clients`, `office`, `audit`) respondem 200; qualquer outro método em qualquer rota é `403 service-token-read-only` antes de ler corpo ou chamar Paperclip/Stripe/Core/ações. O login `POST` e as rotas de ação também são negados. Escrita não é "ignorada": é recusada e auditada.
4. **Auditoria obrigatória e fail-closed:** toda leitura protegida com service token grava `audit.jsonl` como ator `{ "subject": "atlas-service-token", "serviceToken": true }` (`service-token.session.read`, `service-token.clients.read`, `service-token.office.read`, `service-token.audit.read`). Tentativas de escrita gravam `service-token.write.denied` com `result=denied` e `error=service-token-read-only`. Sem `audit.jsonl` gravável, a leitura de service token falha com `503 audit-unavailable`; a negativa de escrita continua `403` mesmo se a auditoria falhar. Nenhum JWT, Client Secret ou corpo de requisição entra em auditoria, log, resposta ou snapshot.
5. **Configuração fail-closed:** as três variáveis (`WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN`, `WANDORA_CLOUDFLARE_ACCESS_AUDIENCE`, `WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS`) são opcionais, mas se qualquer uma existir sem as outras o start falha; sem as três o caminho de service token fica desligado e só o login de operador existente vale. O Client ID é identificador; o **Client Secret** fica somente no cofre do Atlas e nunca é pedido, recebido ou configurado no backend.
6. **Login de operador e governança intactos:** JWT ES256/Supabase, allow-list de subjects, UI, ações auditadas, aprovações, Paperclip, Stripe, Core, deployment e governança de IA não mudam. O token humano do Access (que chega ao navegador) não vira identidade de service token: o backend só ativa o caminho de service token quando `sub` é vazio e a assinatura/claims conferem.

## 3. Contrato HTTP e auditoria

| Rota | Operador Supabase | Service token atlas-escritorio |
|---|---|---|
| `GET /internal/v1/platform/session` | 200 `{platformOperator:true}` | 200 `{platformOperator:true,readOnly:true}` + auditoria |
| `GET /internal/v1/platform/clients` | 200 | 200 + auditoria |
| `GET /internal/v1/platform/office` | 200 | 200 + auditoria |
| `GET /internal/v1/platform/audit` | 200 | 200 + auditoria |
| `POST /internal/v1/platform/auth/login` | fluxo existente | 403 `service-token-read-only` + auditoria |
| `POST /internal/v1/platform/refresh` | fluxo existente | 403 + auditoria |
| `POST /internal/v1/platform/actions/*` | fluxo existente | 403 + auditoria |
| Qualquer `PUT/PATCH/DELETE` | 405 | 403 + auditoria |

Configuração de deploy (não-secreta) no `compose.auth.yaml`:

- `WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN=https://curly-morning-9c97.cloudflareaccess.com`
- `WANDORA_CLOUDFLARE_ACCESS_AUDIENCE=<AUD do novo app /escritorio>`
- `WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS=<Client ID do atlas-escritorio>`

O passo exato no Cloudflare (criação do token, app dedicado de caminho, duas políticas, AUD, API opcional, validação e rollback) está em `docs/operations/cloudflare-access-atlas-escritorio-v1.md`.

## 4. Revisão adversarial

- **"Por que não adicionar Service Auth no app atual?"** Porque o app atual cobre o host inteiro (AUD `f6bf…` em `/` e `/escritorio/`); o service token passaria pelo Access também no Paperclip. O app de caminho é a forma de cumprir "só para o Escritório"; o backend ainda restringe a leitura e nega escritas como defesa em profundidade.
- **"Confiar no header `Cf-Access-Jwt-Assertion`?"** Não: assinatura RS256, `iss`, `aud`, janela de tempo, `type`, `sub` e `common_name` são validados com o JWKS oficial do time. Token forjado, audiência errada, issuer errado, algoritmo `none` ou token expirado falham com 401/403; client ID fora da allow-list falha com 403.
- **"E se o header JWT de um usuário humano chegar no navegador?"** O token humano tem `sub` não vazio; é ignorado para fins de service token e o login Supabase existente continua. Só `sub=""` com assinatura válida e `common_name` permitido vira `atlas-service-token`.
- **"E se a auditoria cair?"** Leitura de service token não é servida sem auditoria (`503 audit-unavailable`). Escrita é negada mesmo que a auditoria falhe.
- **"E se o app de caminho quebrar o login do Aranha?"** A política humana precisa ser copiada/reutilizada com o mesmo e-mail exato; o runbook manda conferir isso antes de salvar e tem rollback (remover o app de caminho ou corrigir a política; o app raiz não é modificado).

## 5. Testes e limites

- `apps/platform-admin/test/cloudflare-access.test.mjs`: RS256/JWKS oficial, assinatura/issuer/audience/exp/nbf/algoritmo, service token permitido vs. client ID negado, token humano, leituras 200, escritas 403, auditoria de leitura e negativa, ausência de JWT/Client ID na auditoria, `503 audit-unavailable` sem auditoria, desligado sem configuração, config parcial/inválida falha no start.
- `npm run verify` local no host do OpenBot (Node 22.23.2): 75/75 verdes (4 novos).
- **Não feito neste PR:** nenhum merge, deploy, rebuild de imagem, mudança no Cloudflare, criação de token, leitura de secret, alteração em produção, Paperclip, Core, Supabase, Stripe, aprovações ou governança.
- **Pendência externa:** o Aranha precisa executar o runbook no Cloudflare (criar token `atlas-escritorio`, app dedicado `/escritorio`, políticas, copiar AUD e Client ID, configurar as três variáveis não-secretas) e o deploy do Escritório precisa ser autorizado em separado. Sem isso, o caminho de service token fica desligado e o token não é aceito.
