# Reavaliação das três áreas após #464–#468 (29/12/2026)

Data: 2026-12-29 (UTC). Base: `main` `4a5e6fd7cd8b24352146e872022664d37b793921`; Escritório `wandora/platform-admin:office-v11-4a5e6fd7cd8b` implantado às 04:06 UTC. Inspeção somente leitura, sem clique autenticado humano. Este PR é só de `docs/vivo`: não cria bloco, rota, coleta, escrita, migração ou alteração de código.

## Conclusão da inspeção

Para leitura, o Console da empresa está completo em relação às fontes que o Escritório já possui. A ficha da empresa já oferece o Console da empresa (funcionárias, canais, aprovações pendentes, pacotes e plugins, uso e limites, checklist, histórico de auditoria e resumo com próximas ações) e as abas Visão geral, Pessoas, Canais, Conectores e pacotes, Aprovações e histórico. O cabeçalho da ficha já mostra saúde, motivos de atenção, situação e pacotes.

Não foi encontrado bloco somente leitura **claramente faltante** e derivável do snapshot atual **sem coleta ou escrita nova**. Pedir uso em tempo real, membros/SSO, caixa de e-mail, vínculo de WhatsApp ou mudança de permissões exigiria fonte ou escrita nova, fora deste corte. Por isso este PR não inventa feature: apenas atualiza a documentação viva pós-#464–#468.

## O que cada corte entregou (todos somente leitura, na rota `/office`)

| Corte | Imagem implantada | O que o Console da empresa ganhou | Evidência de deploy |
|---|---|---|---|
| #464 / ADR 0450 | `office-v7-0c77008ae8e9` (02:08 UTC) | Aba inicial Console da empresa: funcionárias, canais com `Envio real: desligado`, aprovações pendentes, pacotes/plugins e uso | `companyConsole` nas 6 empresas, `POST /office` 405, 24/24 fail-closed 401 |
| #465 / ADR 0451 | `office-v8-e57c8b5f384d` (02:35 UTC) | Checklist de implantação com 9 itens por empresa, Pronto/Pendente/Não configurado | `companyChecklist` fail-closed nas 6 empresas |
| #466 / ADR 0452 | `office-v9-3f9aeafbfe1c` (03:04 UTC) | Histórico de auditoria por empresa (últimas 10 ações, allowlist estrita, atores mascarados) | `companyAuditHistory` nas 6 empresas, sem e-mail completo/token/payload |
| #467 / ADR 0453 | `office-v10-c463bae44985` (03:36 UTC) | Uso e limites por empresa e funcionária; custo 0 vira `não registrado`, orçamento 0 vira `não configurado` | `usage.limitRows` e `usage.employees` nas 6 empresas |
| #468 / ADR 0454 | `office-v11-4a5e6fd7cd8b` (04:06 UTC) | Resumo da empresa e próximas ações no topo do Console; 5 linhas fixas e até 6 ações derivadas do checklist | `companySummary` nas 6 empresas, fail-closed, sem e-mail/chave/token/instrução |

A janela do #468 fechou **GREEN** com 62/62 provas (`GET /office` 200 por sessão de operador, 6 empresas, 3 reais e 3 de teste): `companySummary` com `setup-checklist`, `last-audit`, `usage-cost`, `usage-budget` e `usage-cap`; até 6 próximas ações somente leitura (5, 5, 3, 6, 4 e 6 por empresa), pendentes primeiro e depois não configuradas; `POST /office` 405; 24/24 probes fail-closed 401; 7/7 containers healthy com restarts 0; `healthz`/`readyz` 200 e `/escritorio/` 302 Access. Integridade pré/pós idêntica: contagens Core/Postgres e Paperclip, migração 021 com RLS e funções, 8 policies ELUS360 (`79418bbd…`), journal (`f55ee292…`) e `audit.jsonl` (`ca17e584…`) iguais ao backup; envio real desligado, Stripe somente teste e disco 88% (24G livres). Backup `/opt/wandora/backups/deploy-0400-20261229T040614Z`; rollback `office-v10-c463bae44985`.

## As três áreas após #464–#468

| Área | O que está provado em produção | O que segue RED/PENDENTE |
|---|---|---|
| **Escritório / super admin** | `office-v11-4a5e6fd7cd8b` (revisão `4a5e6fd7…`, healthy, restarts 0): teste x real, ficha própria e auxiliares, abas e canais, leitura leiga, Console da empresa, checklist, histórico, uso e limites e resumo com próximas ações nas 6 empresas; nenhuma escrita nova; `POST /office` 405; 24/24 fail-closed 401; integridade intacta. | **Clique autenticado do Aranha PENDENTE** (inclui o Console da empresa atual); itens visuais 4, 5, 6 e 11 seguem **PENDENTES/RED** até print/build do Aranha, sem causa raiz afirmada. O Console reflete a última leitura, não tempo real. Nenhuma ação de escrita foi adicionada nesta sequência. |
| **Admin da empresa** | Segue dividido entre funções parciais de owner/admin no app e o console Paperclip operacional; o Console da empresa do Escritório é visão de operador/super admin, somente leitura, com aprovações, canais, pacotes/plugins, uso, checklist, histórico e resumo. | **RED como console único do cliente**: não existe admin da empresa único; Paperclip é técnico e em inglês, sem SSO; não há convite/gestão de usuários nem página de clientes no Escritório; o Console do Escritório não é tela do cliente. Qualquer avanço aqui exige decisão de produto/arquitetura, não um bloco derivável do snapshot. |
| **Cliente / área do dono** | Sem mudança por #464–#468: Core/Web seguem em `candidate-58178b59497e` com Meu Escritório, Minha funcionária, Aprovações (leitura, aprovação fail-closed sem envio) e Trabalho (isolamento e contadores honestos). Auxiliares internos continuam fora do app do dono. | **Clique autenticado do Aranha PENDENTE**; envio real desligado (`WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false`); aprovar não envia; provisionamento pós-checkout não ativo; caixa de e-mail da Ana, canal do dono no WhatsApp, plano no app, RAG vetorial, Telegram e áudio seguem não disponíveis. |

## O que depende do Aranha (lista curta e exata)

1. Fazer o **clique autenticado** no Escritório (incluindo a aba Console da empresa com resumo, uso e limites, checklist e histórico) e no app do dono, seguindo o [checklist](checklist-clique-autenticado-2026-12-29.md).
2. Enviar **prints/build** dos itens visuais 4, 5, 6 e 11 da inspeção para diagnóstico factual.
3. Decidir a **arquitetura de admin da empresa/cliente** (o que fica no app e o que fica no Paperclip) antes de qualquer nova tela ou permissão.
4. Dar autorização específica para qualquer passo que exija escrita, custo, provedor, DNS ou ativação fora do modo teste.

Decisões já tomadas pelo Aranha e que permanecem como estão, sem virar pendência desta sequência: Portainer e o app Cloudflare Access raiz host-wide.

## Evidência local da janela

`work/round-0400/evidence/` no workspace do agente: `pre-snapshot.json`, `post-snapshot.json`, `verify-stage1.json` (62/62), `verify-stage1.out`, `apply-deploy.out`, `apply-deploy.console`, `upload.json`, `build.json`, `main-ci.json`, `final-health.json`, `compose-render-diff.json`, `env-diff.patch`, `image-gz.sha256`, `local-verify.txt`.
