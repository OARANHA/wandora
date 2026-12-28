# Changelog vendável da Wandora

Última reconciliação: **2026-12-28** (janela de deploy de 28/12 20:19 UTC sobre `main 3dd297`: Platform Admin, Core e Web reimplantados com o #450 (toggle ELUS360 grava journal v1 atômico; projeção de plano/ELUS360 do console do dono ligada **somente leitura** no Core com mount `ro` do journal); a projeção de identidade do #447 continua ligada e provada 401/401/200; o Escritório e o console do dono seguem disponíveis; nenhum toggle real de empresa foi acionado e a reconciliação histórica do journal segue em revisão sem aplicação em produção).

Este changelog começa na reconciliação de 2026-12-28. O histórico anterior está nos ADRs e no repositório.

## Legenda

- **Disponível**: confirmado em produção.
- **Pronto, aguardando deploy**: em `main` com CI verde, ainda não em produção.
- **Em revisão**: PR aberto, ainda sem merge.
- **Em desenho**: ADR/plano, sem implementação.
- **Não anunciar**: existe em código ou teste, mas não pode ser prometido ao cliente.

## Disponível em produção — cliente

| O que pode ser anunciado | Para quem | Evidência |
|---|---|---|
| Entrar por convite e concluir o cadastro da empresa; cadastro público continua fechado. | Dono(a) convidado(a) | ADRs 0087–0105 e 0187–0200; runtime 27/12 |
| Contratar e ativar a Ana como funcionária digital supervisionada, para empresas elegíveis. | Dono(a) / admin | ADRs 0063–0139 e 0204–0207; runtime 27/12 |
| Acompanhar Trabalho, Conversas e o que precisa de atenção humana; a Ana trabalha em modo supervisionado. | Dono(a) / admin / member | ADRs 0017–0021, 0136–0139 e 0162–0167; runtime 27/12 |
| Ensinar a empresa em **Empresa**: Regras da Casa e Informações da empresa, com criar, corrigir (histórico preservado), retirar, anexar arquivo privado e baixar. | Dono(a) / admin; member lê | ADRs 0169–0197; runtime 27/12 |
| Acompanhar o desenvolvimento da Ana em 4 marcos (Papel, Comportamento, Prática, Experiência), com aprendizados aprovados. | Dono(a) / admin | ADRs 0264–0274; runtime 27/12 |

A base de conhecimento da empresa é oficial e versionada, mas **não é um pipeline RAG vetorial**. Os arquivos anexados são evidência privada; ver [03-ana](03-ana/README.md).

## Disponível em produção — operação interna / super admin

| O que pode ser anunciado | Para quem | Evidência |
|---|---|---|
| Escritório do super admin: visão geral, empresas, ficha, saúde, auditoria, ações auditadas e financeiro somente em teste. | Aranha / super admin | ADRs 0415 e 0419; runtime 28/12 |
| Aplicar pacote de segmento, ativar/desativar o plugin ELUS360 (4 escritas em Ask first) e ligar/desligar conector com guardas. | Super admin | ADRs 0416 e 0419; runtime 27–28/12 |
| Trocar o modelo por agente no Escritório, com allow-list e auditoria; a chave continua em custódia. | Super admin | ADRs 0413 e 0415; runtime 27–28/12 |
| Piloto interno de compra em modo teste: checkout ELUS360 por empresa, webhook real de teste, ativação do plugin e convite único. | Operação interna (não é oferta comercial) | ADR 0416; runtime 27/12 |
| Plugin ELUS360 ativo com 8 leituras liberadas e 4 escritas em Ask first; a Ana já leu dados reais pelo plugin. | Super admin / operação | ADR 0412; runtime 27/12 |
| Plugins & pacotes: catálogo curado com cards, ícones reais e estado por empresa (instalados e por segmento). | Super admin | ADR 0432; PR #434; deploy 28/12; runtime 28/12 |
| Ficha de identidade legível por agente no Escritório (quem é, alma/instruções, pode/não pode, modelo, custo) e auxiliares internos v1 somente leitura (`x/2` e vínculos não identificáveis). | Super admin | ADRs 0433 e 0435; PRs #435/#436; deploy 28/12; runtime 28/12 |
| Checkout de teste coleta o perfil da empresa para o provisionamento pós-checkout em modo teste (sem PII na auditoria). | Super admin / operação | ADR 0431; PR #433; deploy 28/12; Stripe somente teste |
| Core com o modelo padrão global normalizado para `deepseek-ai/DeepSeek-V4.1-Flash-1214` (ADR 0429), mantendo 1017 na allow-list. | Super admin / operação | ADR 0429; runtime 28/12 após deploy |
| Código da fila de aprovações e da ponte Paperclip instalado em Core/Web (#431/#432), com a ponte e o envio real **desligados** em produção; nenhuma decisão real executada. | Operação interna | ADR 0430; runtime 28/12 |
| Remediação de permissões dos setores internos no Paperclip (v1 parcial, #439): ficha de identidade trata permissão ilegível como negada e alerta o resíduo de `tasks:assign` por `simple_default`; script de remediação versionado no Escritório. Parcial: `canAssignTasks` efetivo segue `true` por `simple_default` (bloqueio upstream); não anunciar como concluído. | Super admin / operação | ADR 0436; PR #439; deploy 28/12; runtime 28/12 |
| Caixa de e-mail por funcionária e canal do dono no WhatsApp (fase 1): esqueletos simulados no Core instalados na imagem de produção, sem provedor, credencial, caixa, domínio/DNS, webhook, rota ou envio real. | Operação interna (código instalado) | ADRs 0437 e 0438; PRs #440/#441; deploy 28/12 |
| Manager da Evolution (WhatsApp) fechado para a internet: a página e a API não respondem mais pelo endereço público (404). O Aranha acessa apenas por túnel SSH para a VPS, na porta local 18081 (`http://127.0.0.1:18081/manager`), ou pelo loopback da VPS; o caminho interno do messaging segue funcionando. | Aranha / operação | ADR 0439; PR #443 mergeado; 404 verificado 28/12 |
| Ficha de identidade do Escritório mostra a situação do e-mail da funcionária e do canal do dono no WhatsApp em linguagem simples: em produção aparece **Não configurado**, com o que está desligado e o que falta o Aranha decidir para ligar de verdade. Nenhum endereço, número ou vínculo real é inventado. | Super admin / operação | ADR 0440; PR #444; deploy e runtime 28/12 |
| Pacotes de nicho v1 no Escritório: cards por segmento (elétrica/serviços, loja/comércio, clínica) com o que a equipe interna pode fazer, slots de regra do dono, limites e ferramentas do pacote curado. A capacidade efetiva aparece **bloqueada (fail-closed)** e **não há botão nem rota de ativar/desativar pacote de nicho**; o pacote de ferramentas do segmento e os controles de conector/plugin continuam reais e auditados. | Super admin / operação | ADR 0441; PR #446; deploy 28/12; runtime 28/12 |
| Projeção somente leitura do Core para a ficha de identidade (ADR 0442): rota interna `/internal/v1/office/identity-services` habilitada no Core e consumida pelo Escritório com token de serviço em arquivo montado e restrito, distinto dos demais segredos. Sem token e com token errado retorna 401; com token retorna 200 no contrato estrito (só simulado ou não configurado, sem telefone, credencial, PII, caixa ou envio real). Em produção não há estado simulado configurado, então a ficha segue **Não configurado**; a projeção está ligada e o caminho interno provado. | Super admin / operação | ADR 0442; PR #447; deploy 28/12 15:10 UTC; evidência local da rota e snapshot |
| Console do dono somente leitura v1 (ADR 0443): a página inicial do Web mostra Sua funcionária, O que ela fez, Aprovações pendentes e Plano e ELUS360 em linguagem simples, sem botões de enviar/aprovar/pagar. A rota do Core exige sessão e vínculo ativo com a empresa, roda em transação somente leitura e devolve 401 sem token ou token errado; plano/ELUS360 aparece **não informado** enquanto não houver fonte canônica segura ligada. | Dono(a) / admin / member | ADR 0443; PR #448; deploy 28/12 15:39 UTC; evidência de deploy |
| Projeção de plano/ELUS360 no console do dono (ADRs 0444/0445): o Platform Admin grava no journal v1 atômico (`activation-state.json`, `0600`, `rename`) ao ligar/desligar o ELUS360 e o Core lê o mesmo journal **somente leitura** (mount `ro` em `/run/elus360-activation`, `WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE` absoluto). A projeção está ligada e aceita `active`, `inactive`, `not-configured` e `unavailable`; empresas sem evento canônico no journal seguem **não informado**, sem preço, cobrança ou botão. Provas de produção: owner-console 401 sem token e 401 com token errado; projeção #447 401/401/200; escrita no mount `ro` do Core recusada (`EROFS`); probe do módulo de journal com abort e hash inalterado. | Dono(a) / admin / member (leitura) | ADRs 0444 e 0445; PR #450; deploy 28/12 20:19 UTC; evidência de deploy |

Ressalvas: o piloto de compra é **somente Stripe teste**, não cria automaticamente a Ana no Core e não configura o provisionamento pós-checkout em produção. Leitura do CRM está provada; as 4 escritas estão configuradas em Ask first, mas ainda não foram executadas com credencial real. A ponte de aprovações Paperclip e o envio supervisionado seguem com flag desligada em produção. Na janela do #450 nenhum toggle real de empresa foi acionado: a prova do journal foi um probe do módulo em produção com prepare/abort e hash inalterado; o toggle em si segue coberto por testes/CI.

## Pronto, aguardando deploy

Está mergeado em `main` com CI verde, mas **não está em produção**. Não anunciar como disponível.

| O que muda | Evidência | Observação |
|---|---|---|
| Provisionamento pós-checkout em modo teste: pagamento → organização → Ana ativa e vinculada. | ADR 0422; E2E GREEN de 28/12 | Código em `main`; o ativador em produção segue na imagem anterior (`v1-d2fe2136`), sem provisionamento configurado, e a flag está desligada. |

## Em revisão

| O que muda | Evidência | Observação |
|---|---|---|
| **Reconciliação histórica do journal ELUS360 (ADR 0446)**: script/CLI com dry-run por padrão que lista divergências entre conexões ELUS360 vivas no Paperclip e o journal v1; `--apply` exige ator e auditoria, grava eventos atômicos `reconcile_<uuid>` com `source=reconcile`, é idempotente e nunca altera o Paperclip; ambiguidade ou journal inválido falha fechado sem escrita. | ADR 0446; PR em revisão; 6 testes focados verdes | Em revisão: não aplicado em produção; só anunciar depois de merge, CI verde e execução autorizada de dry-run/apply. |

## Em desenho / não iniciado

- Criação guardada de auxiliares, invisibilidade no app do cliente, regra de nunca falar com dono/cliente, teto de uso e auditoria (ADR 0433 §4).
- Caixa de e-mail própria da Ana: só o esqueleto simulado do adapter no Core em produção (ADR 0437, deploy 28/12). A ficha do Escritório mostra o estado como **não configurado** (ADR 0440, em produção desde 28/12); a projeção somente leitura simulada está em revisão (ADR 0442) e provedor real, caixa, domínio/DNS seguem para depois de decisão do Aranha. Canal Telegram e áudio/STT seguem não iniciados.
- Canal do dono no WhatsApp: só desenho e esqueleto simulado no Core em produção (ADR 0438, deploy 28/12). A ficha do Escritório mostra o estado como **não configurado** (ADR 0440, em produção desde 28/12); a projeção somente leitura simulada está em revisão (ADR 0442); persistência/migração, rota/webhook, decider real na fila existente, provedor Meta em modo teste e telas do app ficam para as fatias seguintes.
- Outras frentes registradas em ADR sem implementação ou ativação em produção.

## Não anunciar como disponível

- **Venda real / Stripe produção**: todo o fluxo de cobrança é somente modo teste (`livemode=false`); `livemode=true` falha fechado.
- **Envio de resposta ao cliente pelo app / resposta automática**: a flag de envio supervisionado está desligada em produção; o E2E usou gateway simulado e foi revertido.
- **Fila `/approvals` ativa em produção**: o código foi deployado em 28/12, mas a ponte Paperclip e o envio supervisionado seguem desligados; a fila Paperclip só foi validada em janela de teste e a atenção humana real aparece em Trabalho.
- **Provisionamento automático após o checkout**: testado em janela, não ativo em produção.
- **RAG vetorial, embeddings, chunking ou leitura automática de arquivos**: não existe. A base oficial é composta de fatos/regras aprovados e arquivos de evidência privados.
- **Auxiliares ocultos completos**: a leitura no Escritório está em produção desde 28/12 (#435/#436); criação, invisibilidade no app, bloqueio de mensageria e teto de uso continuam em desenho.
- **Telegram e áudio/STT**: não ativos.
- **Caixa de e-mail da Ana e canal do dono no WhatsApp**: apenas esqueletos simulados no Core (#440/#441) e projeção somente leitura simulada instalada em produção (#447) mas sem nenhum estado simulado configurado; sem provedor, credencial, caixa real, número, DNS, webhook, vínculo ou envio real. A ficha segue **Não configurado**.
- **Plano, preço ou ELUS360 dentro do app do cliente**: o console do dono está disponível em produção e a projeção somente leitura do journal ELUS360 está ligada no Core; empresas sem estado canônico no journal mostram **não informado** (fail-closed). A reconciliação histórica do journal (ADR 0446) está em revisão e não foi aplicada em produção. Não há valor, cobrança ou botão de pagamento; não prometer plano incluído, valor ou assinatura pelo app.
- **Remediação de permissões do Paperclip (#439) como concluída**: parcial; `canAssignTasks` efetivo segue `true` por `simple_default` do Paperclip v2026.1221.0 (bloqueio upstream documentado).
- **Prontuários/dados clínicos no CRM ou na IA**: fora da camada comercial; não oferecer como integração.

## Base de produção reconciliada

A base de produção e as pendências de reconciliação ficam em [04-engenharia/README.md](04-engenharia/README.md).
