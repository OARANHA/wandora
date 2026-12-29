# Cloudflare Access — service token `atlas-escritorio` somente no Escritório

Data: 2026-12-28. Estado: **roteiro para o Aranha executar; nada foi mutado no Cloudflare e nada foi deployado.**

Objetivo: o Atlas acessar `https://control.wandora.com.br/escritorio/` programaticamente, somente leitura, com Cloudflare Access Service Token, sem senha do Aranha e sem o Chrome dele. O Client Secret fica somente no cofre do Atlas; este roteiro nunca pede nem imprime o secret.

## 0. O que foi verificado ao vivo (somente leitura)

- `GET https://control.wandora.com.br/escritorio/` sem sessão → `302` para `https://curly-morning-9c97.cloudflareaccess.com/cdn-cgi/access/login/...`.
- O JWT `meta` do login traz `hostname=control.wandora.com.br` e `aud=f6bf2c98c5c1baf4e4a5988864b6e8038b850a534394bcee96fb6b9ae60410d6`.
- O **mesmo** `aud` aparece em `/`, `/escritorio`, `/api/health`, `/assets/...` e `/internal/v1/platform/office`: o app Access existente protege o **host inteiro** (Paperclip + Escritório).
- `https://curly-morning-9c97.cloudflareaccess.com/cdn-cgi/access/certs` responde duas chaves RSA; esse é o JWKS oficial que o backend usa para validar o JWT.
- Headers de service token inválidos em `/escritorio/` retornam `401` com `cf-access-domain` e `cf-access-aud` (sem redirect), sinal compatível com strict service token authentication. Não foi possível ler a API do Access: os tokens Cloudflare presentes no host não têm permissão de Access (`403 Authentication error` em `/access/apps`, `/access/service_tokens`, `/access/organizations`). A política humana existente não foi confirmada por API; o relato local é "Wandora Operator Only", Allow com o e-mail exato do operador.

## 1. Decisão de escopo: app dedicado ao caminho `/escritorio`

**Não** adicionar a política Service Auth ao app atual de `control.wandora.com.br` sem caminho: ele cobre o Paperclip na raiz, então o token passaria pelo Access em todo o host. Em vez disso, criar um app Access mais específico para o caminho `/escritorio`. Pela documentação oficial de Application paths, o app mais específico prevalece e **não herda** políticas do app raiz; o app raiz continua protegendo o Paperclip e sem Service Auth.

## 2. Passo exato no dashboard Cloudflare (executar como Aranha)

### 2.1 Conferir o app atual (somente leitura)

1. Zero Trust → Access controls → Applications.
2. Localizar o app de `control.wandora.com.br` (sem caminho) e anotar:
   - o e-mail exato da política humana (Allow) e o IdP/MFA/duração de sessão;
   - o nome/ID da política reutilizável, se existir ("Wandora Operator Only");
   - o AUD atual (`f6bf2c98…`), só para comparação: **não** usar no app novo.

### 2.2 Criar o service token `atlas-escritorio`

1. Zero Trust → Access controls → Service credentials → Service Tokens → **Create Service Token**.
2. Nome: `atlas-escritorio`.
3. Duração: escolher expiração (sugestão: 90 dias = `2160h`; ou 1 ano = `8760h`; evitar `forever`). Ativar alerta de expiração/rotação.
4. Gerar. Copiar **Client ID** (identificador; pode ir para a allow-list do backend e para o Atlas).
5. Copiar **Client Secret** uma única vez e guardar **somente no cofre do Atlas** (o Atlas envia no header `CF-Access-Client-Secret`). Não colar em chat, Git, arquivo do repositório, variável do backend ou auditoria.

### 2.3 Criar o app Access dedicado

1. Zero Trust → Access controls → Applications → Add an application → **Self-hosted**.
2. Nome: `Wandora Escritório (atlas-escritorio)`.
3. Destinos públicos (os dois, no mesmo app, para compartilhar o mesmo AUD):
   - `control.wandora.com.br/escritorio`
   - `control.wandora.com.br/escritorio/*`
4. Políticas do app novo (o app mais específico não herda as do app raiz):
   - **Política humana**: reutilizar a política reutilizável do app raiz ("Wandora Operator Only") ou criar uma equivalente com **Action Allow**, **Include → Emails → o e-mail exato do operador**; mesmo IdP/MFA/duração de sessão do app raiz. Não ampliar e não usar Bypass/Everyone.
   - **Política do token**: **Action Service Auth** (`non_identity`), **Include → Service Token → `atlas-escritorio`**. Sem Bypass, sem Everyone, sem Allow para o service token. Se quiser endurecer, adicionar Require → IP ranges conhecidos do Atlas, mas só se houver egress fixo comprovado.
5. Salvar.
6. No app novo, copiar o **Application Audience (AUD) Tag** em Additional settings. O app novo tem AUD próprio; **não** reaproveitar `f6bf…`.

### 2.4 Roteiro por API (opcional; só com token Cloudflare com permissão de Access)

Permissões necessárias: `Access: Service Tokens Write` para o token e `Access: Apps and Policies Write` para app/políticas. O token DNS do host **não** serve. Use `ACCOUNT_ID` da conta e nunca imprima o `client_secret` em log.

```bash
# 1) Service token (guardar client_secret direto no cofre do Atlas)
curl -sS -X POST "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/access/service_tokens" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: application/json" \
  --data '{"name":"atlas-escritorio","duration":"2160h"}'
# anotar: result.id (token_id), result.client_id; result.client_secret só no cofre

# 2) Ler o app raiz para descobrir a política humana reutilizável (não alterar)
curl -sS "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/access/apps" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN"

# 3) Criar a política reutilizável do service token (decision non_identity)
#    include: [{ "service_token": { "token_id": "<SERVICE_TOKEN_ID>" } }]
# 4) Criar o app self_hosted com destinations [/escritorio, /escritorio/*]
#    e policies referenciando a política humana existente + a do service token,
#    cada uma com precedência única. Exemplo de corpo (ajustar IDs reais):
cat > /tmp/escritorio-app.json <<'JSON'
{
  "name": "Wandora Escritório (atlas-escritorio)",
  "type": "self_hosted",
  "destinations": [
    { "type": "public", "uri": "control.wandora.com.br/escritorio" },
    { "type": "public", "uri": "control.wandora.com.br/escritorio/*" }
  ],
  "policies": [
    { "id": "<HUMAN_POLICY_ID>", "precedence": 1 },
    { "id": "<SERVICE_TOKEN_POLICY_ID>", "precedence": 2 }
  ],
  "session_duration": "<MESMA_DO_APP_RAIZ>"
}
JSON
curl -sS -X POST "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/access/apps" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: application/json" \
  --data @/tmp/escritorio-app.json
# anotar o result.aud do app novo
```

Se preferir CLI oficial (`cf`), os comandos equivalentes são `cf zero-trust access service-tokens create`, `cf zero-trust access policies create --decision non_identity --include '[{"service_token":{"token_id":"<SERVICE_TOKEN_ID>"}}]'` e `cf zero-trust access applications create --body "$(cat /tmp/escritorio-app.json)"`.

## 3. Configuração não-secreta do backend (após merge + deploy autorizado)

No ambiente do `wandora-platform-admin` (o `compose.auth.yaml` já aceita as três variáveis vazias por padrão):

```dotenv
WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN=https://curly-morning-9c97.cloudflareaccess.com
WANDORA_CLOUDFLARE_ACCESS_AUDIENCE=<AUD_DO_APP_NOVO_DE_/escritorio>
WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS=<CLIENT_ID_DO_atlas-escritorio>
```

O **Client Secret não entra aqui**. O backend valida o header `Cf-Access-Jwt-Assertion` que o Cloudflare injeta após validar o token no edge, usando o JWKS oficial do time. As três variáveis devem ser configuradas juntas; se ficarem ausentes, o caminho de service token fica desligado (fail-closed).

## 4. Validação depois do deploy

1. **Leitura do Atlas** (secret só no cofre do Atlas):
   ```bash
   curl -sS -H "CF-Access-Client-Id: $CLIENT_ID" -H "CF-Access-Client-Secret: $CLIENT_SECRET" \
     https://control.wandora.com.br/escritorio/internal/v1/platform/session
   # esperado: 200 {"platformOperator":true,"readOnly":true}
   curl -sS -H "CF-Access-Client-Id: $CLIENT_ID" -H "CF-Access-Client-Secret: $CLIENT_SECRET" \
     https://control.wandora.com.br/escritorio/internal/v1/platform/office
   # esperado: 200 com o snapshot do Escritório
   ```
2. **Somente leitura:** um `POST` em `/escritorio/internal/v1/platform/refresh` ou `/escritorio/internal/v1/platform/actions/...` com os mesmos headers deve retornar `403 {"error":"service-token-read-only"}`.
3. **Escopo de caminho:** os mesmos headers contra `https://control.wandora.com.br/api/health` (app raiz/Paperclip) devem ser recusados pelo Access (401/403/302), nunca 200.
4. **Humano:** o Aranha continua entrando em `https://control.wandora.com.br/escritorio/` e na tela de login do Escritório sem mudança.
5. **Auditoria:** `audit.jsonl` do Escritório deve conter `service-token.session.read`, `service-token.office.read` e `service-token.write.denied` com `actor.subject=atlas-service-token`; nenhum JWT/Client Secret aparece na auditoria.
6. **Header cru:** requisição com `Cf-Access-Jwt-Assertion` inválido/forjado deve retornar 401/403; `CF-Access-Client-Id`/`Secret` sem o JWT assinado do Access não autentica.

## 5. Rollback

- Revogar/desabilitar o service token `atlas-escritorio` e/ou remover a política Service Auth do app de caminho: o Atlas perde acesso imediatamente.
- Se o app de caminho afetar o login humano, corrigir a política humana para espelhar a do app raiz; em último caso, remover o app de caminho (o app raiz permanece intacto e protege o host).
- Remover as três variáveis do backend e reiniciar/redeployar o Escritório: o caminho de service token volta a ficar desligado e só o login de operador existente vale.
