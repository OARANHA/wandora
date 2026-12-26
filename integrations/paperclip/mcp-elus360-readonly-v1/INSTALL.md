# Instalação — mcp-elus360-readonly-v1 (roteiro, não executado)

Espelha as fases provadas do VendaERP (ADR 0215 fase 1, ADR 0216 fase 2).
Nada aqui foi executado para o ELUS360 ainda. Pré-condições: PR mergeado,
token `ana-wandora` (`mcp:read`+`mcp:write`+`role:agent`, já criado pelo
Aranha em 2026-12-26) e tenant da prova = nós mesmos (decisão 2026-12-26).

## Fase 1 — runtime mount (sem segredo, sem chamada ao ELUS360)

1. Staging do artefato exato do commit mergeado em
   `/opt/wandora/stacks/paperclip/runtime-integrations/elus360-readonly-mcp`,
   com marcador do commit de origem e SHA-256 conferido.
2. Backup do overlay `compose.paperclip-execution-bridge.yaml` e acréscimo
   de exatamente um mount read-only:
   `./runtime-integrations/elus360-readonly-mcp:/opt/wandora/integrations/elus360-readonly-mcp:ro`
   (o `args` do `paperclip-template.json` já aponta para esse caminho).
3. Validar o Compose renderizado (exportar
   `WANDORA_PAPERCLIP_EXECUTION_BRIDGE_SECRET_FILE_HOST=/opt/wandora/stacks/core/secrets/paperclip-execution-bridge-hmac`,
   lição do ADR 0215) e recriar só o Paperclip pelo projeto de dois arquivos.
4. Prova local dentro do container, sem segredo e sem provider:
   `initialize` + `tools/list` → exatamente 8 tools, todas read.
5. Reconciliar: nenhuma Connection/grant/secret novo, Ana inalterada,
   outbound 0. Rollback = restaurar backup do overlay + recriar.

## Fase 2 — control plane (segredo na custódia do Paperclip)

1. Segredo company-scoped `local_encrypted`/`paperclip_managed` com o token
   `ana-wandora`, digitado pelo dono direto no terminal da VPS — nunca em
   chat, Git, prompt ou arquivo do adapter. Nome sugerido:
   `wandora.elus360.bridge-token`.
2. ToolApplication `mcp_stdio` + ToolConnection `local_stdio`,
   `credentialPolicy=shared`, `ownership=customer`.
3. **Template aprovado COM as 8 tools declaradas.** Lição do ADR 0216: o
   `catalog/refresh` do Paperclip projeta o catálogo da declaração `tools`
   do template e NÃO executa `tools/list` — template com `tools` vazio gera
   catálogo vazio mesmo com o adapter expondo 8. Declarar exatamente:
   `elus360_count_conversations`, `elus360_list_conversations`,
   `elus360_get_conversation`, `elus360_get_conversation_history`,
   `elus360_count_leads`, `elus360_list_leads`,
   `elus360_list_human_cases`, `elus360_get_human_case`
   — todas `riskLevel=read`, `isWrite=false`, `isDestructive=false`.
   (O `paperclip-template.json` do repo não carrega a declaração, igual ao
   do VendaERP; a declaração entra na criação do template no Paperclip.)
4. Grant de organização: revogar o grant vazio automático e criar exatamente
   um ativo/default com 1 secret ref projetando só
   `env.ELUS360_BRIDGE_TOKEN` (required, `latest`).
5. Install só na Ana (sem install company-wide). Não criar profile manual:
   o install nativo já cria o profile default-deny exato (lição ADR 0216 —
   profile manual duplicado teve de ser corrigido).
6. `catalog/refresh` → exatamente 8 entradas read. Prova de isolamento:
   outra company/agente não usa a Connection; avaliação da Ana = allowed
   nas 8.
7. Só então, uma única chamada de prova explícita:
   `elus360_count_conversations` (leitura, sem dado pessoal).
8. Reconciliar pós-efeito: 1 template ativo/8 tools, 1 grant/1 ref,
   1 install (Ana), 1 profile, outbound 0, nenhuma escrita no ELUS360.

Rollback fase 2: remover install → revogar grant → desabilitar template →
retirar o segredo após remover referências (ordem do ADR 0216).

## Fora deste roteiro

Escrita supervisionada de cadastro (contato/lead via MCP; catálogo depende
da decisão `catalog:write` vs tools MCP novas vs executor separado) é
frente separada — este módulo é read-only por desenho.
