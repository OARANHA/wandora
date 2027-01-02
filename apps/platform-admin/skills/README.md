# Skills internas do Escritório (bastidor)

Estas três skills são **bastidor interno**. O cliente vê apenas o resultado descrito em `resultLabel`; nunca vê o nome, o texto ou o arquivo da skill. Elas entram como company skills no Paperclip pela API oficial (`POST /api/companies/:companyId/skills`) e são ligadas a uma funcionária por `POST /api/agents/:id/skills/sync` (sempre rascunho, sem execução automática).

## Catálogo

| Slug | Nome interno | Resultado que o cliente vê | Original MIT (`awesome-muse-skills`) |
|---|---|---|---|
| `conversa-whatsapp` | Conversa no WhatsApp (Ana/Felix) | Respostas de WhatsApp prontas para aprovação do dono | `skills/whatsapp-pro/SKILL.md` |
| `calculadora-falta-clinica` | Calculadora de faltas em clínica | Cálculo de faltas com os números do dono | `skills/salon-no-show-deposit/SKILL.md` |
| `rascunho-abordagem-venda` | Rascunho de abordagem de venda | Rascunho de abordagem de venda para aprovação | `skills/sales-coach/SKILL.md` |

Redação própria em pt-BR; nenhum arquivo original foi copiado literalmente. A licença MIT do catálogo de origem está preservada em cada `SKILL.md` e em `LICENSE-awesome-muse-skills`.

## Pacotes por segmento (só resultado no cliente)

| Pacote | Resultados mostrados ao cliente | Skills internas |
|---|---|---|
| Elétrica e Serviços | Conversa de orçamento no WhatsApp | `conversa-whatsapp` (escopo `orcamento`) |
| Loja e Comércio | Conversa de atendimento no WhatsApp; rascunho de abordagem de venda para aprovação | `conversa-whatsapp` (escopo `loja`) + `rascunho-abordagem-venda` |
| Clínica | Cálculo de faltas com os números do dono; conversa de agendamento no WhatsApp | `calculadora-falta-clinica` + `conversa-whatsapp` (escopo `clinica`) |

## Limites que valem para as três

- **Saída zero:** nenhuma skill envia mensagem, e-mail, DM, WhatsApp ou follow-up; tudo é rascunho.
- **Aprovação do dono:** todo resultado fica `[RASCUNHO — AGUARDANDO APROVAÇÃO DO DONO]` até revisão humana.
- **Pix só com permissão do admin:** nenhuma skill gera cobrança, Pix ou valor a pagar sem permissão explícita do admin.
- **Conta de falta só com números do dono:** sem os números informados pelo dono, a calculadora não calcula.
- **Sem dado clínico:** nenhuma skill lê, cita ou guarda prontuário, diagnóstico, exame ou receita.

## Fora do catálogo (decisão registrada)

Estes assuntos ficam internos e **não** viram skill do cliente:

- **Avaliação de agente:** prova interna nossa e argumento de venda.
- **SEO local:** fica interno com o Atlas.
- **Copy de venda:** fica com o Atlas.

## Verificação ao vivo do Paperclip (2026-12-31)

`GET /api/health` → `v2026.1221.0`, commit `f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7`.

`GET /api/skills/catalog` → 17 entradas do catálogo embutido (`@paperclipai/skills-catalog 0.3.1`), nenhuma delas igual às três skills acima. As três entram como **company skills** da empresa, sem alterar o catálogo embutido.

## Registrar e ligar (CLI)

Dry-run por padrão; nunca imprime nem grava o token:

```bash
node scripts/register-office-skills.mjs \
  --api-base http://wandora-paperclip:3100 \
  --auth-file /run/secrets/paperclip_operator_auth.json \
  --company-id <companyId> --agent-id <agentId> --evidence <arquivo.json>

# só depois de revisar o plano:
node scripts/register-office-skills.mjs ... --apply
```

Com `--apply`, o script cria apenas as três skills deste catálogo (idempotente por slug/hash), confere o estado relido e, com `--agent-id`, adiciona as três ao conjunto desejado da funcionária via `POST /api/agents/:id/skills/sync` (`mode: "add"`). Ele não inicia run, não fala com cliente, não envia mensagem e não altera o catálogo embutido do Paperclip.
