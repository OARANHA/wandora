# ADR 0477 — Cópia controlada da credencial de modelo da Wandora para empresas novas

- Status: **PR candidato / sem merge e sem deploy**
- Data: 2027-01-02
- Escopo: implementar a decisão autorizada pelo Aranha para que cada empresa nova receba, no provisionamento ELUS360, uma custódia própria da chave DeepInfra da Wandora no cofre do Paperclip, sem expor o valor e sem ativação sem credencial.

## Decisão

1. A empresa nova continua Fail-closed: a Ana só é preparada/ativada depois de existir na custódia do Paperclip daquela empresa exatamente um segredo ativo `wandora.model-api-key`, vinculado à Ana por `secret_ref`.
2. Se a empresa já tiver segredo ativo `wandora.model-api-key`, ele é reutilizado; não há segunda cópia, rotação ou sobrescrita.
3. Se a empresa ainda não tiver o segredo e o ativador tiver a fonte controlada configurada (`WANDORA_MODEL_SOURCE_KEY_FILE`, montada read-only pelo overlay `compose.model-credential-source.yaml`), o ativador lê o valor apenas em memória e cria o segredo `wandora.model-api-key` no cofre da empresa via API oficial do Paperclip (`provider=local_encrypted`, `managedMode=paperclip_managed`), confirmando por leitura de metadados que existe exatamente um segredo ativo com o ID criado.
4. Sem fonte controlada configurada, a empresa sem segredo continua falhando fechado com `model-credential-missing` antes de criar/preparar/ativar a Ana. Fonte inválida, falha de criação ou falha de confirmação deixam o provisionamento bloqueado (`failed`/`pending_model_credential`) sem ativar a Ana; o retry é idempotente e converge.
5. O valor da chave nunca é impresso, persistido em estado, incluído em resposta/erro/log, enviado ao Git ou colocado em variável de ambiente; o arquivo-fonte é montado somente no serviço de ativação, read-only, com permissão restrita no host.

## Evidência e limites

- Testes de ativação cobrem: cópia para empresa sem segredo, reutilização sem duplicar, falha de criação/confirmação sem ativar a Ana, fonte inválida fail-closed e ausência do valor/secretId em estado/resultado/erro.
- Validação de compose garante o mount read-only e a ausência do valor no render.
- Nenhuma chamada real a Stripe, DeepInfra ou Paperclip de produção foi feita por este PR; a prova em produção da empresa de teste é executada no round de deploy com autorização própria do Aranha.
