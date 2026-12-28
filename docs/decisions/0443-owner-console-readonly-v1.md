# ADR 0443 — Console do dono somente leitura v1 (painel inicial em linguagem simples)

- Status: **IMPLEMENTADO EM CÓDIGO / PR ABERTO SEM MERGE E SEM DEPLOY**
- Data: 2026-12-28
- Base: `main` `929a1f524ad39841e0ecd52a593fdec22e6a6806` (merge do #447)
- Estende: revisão das três áreas (dono, admin da empresa, área do cliente) de 2026-12-27

## 1. Problema

A revisão das três áreas marcou a área do cliente como **RED** em linguagem e jornada para o dono leigo:

- a página inicial já mostrava dados reais, mas misturava termos de engenharia e não respondia de forma direta “quem trabalha comigo, o que ela fez, o que espera minha decisão e qual é meu plano”;
- **Aprovações** depende de flag/ponte desligadas em produção; a atenção humana real está em **Trabalho** e precisa aparecer de forma simples no painel sem prometer envio real;
- **plano/ELUS360** não tem fonte canônica no Core do cliente: não existe coluna/tabela de plano ou assinatura no banco do Core; o checkout é somente Stripe teste no Escritório e o plugin ELUS360 vive no Paperclip. Inventar plano, preço ou botão de cobrança seria mentira e escrita financeira;
- não há valor em criar botões de ação antes de existir backend seguro: a primeira fatia vendável é **somente leitura**.

## 2. Decisão

Entregar a menor fatia vendável e segura do console do dono, em um PR:

1. **Core**: rota interna autenticada `GET /api/v1/organizations/:organizationId/owner-console`, somente leitura, escopada a uma empresa e a um membro ativo.
2. **Web**: a página inicial (`/`) passa a consumir apenas essa rota e exibe, em linguagem simples:
   - **Sua funcionária** (nome, papel, modo supervisionado, ativa/pausada);
   - **O que ela fez** (últimos trabalhos reais da empresa, com estado e prévia segura do resultado);
   - **Aprovações pendentes** (o que está em atenção humana no Core, com contato e prévia da proposta; nenhum botão de aprovar/enviar);
   - **Plano e ELUS360** como **não informado/não configurado** (fail-closed), sem valor, sem preço, sem botão.
3. **Sem escrita**: a fatia não cria rota de escrita, não altera aprovações, não envia mensagens, não chama Stripe, não mexe em plano, preço, governança de IA, migração 021 ou policies ELUS360.

## 3. Contrato do `owner-console`

Resposta 200 (estrita, sem PII/segredo/provider):

```json
{
  "company": { "id": "uuid", "name": "Nome da empresa", "role": "owner|admin|member" },
  "employees": [{ "id": "uuid", "name": "Ana", "role": "commercial-assistant", "status": "active|paused", "autonomy": "supervised" }],
  "recentWork": [{ "id": "uuid", "employeeId": "uuid", "employeeName": "Ana", "title": "...", "state": "review-ready", "result": { "summary": "..." }, "updatedAt": "iso" }],
  "pendingApprovals": [{ "workItemId": "uuid", "employeeName": "Ana", "contactLabel": "...", "proposalSummary": "...|null", "updatedAt": "iso" }],
  "plan": { "state": "not-configured" }
}
```

- `recentWork` lê `wandora_private.digital_employee_work_operations` da própria empresa; o estado segue o mesmo mapa de `DigitalEmployeeWorkState` usado em Trabalho.
- `pendingApprovals` lê `wandora.work_items` com `status = 'attention-required'` e a proposta mais recente em `wandora.work_proposals` da mesma empresa; resumo limitado para leitura simples.
- `plan.state` é sempre `not-configured` hoje: o Core não guarda plano/ELUS360 do cliente. Quando existir fonte canônica, uma fatia própria define o contrato; até lá a UI mostra o estado fail-closed.
- Qualquer método diferente de GET → 405; organização fora do UUID → 404; serviço ausente → 404; sem token/token inválido → 401; empresa sem vínculo ativo (ou suspensa) → 403.

## 4. Isolamento e permissões

- A rota autentica pelo verificador humano existente (JWT Supabase) e exige que a sessão contenha **exatamente** a empresa pedida (`HumanAccessError('forbidden')` caso contrário).
- Dentro de transação `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`, faz `set_config('wandora.organization_id', $1, true)` e reconfere vínculo ativo em `wandora.memberships`/`wandora.organizations`; todas as consultas usam a mesma organização e nunca enumeram dados de outra empresa.
- O handler reaproveita o contrato humano existente: `HumanAuthError` → 401; `HumanAccessError` → 403. O nginx do app encaminha somente a rota exata com UUID, preservando `Authorization` e removendo `Cookie`; `/api/` genérico continua fechado (404).
- A UI valida fail-closed o envelope: exige que `company.id` seja igual à empresa ativa selecionada; resposta 401/403/erro ou envelope inválido não exibe nenhum dado; `recentWork` com `employeeId` fora da lista de funcionárias da própria resposta é descartado.
- Testes:
  - rota unitária: GET canônico, POST 405, UUID inválido 404, serviço ausente 404, outra empresa 403 sem snapshot;
  - integração com Postgres real: duas empresas fixture com funcionária, trabalho e aprovação; empresa A só vê A; empresa B → 403; token inválido → 401; identidade não vinculada → bloqueada; vínculo suspenso → 403; escopo de sessão volta a `null`;
  - Web: `verify-owner-console-v1.mjs` testa load/normalize com 401/403, empresa errada no payload, dados de outra empresa fora do contrato e ausência de métodos de escrita; CI verifica o encaminhamento nginx da rota sem cookie.

## 5. O que fica fora (não fazer nesta fatia)

- Plano/ELUS360 real, preço, cobrança, Stripe (inclusive teste) no app do cliente; qualquer escrita financeira.
- Aprovar/recusar/enviar mensagens pelo painel; botão de envio real; ponte de aprovações Paperclip; e-mail/WhatsApp reais.
- Escrita em qualquer tabela; migração nova; mudança na migração 021 ou nas policies ELUS360.
- Gestão de usuários, convites, edição de perfil da empresa, pausar/remover funcionária ou administração de plugins no console do cliente.
- Deploy: o painel só é anunciado após merge e janela de deploy próprios. Até lá permanece **Em revisão**.

## 6. Ordem das próximas fatias (desenho executável)

1. **Fonte canônica de plano/ELUS360**: tabela/visão e rota de leitura no Core alimentadas pelo provisionamento de teste/auth real; só então o cartão deixa de dizer “não informado” e mostra o estado real sem escrita.
2. **Aprovações no painel com decisão**: habilitar ponte com flags/credenciais próprias, ação explícita com confirmação humana e trilha de auditoria; hoje a ação existente continua em Trabalho.
3. **Admin da empresa no app**: membros/papéis, perfil editável, pausar/remover funcionária e canais, cada um com PR e autorização próprios.
4. **Checkout → onboarding automático**: fechar a lacuna de provisionamento pós-compra já registrada no changelog.
