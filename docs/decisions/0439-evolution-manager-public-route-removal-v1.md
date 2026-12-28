# ADR 0439 — Fechamento da rota pública do Manager da Evolution

- Status: **ACEITO — ROTA PÚBLICA REMOVIDA DO TRAEFIK; MANAGER SOMENTE LOOPBACK**
- Data: 2026-12-28
- Base: `main` `1245b5b63d8bd8777ec0e3eace9127e58447e536`
- Relaciona: ADR 0006 (Evolution atrás do Messaging Gateway), ADR 0013 (gateway inbound privado), ADR 0022 (outbound privado), ADR 0025 (Origin privado), ADR 0046 (superfícies de operador protegidas), ADR 0434 (documentação viva)

## 1. Contexto e evidência do inventário (somente leitura)

Em 2026-12-28, antes da mudança:

- `https://manager.wandora.com.br/` respondia HTTP 200 com o JSON de boas-vindas da Evolution 2.3.7; `/manager` redirecionava 301 para `/manager/login`, que servia HTML público do Evolution Manager; `/instance/fetchInstances` sem chave respondia 401.
- O response não tinha redirecionamento nem cabeçalho de Cloudflare Access (diferente de `control.wandora.com.br`, que responde 302 para `*.cloudflareaccess.com`).
- No Traefik vivo (`/etc/traefik/dynamic/manager.yml`, montado de `/opt/wandora/stacks/traefik/dynamic`), o router `wandora-evolution-manager` publicava `Host(\`manager.wandora.com.br\`)` para `http://wandora-evolution:8080`, com rate limit e headers de segurança, sem gate de acesso.
- Consumidores verificados:
  - `wandora-messaging-gateway` usa o caminho interno `http://wandora-evolution:8080` na rede `wandora-core` (default do gateway; overlay de outbound versionado em `infra/stacks/messaging-gateway/compose.outbound-evolution.yaml`).
  - O webhook da instância `wandora-lab-01` (`connectionStatus=open`) aponta para `http://wandora-messaging-gateway:8787`, eventos `MESSAGES_UPSERT`, habilitado.
  - Nenhum outro container de produção referencia `manager.wandora.com.br` em env ou labels, além do próprio `wandora-evolution` (`SERVER_URL` e `CORS_ORIGIN`).
- Não havia evidência de que a chave da API Evolution tivesse sido exposta; a chave não foi lida, impressa, usada nem rotacionada nesta frente.

## 2. Decisão

Remover a rota pública do Manager no Traefik, apagando `infra/stacks/traefik/dynamic/manager.yml` do repositório e retirando o arquivo correspondente do diretório dinâmico vivo. O Manager fica acessível apenas por loopback na VPS (`127.0.0.1:8081`, já publicado pelo container) ou por túnel SSH para essa porta, usando a origem local `http://127.0.0.1:18081` já allow-listed em `CORS_ORIGIN`.

O consumidor interno e o webhook privado não mudam. A imagem, o container, o env e a sessão QR da Evolution não são recriados nem tocados. Nenhuma chave é rotacionada nesta frente. A rota pública não volta sem decisão explícita de gate de borda (por exemplo, Cloudflare Access comprovado antes de recriar router).

## 3. Guarda de CI

O workflow `Messaging Gateway CI` passa a falhar se `infra/stacks/traefik/dynamic/manager.yml` existir, se qualquer arquivo dinâmico do Traefik publicar `Host(\`manager.wandora.com.br\`)` ou se o caminho interno `http://wandora-evolution:8080` for removido do overlay de outbound.

## 4. Rollback

O rollback é a restauração do arquivo `manager.yml` a partir do backup da VPS para `/opt/wandora/stacks/traefik/dynamic/manager.yml` (o Traefik observa o diretório e recarrega). O rollback não recria a Evolution nem altera dados e deve ser usado somente se algum consumidor legítimo for comprovadamente afetado. Backup e prova pós-mudança ficam registrados no relatório da execução e no changelog vivo.

## 5. Consequências

- A UI do Manager e a API privilegiada deixam de responder conteúdo pela internet; o hostname não tem mais router.
- O acesso do operador (Aranha) passa a ser por túnel SSH/loopback ou console do Portainer na VPS.
- Cloudflare Access deixa de ser pré-requisito para este hostname enquanto não houver rota pública; o registro DNS pode ser removido pelo operador quando conveniente, sem efeito sobre o serviço.
- Nenhuma migração, mudança de dados, envio, gasto, preço, governança de IA ou alteração de Paperclip/Core/Web/Escritório é executada por esta decisão.
