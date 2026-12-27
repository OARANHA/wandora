# ADR 0414 — Logout do console Mastra legado, login do superadmin no Escritório e prova de modelo por agente

- Status: **ACEITO / CI E DEPLOY EM PRODUÇÃO**
- Data: 2026-12-27
- Escopo: fechar o vermelho do CI do PR #414, ativar o login real do superadmin da Wandora no Escritório do Aranha e provar a troca de modelo por configuração com leitura real pelo plugin ELUS360.

## 1. Console Mastra legado

O `integrations/mastra/operator-console-v1` é um console de diagnóstico legado, não usado pela Ana nem pelo caminho ativo de operação. O smoke de CI falhou por dependência de desenvolvimento não fixada, com `@mastra/core/knowledge` não exportado pela versão instalada. Em vez de religar o console quebrado:

- o serviço `runtime-console` foi removido de `infra/stacks/operator-consoles/compose.yaml`;
- o router `wandora-runtime`/serviço correspondente foi removido de `infra/stacks/traefik/dynamic/operator-consoles.yml`; o host `runtime.wandora.com.br` fica reservado, sem rota ativa;
- o CI do Operator Consoles continua validando o Compose ativo, o Nginx do bridge, o hardening (`read_only`, `cap_drop`, `no-new-privileges`) e a ausência de fiação de efeitos proibidos; o job deixou de construir/smoker o console legado e passa a garantir que ele não foi reintroduzido no stack ativo;
- o código do console fica arquivado no repositório apenas como histórico. Reativá-lo exige um build revisado com lockfile fixado, política de acesso própria e novo smoke read-only.

## 2. Login do superadmin no Platform Admin

O Platform Admin mantém a autenticação separada do tenant: o subject Supabase precisa estar na allow-list de Platform Operator. Para o Aranha entrar pela tela sem colar token manualmente:

- a página `/escritorio/` mostra formulário de e-mail e senha do superadmin;
- o navegador chama `POST /internal/v1/platform/auth/login` no mesmo domínio; o servidor troca as credenciais no endpoint `token?grant_type=password` do issuer Supabase configurado usando a chave pública lida de arquivo montado read-only (`WANDORA_AUTH_PUBLISHABLE_KEY_FILE`);
- o access token devolvido pelo Supabase é validado pelo mesmo verificador ES256/JWKS das demais rotas e o `sub` precisa estar em `WANDORA_PLATFORM_OPERATOR_SUBJECTS_FILE`;
- o refresh token e a senha não são persistidos, registrados nem devolvidos ao navegador; a página mantém somente o access token em memória;
- o único método não-GET permitido é esse POST de autenticação; as rotas de leitura e qualquer outra escrita continuam somente GET/405 e o standby continua fechado com 404;
- CSP `connect-src 'self'` e `cache-control: no-store` permanecem na página.

## 3. Dados e prova

O snapshot real de `/escritorio/` é coletado da API oficial do Paperclip com o token de operador (nunca gravado no snapshot), contém as empresas, agentes, modelos, custódia da chave, pacotes e conectores reais, e é montado read-only no runtime. O endereço privado é `https://control.wandora.com.br/escritorio/`, atrás do Cloudflare Access e sem porta publicada pelo container.

A prova de modelo por agente troca o modelo da Ana por configuração no Paperclip (mantendo a chave como `secret_ref`), executa uma leitura real pelo plugin ELUS360 e confirma no Core o `providerId`/`modelId` usados, sem outbound, sem escrita e sem chamar a MCP legada.

## Não-objetivos

- reativar o console Mastra legado ou expor `runtime.wandora.com.br`;
- adicionar escrita de negócio, dinheiro ou acesso ao Escritório;
- persistir token/refresh token no navegador ou em banco;
- tocar em Stripe de produção ou fazer compras.
