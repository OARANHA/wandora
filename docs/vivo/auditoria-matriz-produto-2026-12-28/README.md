# Auditoria de produto tela por tela — Wandora × ELUS360

Data: 2026-12-28
Solicitante: Aranha (pedido repassado por Atlas-nuvem, na fila sem interromper as frentes em andamento)
Autora: ELUS NEXUS
Status: **AUDITORIA E DESENHO PARA REVISÃO — documento e evidência sem segredo; nenhum código de produto alterado, nenhum deploy, nenhuma conexão real criada, nenhum gasto, Stripe somente teste.**

Este documento responde, com evidência separada por tipo:

1. o que cada tela do cliente e do Escritório super admin realmente faz hoje;
2. quais funcionalidades podem virar toggle no admin por empresa/pacote e qual backend sustenta cada uma;
3. o que o ELUS360 já tem pronto e reutilizável via plugin/API, sem duplicar na Wandora;
4. um desenho de pacotes e uma recomendação inicial de limites por plano para revisão do Aranha, sem mudar preço nem termos comerciais.

## Resumo executivo

- **Cliente:** seis das sete telas pedidas estão em produção (Início, Equipe, Trabalho, Conversas, Aprovações, Empresa), mas **Aprovações está fail-closed/desligada**: a rota do Core responde 404 porque o envio supervisionado e a ponte de aprovações estão desligados. **Meu Escritório** (a sétima) foi mergeado em `main` no PR #455 (`f16f7477`) e ainda **não está implantado**. O cartão **Minha funcionária** é o PR #456, em revisão após rebase (`516cdeda`) sobre a `main` atual, também sem merge e sem deploy.
- **Buraco real para o dono leigo:** em produção ele vê a atenção humana em Trabalho, mas **não consegue aprovar envio** (flag desligada) e **não tem botão de recusar em Trabalho**; a página Aprovações fica vazia porque a rota devolve 404 sem os serviços ligados. A tela de Conversas é somente leitura. Não há canal real de WhatsApp do dono, caixa de e-mail, Gmail, assistente pessoal nem outros aplicativos do pacote.
- **Escritório:** o que é real e auditado hoje é: pausar/liberar empresa, trocar modelo dentro da allow-list, aplicar pacote de segmento em teste, ligar/desligar plugin ELUS360 com journal, ligar/desligar conector com guardas, aprovar/recusar escrita pendente no Paperclip, gerar checkout ELUS360 em Stripe teste. **Não existe** toggle de pacote de nicho (fail-closed), de plano/entitlement, de limites, de criação de conexão OAuth/API key, de canal/e-mail do dono ou de provisionamento pós-checkout.
- **Paperclip ao vivo (2026-12-28):** `v2026.1221.0`, commit `f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7`, **102 entradas** no catálogo (101 apps + 1 plugin ELUS360), **zero conector WhatsApp**, ELUS360 com **8 leituras + 4 escritas** (bridge), ativo em 2 das 6 empresas. Evidência em [evidence/paperclip-catalog-live.json](evidence/paperclip-catalog-live.json).
- **ELUS360:** já tem WhatsApp (WAHA QR multi-número e Meta Cloud API), inbox/conversas, CRM (contatos, funis, leads), catálogo/produtos, agentes de IA com RAG e um MCP com 110 ferramentas (55 leitura, 54 escrita, 1 handoff), além de um motor de planos/limites para assentos, canais e teto de IA. O plugin ELUS360 da Wandora expõe só uma fatia mascarada (8 leituras + 4 escritas Ask first) e **não** tem catálogo nem envio de WhatsApp. Reconstruir isso na Wandora seria duplicação.
- **Pacotes e limites:** hoje não existe backend de pacote comercial nem de teto de produtos/contatos em nenhum dos dois produtos. O caminho coerente é: ELUS360 continua dono dos dados de CRM/catálogo e do motor de plano; a Wandora guarda entitlement e exibe/administra o pacote, sem um segundo contador. A recomendação inicial de limites está no §5.3 e é só proposta para revisão.

## Escopo, método e limites desta auditoria

### Onde foi executado

- Análise de código, rotas, testes e documentação em ambiente Linux do OpenBot.
- Conferências ao vivo **somente leitura** em 2026-12-28:
  - containers existentes via API do Portainer, sem criar/remover container e sem alterar estado: imagens em execução, `/healthz`, `/readyz`, respostas sem autenticação de rotas do Core/Web/Escritório, presença de telas no bundle web implantado e chamadas `GET` ao Paperclip (`/api/health`, `/api/companies`, `/api/companies/:id/tools/gallery`, `/api/companies/:id/tools/connections`).
  - Leitura de variáveis booleanas/caminho não secretos do Core e do Escritório; nenhum token, senha, chave ou segredo foi lido, impresso ou gravado.
- **Não houve build local.** O ambiente desta tarefa não tem acesso a `E:\laboratorios\` na máquina do Aranha; a verificação pesada será feita pelo CI do GitHub no PR de documentação, em runner hospedado, e não na VPS da Wandora.
- Nenhum login foi feito no app do cliente nem no Escritório; nenhuma escrita, decisão de aprovação, checkout, cobrança ou envio foi executado. O tenant ELUS360 real não foi consultado.

### Bases conferidas

| Produto | Base | Observação |
|---|---|---|
| Wandora | `OARANHA/wandora` `main` `f16f747741c6bc981ae69d3adeb5488a9c4c7fe0` | Leitura original desta matriz em `204e8d7f`; branch atualizada por rebase sobre `f16f7477`. PR #455 (`Meu Escritório`, ADR 0447) está **mergeado em `main` e ainda não implantado**; PR #456 (`Minha funcionária`, `feat/owner-console-minha-funcionaria-v1`, head `516cdeda` após rebase) está **em revisão, sem merge**. |
| Wandora em produção | Core e Web `candidate-3dd297e49965`; Escritório `office-v3-dd997cf97710`; Paperclip `wandora/paperclip:v2026.1221.0-rebase-candidate` | Imagens conferidas nos containers em execução. O bundle web implantado contém as telas de main e **não** contém Meu Escritório. |
| ELUS360 | `OARANHA/elus360` `main` `114fda91eb72219f95e8fba96080e94116b387b3` | `CHANGELOG.md` no topo: versão 1.177.0 (2026-12-24). Código lido, não executado. |

### Legenda de estado usada nas matrizes

- **Funciona (leitura)**: rota e tela presentes na imagem implantada e conferidas ao vivo em leitura, ou fluxo de leitura comprovado por rota + documentação de produção. Não significa que o fluxo de escrita foi exercitado nesta auditoria.
- **Presente**: código/rota/tela existem em `main` e na imagem implantada, mas não foram exercitados nesta auditoria (ou dependem de login/configuração que não foi usada).
- **Presente · em teste**: existe e roda, mas só em modo teste/simulado ou com validações fechadas.
- **Simulado**: só esqueleto/adapter em memória ou estado de teste; sem provedor, persistência ou efeito real.
- **Fail-closed**: por desenho, bloqueia ou responde "não configurado/indisponível" em vez de inventar estado.
- **Em revisão**: PR aberto, fora de `main` e do deploy.
- **Aguardando deploy**: mergeado em `main` com CI verde, ainda fora de produção.
- **Ausente**: não há rota, tela ou backend no produto.

> "Configurado" descreve o que o ambiente tem ligado; "presente" descreve o que existe no código/imagem; "provado" é o que foi efetivamente verificado por leitura ao vivo ou por teste/documento citado. Em cada linha a evidência diz o que é.

---

## 1. Cliente Wandora (apps/web) — tela por tela

### 1.1 Rotas em `main` e presença no deploy

Fonte: `apps/web/src/router.tsx`, `apps/web/src/components/AppShell.tsx` em `main` (leitura original em `204e8d7f`, atualizada para `f16f7477`) e busca de textos no bundle `/usr/share/nginx/html/assets` do container `wandora-web`.

| Rota | Página | Em `main`? | No bundle de produção? | Observação |
|---|---|---:|---:|---|
| `/` | `DashboardPage` (Início) | Sim | Sim | Texto "O QUE IMPORTA EM" encontrado no bundle. |
| `/team` | `TeamPage` (Equipe) | Sim | Sim | Texto "GERENCIE COMO" encontrado. |
| `/work` | `WorkPage` (Trabalho) | Sim | Sim | Texto "ACOMPANHE DO PEDIDO" encontrado. |
| `/conversations` | `ConversationsPage` (Conversas) | Sim | Sim | Texto "VEJA O CONTEXTO REAL" encontrado. |
| `/approvals` | `ApprovalsPage` (Aprovações) | Sim | Sim | Texto "NENHUMA APROVAÇÃO PENDENTE" encontrado. Rota do Core em produção responde 404 (serviços desligados), então a tela cai no estado vazio "desabilitado". |
| `/company` | `CompanyPage` (Empresa) | Sim | Sim | Texto "REGRAS DA" encontrado. |
| `/office` | `OfficePage` (Meu Escritório) | **Sim** (mergeado no PR #455) | **Não** | Em `main` desde `f16f7477`; ainda sem deploy. Textos "MEU ESCRITÓRIO"/"SUAS CONEXÕES" e rota Core `office-connections` ausentes na produção (404 ao vivo). |
| `/start`, `/login`, `/accept-invite`, `/recover-access` | Onboarding/equipe e autenticação | Sim | Sim | Suporte ao fluxo de convite e primeiro dia. |

### 1.2 Início `/` — Console do dono (somente leitura)

| Funcionalidade real hoje | Estado provado | Evidência | O que falta para o dono leigo |
|---|---|---|---|
| Cabeçalho com saudação, empresa ativa e aviso "painel do dono · somente leitura" | **Funciona (leitura)** | `DashboardPage.tsx`; texto no bundle; `GET /api/v1/organizations/:id/owner-console` responde 401 sem sessão (rota viva). | Nada bloqueante; o aviso é técnico, não explica o que o dono ganha ao assinar. |
| Indicadores: funcionárias digitais, trabalhos recentes, aprovações pendentes | **Funciona (leitura)** | `owner-console` consulta `wandora.digital_employees`, `digital_employee_work_operations`, `work_proposals`; bundle atual. | Sem indicação do plano/limites e sem separar "aprovação do Core" de "escrita no CRM aguardando Paperclip". |
| Cartão "Quem trabalha com você" com nome, papel e status | **Funciona (leitura)** | `human-owner-console.ts`; `DashboardPage.tsx`. | Não mostra o que ela pode/não pode fazer sem aprovação nem o estado do e-mail/canal (vem no PR #456). |
| Cartão "O que ela fez" com último trabalho e prévia do resultado | **Funciona (leitura)** | `owner-console` lê operações e `result_summary`; bundle. | Não permite abrir o detalhe nem agir; só link para Trabalho. |
| Cartão "O que espera você" com pendências `attention-required` | **Funciona (leitura)** | Consulta direta a `work_items`/`work_proposals`; bundle. | Não inclui a fila Ask first do Paperclip; sem botão de decidir; direciona para Trabalho, que em produção não tem recusar. |
| Cartão "Plano e ELUS360" com estados ativo / desativado / não informado / indisponível | **Presente; fail-closed por empresa** | `owner-console-plan.ts`, projeção pelo journal v1; `WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE=/run/elus360-activation/activation-state.json` montado no Core; empresa reconciliada aparece `active`, demais sem evento ficam `not-configured`/`unavailable`. | O **plano contratado** nunca é mostrado ("não informado"); não há nome do plano, preço, limites, upgrade ou link comercial. O texto do changelog ainda tem uma frase antiga dizendo que a projeção está desligada por padrão, conflitando com o topo e com o runtime atual. |
| Cartão "Minha funcionária" (o que ela pode fazer, o que exige aprovação, ELUS360, e-mail e WhatsApp "Em preparação") | **Em revisão — ausente em produção** | PR #456 (head `516cdeda` após rebase sobre `f16f7477`), ADR 0448; não está em `main` nem no bundle implantado. | Depende de merge/deploy; ainda assim não conecta nada, só explica com honestidade. |

### 1.3 Equipe `/team`

| Funcionalidade real hoje | Estado provado | Evidência | O que falta para o dono leigo |
|---|---|---|---|
| Listar funcionárias digitais da empresa com status ativa/pausada, papel e autonomia supervisionada | **Funciona (leitura)** | `TeamPage.tsx`; `GET /digital-employees` responde 401 sem sessão; bundle atual. | Explica "supervisionada", mas não o que isso significa em tarefas do dia a dia. |
| Contratar a Ana quando o catálogo e a elegibilidade permitem | **Presente; fail-closed quando inelegível** | `POST /digital-employees` no Core; `EmptyTeam` e botão "Contratar Ana" só aparecem se `hire.available` ou `reconciliation-required`. | Quando não disponível, o dono vê "sem nova contratação disponível" sem um caminho claro de próximo passo. Não há tela de plano/limite que explique o motivo comercial. |
| Ativar funcionária pausada | **Presente** | `POST /digital-employees/:id/activate`; UI só mostra botão se `status=paused` e `activation.available`. | Não exercitado nesta auditoria; estados de indisponibilidade são genéricos. |
| Ver desenvolvimento em 4 marcos e criar/corrigir/retirar aprendizados | **Presente** | `DigitalEmployeeDevelopmentPanel.tsx`, rotas `/development`, `/development/:entry/retire|correct`; documentado como disponível em produção no changelog. | Falta explicar o impacto prático de cada aprendizado no trabalho diário. |
| "Dar trabalho" para a funcionária (pedido supervisionado) | **Presente** | `DigitalEmployeeWorkDrawer.tsx`; `POST /digital-employees/:id/work`. | O dono não vê prazo/SLA nem o que acontece se a execução falhar; resultado é interno e não é enviado a cliente. |
| Níveis de autonomia Aprendiz / Supervisionada / De confiança | **Fail-closed (somente supervisionada)** | `TeamPage.tsx` mostra os outros dois como "futuro" e desabilitados; contrato só expõe `supervised`. | Não há como evoluir a autonomia pela tela; é decisão de produto/contrato, não bug. |
| Equipe interna/auxiliares ocultos (camada 2) | **Ausente no app (por desenho)** | ADR 0433/0441; console não lê Paperclip; auxiliares não aparecem. | O dono não vê nem contrata auxiliares; existe só leitura `x/2` no Escritório. |

### 1.4 Trabalho `/work`

| Funcionalidade real hoje | Estado provado | Evidência | O que falta para o dono leigo |
|---|---|---|---|
| Listar trabalhos supervisionados por funcionária, com busca e filtros de estado (preparando, enviado, executando, pronto para revisão, execução em verificação) | **Funciona (leitura)** | `WorkPage.tsx`; chama `GET /digital-employees` e `GET /digital-employees/:id/work`; bundle atual. | Sem explicação simples do que cada estado significa para o negócio; sem notificação fora do app. |
| Mostrar o que precisa de atenção humana: última mensagem do cliente, proposta e justificativa | **Funciona (leitura)** | `GET /work/attention-required` responde 401 sem sessão (rota viva); bundle. | A proposta aparece, mas sem contato completo/mascarado e sem histórico lado a lado. |
| Pedir novo trabalho supervisionado | **Presente** | Drawer chama `POST /digital-employees/:id/work`. | Não há confirmação de execução real nem acompanhamento de custo por trabalho. |
| Aprovar e enviar resposta com confirmação canônica em duas etapas | **Fail-closed em produção** | `WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false` verificado no Core; ação só aparece se `sendAction.state=ready`; rota `.../send` existe no código. | O dono vê a proposta, mas não consegue enviar. Se `sendAction` nem é enviado (serviço desligado), a tela pode mostrar a proposta **sem mensagem explicando por que não há botão**. |
| Recusar proposta | **Ausente nesta tela** | `WorkPage` não tem botão de recusar; recusa existe só em `ApprovalsPage` (rota `/proposals/:id/reject`). | Em produção, com Aprovações vazia/desligada, o dono não tem como recusar a proposta pela tela. É o principal buraco de fluxo do cliente hoje. |
| "Ensinar com este trabalho" / resultado interno | **Presente** | `TeachEmployeeFromWork.tsx`; aviso explícito de que nada é enviado a WhatsApp/e-mail. | Falta deixar claro o que vira fato/regra e com qual origem. |

### 1.5 Conversas `/conversations`

| Funcionalidade real hoje | Estado provado | Evidência | O que falta para o dono leigo |
|---|---|---|---|
| Listar conversas canônicas da empresa com pessoa, última mensagem, funcionária responsável e status aberta/encerrada | **Funciona (leitura)** | `ConversationsPage.tsx`; `GET /conversations` responde 401 sem sessão; bundle atual. | Não mostra de qual canal/número veio, nem saúde do canal. |
| Abrir histórico recente (até 100 mensagens mais recentes) com aviso de mensagens anteriores | **Presente** | `GET /conversations/:id`; detalhe com `hasEarlierMessages`; bundle. | Só leitura: não responde, não assume, não envia, não transfere para humano. |
| Responder, editar, assumir ou enviar mensagem | **Ausente por desenho** | Selo "somente leitura" e texto explícito na tela; nenhum contrato humano para essas ações. | O dono precisa responder pelo WhatsApp/ELUS360; a Wandora não fecha o ciclo de atendimento. |
| Canal WhatsApp/ELUS360 | **Ausente/separado** | Conversas vêm de `wandora.conversations` no Core; não há espelhamento das conversas do ELUS360. O plugin ELUS360 só lê pelo bridge mascarado. | Se o cliente tem ELUS360, o inbox real está lá. Não duplicar conversas na Wandora; decidir a fonte única por pacote. |

### 1.6 Aprovações `/approvals`

| Funcionalidade real hoje | Estado provado | Evidência | O que falta para o dono leigo |
|---|---|---|---|
| Fila unificada de propostas do Core e escritas Ask first do Paperclip, com texto/campos exatos e botões aprovar/recusar | **Presente no código; fail-closed/desligado em produção** | `ApprovalsPage.tsx`; rota `GET /approvals` responde **404 ao vivo** no Core porque `WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false` e `WANDORA_PAPERCLIP_APPROVALS_ENABLED` está ausente. A página transforma 404 em fila vazia com aviso de envio desabilitado. | O dono não vê as decisões Ask first do CRM nem consegue decidir no app; a fila real do Paperclip fica só no Escritório. Falta histórico de decisões e notificação. |
| Aprovar escrita no CRM (Paperclip) e recusar sem gravar | **Presente no código; não exercitado** | `paperclip-approvals.ts`; UI com detalhes e estados; ponte desligada em produção. | Precisa ligar flag, revisar permissões e testar com janela supervisionada; sem isso, não prometer. |
| Aprovar envio de resposta / recusar proposta | **Fail-closed em produção** | `human-send-proposal.ts`; envio desligado; recusa só funciona com o serviço ligado. | O mínimo útil para o dono seria permitir **recusar** sem ligar envio; hoje não existe nem em Trabalho nem em Aprovações. |
| Auditoria/histórico de aprovações na tela | **Ausente** | Tela não lista decisões passadas. | Falta trilha visível para o dono. |

### 1.7 Empresa `/company`

| Funcionalidade real hoje | Estado provado | Evidência | O que falta para o dono leigo |
|---|---|---|---|
| Regras da Casa e Informações da empresa: criar, corrigir preservando histórico, retirar, ver retirados | **Presente (disponível em produção)** | `CompanyPage.tsx`; rotas `GET/POST /grounding`, `.../correct`, `.../retire`; bundle; changelog de produção. | Explica bem "ensinar como a um funcionário novo", mas não mostra como isso altera uma resposta concreta da Ana. |
| Anexar arquivo privado e baixar evidência | **Presente** | `groundingSourceStorage.ts`: PDF/DOCX/XLSX/CSV/TXT/PNG/JPG até 10 MB, SHA-256, idempotência, Supabase Storage; rota Core coerente. | O arquivo é evidência privada: o runtime **não lê o conteúdo** automaticamente. Falta deixar isso mais evidente para o dono não esperar RAG vetorial. |
| Dados cadastrais da empresa (nome, documento mascarado, responsável, contato, endereço, segmento, site) | **Funciona (leitura)** | `GET /profile`; `CompanyProfileSummary`; onboarding em `CompanyOnboardingPage` quando não há empresa ativa. | Não há formulário de edição cadastral dentro de Empresa; o dono não consegue corrigir o perfil depois do onboarding por essa tela. |
| Onboarding da empresa (CNPJ/CEP, perfil) | **Presente** | `CompanyOnboardingPage.tsx`, rotas `/onboarding/company`, `/onboarding/lookup/cep|cnpj`; `SessionGate` usa quando aplicável. | Fluxo separado da navegação; não coberto por teste ao vivo nesta auditoria. |
| Plano, limites, cobrança, integrações e aplicativos do pacote | **Ausente nesta tela** | Sem componente de plano/billing; integrações só no PR #455 (Meu Escritório), mergeado em `main` e ainda não implantado. | O dono não sabe o que está incluído nem como conectar ferramentas; é o espaço natural para o desenho de pacotes do §5. |

### 1.8 Meu Escritório `/office` — mergeado em `main` (PR #455), aguardando deploy

| Funcionalidade proposta | Estado provado | Evidência | O que falta para o dono leigo |
|---|---|---|---|
| Nova seção "MEU ESCRITÓRIO" na sidebar e rota `/office` | **Aguardando deploy — ausente em produção** | PR #455 mergeado em `main` (`f16f7477`, ADR 0447); bundle implantado não contém os textos; `GET /office-connections` responde 404 ao vivo. | Depende só do deploy; não anunciar antes. |
| Quatro cartões: WhatsApp do dono, E-mail/Gmail, Assistente pessoal (ex.: Muse), Outros aplicativos do pacote | **Aguardando deploy** | `OfficePage.tsx`; contrato `officeConnections.ts`; rota Core `GET /companies/:id/office-connections`, presentes em `main`. | Ainda não é "conectar": a tela só informa estado. |
| Estados honestos: Conectado / Não configurado / Simulado | **Fail-closed por desenho** | `human-office-connections.ts`: `connected` reservado, nunca emitido hoje; e-mail/assistente/outros sempre `not-configured`; WhatsApp `simulated` só se a configuração simulada estiver ligada (em produção está ausente). | Nenhum cartão vai mostrar "Conectado" até existir provedor revisado. |
| Explicação do fluxo de vínculo do WhatsApp do dono (CONECTAR/APROVAR/RECUSAR) | **Simulado (fase 1 em memória)** | ADR 0438; adapter simulado sem rota HTTP, persistência, webhook ou provedor; sem botão de gerar código. | Falta persistência/migração, rota autenticada de vínculo/revogação, webhook assinado, decider real na fila e provedor Meta em teste. |
| E-mail/Gmail, assistente pessoal e outros aplicativos do pacote | **Ausente no backend** | Serviço só devolve `not-configured`; sem OAuth, custódia, revogação, auditoria ou provedor. | Falta fatia de segurança própria antes de ligar qualquer conta real. |

### 1.9 O que o cliente não tem hoje (resumo para decisão)

- Aprovar envio e recusar proposta de forma utilizável em produção.
- Ver e decidir escritas Ask first do CRM no app (a fila está no Escritório).
- Ver plano contratado, preço, limites e upgrade.
- Conectar o próprio WhatsApp, e-mail/Gmail, assistente pessoal ou aplicativos do pacote.
- Responder/assumir conversas dentro da Wandora (o ELUS360 tem isso pronto).
- Ver auxiliares internos ou controlar autonomia além de "supervisionada".

---

## 2. Escritório super admin (`apps/platform-admin`) — tela por tela

Fonte: `apps/platform-admin/src/{server,actions,office,packages,niche-packages,clients,stripe,auth}.mjs` em `main@204e8d7f`, imagem implantada `office-v3-dd997cf97710`. Verificação ao vivo: `/healthz` e `/readyz` responderam 200; `/internal/v1/platform/office` respondeu 401 sem sessão (login obrigatório). Não houve login nem clique em ação.

### 2.1 Login e acesso

| Funcionalidade | Estado provado | Evidência | O que falta |
|---|---|---|---|
| Acesso atrás de Cloudflare Access + login de superadmin com JWT ES256 e lista de subjects | **Presente/configurado** | `auth.mjs`, `config.mjs`; `server.mjs` login `/internal/v1/platform/auth/login`; health/ready verdes ao vivo; ponte `/escritorio/` conhecida em produção. | Não há gestão de usuários/MFA dentro do painel; o acesso é o do Aranha/operador. |

### 2.2 Visão geral

| Funcionalidade | Estado provado | Evidência | O que falta para leigo/operador |
|---|---|---|---|
| KPIs de empresas, agentes, conectores, saúde, aprovações e custo; alertas; tabela de empresas; resumo financeiro teste; auditoria recente | **Presente (leitura)** | `renderOverview` em `server.mjs`; snapshot coletado de Paperclip/Stripe/Core; `office` endpoint exige login. | Não mostra plano/pacote comercial/limites por empresa; custo depende de dados `priced` do Paperclip (hoje frequentemente sem preço). |

### 2.3 Empresas

| Funcionalidade | Estado provado | Evidência | O que falta |
|---|---|---|---|
| Buscar, filtrar por pacote (Funcionário Digital/ELUS360) e saúde, ordenar, alternar tabela/grade, abrir ficha | **Presente (leitura)** | `renderCompanies`; dados do snapshot; `companyPackages` é **inferido**: empresa ativa = Funcionário Digital; conexão ELUS360 ativa = ELUS360. | O filtro de pacote é rótulo derivado do runtime do Paperclip, não entitlement comprado. Não há criar/arquivar empresa nesta tela. |

### 2.4 Ficha da empresa

| Funcionalidade | Estado provado | Evidência | O que falta para o dono leigo (via operador) |
|---|---|---|---|
| Pausar/liberar empresa e ver saúde com motivos | **Presente; ação suportada** | `company-status` em `actions.mjs` (PATCH `/api/companies/:id`, auditoria); UI `pause/release`. | Não exercitado nesta auditoria; pausa é efeito real no Paperclip. |
| Organograma e auxiliares ocultos (contador x/2, vínculos não identificáveis) | **Presente (leitura), fail-closed** | `buildAuxiliaryHierarchy`; quando `reportsTo` não observável, marca `unidentified`; UI avisa. | Não cria/edita auxiliares; só leitura. |
| Ficha de identidade por funcionário: quem é, alma/instruções, pode/não pode, modelo, ferramentas/plugins, estado/motivos, custo/tokens, atividade | **Presente (leitura)** | `buildIdentitySheet`; snapshot via Paperclip; `office.mjs` normaliza e valida. | Explica bem para operador; não é tela do dono. Ainda há resíduo conhecido de permissão (`simple_default`) sinalizado na ficha. |
| Trocar modelo por agente dentro da allow-list | **Presente; ação suportada** | `agent-model` em `actions.mjs`; allow-list `ALLOWED_MODELS`; custódia `secret_ref`; auditoria. | Só altera `adapterConfig.model`; não mexe em chave. Não exercitado nesta auditoria. |
| Aplicar pacote de segmento (Elétrica/Serviços, Loja/Comércio, Clínica) em teste | **Presente · em teste** | `company-package` grava `package-store` local + auditoria; não muda o Paperclip nem cria conexão; a UI diz "teste". | Serve para recortar ferramentas permitidas, não é pacote comercial. Aplicar não liga plugin nem conector. |
| Conectores liberados: listar, ligar/desligar com guardas | **Presente; ação suportada com guardas** | `connector-enabled`: exige pacote aplicado, conector da empresa, método allow-list; ao ligar exige catálogo válido, toda escrita com `require_approval` e destrutiva com `block`; auditoria; sem criação de conexão. | Sem OAuth/API key criada pelo Escritório; se a conexão não existe no Paperclip, não há o que ligar. |
| Plugin ELUS360: ligar/desligar com catálogo exato (8 leituras + 4 escritas Ask first) e journal de ativação | **Presente; ação suportada** | `company-plugin`: exige conexão, catálogo exato, 4 políticas Ask first, grava evento no journal v1 de forma atômica e reverte Paperclip se o journal falhar; ADR 0445/0446. | Depende de conexão ELUS360 existente; não cria checkout/provisionamento automático. |
| Aprovações pendentes: aprovar/recusar escrita no Paperclip; financeiro exige confirmação explícita do Aranha | **Presente; ação suportada** | `approval-approve` / `approval-reject`; UI modal com checkbox para financeiro; auditoria. | Age direto no Paperclip (efeito real). Não exercitado nesta auditoria. Não confundir com a fila do app do cliente, desligada. |
| Checkout ELUS360 (Stripe modo teste) com perfil opcional | **Presente · em teste** | `elus360-checkout`; rejeita `livemode=true`, exige price/product coerentes; auditoria sem PII; não provisiona automaticamente em produção. | Sem cobrança real; sem ativação pós-checkout em produção (código em `main`, flag desligada). |
| Custos por agente e histórico de trabalho | **Presente (leitura)** | Snapshot Paperclip (tokens/cost/centavos; issues até 25). | Depende de preço/pricing do Paperclip; pode vir sem custo (`unpriced`/nulo). |
| Cartões de pacote de nicho (camada 2) | **Fail-closed** | `niche-packages.mjs`: 3 pacotes versionados; capacidade efetiva sempre falsa por falta de plano/regras/teto no backend; **sem botão** e `POST actions/niche-package` fora da allow-list (404 após autenticação; teste do PR #446). | Falta injeção na execução, marcador de camada no Paperclip, plano, regras aprovadas, teto medido e ação auditada. |

### 2.5 Plugins & pacotes (global)

| Funcionalidade | Estado provado | Evidência | O que falta |
|---|---|---|---|
| Catálogo curado com cards, ícones locais, risco/método, 3 pacotes de segmento e lista de exclusões | **Presente** | `packages.mjs`; ícones SVG locais em `brands/apps`; referência Paperclip `v2026.1221.0`/102 entradas conferida ao vivo. | Não é editor livre: só allow-list curada; sem catálogo inteiro. |
| Estado por empresa e ativação/desativação de plugin/conector | **Presente; ação suportada** | `renderPlugins` + `renderCompanyStateRow`; ações já descritas. | Não cria conexão; não controla plano/limite. |
| Plugins instalados no Paperclip (registro do host) | **Presente (leitura)** | `plugins` no snapshot. | Só leitura; plugins internos da Wandora não entram no pacote do cliente. |
| Pacotes de nicho (3) e estado fail-closed | **Fail-closed** | `niche-packages.mjs`; UI sem `data-niche-toggle`; teste do PR #446. | Sem ativação real. |

### 2.6 Financeiro

| Funcionalidade | Estado provado | Evidência | O que falta |
|---|---|---|---|
| Assinaturas, pagamentos, próxima cobrança e receita em **Stripe modo teste** | **Presente · em teste** | `stripe.mjs`, `renderFinance`; `assertStripeTestKey`; `assertAllTestMode` rejeita `livemode=true`; alerta se não configurado. | Nenhuma cobrança real, mudança de preço ou cancelamento pela tela; testes não exercitados nesta auditoria. |

### 2.7 Saúde & alertas

| Funcionalidade | Estado provado | Evidência | O que falta |
|---|---|---|---|
| Alertas de empresas críticas, agentes parados, conectores quebrados, disco da VPS e ciclo do coletor | **Presente (leitura)** | `health.mjs`, `renderHealth`, estado do refresher. | Somente leitura; não há ação de restart/remediação (adequado). |

### 2.8 Auditoria

| Funcionalidade | Estado provado | Evidência | O que falta |
|---|---|---|---|
| Lista de eventos append-only (ator, ação, alvo, antes/depois, resumo, data) | **Presente (leitura)** | `audit.mjs`, `audit.jsonl`, `renderAudit`; ações registram sucesso e falha sem token/segredo. | Sem filtros/exportação avançada na UI; retenção não gerida pelo painel. |

### 2.9 Ações suportadas hoje (allow-list real do servidor)

`POST /internal/v1/platform/actions/<nome>` aceita apenas: `company-status`, `agent-model`, `connector-enabled`, `approval-approve`, `approval-reject`, `elus360-checkout`, `company-package`, `company-plugin`. Qualquer outro nome retorna 404 **depois da autenticação** (por isso `niche-package` é ausente no backend de ação, não apenas escondido na tela).

---

## 3. Matriz de toggles candidatos no admin (por empresa/pacote)

Critério: "backend sustenta?" significa que existe rota/estado/efeito real e auditado, não só botão na tela. O backend do Escritório é o Paperclip + store local de pacotes + journal ELUS360; o cliente é o Core/Web.

| Funcionalidade candidata a toggle | Escopo | Backend hoje | Estado | Observação / risco |
|---|---|---|---|---|
| Empresa ativa / pausada | Empresa | Paperclip `PATCH /api/companies/:id` via `company-status`, auditado | **Suportado** | Efeito real; pausa tira a empresa de operação. Não exercitado nesta auditoria. |
| Modelo por agente (allow-list) | Agente | Paperclip `PATCH /api/agents/:id` via `agent-model`, custódia `secret_ref` | **Suportado** | Só modelo; não troca provedor/chave fora da allow-list. |
| Pacote de ferramentas do segmento (Elétrica/Serviços, Loja/Comércio, Clínica) | Empresa | Store local `package-store` via `company-package` + auditoria | **Parcial / em teste** | Recorta plugins/conectores permitidos; não cria conexão, não é pacote comercial e não liga nada sozinho. |
| Plugin ELUS360 ligado/desligado | Empresa | `company-plugin` → Paperclip connection + journal v1; exige catálogo exato e 4 Ask first | **Suportado** | Depende de conexão ELUS360 existente; gravação atômica com rollback; não cria tenant/checkout. |
| Conector Google Agenda / Sheets / Gmail / Shopify ligado/desligado | Empresa | `connector-enabled` → Paperclip connection; exige pacote, método allow-list, guardas Ask first/block | **Suportado com guardas** | Só para conexão já existente no Paperclip; OAuth/API key é criado fora do Escritório. |
| Aprovar/recusar escrita Ask first do CRM | Empresa / aprovação | `approval-approve`/`approval-reject` direto no Paperclip, auditado | **Suportado** | Escrita financeira exige checkbox do Aranha. Efeito real; não exercitado aqui. |
| Checkout ELUS360 (Stripe teste) | Empresa | `elus360-checkout` cria sessão teste; rejeita live mode | **Parcial / teste** | Não provisiona Ana automaticamente em produção; sem cobrança real. |
| Refresh manual do snapshot | Operação | `POST /internal/v1/platform/refresh` | **Suportado** | Leitura do Paperclip/Stripe; não é toggle de produto. |
| Pacote de nicho (camada 2) ligar/desligar | Empresa / pacote | Nenhum: rota fora da allow-list; capacidade sempre falsa | **Ausente / fail-closed** | Falta injeção na execução, regras do dono, plano e teto. Não exibir botão. |
| Entitlement de pacote comercial: ELUS360 avulso / Funcionário com ELUS360 / Funcionário sem ELUS360 | Empresa / pacote | Nenhum no Core/Escritório; `packages` da empresa é derivado de conexão/status do Paperclip; `clients` é snapshot financeiro | **Ausente** | Precisa de fonte de verdade de assinatura/entitlement e vínculo com o tenant ELUS360; não usar `company.packages` como se fosse compra. |
| Plano e limites por empresa (produtos, contatos, assentos, canais, IA) | Empresa / plano | Wandora: nenhum; ELUS360: `cobranca_planos` só para `assentos`, `canais`, `ia_usd_cents` | **Ausente para produtos/contatos; parcial no ELUS360** | Criar contadores/travas na Wandora duplicaria o motor do ELUS360. Estender o vocabulário/limites no ELUS360 e expor entitlement/uso à Wandora. |
| Ativar ELUS360 incluso automaticamente ao contratar funcionário | Pacote | Nenhum; hoje é preciso conectar/toggle manual e journal | **Ausente** | Exige provisionamento/entitlement idempotente e decisão de cobrança; não ligar por atalho. |
| "Sem ELUS360" como variação formal de pacote | Pacote | Pacotes curados de segmento incluem ELUS360 na allow-list; sem ELUS360 a conexão não existe e o toggle falha `plugin-connection-missing` | **Parcial** | Funciona na prática por ausência de conexão, mas não há pacote curado sem ELUS360 nem bloqueio explícito de CRM. |
| E-mail da funcionária (caixa própria) | Empresa / agente | Só adapter simulado em memória; `WANDORA_EMPLOYEE_MAILBOX_ENABLED` ausente | **Simulado / fail-closed** | Sem provedor, caixa, domínio, DNS, webhook ou envio; não há toggle real. |
| Canal do dono no WhatsApp | Empresa | Só adapter simulado em memória; `WANDORA_OWNER_WHATSAPP_ENABLED` ausente | **Simulado / fail-closed** | Sem persistência, rota, webhook, provedor Meta ou envio; não há toggle real. |
| Meu Escritório: Gmail/e-mail do dono, assistente pessoal, outros apps | Empresa | Só leitura no PR #455 (mergeado em `main`, aguardando deploy); backend devolve `not-configured` | **Aguardando deploy** | Sem OAuth, cofre, revogação ou auditoria de conexão. |
| Responder/assumir conversa no app | Empresa / usuário | Nenhum contrato humano; página é somente leitura | **Ausente** | Se houver ELUS360, a resposta deve acontecer no inbox dele; não criar segundo inbox. |
| Aprovação de envio supervisionado no app | Empresa | Regra/rotas existem, mas `WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false` e Paperclip approvals ausente na produção | **Fail-closed** | Precisa decisão de ativação com janela supervisionada; hoje só permite ver a proposta. |
| Provisionamento pós-checkout (pagamento → empresa → Ana) | Empresa | Código em `main`; ativador em produção sem flag/config de provisionamento | **Pronto, aguardando deploy/ativação** | Não anunciar; exige execução e reconciliação próprias. |
| Criar conexão OAuth/API key pelo Escritório | Empresa | Nenhum | **Ausente por desenho** | Deve entrar pelo Paperclip/console nativo, com custódia; o Escritório não inventa credencial. |
| Stripe produção / mudar preço ou termos | Global | Nenhum; chave de teste, `livemode=true` rejeitado | **Bloqueado / ausente** | Decisão do Aranha; este documento não altera preço nem termos. |

---

## 4. ELUS360 — o que já está pronto e reutilizável sem duplicar na Wandora

Base: `OARANHA/elus360` `main@114fda91`, `CHANGELOG.md` 1.177.0. O checkout tem 207 arquivos `page.tsx` e 712 `route.ts` em `app/api`; abaixo ficam só as capacidades relevantes ao pedido. O tenant real não foi consultado.

| Domínio | O que o ELUS360 já tem (código/rotas/telas) | O que o plugin ELUS360 da Wandora expõe hoje | Reuso recomendado / lacuna para a Wandora |
|---|---|---|---|
| **WhatsApp e canais** | `app/api/v1/channel-sessions` (listar/criar/reconectar/QR/pairing-code/risco QR); adapters `lib/channels/adapters/{waha,meta-cloud,...}.ts`; WAHA QR multi-número e Meta Cloud API oficial com templates/Embedded Signup (`/channels/official`, `/channels/official/webhook`, `/channels/graph-partner`); webhooks WAHA/Meta; telas `app/app/connections`; `crm_get_channel_status` no MCP. | **Nada de gestão de canal nem envio.** Só leituras de conversas e leads e 4 escritas de CRM (assign, task, update/move lead). | Não reconstruir WAHA/Evolution/inbox na Wandora. Para "funcionário com ELUS360", o número e o envio continuam no ELUS360; a Wandora só lê o necessário por bridge/API autorizada e aprova escritas. Hoje não há conector WhatsApp no Paperclip (0 entradas ao vivo). |
| **Conversas / atendimento** | `app/api/v1/conversations` e `[id]` (messages, notes, claim, transfer, pause-ai, close, reopen, draft-reply, etc.); casos humanos; inbox em `app/app/inbox`; MCP `crm_list_conversations`, `crm_count_conversations`, `crm_get_conversation`, `crm_get_conversation_history`, `crm_list_human_cases`, `crm_get_human_case`; turnos do agente `crm_get_ai_agent_turn`. | 8 leituras incluem conversas/casos; sem conteúdo de mídia assinada; 4 escritas Ask first incluem `elus360_assign_conversation` e `elus360_create_task`. | ELUS360 é a fonte única de conversas comerciais quando o pacote tem ELUS360. Não copiar mensagens para `wandora.conversations`; a página Conversas da Wandora é outro contrato canônico e hoje não espelha o ELUS360. |
| **CRM (contatos, funis, leads)** | `app/api/v1/contacts` (`is_personal`, dedupe, merge), `app/api/v1/pipelines` e stages, `app/api/v1/leads` (criar, mover, win/lose, retomar, propostas), telas Kanban/Funis/Contatos; MCP `crm_search_contacts`, `crm_get_contact`, `crm_create_contact`, `crm_update_contact`, `crm_list_pipelines`, `crm_list_stages`, `crm_list_leads`, `crm_count_leads`, `crm_create_lead`, `crm_update_lead`, `crm_move_lead_stage`, etc. | 8 leituras: count/list leads, count/list conversations, get conversation/history, list/get human case. 4 escritas: `elus360_assign_conversation`, `elus360_create_task`, `elus360_update_lead`, `elus360_move_lead_stage` (Ask first). Sem contatos, funis, relatórios ou financeiro. | Reusar o CRM do ELUS360 como dono do dado. Ampliar o plugin só com método/ferramenta revisada, mantendo máscara e Ask first. Não criar CRM paralelo na Wandora. |
| **Catálogo / produtos** | `app/api/v1/products` (GET com busca/paginação até 500 sem paginação; POST manager+), `products/[id]`, `products/import` (CSV/planilha, upsert por código), `products/feed` (sync de estoque, dry-run padrão), fotos e apresentação por IA; MCP `crm_search_products`; tela `app/app/products`; `catalog_products` com `ativo`; **sem teto de quantidade hoje**. | **Nenhuma ferramenta de catálogo.** O plugin não lê nem escreve produtos. | Catálogo deve continuar no ELUS360; não recriar "catálogo" na Wandora. Se a funcionária precisar consultar produto, isso exige nova ferramenta revisada no plugin/bridge; limites de produtos devem ser aplicados no ELUS360 (§5.3). |
| **Agentes de IA (Felix/assistentes)** | `app/api/v1/ai/agents` (criar/listar/versões/publicar/pausar/duplicar/propostas), knowledge/RAG (`ai/knowledge`, `ai/memory`, `ai/skills`, `ai/routers`, `ai/followups`, `ai/usage`, `ai/budget`); telas `app/app/ai/*`; MCP de agente: `crm_list_ai_agents`, `crm_get_ai_agent_version`, `crm_get_ai_agent_turn`, `crm_save_ai_agent_draft`, `crm_test_ai_agent_version`, `crm_publish_ai_agent_version`, `crm_rollback_ai_agent`, `crm_search_knowledge`, `crm_get_org_memory`, etc. | Nada de agente/configuração de IA no plugin: ele expõe apenas conversas, leads, casos humanos e 4 escritas de CRM. | Há dois "cérebros" em jogo: a funcionária da Wandora (Core/Paperclip) e os agentes do ELUS360. **Não duplicar runtime.** Definir uma regra de respondedor único por número: ou o agente do ELUS360 atende e a Wandora supervisiona via plugin, ou o agente do ELUS360 fica pausado e a Ana usa CRM/WhatsApp do ELUS360 por contrato revisado. Nada disso está implementado hoje. |
| **Conteúdo/evolução e análise** | Inbox de casos, follow-ups, roteadores, memória, knowledge sources, propostas de melhoria, relatórios de funil; MCP 110 ferramentas no total (55 leitura, 54 escrita, 1 handoff, contagem do catálogo em código `lib/mcp/tools/catalogo/*`). | Fatia mínima de 8+4; não expõe as 110 ferramentas. | Reusar o MCP/API do ELUS360 para novos casos de uso com token de escopo mínimo; não dar as 110 ferramentas de uma vez a um agente/cliente. |
| **Planos e limites** | `cobranca_planos` com `max_assentos`, `max_canais`, `teto_ia_usd_cents`; `fn_limite_do_plano` + triggers `trg_trava_assentos_do_plano`/`trg_trava_canais_do_plano`; `lib/cobranca/{planos,vocabulario,limites}.ts`; telas `/admin/cobranca` e `app/app/settings/billing`; mensagem `limite_do_plano:<recurso>:<teto>` vira HTTP 409 `plan_limit_reached`. | A Wandora não conhece plano/limite do ELUS360; o console só projeta o journal de ativação do plugin. | Reusar este motor para produtos/contatos em vez de criar contadores na Wandora. Hoje **não existem** limites de produtos nem de contatos no ELUS360; faltam colunas/recursos, enforcement, avisos e contrato de leitura para a Wandora. |
| **Auth/API multi-tenant** | Sessão de navegador e Bearer `dsk_...` (`api_tokens` com escopos `mcp:read`, `mcp:write`, `contacts:write`, `conversations:write`, `config:read/write`, etc.); RLS por organização; OAuth MCP; `/api/mcp` e `/api/v1/mcp/tools`. | Plugin chama a bridge ELUS360 com segredo em custódia do Paperclip (`wandora.elus360.bridge-token`), origem fixa. | Reusar tokens/escopos existentes e criar vínculo por empresa; não reaproveitar a conexão da Ana para outro papel (Atlas, dono, etc.). Qualquer nova conexão real exige autorização e custódia própria. |

### Regras de não duplicação (recomendação)

1. **Dado comercial mora no ELUS360:** contatos, leads, funis, conversas comerciais, produtos, canais e agentes de atendimento. A Wandora não cria cópia nem segundo inbox/catálogo/agente.
2. **A Wandora é dona da relação de trabalho e da supervisão:** funcionária, trabalho supervisionado, Regras da Casa, desenvolvimento, aprovações e pacote/entitlement.
3. **Plugin é contrato estreito e auditável:** leitura mascarada + escrita proposta com aprovação; ampliar só por método revisado no Paperclip, com política Ask first.
4. **Um respondedor por número:** no pacote com ELUS360, decidir se quem responde é o agente do ELUS360 ou a funcionária da Wandora; nunca os dois ao mesmo tempo no mesmo número.
5. **Limites no dono do dado:** teto de produtos/contatos é aplicado no ELUS360; a Wandora lê uso/entitlement e mostra ao operador/dono. Não criar segundo contador.

---

## 5. Desenho de pacotes e limites por plano (proposta para revisão)

> **Nada nesta seção altera preço, termos comerciais, cobrança ou contrato. Preço e termos são decisão do Aranha.** O desenho abaixo é proposta de arquitetura/produto e precisa de decisão e fatia própria para implementar.

### 5.1 Três pacotes

| Capacidade | ELUS360 avulso | Funcionário digital COM ELUS360 incluso | Funcionário digital SEM ELUS360 |
|---|---|---|---|
| Acesso ao painel Wandora | — | ✓ | ✓ |
| Acesso ao ELUS360 | ✓ | ✓ | — |
| Funcionária supervisionada (Ana) | — | ✓ | ✓ |
| Trabalho supervisionado, Regras da Casa e desenvolvimento | — | ✓ | ✓ |
| CRM (leads, funis, contatos) | ✓ | ✓ | — |
| WhatsApp / canais e inbox | ✓ | ✓ | — |
| Catálogo / produtos | ✓ | ✓ | — |
| Agente de IA do ELUS360 (Felix) | ✓ | ✓ | — |
| Plugin ELUS360 na Wandora (8 leituras + 4 escritas Ask first) | — | ✓ | — |
| Aprovações humanas | ✓ | ✓ | ✓ |
| Limites de produtos/contatos | ✓ | ✓ | — |
| Dados clínicos fora do CRM/IA | ✓ | ✓ | ✓ |

> No pacote com ELUS360, CRM/WhatsApp ficam incluídos por padrão; o plugin ELUS360 entra ligado por padrão, com as 4 escritas em Ask first. A linha "Agente de IA do ELUS360" exige a regra de respondedor único abaixo antes de ligar os dois cérebros no mesmo número. Aprovações humanas existem em todos, mas hoje o envio e a fila do app estão desligados em produção.

#### ELUS360 avulso

- O cliente entra direto no ELUS360 e usa WhatsApp, CRM, catálogo, conversas e agentes de lá.
- A Wandora só precisa registrar o entitlement e o vínculo de empresa/tenant se quiser mostrar isso no Escritório; **não** precisa criar funcionária nem copiar dados.
- O que falta hoje: fonte de entitlement "ELUS360 avulso" e vínculo explícito entre empresa Wandora e organização ELUS360. O snapshot `clients`/Stripe teste não é fonte de verdade de acesso, e `company.packages` é inferido do Paperclip.

#### Funcionário digital COM ELUS360 incluso

- É o "pacote junto": ao contratar/ativar o pacote, CRM e WhatsApp devem já estar ativos por padrão, sem o dono precisar caçar toggles no Escritório.
- O que o cliente ganha: funcionária supervisionada + CRM/WhatsApp/catálogo/conversas do ELUS360; o plugin ELUS360 fica disponível para leitura e para as 4 escritas com aprovação.
- **Regra de respondedor único (decisão pendente):** no mesmo número, ou responde o agente do ELUS360, ou a Ana da Wandora. Hoje não há coordenação entre os dois; ligar os dois "no escuro" gera resposta duplicada.
- O que falta para existir: entitlement de pacote, ativação automática/idempotente do vínculo e do plugin (sem toggle manual), provisionamento do tenant ELUS360 e definição de qual cérebro responde. Hoje `company-package` só grava o pacote de ferramentas em teste; `company-plugin` exige conexão existente; checkout é separado e não provisiona em produção.

#### Funcionário digital SEM ELUS360

- Sem CRM, sem WhatsApp, sem catálogo, sem inbox e sem agente do ELUS360.
- O que ainda entrega: funcionária supervisionada, pedidos de trabalho e resultados internos, Regras da Casa e informações da empresa (grounding), desenvolvimento em 4 marcos, aprovações de trabalho interno (quando o envio for ligado, sem canal externo por padrão), leitura das conversas canônicas do Core **somente se** houver canal próprio da Wandora — que hoje é laboratório single-tenant e não é oferta comercial.
- O que **não** entrega: atender cliente no WhatsApp, ler/mover lead, consultar catálogo, responder conversa ou gerar proposta comercial a partir do CRM.
- O que falta para formalizar: um pacote curado/variante "sem ELUS360" que não liste o plugin ELUS360 como incluído. Hoje os três pacotes de segmento incluem ELUS360 na allow-list; sem conexão ELUS360 o toggle falha fechado (`plugin-connection-missing`), mas a tela ainda mostra o cartão como possível.

### 5.2 O que o backend sustenta hoje neste desenho

| Peça do desenho | Existe hoje? | Onde / observação |
|---|---|---|
| Identidade de funcionária e trabalho supervisionado | Sim | Core/Web (ADRs 0017–0027, 0204+); em produção com limites conhecidos (envio off). |
| CRM/WhatsApp/catálogo/agentes do ELUS360 | Sim, no ELUS360 | §4; não copiado para a Wandora. |
| Plugin ELUS360 por empresa | Sim, com conexão existente e guardas | Paperclip + journal v1; o toggle é manual no Escritório. |
| Pacote comercial e entitlement por empresa | **Não** | `company.packages` é derivado do status/conexão; não há tabela/rota de assinatura de pacote na Wandora. |
| Ativação automática "ELUS360 incluído" | **Não** | Falta provisionamento idempotente e vínculo com o ELUS360. |
| Variação formal "sem ELUS360" | **Parcial** | Funciona por ausência de conexão; falta pacote/variante explícita. |
| Teto de produtos/contatos no ELUS360 | **Não** | Só assentos, canais e teto de IA existem em `cobranca_planos`. |
| Avisos e soft-block de limite | **Não** | Nenhum dos dois produtos tem aviso de 70/85% nem regra de graça de downgrade. |
| Leitura de uso/entitlement pela Wandora | **Não** | O console do dono só projeta o journal ELUS360; não lê plano/limites do ELUS360. |
| Envio/WhatsApp no app do cliente | **Não (desligado)** | Flag de envio off e canal da Wandora ainda laboratório; não é base para o pacote. |

### 5.3 Limites por plano como diferencial/upsell — recomendação inicial

#### Princípios obrigatórios (para não engessar)

1. **Limite só no que cresce por uso comercial:** produtos ativos do catálogo e contatos operacionais do CRM. Não limitar funcionárias, conversas, mensagens, trabalhos, propostas, leituras ou aprovações por causa desses dois tetos.
2. **Nunca travar trabalho em andamento:** atingir o teto não impede ler, editar, mover lead, responder cliente, aprovar proposta, concluir trabalho ou acessar dado já existente. Bloqueia apenas **criar/importar** novo produto ou contato acima do teto.
3. **Aviso antes de travar, sempre visível ao dono:** avisos em 70% (informativo), 85% (atenção com número e caminho de upgrade) e 100% (bloqueio de novo item com mensagem clara). O dono vê o uso no app/ELUS360 e no Escritório; nunca bloquear em silêncio.
4. **Downgrade sem apagar e com carência:** se o plano mudar para um teto abaixo do uso atual, os itens existentes permanecem; apenas novos itens ficam bloqueados, com prazo de carência sugerido de 30 dias e aviso explícito antes. Nada de exclusão automática.
5. **Importação/feed é atômica:** uma importação que ultrapassaria o teto falha antes de gravar, com relatório do que excedeu; não cria metade do lote. Atualizar item existente (upsert por código) não consome nova vaga.
6. **Definição do que conta (explícita no produto):**
   - **Produtos:** `catalog_products` com `ativo = true` da organização; produtos inativos/arquivados não contam para o teto, mas continuam visíveis e editáveis.
   - **Contatos:** contatos da organização com `is_personal = false` (contatos operacionais); contatos marcados como pessoais não contam e não entram no CRM/agentes. Contatos bloqueados continuam contando (o dado existe), salvo decisão comercial em contrário.
7. **Enforcement no dono do dado:** o ELUS360 é quem conta e bloqueia, estendendo o motor atual `cobranca_planos`/`fn_limite_do_plano` com novos recursos (ex.: `produtos`, `contatos`) e mensagem `limite_do_plano:<recurso>:<teto>` → HTTP 409 `plan_limit_reached` com detalhes (`recurso`, `teto`, `uso`, `ação sugerida`). A Wandora só exibe entitlement/uso e o estado do pacote; não mantém contador paralelo.

#### Recomendação inicial (para revisão do Aranha; sem preço/termos)

Não foi coletado uso real dos clientes nesta auditoria; os números abaixo são uma **proposta inicial generosa** para validar com dados reais depois. Não alteram preço nem termos.

| Nível proposto (nome de trabalho) | Produtos ativos | Contatos operacionais | Avisos | Quando bloqueia novo item |
|---|---:|---:|---|---|
| **Base** (padrão do ELUS360 avulso e do pacote com funcionária) | **1.000** | **5.000** | 70% informativo; 85% atenção; 100% bloqueio de criação | Só ao criar/importar novo item acima do teto; nada existente trava. |
| **Crescimento** (upsell) | **5.000** | **25.000** | Idem | Idem. |
| **Escala** (upsell) | **25.000** | **150.000** | Idem | Idem. |
| **Acima disso / negociado** | Teto contratual explícito ou sem limite técnico | Teto contratual explícito ou sem limite técnico | Idem | Negociado caso a caso; nunca surpresa. |

- Justificativa: 1.000 produtos e 5.000 contatos são folgados para a maioria dos pequenos negócios e serviços, evitam paywall percebido como armadilha e deixam o upgrade como escolha para quem cresce. Para e-commerce/redes, 5.000/25.000 e 25.000/150.000 seguram operação real sem fricção.
- Limites existentes do ELUS360 (`max_assentos`, `max_canais`, `teto_ia_usd_cents`) continuam como estão; não são alterados por esta proposta.
- O pacote **Funcionário digital SEM ELUS360** não tem CRM, então esses dois limites não se aplicam a ele.

#### Exemplo de mensagem e comportamento (proposta, não implementada)

- 85%: "Seu catálogo está em 850 de 1.000 produtos ativos. Você pode continuar trabalhando normalmente; ao chegar a 1.000, novos cadastros e importações pedem upgrade."
- 100% ao tentar criar/importar: HTTP 409 `plan_limit_reached`, recurso `produtos`, teto `1000`, uso atual, orientação "desative/arquive itens ou fale com a Wandora para mudar de plano"; itens existentes seguem editáveis; pedidos, conversas, propostas e trabalhos em andamento não são bloqueados.
- Downgrade: aviso "seu plano agora permite 1.000 produtos; você tem 1.400 ativos. Nada será apagado; novos cadastros ficam pausados por 30 dias enquanto você ajusta ou faz upgrade."

### 5.4 Decisões para o Aranha (não tomadas por esta auditoria)

1. **Pacote com ELUS360 incluso:** confirmar que "incluído" significa entitlement + ativação automática do vínculo/plugin (e não apenas desconto no checkout). Confirmar o que acontece com quem já paga ELUS360 avulso e migra.
2. **Respondedor único:** no pacote com ELUS360 e funcionária, quem responde ao cliente no WhatsApp — o agente do ELUS360 ou a Ana da Wandora? O outro fica pausado? Sem isso, não ligar os dois.
3. **Limites iniciais:** validar os números e a definição de contagem (produtos ativos; contatos não pessoais), o aviso 70/85/100 e a carência de 30 dias no downgrade. Qualquer mudança de preço/termos fica para decisão comercial do Aranha.
4. **Sem ELUS360:** criar variante formal de pacote sem o plugin ELUS360 na allow-list? Hoje funciona por ausência de conexão, mas a tela ainda oferece o cartão.
5. **Fila de aprovações no app:** enquanto o envio estiver desligado, habilitar ao menos "recusar proposta" em Trabalho (ou ligar a fila `/approvals` com o mínimo seguro)? Hoje o dono não consegue decidir recusa.
6. **Ordem de implementação:** (a) fechar o buraco de recusa/no app e a fila de aprovações; (b) entitlement de pacote + limits no ELUS360; (c) Meu Escritório real com um provedor revisado; (d) respondedor único/anotação de pacote. Nenhuma dessas fatias foi implementada aqui.

---

## 6. Evidências, o que não foi verificado e limites

### Verificado ao vivo (somente leitura, 2026-12-28; produção segue sem o #455/#456)

| Verificação | Resultado |
|---|---|
| Containers em execução | `wandora-core` imagem `candidate-3dd297e49965`; `wandora-web` `candidate-3dd297e49965`; `wandora-platform-admin` `office-v3-dd997cf97710`; `wandora-paperclip` `v2026.1221.0-rebase-candidate`. |
| Core `/healthz` e `/readyz` | 200 e 200. |
| Core rotas sem sessão | `/owner-console`, `/digital-employees`, `/conversations`, `/grounding`, `/work/attention-required`, `/internal/v1/office/identity-services` → 401; `/approvals` → **404** (serviços desligados); `/office-connections` → **404** (não implantado). |
| Web bundle implantado | Textos de Início, Equipe, Trabalho, Conversas, Aprovações e Empresa presentes; "MEU ESCRITÓRIO"/"SUAS CONEXÕES" ausentes; `owner-console` presente. |
| Escritório | `/healthz` e `/readyz` 200; `/internal/v1/platform/office` 401 sem sessão. |
| Variáveis booleanas do Core | `WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false`; `WANDORA_PAPERCLIP_APPROVALS_ENABLED` ausente; `WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE=/run/elus360-activation/activation-state.json`; `WANDORA_OWNER_WHATSAPP_ENABLED` ausente; `WANDORA_EMPLOYEE_MAILBOX_ENABLED` ausente; `WANDORA_HUMAN_API_ENABLED=true`. |
| Paperclip | `/api/health` 200 `v2026.1221.0` commit `f5ed6c43…`; 6 empresas; catálogo 102 entradas (101 apps + 1 plugin); 0 conector WhatsApp; ELUS360 8 leituras + 4 escritas (bridge); ativo em 2 empresas (`b98e1128`, `32784eba`). Arquivo completo em [evidence/paperclip-catalog-live.json](evidence/paperclip-catalog-live.json). |

### Não verificado / fora de escopo

- Login real no app do cliente e no Escritório; nenhum fluxo de escrita, aprovação, checkout, deploy ou provisionamento foi executado.
- Nenhuma consulta ao banco/tenant real do ELUS360; a análise do ELUS360 é de código/rotas documentadas.
- Não reconsultei as políticas efetivas do Paperclip para as 4 escritas do ELUS360; a referência de 8 leituras + 4 escritas Ask first vem do catálogo ao vivo e dos ADRs 0412/0432/0445.
- Não testei envio real, WhatsApp, Gmail, Meta, STT/áudio, Stripe produção nem cobrança.
- Não rodei build local (sem acesso a `E:\laboratorios\`); o CI do PR de documentação roda em runner GitHub, não na VPS da Wandora.
- Observação de documentação: `docs/vivo/CHANGELOG.md` ainda tem, em "Não anunciar", uma frase antiga dizendo que a projeção de plano/ELUS360 no app está desligada por padrão; o topo do mesmo arquivo, o runtime e o journal reconciliado mostram a projeção ligada em leitura. Este documento segue o runtime/código; a reconciliação do changelog fica para PR próprio ou autorização do Aranha.

## 7. Arquivos deste PR de documentação

- `docs/vivo/auditoria-matriz-produto-2026-12-28/README.md` (este documento).
- `docs/vivo/auditoria-matriz-produto-2026-12-28/evidence/paperclip-catalog-live.json` (evidência sem segredo).
- `docs/vivo/README.md` (link para esta matriz).

Sem alteração de código de produto, schema, migração, Paperclip, Stripe, deploy ou VPS.
