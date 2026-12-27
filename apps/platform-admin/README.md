# Wandora Platform Admin

Runtime privado Node.js 22 sem dependências externas.

## Rotas

- `GET /healthz`, `GET /readyz`
- `GET /` e `GET /admin`: Escritório do Aranha (login do superadmin; sessão apenas em memória)
- `POST /internal/v1/platform/auth/login`: troca e-mail/senha no Supabase Auth usando a chave pública configurada em arquivo; devolve somente o access token, valida a assinatura ES256/JWKS e exige o subject na allow-list de Platform Operator. Não devolve refresh token, não grava sessão e não registra corpo.
- `GET /internal/v1/platform/session`
- `GET /internal/v1/platform/clients`: clientes e assinaturas
- `GET /internal/v1/platform/office`: empresas, pacotes, agentes/modelo, conectores e saúde

Somente `GET`, exceto o POST de autenticação em `/internal/v1/platform/auth/login`; qualquer outro método de escrita retorna `405`. Em standby (`WANDORA_PLATFORM_ADMIN_AUTH_ENABLED=false`) as rotas de operador retornam `404`.

## Snapshot

O arquivo indicado por `WANDORA_PLATFORM_ADMIN_CLIENTS_FILE` contém `generatedAt`, `clients` e `companies`. Exemplo mínimo de empresa:

```json
{
  "generatedAt": "2026-12-27T08:00:00.000Z",
  "clients": [],
  "companies": [
    {
      "id": "b98e1128-54df-42ce-ac38-823162af3741",
      "name": "Wandora",
      "prefix": "WANAA",
      "status": "active",
      "packages": ["funcionario-digital", "elus360"],
      "agents": [
        {
          "id": "96aa56f8-2b85-4585-92ce-540d5e890daf",
          "name": "Ana",
          "title": "Comercial Digital",
          "role": "ceo",
          "status": "idle",
          "adapterType": "wandora_mastra",
          "model": { "providerId": "deepinfra", "modelId": "deepseek-ai/DeepSeek-V4.1-Flash-1214" },
          "keyCustody": "paperclip_secret_ref"
        }
      ],
      "connectors": [
        {
          "id": "db8fd179-c63d-4eb2-821b-b2c685b0e4b2",
          "name": "ELUS360",
          "status": "active",
          "enabled": true,
          "source": "plugin-77616e646f72612e656c75733336302d7631-elus360",
          "installedAgents": 1,
          "askFirstTools": 4
        }
      ]
    }
  ]
}
```

Saúde é derivada quando omitida: vermelho para empresa arquivada ou agente com erro; amarelo para empresa fora de operação, sem agentes, todos pausados ou conector habilitado com atenção; verde caso contrário.

## Coletar do Paperclip

Dentro de um ambiente com acesso à API do Paperclip e ao token de operador (nunca grave o token no snapshot):

```bash
node scripts/collect-paperclip-snapshot.mjs \
  --api-base http://127.0.0.1:3100 \
  --auth-file /paperclip/operator-cli/activation-v1/auth.json \
  > snapshot.json
```

O coletor lê somente `GET /api/companies`, agentes e conexões; não exporta segredos, `secretId` ou token.

## Ingress

O container não publica portas. O bridge `wandora-control-bridge` encaminha `/escritorio/` para `http://wandora-platform-admin:8790/` pela rede `wandora-operator`, atrás do Cloudflare Access de `control.wandora.com.br`.

## Login

Com `WANDORA_PLATFORM_ADMIN_AUTH_ENABLED=true`, a tela pede e-mail e senha do superadmin e chama `POST /internal/v1/platform/auth/login`. O servidor lê a chave pública do Supabase de `WANDORA_AUTH_PUBLISHABLE_KEY_FILE` (arquivo montado read-only), troca a senha no endpoint `token?grant_type=password` do issuer configurado e valida o access token com o mesmo verificador ES256/JWKS das demais rotas. A senha e o refresh token não são persistidos nem registrados; o navegador mantém apenas o access token em memória. O subject autenticado precisa estar em `WANDORA_PLATFORM_OPERATOR_SUBJECTS_FILE`.
