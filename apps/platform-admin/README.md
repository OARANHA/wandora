# Wandora Platform Admin — Escritório do Aranha (painel de super admin)

Runtime privado Node.js 22 sem dependências externas.

## O que entrega

- **Painel de controle**: barra lateral, cabeçalho com a conta do superadmin, identidade visual da Wandora (papel #F8F4E8, tinta #09090B, ácido #D2E823), login em memória e formulário de login oculto após autenticar.
- **Empresas**: busca, filtro por saúde/pacote/status, ordenação, visão em tabela ou grade e semáforo de saúde com motivos.
- **Remediação de permissões de setores internos (Paperclip)**: config versionada `integrations/paperclip/agent-permissions/wandora-internal-sectors-v1.json` + CLI `scripts/remediate-paperclip-agent-permissions.mjs` (dry-run por padrão; `--apply` explícito; via oficial `PATCH /api/agents/:id/permissions`; valida empresa/agente/protegidos antes de escrever; falha fechado se permissão não for legível; evidência sanitizada e plano de rollback). A ficha mostra permissões reais, alerta resíduo `simple_default` do Paperclip e falha fechado quando a permissão não é legível (ADR 0436).
- **Ficha da empresa**: organograma (`reportsTo`), funcionários com **Ficha de identidade legível** para todo agente (funcionária visível no Core e agentes internos no Paperclip): quem é e a quem reporta, alma/instruções em texto legível com origem, pode/não pode, alerta de permissão excessiva em setor interno, modelo, ferramentas/plugins da empresa, estado real com motivos em linguagem simples (ex.: pausado, orçamento US$ 0,00, sem binding de setor no Core, sem motor), custo/uso e última atividade; sem bloco de TXT cru e sem escrita de alma no Escritório. Também exibe conectores liberados, aprovações pendentes, histórico de trabalho e custo/consumo por agente. Sob cada funcionária (agente raiz), a seção **Auxiliares internos** lista somente leitura os agentes da mesma empresa com `reportsTo` direto nela, com a mesma ficha legível, contador `x/2` e teto explícito (`AUXILIARY_CAP=2`). Vínculos inválidos (pai ausente/outra empresa, ciclo, profundidade > 1) ou snapshot sem `reportsTo` falham fechado como "não identificável", sem lista inventada (ADR 0433).
- **Financeiro (Stripe modo teste)**: quem pagou, quem atrasou, próxima cobrança, receita do mês e clientes/assinaturas. A chave precisa ser `sk_test_` ou `rk_test_` lida de arquivo; qualquer objeto `livemode != false` é rejeitado. Sem chave, a tela fica em estado pendente e nenhum Stripe é chamado.
- **Saúde ao vivo**: coletor automático periódico (padrão 60s) do Paperclip + disco do host, com alertas de empresa crítica, agente parado, conector quebrado, disco da VPS e cobrança atrasada.
- **Identidade obrigatória nas ações**: toda ação de controle exige ator operador válido `{subject, email}`; ator ausente, em formato string ou sem subject/email é recusado com `403 invalid-actor` antes de qualquer chamada de escrita e antes de gravar auditoria.
- **Ações de controle com auditoria append-only** (`audit.jsonl`): liberar/pausar empresa, trocar modelo do agente (allow-list do Core), ligar/desligar conector e aprovar escrita pendente. Escrita financeira exige confirmação explícita do Aranha (`aranhaConfirmed: true`) e é registrada como `approval.approve.financial`.
- **Journal do ELUS360 no toggle**: ativar/desativar o plugin ELUS360 também grava um evento `processed` no journal v1 `activation-state.json` (escrita atômica `0600` em arquivo temporário + `rename`). O journal é preparado antes do `PATCH` no Paperclip; se não puder ser lido/validado/escrito, o toggle falha fechado (503) sem fingir sucesso. Se a aplicação atômica falhar depois do `PATCH`, a conexão é revertida e o erro é auditado. Quem/quando continua no `audit.jsonl` (`company.plugin`, com `journalEventId`). Ver ADR 0445.
- **Pacotes de nicho v1**: catálogo versionado por segmento (`src/niche-packages.mjs`, schema 1) com prompt de nicho, slots de regra do dono sem valor, limites, escalonamento, upsell e compatibilidade; usa o pacote curado de ferramentas do segmento sem duplicar apps. A página `Plugins & pacotes` e a ficha da empresa mostram cards por pacote e, por empresa, a **capacidade efetiva** como interseção de pacote de nicho, pacote de ferramentas aplicado, plugins/conectores ligados, plano, regras do dono e teto de uso. Sem plano/regras/teto nem injeção na execução, a capacidade é sempre `false` (fail-closed) e **não existe botão nem rota de ativar/desativar pacote de nicho**; a UI explica o motivo e o que falta (ADR 0441).
- **Plugins & pacotes**: relação curada do catálogo vivo do Paperclip (v2026.1221.0: 101 conectores + plugin ELUS360) em 3 pacotes por segmento (elétrica/serviços, loja/comércio, clínica), com leitura, escrita opcional em Ask first, justificativa, métodos/riscos (S3/S4) e exclusões por categoria de risco (financeiro, infraestrutura, agregadores amplos, dados clínicos, envio de mensagens, engenharia, IA, método excluído). Cards com ícones reais do Paperclip servidos localmente, descrição em pt-BR, segmentos, risco, estado por empresa e ação ativar/desativar auditada onde existe mecanismo. Na ficha da empresa: aplicar pacote (teste, auditado), ativar/desativar plugin do pacote (`company.plugin`, auditado com quem/o quê/quando; ELUS360 exige catálogo revisado e as 4 escritas em Ask first), ligar/desligar conectores existentes (auditado; exige pacote aplicado, conector do pacote, método curado, catálogo não vazio e Ask first para escritas/bloqueio para destrutivas, senão falha fechado sem PATCH) e gerar checkout ELUS360 de teste por empresa. O catálogo inteiro nunca é liberado (default-deny); conexão OAuth/API key continua vindo do Paperclip, não é inventada pelo Escritório.
- **Projeção de identidade do Core (somente leitura, opcional)**: quando o par URL + token está configurado, o coletor busca o estado **simulado** de e-mail da funcionária e do canal do dono no Core, valida o contrato fail-closed e o encaixa em `identityServices` por empresa/agente. Só endereço `@simulado.wandora.invalid` do agente da própria empresa; nenhum telefone, credencial, PII, caixa real, vínculo real ou envio real. Qualquer falha (401/403, resposta inválida, dado fora do contrato) é ignorada e a ficha mostra **Não configurado** (ADR 0442).
- **Checkout ELUS360 (Stripe teste)**: `POST /internal/v1/platform/actions/elus360-checkout` cria sessão `mode=subscription` com `client_reference_id=<companyId>` e metadados `product=elus360`; o preço configurado é validado contra o produto ELUS360 em `livemode=false`. Na ficha da empresa, o superadmin pode marcar "Incluir perfil da empresa para provisionamento pós-pagamento (teste)" e preencher os campos do contrato de onboarding (pessoa, endereço, contato e fuso); o perfil vira metadados `prov_*` da sessão/assinatura Stripe e nunca é gravado na auditoria (só `provisioningProfile: true`). Sem o perfil, o comportamento legado de e-mail/convite permanece. Perfil inválido responde 400 `stripe-profile-invalid` antes do Stripe. A sessão é auditada; o pagamento de teste dispara o webhook real em `billing.wandora.com.br` que ativa o plugin, envia o convite e, com perfil, provisiona organização, perfil e Ana no Core.

## Rotas

- `GET /healthz`, `GET /readyz`
- `GET /` e `GET /admin`: painel (token de operador apenas em memória)
- `GET /assets/brands/<arquivo>.svg`: ícones de marca locais (allow-list de 5 SVGs do Paperclip, sem dado sensível)
- `POST /internal/v1/platform/auth/login`
- `GET /internal/v1/platform/session`
- `GET /internal/v1/platform/clients`
- `GET /internal/v1/platform/office` (snapshot + billing + alerts + disk + refresh + allowedModels)
- `GET /internal/v1/platform/audit?limit=200`
- `POST /internal/v1/platform/refresh`
- `POST /internal/v1/platform/actions/company-status`
- `POST /internal/v1/platform/actions/agent-model`
- `POST /internal/v1/platform/actions/connector-enabled`
- `POST /internal/v1/platform/actions/approval-approve`
- `POST /internal/v1/platform/actions/company-package`
- `POST /internal/v1/platform/actions/company-plugin`
- `POST /internal/v1/platform/actions/elus360-checkout`

Rotas de operador exigem JWT ES256 de subject na allow-list. Em standby (`WANDORA_PLATFORM_ADMIN_AUTH_ENABLED=false`) retornam 404.

**Service token do Cloudflare Access (Atlas, somente leitura)**: quando `WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN`, `WANDORA_CLOUDFLARE_ACCESS_AUDIENCE` e `WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS` estão completos, o servidor valida o header `Cf-Access-Jwt-Assertion` com as chaves públicas oficiais do time (`https://<time>.cloudflareaccess.com/cdn-cgi/access/certs`), RS256, `iss`, `aud`, janela de tempo, `type=app`, `sub` vazio e `common_name` (Client ID) na allow-list. O Client Secret nunca chega ao backend nem ao Git: quem o envia ao Cloudflare é o cliente (Atlas). Identidade de service token só lê (`GET`) as mesmas rotas de superadmin; qualquer outro método é negado com `403 service-token-read-only` e auditado como `service-token.write.denied`. Cada leitura de rota protegida grava auditoria append-only com ator `atlas-service-token` (`service-token.<rota>.read`); sem arquivo de auditoria gravável a leitura falha fechada com `503 audit-unavailable`. Header cru `CF-Access-Client-Id`/`CF-Access-Client-Secret` nunca é aceito como identidade. Configuração parcial falha no start; sem as três variáveis, o caminho de service token fica desligado e só a autenticação de operador existente vale. O app Access do caminho `/escritorio` precisa ser dedicado (não usar a política do app raiz `control.wandora.com.br`, que cobre o Paperclip); passo a passo em `docs/operations/cloudflare-access-atlas-escritorio-v1.md`.

## Variáveis

Obrigatórias com auth ligada: `WANDORA_AUTH_JWKS_URL`, `WANDORA_AUTH_ISSUER`, `WANDORA_AUTH_AUDIENCE`, `WANDORA_AUTH_PUBLISHABLE_KEY_FILE`, `WANDORA_PLATFORM_OPERATOR_SUBJECTS_FILE`.

Service token do Cloudflare Access (opcionais, todas juntas): `WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN` (ex.: `https://curly-morning-9c97.cloudflareaccess.com`), `WANDORA_CLOUDFLARE_ACCESS_AUDIENCE` (AUD do app Access dedicado ao caminho `/escritorio`) e `WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS` (um ou mais Client IDs permitidos, separados por vírgula; identificador, nunca o secret).

Coletor/ações/estado:

- `WANDORA_PLATFORM_ADMIN_CLIENTS_FILE`: snapshot inicial/semente.
- `WANDORA_OFFICE_DATA_DIR`: diretório gravável para `office-snapshot.json`, `billing-test.json` e `audit.jsonl`.
- `WANDORA_PAPERCLIP_API_BASE`: ex. `http://wandora-paperclip:3100`.
- `WANDORA_PAPERCLIP_AUTH_FILE`: auth.json de operador montado read-only.
- `WANDORA_OFFICE_REFRESH_MS`: intervalo do coletor (10000–3600000, padrão 60000).
- `WANDORA_HOST_DATA_PATH`: caminho montado read-only no mesmo sistema de arquivos da VPS para leitura de disco (ex. `/host-data`).
- `WANDORA_STRIPE_TEST_SECRET_KEY_FILE`: arquivo com chave secreta de teste do Stripe (opcional; sem ele o financeiro fica pendente).
- `WANDORA_STRIPE_API_BASE`: padrão `https://api.stripe.com` (testes usam mock).
- `WANDORA_STRIPE_ELUS360_PRICE_ID`: preço recorrente de teste do produto ELUS360; sem ele o botão de checkout fica indisponível.
- `WANDORA_ELUS360_CHECKOUT_SUCCESS_URL` / `WANDORA_ELUS360_CHECKOUT_CANCEL_URL`: URLs HTTPS de retorno do Checkout (padrão no Escritório).
- `WANDORA_CORE_IDENTITY_SERVICES_URL` / `WANDORA_CORE_IDENTITY_SERVICES_TOKEN_FILE`: projeção somente leitura opcional do Core (`http://wandora-core:8788/internal/v1/office/identity-services` + arquivo absoluto com token de serviço `Bearer`). Sem o par, a ficha segue em **Não configurado**; o token nunca vai para snapshot, log ou resposta.
- `WANDORA_ELUS360_ACTIVATION_STATE_FILE`: caminho absoluto do journal v1 do ELUS360 montado no container (ex.: `/run/elus360-activation/activation-state.json`). Obrigatório para ativar/desativar o plugin ELUS360 pelo Escritório; sem ele o toggle falha fechado com 503 `elus360-journal-not-configured` e não altera o Paperclip. O diretório precisa ser gravável para a troca atômica; em produção o overlay `compose.auth.yaml` monta `WANDORA_ELUS360_ACTIVATION_DATA_HOST_DIR` em `/run/elus360-activation`.

## Snapshot e custódia

- `scripts/remediate-paperclip-agent-permissions.mjs --config <arquivo> --api-base <url> --auth-file <auth.json> [--apply] [--evidence <arquivo>]`: sem `--apply` só planeja; com `--apply` aplica apenas o PATCH oficial de permissões nos agentes-alvo da config, relê o estado e sai com código 2 se restar resíduo efetivo. Nunca imprime nem grava o token; o auth file usa o mesmo formato do operador.
- `scripts/reconcile-elus360-journal.mjs [--journal <arquivo>] [--api-base <url>] [--auth-file <auth.json>] [--audit-file <audit.jsonl>] [--apply --actor-subject <subject> --actor-email <email>]`: reconciliação histórica do journal v1 do ELUS360 contra o estado vivo do Paperclip (ADR 0446). Sem `--apply` é somente dry-run e não escreve journal nem auditoria; lista divergências (habilitada sem evento, journal `active` com conexão desabilitada, journal `inactive` com conexão habilitada) e ambiguidades. Com `--apply` exige ator e auditoria, grava eventos `processed` com `source=reconcile` pelo mesmo escritor atômico do toggle e nunca apaga histórico; qualquer ambiguidade (journal inválido/empate, múltiplas conexões, estado vivo inválido) aborta sem escrita e sai com código 2.

O coletor lê somente `GET` do Paperclip (empresas, agentes, conexões com `sourceTemplateKey` e `connectionMethodKey`, tarefas recentes, dashboard, aprovações pendentes e runtime-state por agente). O snapshot inclui `hierarchyObservable` por empresa, verdadeiro apenas quando todos os agentes válidos expõem `reportsTo` com valor seguro; caso contrário o Escritório mostra auxiliares como não identificáveis. Não grava token, `secretId`, senha ou valor de chave; o loader rejeita campos secretos (`secretId`, `accessToken`, `password` etc.). Ações leem o token do operador do arquivo montado a cada chamada e nunca o expõem em resposta, log ou auditoria. A ação `connector-enabled` grava em auditoria empresa, conector, app, método, antes/depois e resumo das guardas de catálogo (sem argumentos ou segredos).

## Docker / ingress

O container roda sem portas publicadas, `read_only`, `cap_drop: ALL`, `no-new-privileges`; o bridge `wandora-control-bridge` encaminha `/escritorio/` para `http://wandora-platform-admin:8790/` pela rede `wandora-operator`, atrás do Cloudflare Access de `control.wandora.com.br`. Para o coletor e as ações, o container entra na rede `wandora-core` e recebe o auth do operador read-only; o estado fica em volume/diretório montado em `/data`.
