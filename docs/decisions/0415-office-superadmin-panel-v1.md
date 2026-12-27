# ADR 0415 — Escritório do Aranha como painel de super admin (v3)

- Status: **ACEITO / EM IMPLANTAÇÃO**
- Data: 2026-12-27
- Escopo: evoluir o Platform Admin somente leitura para painel de controle profissional com ficha da empresa, Stripe em modo teste, saúde ao vivo, ações auditadas e alertas.

## Decisões

1. **Sem dependências externas**: o app continua Node.js puro (sem npm), com módulos novos `stripe.mjs`, `refresh.mjs`, `health.mjs`, `actions.mjs`, `audit.mjs`. O build leve reutiliza a imagem base `node:22.23.2-bookworm-slim` já presente na VPS; nenhum build pesado ou instalação de pacotes na VPS.
2. **Coletor ao vivo dentro do runtime**: o Platform Admin lê o Paperclip pela rede interna `wandora-core` usando o `auth.json` do operador montado read-only, grava snapshot atômico em `/data/office-snapshot.json` e recalcula alertas/disco a cada `WANDORA_OFFICE_REFRESH_MS` (padrão 60s). O token nunca é logado nem persistido.
3. **Stripe somente em modo teste**: a chave secreta vem de arquivo (`WANDORA_STRIPE_TEST_SECRET_KEY_FILE`), precisa começar com `sk_test_` ou `rk_test_`, e todo objeto retornado precisa ter `livemode === false`. A API usada é `/v1/subscriptions` e `/v1/invoices`; receita do mês soma faturas pagas no mês UTC, atrasos vêm de assinaturas `past_due`/`unpaid`/`incomplete_expired` e faturas abertas vencidas, e próxima cobrança usa `current_period_end` (raiz ou item, compatível com versões antigas e novas do Stripe). Sem chave de teste, o painel mostra estado pendente e não chama o Stripe.
4. **Ações de controle com auditoria append-only**: liberar/pausar empresa (`PATCH /api/companies/:id`), trocar modelo do agente (`PATCH /api/agents/:id` preservando `adapterConfig.env` com `secret_ref` e allow-list do Core), ligar/desligar conector (`PATCH /api/tool-connections/:id`) e aprovar escrita pendente (`POST /api/approvals/:id/approve`). Cada tentativa (sucesso ou erro) grava `audit.jsonl` com ator (subject/e-mail do JWT), ação, alvo, resumo, antes/depois, resultado e horário. Escrita financeira é detectada por tipo/título/payload e exige `aranhaConfirmed: true`, sendo registrada como `approval.approve.financial`.
5. **Saúde e alertas**: `computeAlerts` cobre empresa crítica (`health.red`), agente parado (`paused`/`error`), conector quebrado (`status=error` ou habilitado fora de `active`), disco da VPS (`statfs` em caminho montado do mesmo sistema de arquivos; atenção ≥85%, crítico ≥92%) e cobrança atrasada.
6. **Auth e segurança preservadas**: login do superadmin continua via Supabase Auth com allow-list de subject; token só em memória; CSP `connect-src 'self'`; container read-only, sem portas publicadas; escrita só nos endpoints de ação autenticados e auditados; corpo limitado a 8 KB; segredos nunca em snapshot, resposta, log, auditoria ou Git.

## Não-objetivos

- tocar Stripe de produção, criar cobranças ou gastar dinheiro;
- expor o painel fora do Cloudflare Access/control-bridge;
- permitir que o painel aprove escrita financeira sem confirmação explícita do Aranha;
- substituir o Paperclip como fonte da verdade de empresas, agentes, conectores e aprovações.
