# Changelog vendável da Wandora

Última reconciliação: **2026-12-29** (janela de deploy de 29/12 01:07 UTC sobre `main 542b640f`: o PR #462 — leitura leiga e consistência visual do Escritório — foi mergeado e o Escritório foi atualizado para `wandora/platform-admin:office-v6-542b640f726b`, sobre o acumulado #458/#460/#461 já implantado; largura total, contraste maior, avatar de empresa com iniciais, códigos internos recolhidos em **Código interno**, jargão traduzido e nome **Pacotes e plugins**. Provas sem sessão humana: render com snapshot real (3 empresas reais e 3 de teste; ficha da Ana com auxiliares General/Vendas; canais uma vez por empresa), 7/7 containers healthy com restarts 0, `healthz`/`readyz` 200, 302 Access, 401 fail-closed e `WANDORA_CLOUDFLARE_ACCESS_*` vazias. Core/Web (`candidate-58178b59497e`), Paperclip e ativador não foram recriados; contagens, migração 021, policies ELUS360 (`79418bbd…`), journal (`f55ee292…`) e Stripe teste intactos; disco 24G livres (88%). Antes desta janela: às 00:37 UTC o acumulado #460+#461 foi implantado em `office-v5-18ea6e548528`; às 23:36 UTC o #458 separou teste de real em `office-v4-e9500b697e1b`; às 23:10 UTC o #459 foi implantado em Core/Web (`candidate-58178b59497e`). **Clique autenticado do Aranha segue PENDENTE** no [checklist](checklist-clique-autenticado-2026-12-29.md).)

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
| **Meu Escritório** na sidebar do cliente (ADR 0447): página `/office` com quatro cartões de conexão em estado honesto (WhatsApp do dono, e-mail/Gmail, assistente pessoal e outros aplicativos do pacote); WhatsApp só em modo simulado quando configurado, os demais não configurados, sem botão de conectar. | Dono(a) / admin / member (leitura) | ADR 0447; PR #455 mergeado e implantado em 28/12 22:45 UTC (`87a843dc62f0`) |
| **Minha funcionária** no console do dono (ADR 0448): cartão somente leitura com nome, função, status, o que ela pode fazer, o que não faz sem aprovação, ELUS360 e e-mail/canal do dono sempre como **Em preparação**; auxiliares internos não aparecem. | Dono(a) / admin / member (leitura) | ADR 0448; PR #456 mergeado e implantado em 28/12 22:45 UTC (`87a843dc62f0`) |
| **Aprovações e Trabalho com estado honesto** (#459): leitura da fila de Aprovações separada da flag de envio (o dono vê propostas pendentes com `WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false`), aprovação bloqueada fail-closed (`409 send-unavailable`, sem envio), recusa sem envio e Trabalho isolando funcionária sem vínculo com contadores em `—` quando a leitura está incompleta ou em erro. | Dono(a) / admin / member (leitura) | PR #459 mergeado e implantado em 28/12 23:10 UTC sobre `main 58178b59` (`candidate-58178b59497e`); provas de contrato/leitura, isolamento entre empresas e fail-closed sem sessão registradas no relatório; clique autenticado do dono e fila na tela ainda não verificados nesta janela |
| Ensinar a empresa em **Empresa**: Regras da Casa e Informações da empresa, com criar, corrigir (histórico preservado), retirar, anexar arquivo privado e baixar. | Dono(a) / admin; member lê | ADRs 0169–0197; runtime 27/12 |
| Acompanhar o desenvolvimento da Ana em 4 marcos (Papel, Comportamento, Prática, Experiência), com aprendizados aprovados. | Dono(a) / admin | ADRs 0264–0274; runtime 27/12 |

A base de conhecimento da empresa é oficial e versionada, mas **não é um pipeline RAG vetorial**. Os arquivos anexados são evidência privada; ver [03-ana](03-ana/README.md).

## Disponível em produção — operação interna / super admin

| O que pode ser anunciado | Para quem | Evidência |
|---|---|---|
| Escritório do super admin: visão geral, empresas, ficha, saúde, auditoria, ações auditadas e financeiro somente em teste. | Aranha / super admin | ADRs 0415 e 0419; runtime 28/12 |
| Aplicar pacote de segmento, ativar/desativar o plugin ELUS360 (4 escritas em Ask first) e ligar/desligar conector com guardas. O liga/desliga do ELUS360 grava evento no journal v1 de forma atômica e fail-closed (ADR 0445). | Super admin | ADRs 0416, 0419 e 0445; runtime 27–28/12; deploy 28/12 20:19 UTC |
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
| Projeção de plano/ELUS360 no console do dono (ADR 0444/0445/0446): o #450 está em produção com a projeção **ligada em modo somente leitura** no Core, lendo o journal v1 em montagem `ro`; o contrato aceita `not-configured`, `active`, `inactive` e `unavailable`, sem preço, cobrança ou botão. Quando o journal tem estado canônico para a empresa, o ELUS360 aparece como ativo ou **ELUS360 DESATIVADO.**; estados sem evento no journal continuam fail-closed (não informado). A divergência histórica da empresa Wandora (`b98e1128…`) foi reconciliada e auditada em 28/12 21:06 UTC (ADR 0446) e a projeção do Core passou a resolver `active` para essa empresa. O plano contratado segue não informado. | Dono(a) / admin / member (leitura) | ADR 0444/0445/0446; PRs #450/#451; deploy 28/12 20:19 e 21:05 UTC; aplicação 28/12 21:06 UTC |
| Reconciliação histórica do journal ELUS360 (ADR 0446, PR #451): script `reconcile-elus360-journal.mjs` instalado no Escritório `office-v3-dd997cf97710`, com dry-run somente leitura por padrão e apply explícito com ator e auditoria. Em produção, o dry-run listou exatamente 1 divergência (`b98e1128…`, plugin habilitado ao vivo sem evento no journal) e 0 ambiguidades; o apply gravou o evento `processed` `source=reconcile` (`already_active`) e a auditoria de ator/horário; a segunda execução foi idempotente (nenhum evento novo); o journal permaneceu `0600` e o Paperclip não recebeu `PATCH`. Nenhum histórico foi apagado. | Super admin / operação | ADR 0446; PR #451; deploy 28/12 21:05 UTC; aplicação 28/12 21:06 UTC |
| **Escritório — separação visual de teste e real (PR 1)** (#458): empresas `canary`/`E2E`/`proof` recebem selo **TESTE** e ficam fora das contagens e alertas da Visão geral (em seção recolhida, sem remoção de dados); autores de auditoria `.test` recebem selo **TESTE**; o Financeiro de teste exibe selo **MODO TESTE**, sem `livemode=false` na tela. No snapshot real, 3 reais (28PRO, MEDICSPRO, Wandora) e 3 de teste (Canary, E2E, Proof); nenhuma empresa removida ou alterada no Paperclip. | Super admin / operação | PR #458; testes locais 72/72 e CI no head do rebase; deploy 28/12 23:36 UTC sobre `main e9500b69` (`office-v4-e9500b697e1b`); clique autenticado do Aranha ainda a conferir |
| **Escritório — acumulado #460+#461** (#460/#461): service token Cloudflare Access somente leitura fail-closed (`WANDORA_CLOUDFLARE_ACCESS_*` vazias, caminho desligado, escrita negada) e ficha própria do funcionário/auxiliar, abas/índice e canais uma vez por empresa; ficha do funcionário/auxiliar e abas renderizadas com o snapshot real, canais uma vez por empresa e 401 sem token/errado/asserção Cloudflare falsa. | Super admin / operação | ADR 0449; PRs #460/#461; deploy 29/12 00:37 UTC sobre `main 18ea6e54` (`office-v5-18ea6e548528`); backup `deploy-2130-20261229T003638Z`; rollback `office-v4-e9500b697e1b`; disco 24G livres (88%) |
| **Escritório — leitura leiga e consistência visual (#462)**: largura total, contraste maior, logo `W` e avatar de empresa com iniciais, códigos internos recolhidos em **Código interno**, jargão traduzido na tela (`última leitura`, `servidor`, `conexões`, `situação`/`status`, `administrador`) e nome **Pacotes e plugins**. Renderizado com o snapshot real: avatares `28`/`ME`/`WA`, 6 códigos recolhidos, 5 abas, ficha da Ana com auxiliares General/Vendas e canais uma vez por empresa; 7/7 containers healthy, `healthz`/`readyz` 200, 302 Access e 401 fail-closed. | Super admin / operação | PR #462 mergeado em `main 542b640f`; deploy 29/12 01:07 UTC no Escritório (`office-v6-542b640f726b`); backup `deploy-2200-20261229T010636Z`; rollback `office-v5-18ea6e548528`; disco 24G livres (88%); clique autenticado do Aranha **PENDENTE** |

Ressalvas: o piloto de compra é **somente Stripe teste**, não cria automaticamente a Ana no Core e não configura o provisionamento pós-checkout em produção. Leitura do CRM está provada; as 4 escritas estão configuradas em Ask first, mas ainda não foram executadas com credencial real. A ponte de aprovações Paperclip e o envio supervisionado seguem com flag desligada em produção.

## Estado das três áreas após #455–#462 (29/12)

| Área | Disponível em produção (evidência) | RED / PENDENTE honesto |
|---|---|---|
| **Área do dono (cliente)** | **Meu Escritório** (#455) e **Minha funcionária** (#456) em 28/12 22:45 UTC; **Aprovações** (leitura com aprovação fail-closed, sem envio) e **Trabalho** (isolamento por funcionária e contadores honestos) em 28/12 23:10 UTC (#459), em Core/Web `candidate-58178b59497e`. | Clique autenticado do Aranha **PENDENTE** ([checklist](checklist-clique-autenticado-2026-12-29.md)); envio real desligado (`WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false`); aprovar não envia; auxiliares internos não aparecem para o dono; sem conexão real/OAuth/vínculo de WhatsApp. |
| **Escritório do administrador** | #458 teste x real (`office-v4`), #460 service token fail-closed e #461 ficha própria/abas/canais (`office-v5`), #462 leitura leiga/visual (`office-v6-542b640f726b`, 29/12 01:07 UTC), todos com 7/7 containers healthy, `healthz`/`readyz` 200, 302 Access, 401 fail-closed e integridade pré/pós intacta. | Clique autenticado **PENDENTE**; app Access dedicado ao `/escritorio` e token do Atlas dependem do passo do Aranha no Cloudflare (nada configurado no Cloudflare/VPS); Portainer aguarda decisão do Aranha; itens 4/5/6/11 seguem **RED/PENDENTE** até print/build; observabilidade fora de produção; Stripe somente teste, sem preço/gasto/governança de IA. |
| **Ana e base de conhecimento** | Sem mudança de runtime/grounding por #455–#462; base oficial de fatos/regras, arquivos como evidência privada, 8 leituras do CRM pelo plugin e 4 escritas em Ask first seguem como antes. | Caixa de e-mail da Ana e canal do dono no WhatsApp seguem **Não configurado** (sem provedor, caixa, número, DNS, vínculo ou envio real); auxiliares internos só existem como leitura no Escritório, sem criação/invisibilidade no app; RAG vetorial, embeddings e leitura automática de arquivos não existem; itens clínicos seguem fora da camada comercial. |

## Pronto, aguardando deploy

Está mergeado em `main` com CI verde, mas **não está em produção**. Não anunciar como disponível.

| O que muda | Evidência | Observação |
|---|---|---|
| Provisionamento pós-checkout em modo teste: pagamento → organização → Ana ativa e vinculada. | ADR 0422; E2E GREEN de 28/12 | Código em `main`; o ativador em produção segue na imagem anterior (`v1-d2fe2136`), sem provisionamento configurado, e a flag está desligada. |

## Em revisão

| O que muda | Evidência | Observação |
|---|---|---|
| Itens 4, 5, 6 e 11 da inspeção do Aranha (datas/linguagem de status, atalhos e demais achados visuais) seguem pendentes de print/build do Aranha; não houve correção nem suposição de causa. | Inspeção do Aranha em 28/12 | Aguardando print/build autenticado para diagnóstico factual. |
| **Console da empresa (primeiro corte, somente leitura)** no Escritório: nova aba inicial na ficha da empresa reunindo funcionárias, canais (estado), aprovações pendentes, pacotes/plugins ativos e uso em linguagem leiga, derivada do snapshot existente na rota `/office`; sem escrita, sem envio real e com `Ask first` intacto. Ainda não está em produção. | ADR 0450; PR em revisão com testes e CI no head exato | Em revisão, sem merge e sem deploy. |

## Em desenho / não iniciado

- Criação guardada de auxiliares, invisibilidade no app do cliente, regra de nunca falar com dono/cliente, teto de uso e auditoria (ADR 0433 §4).
- Caixa de e-mail própria da Ana: só o esqueleto simulado do adapter no Core em produção (ADR 0437, deploy 28/12). A ficha do Escritório mostra o estado como **não configurado** (ADR 0440, em produção desde 28/12); a projeção somente leitura simulada está em produção desde 28/12 (ADR 0442, PR #447) e provedor real, caixa, domínio/DNS seguem para depois de decisão do Aranha. Canal Telegram e áudio/STT seguem não iniciados.
- Canal do dono no WhatsApp: só desenho e esqueleto simulado no Core em produção (ADR 0438, deploy 28/12). A ficha do Escritório mostra o estado como **não configurado** (ADR 0440, em produção desde 28/12); a projeção somente leitura simulada está em produção desde 28/12 (ADR 0442, PR #447). A primeira tela do cliente sobre conexões (**Meu Escritório**) está em produção desde 28/12 22:45 UTC (ADR 0447, PR #455), somente leitura e sem botão de vínculo real; persistência/migração, rota/webhook de vínculo, decider real na fila existente e provedor Meta em modo teste ficam para as fatias seguintes.
- Outras frentes registradas em ADR sem implementação ou ativação em produção.

## Não anunciar como disponível

- **Venda real / Stripe produção**: todo o fluxo de cobrança é somente modo teste (`livemode=false`); `livemode=true` falha fechado.
- **Envio de resposta ao cliente pelo app / resposta automática**: a flag de envio supervisionado está desligada em produção; o E2E usou gateway simulado e foi revertido.
- **Envio real pela fila `/approvals`**: a fila já lê propostas pendentes com o envio automático desligado desde 28/12 23:10 UTC (#459), mas a ponte Paperclip e o envio supervisionado seguem desligados; aprovar é fail-closed (`409 send-unavailable`, sem envio) e recusar não envia nada. Não prometer envio real nem aprovação automática.
- **Provisionamento automático após o checkout**: testado em janela, não ativo em produção.
- **RAG vetorial, embeddings, chunking ou leitura automática de arquivos**: não existe. A base oficial é composta de fatos/regras aprovados e arquivos de evidência privados.
- **Auxiliares ocultos completos**: a leitura no Escritório está em produção desde 28/12 (#435/#436); criação, invisibilidade no app, bloqueio de mensageria e teto de uso continuam em desenho.
- **Telegram e áudio/STT**: não ativos.
- **Caixa de e-mail da Ana e canal do dono no WhatsApp**: apenas esqueletos simulados no Core (#440/#441) e projeção somente leitura simulada instalada em produção (#447) mas sem nenhum estado simulado configurado; sem provedor, credencial, caixa real, número, DNS, webhook, vínculo ou envio real. A ficha segue **Não configurado**.
- **Plano, preço ou ELUS360 dentro do app do cliente**: o console do dono está disponível em produção e mostra **não informado** (fail-closed); a projeção da fatia 2 (ADR 0444) segue desligada por padrão porque o journal de ativação e a conexão viva do Paperclip podem divergir. Não há valor, cobrança ou botão de pagamento; não prometer plano incluído, valor ou assinatura pelo app.
- **Remediação de permissões do Paperclip (#439) como concluída**: parcial; `canAssignTasks` efetivo segue `true` por `simple_default` do Paperclip v2026.1221.0 (bloqueio upstream documentado).
- **Prontuários/dados clínicos no CRM ou na IA**: fora da camada comercial; não oferecer como integração.

## Base de produção reconciliada

A base de produção e as pendências de reconciliação ficam em [04-engenharia/README.md](04-engenharia/README.md).
