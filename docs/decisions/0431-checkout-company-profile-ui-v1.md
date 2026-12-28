# 0431 — Perfil da empresa no checkout de teste do Escritório

- Status: **Proposta no PR da UI de coleta do perfil no checkout (teste); sem deploy nem Stripe de produção**
- Data: 2026-12-28
- Estende: ADR 0422 (provisionamento pós-checkout em modo teste) e ADR 0416 (checkout ELUS360 por empresa)

## Contexto

O ADR 0422 fechou o provisionamento pós-checkout em modo teste, mas deixou a **UI de coleta do perfil** fora do escopo. A ação `POST /internal/v1/platform/actions/elus360-checkout` já aceitava `companyProfile` e o Stripe já recebia os metadados `prov_*`; porém o painel do Escritório só tinha o campo de e-mail, então o fluxo real não coletava o perfil necessário para o webhook criar organização, perfil e Ana no Core.

## Decisão

1. **Coleta explícita e opcional na ficha da empresa.** A linha de checkout do plugin ELUS360 no Escritório ganha a opção "Incluir perfil da empresa para provisionamento pós-pagamento (teste)". Desmarcada, o checkout mantém o comportamento legado (apenas `customerEmail` opcional). Marcada, o formulário coleta os campos aceitos pelo contrato de provisionamento: `organizationDisplayName`, `entityType` (`pj`/`pf`), `legalName`, `taxId`, `responsibleName`, `contactEmail`, `phone`, `postalCode`, `addressLine1`, `addressNumber`, `addressComplement` (opcional), `district`, `city`, `stateCode`, `website` (opcional), `businessSegment` (opcional) e `timezone`.
2. **Validação em duas camadas.** O painel bloqueia campos obrigatórios vazios e e-mail de contato inválido antes de chamar o servidor, sem ecoar o valor digitado em mensagens ou toasts. O servidor continua validando o perfil pelo contrato já existente em `src/stripe.mjs`; `stripe-profile-invalid` passa a responder **400** com mensagem segura ("Perfil da empresa inválido para o checkout.") em vez de 502.
3. **Sem PII na auditoria ou na resposta.** A auditoria continua registrando apenas `provisioningProfile: true`; o perfil não é devolvido em respostas, logs ou audit. A resposta do checkout continua expondo só sessão/URL/valor/ciclo do Stripe teste.
4. **Modo teste preservado.** `customerEmail` é derivado de `contactEmail` quando o perfil é enviado; o e-mail antigo fica desabilitado enquanto o perfil está incluído. Ação continua exigindo chave `sk_test_`/`rk_test_`, preço e produto `livemode=false`, e nada disso muda a policy ELUS360 nem a migração 021.

## Fora do escopo

Stripe de produção, deploy automático, envio externo real, caixa de e-mail da funcionária, persistência do perfil no Platform Admin além dos metadados Stripe e do provisionamento no Core, ou redesenho da página de plugins/pacotes.

## Verificação

- `apps/platform-admin/test/v3-dashboard.test.mjs`: o HTML do painel contém o formulário e os marcadores do perfil; a rota HTTP envia `metadata[provisioning_version]=elus360-v1` e `prov_*` quando o perfil é informado; auditoria e resposta não contêm PII; perfil inválido responde 400 `stripe-profile-invalid` antes de chamar o Stripe; o checkout sem perfil continua sem metadados `prov_*`.
- Suíte completa do Platform Admin (`node --check` + `node --test`) verde no Node 22.23.2, igual ao CI.
