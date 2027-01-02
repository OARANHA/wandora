# ADR 0474 — Cadastro guiado da Ana: intake cria empresa e reusa a ação auditada de link de pagamento

- Status: **EM REVISÃO (PR aberto, empilhado sobre o PR #490; sem merge e sem deploy)**
- Data: 2027-01-02
- Base: `fix/post-purchase-payment-link-pt-invite` `16d2c4a4edd463a6bf79c6d63dc384619dd5f07f` (PR #490)
- Estende: ADR 0416 (checkout por empresa), ADR 0422 (provisionamento pós-compra), ADR 0473 (link de pagamento por empresa)

## 1. Contexto

A porta de entrada pública da Wandora pede que a visitante responda três perguntas com a Ana (nome, nome da empresa, e-mail) e receba o link de pagamento já amarrado à empresa criada. O PR #490 trouxe a ação auditada `elus360-payment-link`, mas ela exige uma empresa existente e autenticação de operador; o site público não pode guardar credencial de operador do Paperclip nem chamar uma rota interna sem autenticação própria.

## 2. Decisão

1. **Nova rota interna de intake no Platform Admin:** `POST /internal/v1/platform/intake/elus360-hire`, habilitada somente com `WANDORA_HIRE_INTAKE_TOKEN_FILE` (arquivo absoluto, token com 24+ caracteres, comparação em tempo constante via SHA-256 + `timingSafeEqual`) e com a autenticação de operador do Platform Admin ligada. Sem token válido responde `401`; em standby responde `404`. O ator auditado é fixo (`wandora-site-intake` / `site-intake@wandora.local`).
2. **Criação da empresa pelo caminho oficial:** `POST /api/companies` no Paperclip com apenas `{ "name": companyName }`, usando o token de operador já em custódia do Platform Admin. Nome, pessoa e e-mail são validados no servidor (limites, controle de caracteres, e-mail e honeypot `website` vazio). Nenhum PII (nome, empresa, e-mail) vai para auditoria, resposta ou ledger local.
3. **Reuso literal da ação auditada do PR #490:** depois de criar a empresa, o intake chama `createElus360PaymentLink` (a mesma ação `company.payment-link.elus360` do PR #490) com `pricePlan: 'funcionario'`, que usa o preço de teste configurado em `WANDORA_STRIPE_FUNCIONARIO_PRICE_ID`, valida `livemode=false`, ciclo mensal, valor exato **R$ 297,00/mês** (`29700` centavos) e produto `Funcionário Digital`/`ELUS360`, e mantém `metadata[product]=elus360` e `metadata[paperclip_company_id]` para o webhook de ativação já auditado. A URL retornada continua recebendo `?client_reference_id=<companyId>`.
4. **Idempotência sem retry cego:** o intake persiste um ledger atômico `hire-intake.json` (modo `0600`) em `WANDORA_OFFICE_DATA_DIR` por `Idempotency-Key`/`requestKey`. Replay concluído devolve o mesmo resultado sem chamar Paperclip ou Stripe; um `creating` sem empresa configurada falha fechado (`409 hire-intake-in-progress`) para não duplicar empresa; uma empresa já criada com link pendente reaproveita o `companyId` e só tenta gerar o link. Preço divergente é validado **antes** de criar empresa.
5. **Auditoria:** a criação da empresa grava `company.hire.elus360` (alvo na empresa, `after` só com `companyId`, `plan`, `testMode`); o link continua gravando `company.payment-link.elus360` (com `plan: 'funcionario'` quando aplicável). O histórico por empresa traduz a nova ação em linguagem leiga.
6. **Sem deploy nesta fatia:** a ativação em produção fica PENDENTE e exige um overlay de rede privada entre o site e o Platform Admin, o token de intake em arquivo (0600) e `WANDORA_STRIPE_FUNCIONARIO_PRICE_ID` apontando para o preço de teste de R$ 297/mês. O overlay de exemplo está em `infra/stacks/platform-admin/compose.intake.yaml`; o site precisa receber `WANDORA_HIRE_INTAKE_URL` apontando para a rota interna e o mesmo token em arquivo.

## 3. Verificação local (Node 22.23.2; nada executado na VPS da Wandora)

- `apps/platform-admin`: `npm run verify` → **99/99** testes verdes, incluindo os 3 novos de `test/hire-intake.test.mjs`: criação + link R$ 297/mês + metadados + `client_reference_id` na URL + replay idempotente sem PII; recusa de token/payload/honeypot/preço divergente/ledger ambíguo sem efeito; leitura de config por arquivo.
- O teste usa Paperclip e Stripe simulados por `fetchImpl`; nenhuma chamada real ao Stripe, nenhuma cobrança, nenhum deploy.

## 4. Pendências honestas

- **Real Stripe test / Paperclip:** PENDENTE de deploy e configuração do preço de teste de R$ 297/mês e do token de intake; a prova desta rodada é local com mocks.
- **Merge/deploy:** exigem autorização exata do Aranha. Este PR está empilhado sobre o PR #490 (base `fix/post-purchase-payment-link-pt-invite`); após o merge do #490, rebasear/retargetar para `main` mantém apenas os commits deste intake.
- **Rede privada:** o site público e o Platform Admin precisam compartilhar uma rede interna (`wandora-hire` no overlay de exemplo) para chamar a rota sem expô-la na internet; nenhuma alteração de infraestrutura foi aplicada.

## 5. Rollback

Reverter o commit. Nenhuma migração, segredo, imagem, banco ou estado de produção foi alterado; o ledger local só existe no diretório de mocks dos testes.
