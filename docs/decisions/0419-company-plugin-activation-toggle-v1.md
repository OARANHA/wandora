# ADR 0419 — Ativar/desativar plugins por empresa no Escritório, com auditoria e Ask first

- Status: **IMPLEMENTADO EM CÓDIGO / TESTES LOCAIS VERDES**
- Data: 2026-12-27
- Estende: ADR 0415 (painel super admin v3), ADR 0416 (pacotes de plugins e checkout ELUS360)

## Decisões

1. **Ação própria de plugin por empresa**: `POST /internal/v1/platform/actions/company-plugin` recebe `{ companyId, pluginSlug, enabled }` e só aceita plugins do tipo `plugin` presentes no pacote do segmento **aplicado** à empresa (`company-package`). Sem pacote aplicado, responde `409 package-not-assigned`; plugin fora do pacote, `400 plugin-not-in-package`. Hoje o único plugin de pacote é o ELUS360 (`plugin-77616e646f72612e656c75733336302d7631-elus360`), presente em **todos** os três pacotes curados.
2. **Ativação e desativação reais**: a ação localiza a conexão gerenciada da empresa cujo `sourceTemplateKey` é o slug do plugin (`/api/companies/:id/tools/connections`) e altera somente `enabled` via `PATCH /api/tool-connections/:id`. Sem conexão, falha fechado com `409 plugin-connection-missing`; com **mais de uma conexão não arquivada** para o mesmo `sourceTemplateKey`, falha fechado com `409 plugin-connection-ambiguous` sem chamar `PATCH` (arquivadas continuam ignoradas). Para ELUS360 a criação da conexão continua vindo do checkout de teste pago + webhook real, ou o conector externo entra pelo fluxo OAuth/API key do Paperclip. Arquivadas não são tocadas.
3. **Escrita sensível permanece em aprovação**: ao **ativar** o ELUS360, o serviço lê o catálogo da conexão e exige exatamente a superfície revisada (8 leituras + 4 escritas, sem ferramenta destrutiva ou inesperada). Qualquer entrada de catálogo sem nome de ferramenta não vazio (`toolName`/`name`) invalida o catálogo com `409 plugin-catalog-invalid`, mesmo que a contagem das demais ferramentas coincida; ferramenta duplicada também é rejeitada. Depois lê `/api/companies/:id/tools/policies` exigindo uma política `require_approval` habilitada para cada uma das 4 escritas (`elus360_assign_conversation`, `elus360_create_task`, `elus360_update_lead`, `elus360_move_lead_stage`). Se faltar qualquer guarda, responde `409 plugin-approval-guard-missing` sem chamar o Paperclip. Desativar só reduz capacidade.
4. **Auditoria com quem, o quê e quando**: cada chamada grava `action: company.plugin` em `audit.jsonl` com `actor.subject`/`actor.email`, `at` ISO, `target` (empresa, plugin, connectionId), `summary` e `before`/`after` (`enabled`, `status`, `approvalGuards`, `changed`). O sanitizador existente continua removendo `secretId` e o token nunca entra em auditoria, resposta ou log.
5. **Interface do Escritório**: na ficha da empresa, o item ELUS360 do pacote mostra `ELUS360 ativo`/`ELUS360 desligado` corretamente, botões `Desativar plugin`/`Ativar plugin` após o pacote estar aplicado (antes disso indica `aplique o pacote para controlar`) e modal que declara a manutenção das 4 escritas em Ask first. No catálogo global de pacotes não há botão de ação.
6. **Sem novo módulo sem CI**: a mudança fica em `apps/platform-admin`, coberta pelo `Platform Admin CI` existente (`npm run verify`, build da imagem, smoke standby, fronteiras Compose) e pelos asserts de rota/UI/testes unitários adicionados.

## Não-objetivos

- criar conexão de plugin sem pagamento/segredo ou contornar o webhook do checkout;
- desligar globalmente um plugin do host (afeta outras empresas) em vez da conexão da empresa;
- expor/alterar segredos (`bridgeToken` continua `secret_ref` no Paperclip);
- afrouxar Ask first, escrita financeira ou Stripe produção.
