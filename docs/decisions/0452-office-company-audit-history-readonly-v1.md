# ADR 0452 — Histórico de auditoria por empresa no Escritório (somente leitura, fail-closed)

- Status: **IMPLANTADO** — PR #466 mergeado em `3f9aeafb`; deploy 29/12 03:04 UTC em `wandora/platform-admin:office-v9-3f9aeafbfe1c` (backup `/opt/wandora/backups/deploy-0300-20261229T030407Z`, rollback `office-v8-e57c8b5f384d`).
- Data: 2026-12-29
- Base: `main` `e57c8b5f384d5d570b2b78f33a86137987657eb4` (pós-#465, `office-v8-e57c8b5f384d`)
- Estende: ADR 0451 (checklist de implantação), ADR 0450 (console único da empresa), ADR 0449 (service token somente leitura)
- Pedido: Atlas-nuvem (rodada 23:30), após o deploy provado do #465 em `office-v8-e57c8b5f384d`.

## 1. Problema

O `Console da empresa` já mostra funcionárias, canais, aprovações pendentes, pacotes/plugins, uso e o checklist de implantação, mas ainda não responde, por empresa e em linguagem leiga, **quem fez o quê e quando** nas últimas ações auditadas. O arquivo `audit.jsonl` do Escritório já registra essas ações, porém a leitura atual (`readAudit`) devolve campos amplos (`summary`, `before`, `after`, `error`, `actor.email`) e trata arquivo ausente/ilegível como lista vazia, o que não serve para exibir um histórico seguro e honesto.

## 2. Decisão

1. **Fonte existente, somente leitura:** o histórico deriva do mesmo `audit.jsonl` já gravado pelas ações de controle do Escritório (`WANDORA_OFFICE_DATA_DIR/audit.jsonl`), sem novo coletor, sem nova rota e sem qualquer escrita nova. Nenhum campo novo é adicionado ao arquivo de auditoria.
2. **Leitura estrita (`readAuditStrict` em `audit.mjs`):** lê o arquivo e projeta apenas `at`, ator mínimo (`email`/`serviceToken`/`subject`), `action`, `target.type/id` e `result`. Nunca devolve `summary`, `before`, `after`, `error` ou token. Arquivo ausente, não configurado, ilegível ou com qualquer linha que não seja objeto JSON válido falha fechado como `{ readable: false, entries: [] }`.
3. **Módulo puro `company-audit-history.mjs` (`buildCompanyAuditHistory`):**
   - Filtra as entradas vinculadas à empresa: `target.type=company` com o id da empresa, `target.type=agent` com agente da empresa ou `target.type=approval` com aprovação da empresa. Entradas de rota (`platform-admin-route`) e de outras empresas ficam de fora.
   - Ordena da mais recente para a mais antiga (ordem append-only reversa) e limita a 10 itens por empresa.
   - **Allowlist estrita de saída:** cada item devolve somente `at`, `actorLabel`, `actionLabel` e `resultLabel`. Códigos internos de ação não são copiados; ações conhecidas viram frases em pt-BR e ações não classificadas viram `Ação de controle registrada`. Resultado: `Concluído`/`Recusado`/`Falhou` ou `Resultado não informado`.
   - **Ator mascarado quando sensível:** e-mail humano vira `Operador (a***@***)` (ou `Conta de teste (a***@***)` para domínio `.test`); ator de service token vira `Serviço automatizado`; ausente/inválido vira `Ator não identificado`. E-mail completo, subject do serviço e token nunca saem.
   - **Fail-closed:** fonte ilegível ou empresa sem id devolve `available:false`, `status:'unavailable'`, `message:'Histórico indisponível'`, `items:[]` e nota dizendo que nada foi inferido. Fonte legível sem ação da empresa devolve `status:'empty'` com `Nenhuma ação registrada para esta empresa ainda.`. Data inválida vira `at:null` (a tela mostra `horário não informado`), nunca uma data inventada.
4. **Sem rota nova e sem escrita:** o servidor anexa `companyAuditHistory` por empresa na resposta existente de `GET /internal/v1/platform/office`. `POST`/`PUT` em `/office` seguem `405`; rota nova continua `404`; snapshot e `audit.jsonl` não são alterados por essa leitura.
5. **Renderização no console:** `renderCompanyAuditHistory` adiciona o bloco `Histórico de auditoria (somente leitura)` dentro da aba `Console da empresa`, com selo somente leitura, linhas `data-audit-item`/`data-audit-result`, ator + ação + data/hora + resultado, sem botões de ação. Sem fonte legível, o bloco mostra apenas `Histórico indisponível`.
6. **Sem coleta nova, sem aprovar/recusar, sem envio, sem billing**, sem alteração em `actions.mjs`, Paperclip, Core, Stripe, aprovações ou governança de IA.

## 3. Limites honestos

- O vínculo por empresa usa o alvo gravado na auditoria e o snapshot atual: ações de aprovação só são atribuídas se a aprovação ainda constar na leitura atual da empresa; entradas de rota de service token não são atribuídas a uma empresa específica.
- O histórico cobre o `audit.jsonl` do Escritório (ações de controle e leituras por service token). Não lê `audit_records` do Core nem logs do Paperclip, para não criar coleta nova.
- Merge e deploy ficam fora deste corte: o PR fica em revisão para decisão do Atlas/Aranha.

## 4. Testes

- `apps/platform-admin/test/company-audit-history.test.mjs`: filtro por empresa/agente/aprovação, ordem mais recente, limite, allowlist estrita de campos e ausência de payload bruto/segredo/e-mail completo/subject do serviço, mascaramento de atores humano/teste/serviço/desconhecido, ação desconhecida sem vazar código interno, data inválida sem inventar horário, fail-closed para fonte ausente/ilegível/corrompida, rota `/office` com `companyAuditHistory`, `POST /office` 405, rota nova 404, snapshot e `audit.jsonl` inalterados e página com o bloco renderizável.
- `npm run verify` em `apps/platform-admin`: 88/88 localmente (Node 22.23.2); CI no head exato da PR.
