# ADR 0473 — Link de pagamento por empresa, convite em português e login sem erro antes da empresa

- Status: **EM REVISÃO (PR aberto; CI no SHA exato registrado no relatório da rodada; sem merge e sem deploy)**
- Data: 2027-01-02
- Base: `main` `c68d07e91475e5fcf1ade1b99f2395c2e4dc446d`
- Estende: ADR 0416 (checkout ELUS360 por empresa), ADR 0422 (provisionamento pós-compra), ADR 0431 (perfil no checkout)

## 1. Contexto

O E2E de 02/01/2027 em modo teste fechou o diagnóstico em três bloqueios de produto/infra:

1. o **Payment Link compartilhado** do Stripe (`plink_...`) não carrega `client_reference_id` nem `metadata.product`; o webhook real responde `422 company-reference-missing` e nenhuma empresa/convite/Ana é criado;
2. o **provisionamento pós-compra** está implementado na `main` (ADR 0422), com overlays e segredo já em custódia do host, mas está desligado em produção (o ativador em produção não expõe `provisioningConfigured` e a rota do Core responde `404`);
3. o **convite** chega em inglês pelo template padrão do Supabase Auth e o **login** de uma conta ainda sem empresa mostra o erro "Esta conta ainda não foi vinculada a uma empresa Wandora." em vez de levar ao cadastro da empresa.

## 2. Decisão

1. **Link de pagamento por empresa (Payment Link) no Platform Admin.** Nova ação autenticada e auditada `POST /internal/v1/platform/actions/elus360-payment-link` cria um **Payment Link reutilizável** em modo teste via `POST /v1/payment_links`, com o mesmo preço/produto validado do checkout ELUS360 (`livemode=false`, preço ativo recorrente, produto ELUS360) e o mesmo contrato de metadados:
   - `metadata[paperclip_company_id]`, `metadata[product]=elus360` e os mesmos campos em `subscription_data.metadata` (o Stripe copia os metadados do Payment Link para a Checkout Session e para a assinatura);
   - com perfil da empresa, `metadata[provisioning_version]=elus360-v1` e os campos `prov_*` divididos (≤500 chars), idênticos ao checkout (ADR 0422/0431);
   - a URL retornada recebe `?client_reference_id=<companyId>` (parâmetro oficial de URL do Payment Link), para o webhook extrair a empresa sem recusar;
   - o e-mail de contato do perfil não entra na URL, na auditoria ou na resposta; o cliente deve pagar com o mesmo e-mail do perfil (o contrato de provisionamento continua fail-closed em divergência de e-mail);
   - a auditoria registra `company.payment-link.elus360` apenas com IDs/valores/ciclo e `provisioningProfile: boolean`, sem PII.
   - O botão "Gerar link de pagamento (teste)" fica ao lado do checkout na ficha da empresa no Escritório, reutilizando o mesmo formulário de perfil.
2. **Convite de primeiro acesso em português (PT-BR).** O Supabase Auth (GoTrue v2.196.0) busca o corpo do e-mail por URL (`GOTRUE_MAILER_TEMPLATES_INVITE`). O template `apps/web/public/email/invite.html` é servido pelo próprio Web em `https://app.wandora.com.br/email/invite.html` (o `COPY public` no Dockerfile web passa a incluí-lo) e o overlay `infra/stacks/supabase/docker-compose.wandora.yml` define:
   - `GOTRUE_MAILER_SUBJECTS_INVITE: "Seu acesso à Wandora"`;
   - `GOTRUE_MAILER_TEMPLATES_INVITE: https://app.wandora.com.br/email/invite.html`.
   O template usa `{{ .ConfirmationURL }}` e mantém o fluxo de convite/primeira senha intacto; nenhum segredo ou domínio novo é criado.
3. **Login sem erro antes de ter empresa.** `LoginPage.tsx` passa a navegar para `/work` também quando o estado é `unlinked`; o `SessionGate` em `/work` renderiza o cadastro oficial da empresa (`CompanyOnboardingPage`) sem exibir a mensagem de erro de vínculo no login.
4. **Provisionamento pós-compra.** Nenhuma mudança de contrato é necessária nesta fatia: o código da `main` já cria organização, perfil, membership, elegibilidade e Ana ativa e vincula a conexão ELUS360 à Ana gerenciada (ADR 0422, E2E de 28/12/2026 verde). A implantação em produção continua **PENDENTE de autorização exata do Aranha** para: publicar/carregar a imagem nova do ativador (a `v1-d2fe2136` em produção não tem o provisionamento), aplicar os overlays `infra/stacks/core/compose.elus360-provisioning.yaml` e `infra/stacks/elus360-activation/compose.provisioning.yaml` com o segredo já existente no host (`/opt/wandora/stacks/elus360-activation/secrets/elus360_provisioning_secret`, 0600, custódia; valor nunca vai para Git/chat/log) e recriar `supabase-auth` (template PT) e o Web (template estático). Nada disso foi executado nesta rodada.

## 3. Verificação local (Node 22.23.2; nada executado na VPS da Wandora)

- `apps/platform-admin`: `npm run verify` → **96/96 testes verdes**, incluindo link com `client_reference_id` na URL, metadados `product/provisioning_version/prov_*` no link e na assinatura, rejeição de `livemode=true`, ação HTTP, auditoria sem PII e botão no painel.
- `integrations/paperclip/elus360-activation-v1`: `node --test` → **28/28 testes verdes** (ativação, convite único, HMAC, provisionamento Core, vínculo à Ana e idempotência).
- `apps/web`: `npm run typecheck` e `npm run build` (todos os verificadores + `verify-invite-email-template.mjs` + `verify-company-profile-onboarding-v1.mjs`) → exit 0; `dist/email/invite.html` presente no build.
- **Stripe teste real:** link `plink_1UtIB3KeXjNxm2fwH1hhojvz` criado com a função nova para a empresa de teste `412a5ffc-…`, `livemode=false`, R$ 219,00/mês; conferido por `GET /v1/payment_links/:id` com `metadata` e `subscription_data.metadata` completos (`product=elus360`, `provisioning_version=elus360-v1`, `prov_*`); **desativado em seguida** (`active=false`), sem pagamento e sem cobrança.
- CI: workflows `Platform Admin CI`, `Web CI` e `ELUS360 Plugin CI` passam a validar o template estático servido pelo Web e a configuração PT-BR do Supabase Auth.

## 4. Limites e pendências honestas

- **Sem merge e sem deploy.** O E2E compra → convite → login → onboard 1–5 → Ana trabalhando continua **PENDENTE** até: (a) merge/deploy deste PR e do PR #488 (passos 4–5 do onboarding), (b) ativação autorizada do provisionamento no Core/ativador, (c) deploy do Web e do `supabase-auth` para o template PT.
- Os Payment Links estáticos do site público (`CHECKOUT.elus360`/`funcionario`) continuam sem referência de empresa; o fluxo direto sem operador ainda exige uma etapa de criação da empresa antes do pagamento (ou um link gerado por empresa no Platform Admin, que é o que este PR entrega).
- O link gerado não pré-preenche o e-mail no Stripe (para não colocar PII na URL/resposta); o cliente precisa pagar com o e-mail de contato do perfil quando o perfil for incluído.
- Sem alteração de Stripe de produção, preço, produto, banco, Core, Paperclip, Portainer ou DNS.

## 5. Rollback

Reverter o commit/branch. Nenhuma migração, segredo, imagem ou estado durável foi alterado; o link de teste criado na verificação foi desativado no próprio Stripe de teste.
