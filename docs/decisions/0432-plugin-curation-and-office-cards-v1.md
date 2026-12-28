# ADR 0432 — Curadoria de Plugins & pacotes e cards com ícones no Escritório

- Status: **IMPLEMENTADO EM CÓDIGO / TESTES LOCAIS VERDES / PR ABERTO SEM MERGE**
- Data: 2026-12-28
- Base: `main` `9e4ffa014fecd4ac7ee98fc0d414f5f882c63b24` (merge do #433)
- Estende: ADR 0415 (painel super admin v3), ADR 0416 (pacotes de plugins e checkout ELUS360), ADR 0419 (ativar/desativar plugin por empresa)

## Contexto

A frente pediu curadoria conferida contra o catálogo Paperclip realmente instalado e um redesenho da área `Plugins & pacotes` do Escritório com cards e ícones reais, mantendo o layout claro atual do Escritório (não o layout preto do Paperclip), com estado por empresa, ação auditada onde existe mecanismo e falha fechada onde o backend não sustenta ativação.

## 1. Verificação do catálogo vivo

Consultado em 2026-12-28 o Paperclip de produção `wandora-paperclip`:

- `GET /api/health` → versão `v2026.1221.0`, commit `f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7`.
- `GET /api/companies/32784eba-1410-4c8e-b271-ab0f828797a1/tools/gallery` → **102 entradas** = **101 apps embutidos + 1 plugin** (`plugin-77616e646f72612e656c75733336302d7631-elus360`, ELUS360).
- Métodos e riscos observados nos itens curados:
  - ELUS360 (`bridge`, plugin, S3): 8 ferramentas `read` + 4 `write` em Ask first; nenhuma financeira ou de envio de mensagens.
  - `google-calendar`: `customer-read-oauth` S3 e `customer-write-oauth` S4.
  - `google-sheets`: `customer-read-oauth` S3, `customer-write-oauth` S4 e `local` (local_stdio sem auth) S3.
  - `gmail`: `customer-read-oauth` S3, `customer-draft-oauth` S4 e `customer-archive-oauth` S4.
  - `shopify`: `ucp-commerce` S3 (carrinho/checkout) e `storefront-mcp` S3 (vitrine pública, catálogo/políticas e ferramentas de carrinho do comprador; não é Admin API e não gerencia produtos, pedidos ou clientes).
  - `google-workspace-search`: leitura agregada de Gmail, Drive, Agenda e Chat via um OAuth (S3).
  - `stripe`, `supabase`, `aws`, `1password`, `railway`, `vercel`, `neon`, `daytona`, `unikraft`, `pagerduty`, `clickhouse`, `resend`, `bitly`, `linkedin`, `buffer` estão em risco S4 no catálogo.
  - Não existe conector WhatsApp no catálogo instalado.
- Essa referência fica registrada em `apps/platform-admin/src/packages.mjs` (`CATALOG_REFERENCE`) e coberta por teste local.

## 2. Curadoria por segmento (default-deny)

- Os três pacotes continuam fechados por allow-list: `eletrica-servicos`, `loja-comercio` e `clinica`; nenhum pacote libera o catálogo inteiro (2 a 4 apps por pacote).
- ELUS360 permanece plugin especial presente nos três pacotes, com 8 leituras e as 4 escritas Ask first preservadas (`elus360_assign_conversation`, `elus360_create_task`, `elus360_update_lead`, `elus360_move_lead_stage`).
- Cada app ganhou `icon`, `descriptionPt` em pt-BR simples, `methodRiskTiers`, `writePolicy` e, quando aplicável, `excludedMethods`/`optionalWriteMethodKey`.
- `google-calendar`, `google-sheets` e `gmail` só entram por OAuth granular do cliente; escrita opcional (`customer-write-oauth`/`customer-draft-oauth`) é Ask first. `gmail/customer-archive-oauth`, `google-sheets/local` e `shopify/ucp-commerce` ficam explicitamente fora.
- `shopify` entra só por `storefront-mcp`; a descrição e a justificativa passam a refletir o catálogo vivo (ferramentas de carrinho da vitrine exigem Ask first quando classificadas como escrita; Admin API, pedidos, produtos, clientes e checkout UCP ficam fora).
- Na clínica ficam fora Gmail, Sheets, Drive, Docs, Chat, Slides e People por risco de dados clínicos; `google-workspace-search` fica fora em todos os pacotes por agregação ampla.
- Exclusões explícitas ganharam categoria (`financeiro`, `infraestrutura`, `agregador`, `dados-clinicos`, `comunicacao`, `engenharia`, `ia`, `comercio`, `metodo`, `conteudo`) e todo o restante do catálogo continua bloqueado por padrão.

## 3. Visual do Escritório (sem copiar o layout preto do Paperclip)

- Mantido o layout atual do Escritório (fundo papel, painéis brancos, tinta escura e acento ácido), com nova grade de cards `.plugin-grid`/`.plugin-card`.
- Ícones reais do Paperclip (`v2026.1221.0`, commit `f5ed6c4`, MIT) copiados sem alteração para `apps/platform-admin/src/brands/apps/` e servidos localmente por allow-list em `GET /assets/brands/<arquivo>.svg` (sem chamada remota, sem script; CSP `default-src 'none'`).
- Cada card exibe: ícone, nome, descrição em pt-BR simples, segmento(s), risco (Leitura e/ou Escrita em Ask first), método/risco S3/S4, justificativa, estado por empresa e botão de ativar/desativar quando existe mecanismo.
- A página `Plugins & pacotes` mostra o estado de cada empresa por card; a ficha da empresa mostra o estado daquela empresa e o controle na própria empresa.
- Onde falta conexão OAuth/API key ou pacote aplicado, o card mostra o requisito e não inventa ativação. Não há criação de conexão no Escritório.

## 4. Guarda de segurança no toggle de conector

`POST /internal/v1/platform/actions/connector-enabled` agora exige `companyId` e falha fechado antes de qualquer `PATCH`:

1. exige ator operador válido (mesmo mecanismo Cloudflare Access + login do Escritório);
2. exige pacote de segmento aplicado à empresa (`409 package-not-assigned`);
3. lê o conector no Paperclip e exige que pertença à empresa (`403 connection-company-mismatch`) e que não esteja arquivado;
4. exige que o conector seja de um app `connector` do pacote curado aplicado (`400 connector-not-in-package`);
5. exige método identificado e dentro da allow-list do app (`customer-read-oauth`, `customer-write-oauth`, `customer-draft-oauth` ou `storefront-mcp`; `409 connector-method-not-allowed` para `local`, `customer-archive-oauth`, `ucp-commerce` etc.);
6. ao **ligar**, lê o catálogo do conector: catálogo ausente/vazio, ferramenta sem nome, duplicada ou com risco inválido falha fechado (`connector-catalog-invalid`/`connector-catalog-empty`);
7. toda ferramenta `write` exige política `require_approval` efetiva (não sombreada por `allow`/`trust_rule` de prioridade anterior); toda `destructive` exige `block`. Condições ou seletores fora do contexto verificado não contam como guarda;
8. ao **desligar**, só reduz capacidade: não exige catálogo/guardas;
9. auditoria `connector.enabled` registra ator, data/hora, empresa, conector, app, método, antes/depois e resumo das guardas, sem token ou segredo;
10. `company-plugin` do ELUS360 mantém a verificação própria de catálogo exato e das 4 políticas Ask first.

O catálogo e as políticas continuam sendo autoridade do Paperclip. Se a guarda faltar no Paperclip, o Escritório não altera o conector e informa o motivo; a correção é feita no Paperclip, não por atalho no painel.

## 5. Negativos e testes

- Testes locais (`npm run verify` em `apps/platform-admin`): **33/33 verdes**, incluindo:
  - pacote não aplicado, conector de outra empresa, conector fora do pacote e método excluído sem `PATCH`;
  - catálogo vazio/inválido, escrita sem Ask first, `allow` antes de `require_approval`, destrutiva sem `block`, todos sem `PATCH`;
  - ligar com todas as guardas → um `PATCH` e auditoria completa; desligar sem catálogo → sucesso;
  - rota `connector-enabled` sem token 401, token comum 403 e método inválido 405;
  - ícone local 200 `image/svg+xml`, tentativa de path traversal 404, arquivo desconhecido 404, POST 405;
  - script inline do painel compilado por `new Script(...)`;
  - curadoria: ícones existem, não têm `<script>` nem URL externa, métodos/riscos batem com o catálogo vivo, categorias de exclusão presentes e nenhum pacote libera o catálogo inteiro.

## Não-objetivos

- mergear ou implantar em produção nesta rodada (o merge e o deploy ficam para revisão seguinte);
- liberar o catálogo inteiro ou aceitar métodos fora da allow-list;
- criar conexão OAuth/API key ou segredo pelo Escritório;
- afrouxar Ask first, reclassificar escritas para destructive, tocar Stripe produção, caixa/domínio/DNS;
- expor prontuários ou dados clínicos ao CRM/agentes; alterar migração 021 ou a policy ELUS360;
- novo módulo/serviço: a mudança fica em `apps/platform-admin`, coberta pelo `Platform Admin CI` existente.
