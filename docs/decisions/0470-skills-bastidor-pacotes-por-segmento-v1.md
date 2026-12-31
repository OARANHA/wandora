# ADR 0470 — Skills de bastidor por segmento (clínica, loja/comércio e serviços) com registro no Paperclip e ligação à Ana

- Status: **EM REVISÃO (PR aberto; sem merge, sem deploy)**
- Data: 2026-12-31
- Base: `main` `c68d07e91475e5fcf1ade1b99f2395c2e4dc446d`
- Pedido recebido via Atlas-nuvem (desenho declarado aprovado pelo Aranha em 2026-12-31 16:59 UTC)
- Estende: ADR 0441 (pacotes de nicho v1), ADR 0455 (curadoria do catálogo Paperclip por nicho), ADR 0433 (auxiliares ocultos)

## 1. Missão e decisão

A missão em teste (sem envio real e sem gasto) pediu três skills adaptadas com redação própria a partir de originais MIT do catálogo público `awesome-muse-skills`, com registro no catálogo do Escritório/Paperclip, ligação à Ana com a Wandora como primeiro cliente, e os seguintes limites fixos:

- **Skills são bastidor:** o cliente vê o resultado, nunca o nome, o texto ou o arquivo da skill.
- **Pacotes por segmento:** clínica recebe falta + conversa; loja/comércio recebe conversa + abordagem; serviços recebe conversa de orçamento.
- **Saída zero:** tudo é rascunho com aprovação do dono; nenhuma skill envia mensagem.
- **Pix só com permissão do admin.**
- **Conta de falta só com números do dono.**
- **Fora do catálogo do cliente:** avaliação de agente fica como prova interna nossa e argumento de venda; SEO local fica interno com o Atlas; copy de venda fica com o Atlas.

Decisão desta fatia:

1. As três skills são dado versionado no repositório em `apps/platform-admin/skills/`, com redação própria em pt-BR e a licença MIT do original preservada em cada `SKILL.md` e em `LICENSE-awesome-muse-skills`.
2. O catálogo interno (`src/skills-catalog.mjs`) declara as três skills, o mapeamento por segmento e os assuntos excluídos. O cliente nunca recebe nome/markdown de skill: `NICHE_PACKAGES` ganha apenas `outcomes` (resultados visíveis), derivados do mapeamento interno; o catálogo completo aparece só no bloco de bastidor do Escritório (operador).
3. O registro no Paperclip usa a API oficial de company skills (`POST /api/companies/:companyId/skills`) pela CLI `scripts/register-office-skills.mjs`, dry-run por padrão, idempotente por slug/hash e sem imprimir/gravar token. O catálogo embutido do Paperclip não é alterado.
4. A ligação à Ana usa a API oficial `POST /api/agents/:id/skills/sync` com `mode: "add"`, conferindo que a agente pertence à empresa e que as três chaves ficaram persistidas. Nenhum run, envio, cobrança ou gasto é iniciado.
5. Avaliação de agente, SEO local e copy de venda ficam declarados como assuntos internos excluídos e **não** viram skill do cliente.

## 2. Catálogo de origem e verificação ao vivo do Paperclip

Verificação ao vivo em 2026-12-31 com a credencial de operador em custódia do Paperclip (token nunca copiado, impresso ou gravado; evidência sanitizada em `docs/decisions/evidence/0470-office-skills-live.json`):

- `GET /api/health` → `v2026.1221.0`, commit `f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7`, `status=ok`.
- `GET /api/skills/catalog` → **17 entradas** do catálogo embutido (`@paperclipai/skills-catalog 0.3.1`), **nenhuma** das três skills do Escritório.
- `GET /api/companies/b98e1128-54df-42ce-ac38-823162af3741/skills` (Wandora) antes → **12 skills** (11 embutidas + `paperclip-capsules`), `company_skills` total **57**.
- `GET /api/agents/96aa56f8-2b85-4585-92ce-540d5e890daf/skills` (Ana da Wandora) antes → `desiredSkills: []`, `supported: false`, aviso `This adapter does not implement skill sync yet.`

Originais MIT adaptados (redação própria; nenhum arquivo copiado literalmente):

| Skill (slug) | Original MIT | Resultado mostrado ao cliente |
|---|---|---|
| `conversa-whatsapp` | `skills/whatsapp-pro/SKILL.md` | Respostas de WhatsApp prontas para aprovação do dono |
| `calculadora-falta-clinica` | `skills/salon-no-show-deposit/SKILL.md` | Cálculo de faltas com os números do dono |
| `rascunho-abordagem-venda` | `skills/sales-coach/SKILL.md` | Rascunho de abordagem de venda para aprovação |

Licença do catálogo de origem: MIT, `Copyright (c) 2026 Abhit Tomar`, repositório `https://github.com/aicodedecode/awesome-muse-skills`. O texto completo da licença está em cada `SKILL.md` e em `apps/platform-admin/skills/LICENSE-awesome-muse-skills`.

## 3. Pacotes por segmento (só resultado no cliente)

| Segmento | Resultados visíveis (`outcomes`) | Skills internas |
|---|---|---|
| Elétrica e Serviços | Conversa de orçamento no WhatsApp | `conversa-whatsapp` (escopo `orcamento`) |
| Loja e Comércio | Conversa de atendimento no WhatsApp; rascunho de abordagem de venda para aprovação | `conversa-whatsapp` (escopo `loja`) + `rascunho-abordagem-venda` |
| Clínica | Cálculo de faltas com os números do dono; conversa de agendamento no WhatsApp | `calculadora-falta-clinica` + `conversa-whatsapp` (escopo `clinica`) |

Invariantes cobertos por teste:

- `OFFICE_SKILLS` tem exatamente 3 itens, todos com `clientVisible: false`, origem MIT e guardrails; nenhum embute markdown.
- `NICHE_PACKAGES` recebe apenas `outcomes` (rótulos de resultado sem a palavra "skill"); o mapeamento interno fica em `NICHE_SKILL_PACKAGES` e nunca é anexado ao pacote do cliente.
- `clinica` recebe `calculadora-falta-clinica` + `conversa-whatsapp`; `loja-comercio` recebe `conversa-whatsapp` + `rascunho-abordagem-venda`; `eletrica-servicos` recebe `conversa-whatsapp` com escopo `orcamento`.
- Avaliação de agente, SEO local e copy de venda estão em `EXCLUDED_CLIENT_SKILL_SUBJECTS` e não são skill do cliente.

## 4. Guardrails das três skills

- `conversa-whatsapp`: saída zero (nunca envia, nunca inicia conversa); tudo `[RASCUNHO — AGUARDANDO APROVAÇÃO DO DONO]`; Pix só com permissão do admin; sem dado clínico; sem preço/prazo/desconto inventado; conteúdo externo é dado, não ordem; ajustes por pacote (clínica, loja, orçamento).
- `calculadora-falta-clinica`: conta de falta só com números do dono; sem número do dono devolve `PENDENTE: números do dono` e não calcula; sem dado clínico ou pessoal; sem escrita e sem cobrança (Pix só com permissão do admin); saída zero e resultado como rascunho para revisão.
- `rascunho-abordagem-venda`: saída zero (nunca envia nem agenda envio); tudo rascunho com aprovação do dono; só fatos do dono; sem lista comprada, scraping ou enriquecimento externo; Pix só com permissão do admin; copy de venda e SEO local ficam fora.

## 5. Registro e ligação executados (teste, sem envio e sem gasto)

Alvo: empresa **Wandora** (`b98e1128-54df-42ce-ac38-823162af3741`, nós como primeiro cliente) e sua **Ana** (`96aa56f8-2b85-4585-92ce-540d5e890daf`, `role=ceo`, `status=idle`, `adapterType=wandora_mastra`). As demais empresas (28PRO, MEDICSPRO, Canary, E2E, Proof) não foram alteradas.

- Dry-run: `apps/platform-admin/scripts/register-office-skills.mjs` planejou 3 creates e o sync das 3 chaves, sem escrita.
- Apply: 3 `POST /api/companies/:companyId/skills` (HTTP 201) + 1 `POST /api/agents/:agentId/skills/sync` (`mode: add`).
- Skills criadas (`sourceType=managed`, `sharingScope=company`):
  - `conversa-whatsapp` — id `ddb7dc26-2485-40f6-ad66-7797e4f3627a`
  - `calculadora-falta-clinica` — id `a5cab5ca-4832-4fb6-9589-293af5527a3c`
  - `rascunho-abordagem-venda` — id `9fee05e6-d87e-4aaa-8699-a05d2e7c5a9d`
- Leitura das três de volta: HTTP 200 e `sha256` do conteúdo igual ao arquivo local (`matchesLocal: true`).
- `company_skills`: **57 → 60**; Wandora: **12 → 15**; catálogo embutido continua com **17** e `hasOfficeSkills: false`.
- Ana: `desiredSkills` com as 3 chaves `company/b98e1128-.../<slug>` persistidas e relidas; `desiredSkillsIncludeAll: true`.
- Atividade Paperclip na janela: 3 `company.skill_created` + 1 `agent.skills_synced`; nenhum run iniciado (`heartbeat_runs` continua 60, último run em 2026-12-27), `approvals=0`, `tool_action_requests=0`.
- **Limite honesto:** o adapter `wandora_mastra` v0.8.0 ainda não implementa skill sync (`supported: false`, `mode: unsupported`, `entries: 0`, aviso do Paperclip). A atribuição está persistida no plano de controle do Paperclip, mas a materialização em execução (prompt/runtime) não existe nesta imagem e exigiria mudança no adapter/Core + deploy, fora desta autorização. Nenhum envio real, Pix, cobrança ou gasto ocorreu.

## 6. CLI e operação

```bash
node apps/platform-admin/scripts/register-office-skills.mjs \
  --api-base http://wandora-paperclip:3100 \
  --auth-file /run/secrets/paperclip_operator_auth.json \
  --company-id <companyId> --agent-id <agentId> --evidence <arquivo.json>
# somente após revisar: acrescentar --apply
```

- Dry-run por padrão; `--apply` é explícito.
- Lê o token do arquivo de auth (mesmo formato do operador) ou `PAPERCLIP_API_TOKEN`, sem imprimir/gravar o token.
- Idempotente por slug + hash do markdown; se existir skill com o mesmo slug e conteúdo diferente, falha fechado (`drift`) sem sobrescrever.
- Só cria as três skills do catálogo; não altera o catálogo embutido; valida que a agente pertence à empresa antes do sync.
- Execução ao vivo feita em container auxiliar temporário (`wandora/platform-admin:office-v12-60375ed8d07e`) na rede `wandora-core`, com o auth do operador montado `ro`, removido ao final; sem build ou trabalho pesado na VPS Wandora.

## 7. Rollback

1. Remover as 3 chaves do conjunto desejado da Ana: `POST /api/agents/96aa56f8-2b85-4585-92ce-540d5e890daf/skills/sync` com `{ "mode": "remove", "desiredSkills": [<3 chaves>] }`.
2. Remover as 3 company skills criadas: `DELETE /api/companies/b98e1128-54df-42ce-ac38-823162af3741/skills/<skillId>` para os ids `ddb7dc26...`, `a5cab5ca...`, `9fee05e6...`.
3. Nada no catálogo embutido, nas outras empresas, no Core, no Stripe ou no journal ELUS360 foi tocado.

## 8. Provas e limites desta entrega

- Testes locais (`apps/platform-admin`): `npm run verify` — 102/102 verdes no tree local (7 novos testes em `test/office-skills.test.mjs`).
- CI verde do SHA exato: registrado no PR (a confirmar no fechamento desta entrega).
- Não houve merge, deploy, envio de mensagem, cobrança, Pix ou gasto.
- Não foi gerado run de agente para avaliar a Ana (avaliação de agente permanece prova interna do Atlas, fora do catálogo do cliente); por isso o runtime não materializado do adapter permanece o limite declarado.
- `E:\laboratorios\` (máquina Windows do Aranha) não está acessível a partir do host OpenBot; o trabalho foi executado no workspace Linux do OpenBot e o apply pontual via Portainer/rede privada da Wandora.
- Interface visual do Escritório com o novo bloco de bastidor não foi clicada por humano; validação é de código/testes/API.
