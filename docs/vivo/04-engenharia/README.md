# Camada 4 — Engenharia

Esta camada **aponta** para as fontes de autoridade e registra o inventário e as pendências de reconciliação. Ela não copia ADRs, não reescreve `docs/CANONICAL_STATE.md` e não substitui `AGENTS.md`.

## Ordem de autoridade

1. `AGENTS.md`
2. ADRs aceitos em `docs/decisions/` (ADRs mais novos prevalecem sobre os antigos em conflito)
3. `docs/CAPABILITY_AUTHORITY.md`
4. `docs/architecture.md`
5. `docs/CANONICAL_STATE.md`
6. README/runbook do componente

## Inventário do acervo (main `d6e7fd2`, 2026-12-28)

| Área | Arquivos | Observação |
|---|---:|---|
| `docs/decisions/` | 305 ADRs | 0001–0433, com lacunas: 0033, 0284–0402, 0409–0410, 0423–0428. O ADR 0434 é criado neste PR. |
| `docs/infra/` | 21 | Runs de infraestrutura e ativações. |
| `docs/operations/` | 14 | Preflights e execuções de produção. |
| `docs/research/` | 6 | Pesquisa e mapas de capacidade. |
| `docs/product/` | 5 | Jornada, experiência humana, contrato inbound, etc. |
| `docs/e2e-bridge-paperclip-ce8344e-20261228/` | 6 | Único relatório E2E versionado no repo; registra o caso RED da ponte de aprovações. |
| Topo de `docs/` | 7 | `CANONICAL_STATE.md`, `architecture.md`, `CAPABILITY_AUTHORITY.md`, `CAPABILITY_COLLISION_MATRIX.md`, `MASTRA_CAPABILITY_MAP.md`, `PAPERCLIP_CAPABILITY_MAP.md`, `WANDORA_PROJECT_SOURCE.md`. |
| **Total** | **364** | Contagem antes deste PR. |

Mapa rápido:

- Decisão de produto/arquitetura: `docs/decisions/`.
- Estado operacional e próximo passo: `docs/CANONICAL_STATE.md`.
- Fronteira de autoridade entre Wandora e fornecedores: `docs/CAPABILITY_AUTHORITY.md` e ADR 0036.
- Desenho de produto: `docs/product/`.
- Evidência de execução: ADRs, `docs/operations/`, `docs/infra/` e relatórios E2E versionados.

## Base de produção reconciliada (última evidência: 2026-12-29 03:36 UTC)

- **Core**: `wandora/core:organization-adapter-candidate-58178b59497e` (implantado em 28/12 23:10 UTC sobre `main 58178b59`, com o #459; revisão `58178b59497ebafb13de6e80d074f30234f00c39`, healthy, restarts 0); `WANDORA_MODEL_ID=deepseek-ai/DeepSeek-V4.1-Flash-1214`; envio de resposta desligado (`WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false`); sem ponte de aprovações ativa; projeção do journal ELUS360 ligada em leitura (`WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE`), montagem `ro`. Rollbacks preservados: `wandora/core:organization-adapter-candidate-87a843dc62f0` e `wandora/core:organization-adapter-candidate-3dd297e49965`.
- **Web**: `wandora/web:candidate-58178b59497e` (implantado em 28/12 23:10 UTC; revisão `58178b59…`, healthy, restarts 0). Rollbacks preservados: `wandora/web:candidate-87a843dc62f0` e `wandora/web:candidate-3dd297e49965`.
- **Escritório (Platform Admin)**: `wandora/platform-admin:office-v11-4a5e6fd7cd8b` (implantado em 29/12 04:06 UTC sobre `main 4a5e6fd7cd8b24352146e872022664d37b793921`, com o acumulado #458/#460/#461/#462/#464/#465/#466/#467/#468; revisão `4a5e6fd7…`, healthy, restarts 0; backup `/opt/wandora/backups/deploy-0400-20261229T040614Z`, rollback `office-v10-c463bae44985`; #468 adiciona `companySummary` somente leitura nas 6 empresas com linhas `setup-checklist`/`last-audit`/`usage-*` e até 6 próximas ações derivadas do checklist, fail-closed `não registrado`/`não configurado`, sem e-mail/chave/token/instrução, `POST /office` 405, 62/62 checks, 24/24 probes fail-closed 401; contagens/migração 021/policies `79418bbd…`/journal `f55ee292…`/auditoria `ca17e584…` intactos; disco 88% (24G livres)). Antes: `office-v10-c463bae44985` (implantado em 29/12 03:36 UTC sobre `main c463bae449852b57cf42b7e47e34de073d40b077`, com o acumulado #458/#460/#461/#462/#464/#465/#466/#467; revisão `c463bae4…`, healthy, restarts 0; backup `/opt/wandora/backups/deploy-0330-20261229T033639Z`, rollback `office-v9-3f9aeafbfe1c`; #467 adiciona `usage.limitRows` e `usage.employees` somente leitura nas 6 empresas, custo 0 vira `não registrado`, orçamento 0 vira `não configurado`, `POST /office` 405, 24/24 probes fail-closed 401; contagens/migração 021/policies `79418bbd…`/journal `f55ee292…` intactos; disco 88% (23,7G livres)). Antes: `office-v9-3f9aeafbfe1c` (implantado em 29/12 03:04 UTC sobre `main 3f9aeafbfe1c03ad64a4f5813d572dccd0b46838`, com o acumulado #458/#460/#461/#462/#464/#465/#466; revisão `3f9aeafb…`, healthy, restarts 0; backup `/opt/wandora/backups/deploy-0300-20261229T030407Z`, rollback `office-v8-e57c8b5f384d`; #466 adiciona `companyAuditHistory` somente leitura nas 6 empresas com allowlist estrita e atores mascarados, `POST /office` 405, provas sem sessão humana; contagens/migração 021/policies `79418bbd…`/journal `f55ee292…` intactos; disco 88% (23,7G livres)). Antes: `office-v8-e57c8b5f384d` (implantado em 29/12 02:35 UTC sobre `main e57c8b5f384d`, com o acumulado #458/#460/#461/#462/#464/#465; revisão `e57c8b5f384d…`, healthy, restarts 0; mantém o script e a lógica de reconciliação do journal ELUS360 do #451 e o #450). #465 adiciona o `companyChecklist` somente leitura derivado na rota `/office` (6 empresas com `companyConsole` e `companyChecklist`, checklist fail-closed, `POST /office` 405); backup `/opt/wandora/backups/deploy-2330-20261229T023534Z`, rollback `office-v7-0c77008ae8e9`; auditoria da janela sha256 `d9365e5a0f53392f5e2854eb99cc118d5e8bf95192c66d17c5c6c96ba249f1dc` (12053 bytes, 21 linhas; igual ao backup), journal `f55ee292…` inalterado, contagens/migração 021/policies `79418bbd…` intactas, disco 88% (23,8G livres). #464 provou o `Console da empresa` somente leitura na rota `/office` (6 empresas com `companyConsole`, `POST /office` 405); service token Cloudflare Access configurado por identificador (fail-closed 24/24 401; leitura somente leitura provada pelo Atlas com o secret no cofre dele). #462 provado com o HTML/módulos implantados e o snapshot real: largura total, contraste maior, logo `W`/avatar de empresa com iniciais (`28`/`ME`/`WA`), códigos internos recolhidos em **Código interno**, jargão traduzido e nome **Pacotes e plugins**; 5 abas, ficha da Ana com auxiliares General/Vendas, canais uma vez por empresa. Snapshot real classificado em 3 reais (28PRO, MEDICSPRO, Wandora) e 3 de teste (Canary, E2E, Proof) fora das contagens. Journal montado `rw`, arquivo `0600` (uid/gid 1000:1000). Rollbacks preservados: `office-v7-0c77008ae8e9` e `office-v6-542b640f726b`; backups em `/opt/wandora/backups/deploy-2330-20261229T023534Z` e `/opt/wandora/backups/deploy-2300-20261229T020829Z`; disco 24G livres (88%).
- **Ativador ELUS360**: `wandora/elus360-activation:v1-d2fe2136` (não recriado; fluxo checkout + webhook + ativação + convite; sem provisionamento pós-checkout configurado).
- **Paperclip**: `wandora/paperclip:v2026.1221.0-rebase-candidate` (não recriado); plugin ELUS360 `0.1.0` instalado; 8 leituras + 4 escritas Ask first; 8 policies com hash `79418bbd96052654f64f6ee711b1cf3d10cddded036e57f700efdbbfcb09e8c6` preservado; nenhum `PATCH` na reconciliação.
- **Reconciliação histórica ELUS360**: aplicada em 28/12 21:06 UTC (ADR 0446, PR #451): 1 divergência `enabled_without_journal_event` (`b98e1128…`) reconciliada com evento `processed` `source=reconcile` e auditoria de ator/horário; segunda execução idempotente; journal sha256 `f55ee292d8b9f83ecf814798fee0ce9fcf926b78450e4244fb597de68db8a529`; projeção do console do dono em `active` para a organização Wandora `5c150649…`. Backup prévio do journal em `/opt/wandora/backups/reconcile-1800-20261228T210627Z`.
- **Main**: `4a5e6fd7cd8b24352146e872022664d37b793921` (merge squash do #468 sobre `c463bae4`); CI da main no head exato: 4/4 workflows e 4/4 check-runs verdes (`Core CI`, `Platform Admin CI`, `Web CI`, `Messaging Gateway CI`). O #468 foi implantado em 29/12 04:06 UTC apenas no Escritório (`office-v11-4a5e6fd7cd8b`); Core/Web permanecem nas imagens `candidate-58178b59497e` sem recriação, assim como Paperclip/ativador; contagens Core/Postgres, migração 021, journal (`f55ee292…`), policies ELUS360 (`79418bbd…`), auditoria (`ca17e584…`) e Stripe teste intactos; disco 24G livres (88%), sem churn. Ver [CHANGELOG](../CHANGELOG.md) e [reavaliação das três áreas pós-#464–#468](../reavaliacao-tres-areas-pos-464-468-2026-12-29.md).
- **Escritório — #460 e #461 mergeados em `main 18ea6e54` e implantados em 29/12 00:37 UTC**: service token Cloudflare Access somente leitura (ADR 0449) fail-closed com `WANDORA_CLOUDFLARE_ACCESS_*` vazias e app Access dedicado ao caminho `/escritorio` ainda dependendo do passo do Aranha no Cloudflare; ficha própria do funcionário/auxiliar, abas/índice e canais uma vez por empresa; backup `/opt/wandora/backups/deploy-2130-20261229T003638Z`, rollback `office-v4-e9500b697e1b`.
- **Escritório — #462 mergeado em `main 542b640f` e implantado em 29/12 01:07 UTC** (leitura leiga e consistência visual, PR 3): `apps/platform-admin` apenas (UI inline em `server.mjs`, rótulos visíveis, README e testes), largura total, contraste maior, avatar de empresa com iniciais, códigos internos recolhidos, jargão traduzido e nome consistente **Pacotes e plugins**; testes locais 77/77 e CI 4/4 no SHA exato; sem mudança de contrato de API, Core, Web, Paperclip, migração 021 ou Stripe. Provas de runtime sem sessão humana em `office-v6-542b640f726b`: 7/7 containers healthy, `healthz`/`readyz` 200, `control.wandora.com.br/escritorio/` 302 Access, 401 fail-closed, render com snapshot real e integridade pré/pós idêntica.
- **Pendências honestas pós-#468**: clique autenticado do Aranha **PENDENTE** ([checklist](../checklist-clique-autenticado-2026-12-29.md), inclui o Console da empresa); service token configurado por identificador (fail-closed 401; secret só no cofre do Atlas); o Console da empresa está completo para leitura das fontes atuais e a reavaliação pós-#464–#468 é somente de `docs/vivo` ([reavaliação das três áreas](../reavaliacao-tres-areas-pos-464-468-2026-12-29.md)); observabilidade fora de produção; itens 4/5/6/11 da inspeção seguem pendentes de print/build; Stripe somente teste, sem gasto/preço/governança de IA. Decisões do Aranha que permanecem como estão, fora das pendências desta sequência: Portainer e app Access raiz host-wide.

## Pendências de reconciliação

1. **`docs/CANONICAL_STATE.md` defasado**: o topo está no checkpoint do ADR 0405 e não há checkpoint reconciliado para 0406–0433. As menções a 0413/0429/0431 no arquivo são acidentais (hash/contexto antigo), não checkpoints. Atualizar em PR de engenharia próprio, sem reescrever o histórico.
2. **ADR 0429 x runtime**: o ADR afirma "ACEITO / CI E DEPLOY EM PRODUÇÃO" para o modelo padrão global 1214, mas os relatórios de runtime de 28/12 mostram o Core restaurado em 1017 e o overlay do host com 1214 rejeitado pelo Core em produção. Confirmar o estado real antes de anunciar o padrão global; o modelo por agente 1214 está provado.
3. **Relatórios GREEN fora do repo**: os E2Es GREEN de aprovações e provisionamento estão em relatórios de execução não versionados; o repo só tem o relatório RED `ce8344e`. Versionar ou referenciar a evidência em ADR/PR para auditoria futura, sem dados sensíveis.
4. **Lacunas de ADR**: 0033, 0284–0402, 0409–0410 e 0423–0428. Não renumerar; apenas registrar a lacuna quando relevante.
5. **Guias ainda sem prints**: a camada do dono tem o esqueleto e as regras de print; as páginas finais e capturas sintéticas ficam para os PRs seguintes.
6. **Observabilidade Mastra**: módulo/CI verdes (ADR 0421), não ativado em produção; decisão de host/retensão/collector pendente.
7. **Evals Mastra**: baseline offline em CI (ADR 0420) verde; não mede o modelo real de produção e não é feature vendável.

## Checklist de engenharia para PR de feature

- [ ] Atualizou `CHANGELOG.md` e a camada afetada?
- [ ] O estado é compatível com a evidência de deploy/runtime, não só com o CI?
- [ ] ADR novo/alterado e `CANONICAL_STATE.md` foram apontados quando aplicável?
- [ ] Nenhum segredo, PII ou dado de cliente real entrou em doc, print ou exemplo?
- [ ] A pendência que não couber neste PR virou o próximo PR pequeno?

## Fontes

`AGENTS.md`, `docs/CANONICAL_STATE.md`, `docs/architecture.md`, `docs/CAPABILITY_AUTHORITY.md`, `docs/decisions/0434-living-documentation-layers-v1.md`.
