# Camada 1 — Dono(a) da empresa

Para quem vai usar a Wandora no dia a dia do negócio, sem termos técnicos. O objetivo é responder, em linguagem simples: como contratar, acompanhar a funcionária, aprovar o que precisa de decisão e ensinar a empresa.

## O que já está disponível

- Entrar por convite e concluir o cadastro da empresa. O cadastro público está fechado.
- Ver a equipe e contratar/ativar a Ana como funcionária digital supervisionada, quando a empresa estiver elegível.
- Acompanhar **Trabalho**, **Conversas** e o que precisa de **atenção humana**.
- Ensinar a empresa em **Empresa > Regras da Casa** e **Informações da empresa**: criar, corrigir com histórico, retirar, anexar arquivo privado e baixar.
- Acompanhar o desenvolvimento da Ana nos 4 marcos: Papel, Comportamento, Prática e Experiência.
- **Meu Escritório**: seção **MEU ESCRITÓRIO** na sidebar com a página `/office` e quatro cartões de conexão em estado honesto (WhatsApp do dono, e-mail/Gmail, assistente pessoal ex.: Muse e outros aplicativos do pacote). O WhatsApp aparece só como **Simulado** quando configurado ou **Não configurado**; os demais ficam **Não configurado**. A tela só informa: não conecta, não envia e não altera dados.
- **Minha funcionária** no painel inicial: cartão somente leitura com nome, função e status (Trabalhando/Pausada), o que ela pode fazer, o que não faz sem sua aprovação, ELUS360 e e-mail/canal do dono sempre como **Em preparação**; auxiliares internos não aparecem.
- **Onboarding guiado** em `/onboarding`: tela cheia com os cinco passos visíveis e progresso. O passo 1 (**Conheça a Ana**) está em produção; os passos 2 e 3 (sua empresa e WhatsApp obrigatório) estão em `main` (merge do #485, ADR 0467); os passos 4 e 5 (catálogo/regras e primeira aprovação simulada) estão **em revisão** em PR (ADR 0470).

## Disponível em produção: painel inicial somente leitura

O **Console do dono v1** (ADR 0443) está disponível em produção desde o deploy de 28/12 15:39 UTC. A página inicial mostra em linguagem simples:

- **Sua funcionária**: quem trabalha com você, se está ativa ou pausada e que o trabalho é supervisionado.
- **O que ela fez**: os trabalhos mais recentes registrados para a sua empresa, com estado e prévia do resultado.
- **Aprovações pendentes**: o que está esperando a sua decisão (a mesma atenção humana que aparece em Trabalho), sem botão de aprovar ou enviar nesta tela.
- **Plano e ELUS360**: a projeção do #450 (ADRs 0444/0445) está ligada em produção em modo somente leitura e usa o journal de ativação do ELUS360. Para o ELUS360, a tela pode mostrar ativo, **ELUS360 DESATIVADO.**, não informado ou indisponível (fail-closed) conforme o vínculo da empresa e o estado canônico do journal; a divergência histórica da empresa Wandora foi reconciliada e auditada em 28/12 21:06 UTC (ADR 0446) e agora aparece como ativa. O plano contratado segue não informado. Sem valor, preço, cobrança ou botão.

A tela é somente leitura: não envia mensagens, não altera dados e não mexe em dinheiro.

### Minha funcionária e Meu Escritório em produção (28/12 22:45 UTC)

Com o deploy do acumulado #455/#456 sobre `main 87a843dc`, o cartão **Minha funcionária** (ADR 0448) e a página **Meu Escritório** (ADR 0447) estão disponíveis em produção:

- nome, função e status em linguagem simples (**Trabalhando** / **Pausada**);
- o que a funcionária pode fazer e o que ela não faz sem aprovação do dono (desconto, preço especial, prazo de entrega, condição de pagamento e compromisso contratual);
- o ELUS360 ativo ou não, conforme a projeção já existente do journal;
- **e-mail da funcionária** e **canal do dono no WhatsApp** sempre como **Em preparação**, nunca como ativo ou conectado, porque não há caixa, número, provedor ou envio real ligados;
- **auxiliares internos não aparecem** para o dono;
- na página `/office`, os quatro cartões de conexão mostram estado honesto (**Conectado** reservado, **Não configurado** ou **Simulado**) e explicam o fluxo do WhatsApp só como simulação. Sem botão de conectar, sem OAuth, sem envio e sem vínculo real.

### Estado da área do dono após #455–#462 (29/12)

Os PRs #458–#462 mexeram apenas no Escritório do administrador; a área do dono segue com o contrato do #455/#456/#459. O que está em produção para o dono:

- **Meu Escritório**, **Minha funcionária**, **Aprovações** (leitura com aprovação fail-closed) e **Trabalho** (isolamento por funcionária e contadores honestos), sem envio real e sem botão de aprovar que envie.
- O **clique autenticado** do Aranha nessas telas continua **PENDENTE**; use o [checklist curto de clique autenticado](../checklist-clique-autenticado-2026-12-29.md).
- A leitura da ficha da Ana e dos auxiliares internos está no **Escritório do administrador**, não no app do dono; auxiliares internos continuam sem aparecer para o dono.
- Nenhum preço, cobrança, governança de IA ou envio real foi ligado por essa sequência.

### Estado após #464–#468 (29/12 04:06 UTC)

Os PRs #464–#468 mexeram apenas no **Escritório do administrador** (`office-v11-4a5e6fd7cd8b`, somente leitura); o contrato do dono em Core/Web (`candidate-58178b59497e`) não mudou. O Console da empresa no Escritório está completo para leitura das fontes atuais (funcionárias, canais, aprovações, pacotes/plugins, uso e limites, checklist, histórico e resumo com próximas ações), mas isso não é tela do cliente. O clique autenticado do Aranha no app e no Escritório segue **PENDENTE**, e nada de conexão real, envio, caixa de e-mail, WhatsApp ou cobrança foi ligado. Ver [reavaliação das três áreas pós-#464–#468](../reavaliacao-tres-areas-pos-464-468-2026-12-29.md).

### Ajuste de linguagem em Aprovações (29/12, Em revisão)

O PR do ADR 0456 está **em revisão**, sem merge e sem deploy: troca apenas o texto visível da página **Aprovações** que mostrava o nome interno `Paperclip` em mensagens de erro/sucesso e no rodapé. A tela passa a falar em **CRM** e **equipe da Wandora**; nenhuma rota, permissão, envio ou escrita mudou. A auditoria tela a tela das cinco telas do dono (Meu Escritório, Conexões, Minha funcionária, Aprovações e Trabalho) está em [reavaliação da tela do cliente](../reavaliacao-tela-cliente-2026-12-29.md); o clique autenticado do Aranha continua **PENDENTE** e outros termos de bastidor encontrados foram só registrados, sem redesenho.

### Linguagem simples nas telas do dono (29/12, Em revisão)

O PR do ADR 0457 está **em revisão**, sem merge e sem deploy: troca só copy visível ao dono em **Empresa**, **Meu Escritório**, **Trabalho**, **Início**, **Aprovações**, **Equipe** e **Conversas** (e nos cards/erros ligados a elas). Saem termos como `owner ou admin`, `confirmação canônica`, `reconciliação`, `modelo`, `no servidor`, `provedor real`, `Core`, `conversas canônicas` e `takeover`; entram `dono ou administrador`, `confirmação anterior`, `conferido com segurança`, `assistente`, `conexão real com o WhatsApp` e `conversas registradas`. Nenhuma rota, payload, permissão, envio ou escrita mudou, e o prefixo `ELUS360 · {toolLabel}` do card de escrita continua igual por decisão de produto do Aranha. O clique autenticado do Aranha segue **PENDENTE**.

### Convite e recuperação de acesso (29/12, Em revisão)

O PR do ADR 0458 está **em revisão**, sem merge e sem deploy: troca só a copy visível de duas telas do fluxo de senha/convite para linguagem leiga, sem `provedor` (`serviço de acesso da conta`). Nenhuma rota, payload, permissão, envio ou escrita mudou; o teste-guarda de jargão cobre as duas páginas. O clique autenticado do Aranha segue **PENDENTE**.

### Mensagem de sessão inválida (29/12, Em revisão)

O PR do ADR 0459 está **em revisão**, sem merge e sem deploy: a mensagem de erro visível no login, no convite, na recuperação e na restauração de sessão deixa de dizer `provedor de identidade` e passa a falar em `serviço de acesso da conta`. Nenhum código de erro, fluxo, permissão, envio ou escrita mudou; o teste-guarda de jargão agora cobre `auth.ts` e exige o texto novo. O clique autenticado do Aranha segue **PENDENTE**.

### Primeiros passos do dono (29/12, Em revisão)

O PR do ADR 0461 está **em revisão**, sem merge e sem deploy: acrescenta ao painel inicial o cartão **O que já está pronto e o que falta**, com 7 passos em linguagem simples (dados da empresa, funcionária contratada, funcionária ativa, falar com a Ana, WhatsApp do dono, e-mail da funcionária, aprovações pendentes) e estado **Pronto / Pendente / Não confirmado**. Tudo é derivado das leituras que o app já faz (`profile`, `digital-employees`, `office-connections`, `owner-console`), sem rota nova, sem escrita, sem envio e sem botão de aprovar; leitura que falhou fica **Não confirmado** e nunca vira Pronto, e modo simulado/teste nunca conta como conectado. Nenhum layout existente foi redesenhado; o clique autenticado do Aranha segue **PENDENTE**.

### Leituras honestas de Empresa e Equipe (29/12, Em revisão)

O PR do ADR 0462 está **em revisão**, sem merge e sem deploy: fecha os dois achados de honestidade registrados no #477. Em **Empresa**, 404 e 403 de `/profile` deixam de virar o mesmo "sem dados": 404 ou perfil ausente é **pendente** ("CADASTRO AINDA NÃO CONCLUÍDO."), 403 é **não confirmado** ("Só o dono ou administrador pode conferir os dados cadastrais."), falha de leitura mostra o erro com "Tentar novamente" e o resumo pronto só aparece com leitura conferida. Em **Equipe**, a leitura da equipe passa por normalização fail-closed: trabalho só é oferecido com `work.available` booleano explícito; envelope malformado cai em "A EQUIPE NÃO CHEGOU." com o motivo e botão de nova tentativa. As leituras continuam as mesmas GET, sem rota nova, sem escrita, sem envio e sem redesign de layout. O clique autenticado do Aranha segue **PENDENTE**.

### Resumo honesto do dia (29/12, Em revisão)

O ADR 0463 está **em produção** desde o deploy web de 29/12 12:34 UTC (`candidate-023e985ac6ff`), com o PR #479 mergeado: acrescenta ao painel inicial o cartão **O seu dia, em resumo**, somente leitura, com três linhas em linguagem simples: **o que a funcionária fez hoje** (trabalhos registrados hoje), **o que espera você hoje** (aprovações pendentes conferidas na fila real) e **o estado da funcionária** (trabalhando ou pausada). Leitura que falhou, não carregou ou veio incompleta fica **Não confirmado agora** e nunca vira zero; leitura cortada pelo limite aparece como "N ou mais" em vez de total; pausada não conta como trabalhando; nada simulado entra. Reusa as leituras GET que o app já faz (`owner-console`, `digital-employees` e `approvals`), sem rota nova, sem escrita e sem envio; o cartão de primeiros passos (ADR 0461) segue intacto. O clique autenticado do Aranha segue **PENDENTE**.

### Contadores honestos e fila real de aprovações (29/12, Em revisão)

O ADR 0464 está **em produção** desde o deploy web de 29/12 12:34 UTC (`candidate-023e985ac6ff`), com o PR #480 mergeado: no painel inicial, o contador "trabalhos recentes" vira **"histórico de trabalhos"** (mostra "20 ou mais" quando a leitura vem cheia e "Não confirmado agora" quando a leitura não confirma) e o card duplicado de "aprovações pendentes" sai; a seção **"O que espera você"** e o passo "Aprovações pendentes" passam a ler a **fila real de aprovações** (`/approvals`), que inclui propostas de resposta e aprovações de escrita no CRM, em linguagem simples (proposta sem o campo de origem do motor, que o Core não envia, passa a ser reconhecida). Se a parte de escrita no CRM não responder, a contagem fica **Não confirmado agora**, nunca zero; fila no limite vira "100 ou mais". Só GET existentes, sem rota nova, sem escrita e sem tocar o Escritório. O clique autenticado do Aranha segue **PENDENTE**.

### Aviso de corte na lista de Trabalho (29/12, Disponível em produção)

O ADR 0465 (PR #481, mergeado em `main 70b16a5a`) está **em produção** desde o deploy web de 29/12 19:30 UTC (`candidate-3077b69d7e1e`): a lista da página **Trabalho** deixava o dono ver no máximo 50 itens sem aviso. Agora, quando houver corte, aparece em linguagem simples que estão sendo mostrados os 50 trabalhos mais recentes do filtro e que pode haver mais, e o contador passa a dizer "trabalhos encontrados" em vez de "trabalhos visíveis". Nenhuma rota, payload, permissão ou escrita muda.

### Varredura final de jargão (29/12, Em revisão)

O PR do ADR 0460 está **em revisão**, sem merge e sem deploy: fecha a série de jargão nas telas do dono trocando só copy visível, `A autenticação da Wandora ainda não foi configurada neste build.` por `O acesso à Wandora ainda não foi configurado.` (`auth.ts`), `O envio de arquivos ainda não está configurado neste build.` por `O envio de arquivos ainda não foi configurado.` (`groundingSourceStorage.ts`, erro de anexo em Empresa) e `Acesso somente para contas provisionadas` por `Acesso somente para contas liberadas pela Wandora` (`LoginPage.tsx`). Nenhuma rota, fluxo, código de erro, permissão, envio ou escrita mudou; o teste-guarda cobre os dois arquivos novos e mais termos. O clique autenticado do Aranha segue **PENDENTE**.

## O que ainda não está disponível (não prometer)

- Onboarding guiado completo: só o passo 1 (**Conheça a Ana**) está em produção; os passos 2 a 5 (sua empresa, WhatsApp obrigatório, catálogo e regras, primeira aprovação simulada) ainda não estão prontos e não há persistência de progresso.
- Envio real de respostas pela fila de **Aprovações** no app. A fila já lê propostas pendentes com o envio automático desligado desde 28/12 23:10 UTC (#459), mas aprovar é fail-closed (não envia) e recusar não envia nada; o clique autenticado do dono na fila ainda não foi verificado nesta janela.
- Enviar respostas a clientes pelo app. O envio está desligado em produção.
- Provisionamento automático depois do checkout: hoje o convite leva ao cadastro e a Ana não nasce pronta automaticamente.
- Auxiliares internos/ocultos: a leitura no Escritório está em produção desde 29/12 (ficha própria, seção **Auxiliares internos** e abas do #461/#462), mas continuam sem criação, sem aparecer para o dono e sem ocultação no app.
- Cadastro público, venda real, Telegram, áudio e caixa de e-mail própria da Ana.
- Mostrar plano contratado no app: o plano segue **não informado**. O ELUS360 já é projetado somente leitura a partir do journal v1; a divergência histórica da empresa Wandora (plugin habilitado ao vivo no Paperclip sem evento no journal) foi reconciliada e auditada em 28/12 21:06 UTC (ADR 0446) e a projeção agora retorna ativa. Empresas sem estado no journal continuam fail-closed (não informado). Não há cobrança ou pagamento.
- Canal do dono pelo WhatsApp: existe só o desenho e o esqueleto simulado no Core (vínculo por código e decisão `APROVAR`/`RECUSAR` sem envio real, ADR 0438). Ainda não há provedor Meta, webhook, persistência nem tela de vínculo; não prometer.
- **Meu Escritório**: está em produção desde 28/12 22:45 UTC (ADR 0447, PR #455) como tela somente leitura; continuam fora do ar conexão real, OAuth, envio, vínculo real e provedor. A correção de resiliência da lista de Trabalho (funcionária sem vínculo e contadores honestos) está em produção desde 28/12 23:10 UTC (#459); o clique autenticado do dono ainda não foi verificado nesta janela e segue **PENDENTE** no [checklist](../checklist-clique-autenticado-2026-12-29.md).

## Páginas desta camada (a produzir)

- `01-contratar-funcionaria.md` — como contratar e ativar a Ana, com prints.
- `02-acompanhar-trabalho.md` — Trabalho, Conversas e atenção humana, com prints.
- `03-aprovacoes.md` — o que será aprovado, como aprovar/recusar e o que ainda não está disponível.
- `04-ensinar-e-corrigir.md` — Regras da Casa, Informações da empresa, arquivos e histórico.
- `05-desenvolvimento-da-ana.md` — os 4 marcos e o que o dono aprova.

Cada página deve ter prints com dados sintéticos ou mascarados. Ver [prints/README.md](prints/README.md).

## Como falar com o dono

- Use nomes do negócio: empresa, equipe, funcionária, trabalho, conversa, aprovação, resultado, conhecimento.
- Evite termos de infraestrutura, IDs internos, nomes de banco, provedor ou modelo.
- Não prometa o que está em "Pronto, aguardando deploy", "Em revisão", "Em desenho" ou "Não anunciar" no [changelog](../CHANGELOG.md).

## Fontes para conferir

ADRs 0017–0027, 0063–0139, 0162–0200, 0264–0274, 0415–0416, 0438. Em caso de dúvida, vale o [CHANGELOG](../CHANGELOG.md) e a fonte oficial em `docs/decisions/`.

### Onboarding guiado do dono — primeira fatia (29/12, Disponível em produção)

O ADR 0466 (PR #483, mergeado em `main 3077b69d`) está **em produção** desde o deploy web de 29/12 19:30 UTC (`candidate-3077b69d7e1e`): abre a rota `/onboarding` em tela cheia, com os cinco passos visíveis e progresso, e entrega o passo 1 (**Conheça a Ana**) somente leitura. A tela mostra nome e estado da Ana, o que ela faz, o que não faz sem o dono, o bloco de **Plano escolhido** em estado honesto (o valor ainda não aparece no painel; fale com a equipe da Wandora) e os combinados de confiança: dados não vendidos (LGPD sem juridiquês), cancelar fácil, o número do WhatsApp continua do dono, conversas antigas não vêm junto e não há teste grátis. Tem **Fazer depois**, **Falar com gente** (site público da Wandora) e uma entrada **Começar pelo início** no cartão de primeiros passos. Nenhuma escrita, rota nova de API, migração, conexão real ou envio; o nome ELUS360 não aparece para o dono. Os passos 2 a 5 (empresa, WhatsApp obrigatório, catálogo/regras e primeira aprovação simulada) estão desenhados no ADR 0466 e entram em fatias seguintes; a próxima etapa ainda não está pronta e o botão **Continuar** fica desabilitado nesta fatia. O clique autenticado do Aranha segue **PENDENTE**.

### Onboarding guiado — passos 2 e 3 (29/12, Em revisão)

O PR do ADR 0467 está **em revisão**, sem merge e sem deploy: acrescenta as telas e o fluxo dos passos 2 (**Sua empresa**) e 3 (**Conectar o WhatsApp**, obrigatório), em estado honesto/simulado. No passo 2, nome e ramo vêm da leitura real do perfil e as informações já registradas vêm da base oficial (somente leitura, com corte visível em 5); o que a empresa vende e o expediente são rascunho local — **nada é salvo** e a tela aponta para **Empresa** para alterar dados oficiais. No passo 3, as duas opções ficam lado a lado: **QR Code** (rápido, não oficial, com risco de bloqueio dito com clareza e confirmação antes da simulação) e **caminho oficial da Meta** (cadastro incorporado e prévia de formulários pré-preenchidos com nome, ramo, telefone e e-mail reais, ou "Não confirmado agora" se a leitura falhar). O estado atual vem de **Meu Escritório**; nada é conectado de verdade, nenhum QR real é gerado, nada é enviado à Meta e nenhuma mensagem é enviada. O WhatsApp é obrigatório: não tem **Fazer depois** e **Continuar** fica desabilitado enquanto a conexão real não existir. O progresso não é salvo ao recarregar. O clique autenticado do Aranha segue **PENDENTE**.


### Onboarding guiado — passos 4 e 5 (30/12, Em revisão)

O PR do ADR 0470 está **em revisão**, sem merge e sem deploy: acrescenta o passo 4 (**Catálogo e regras**) e o passo 5 (**Primeira aprovação**), em estado honesto/simulado. No passo 4, as regras da casa já registradas vêm da base oficial (somente leitura fail-closed, corte visível em 5, falha com "Tentar novamente"); catálogo, "A Ana pode falar preços?", expediente e demais regras são rascunho local — **nada é salvo** e a tela aponta para **Empresa** para as regras oficiais. No passo 5, o dono entende o ciclo propor → decidir com uma proposta de exemplo simulada e botões **Aprovar (simulado)** / **Recusar (simulado)**; nada é enviado, gravado ou executado de verdade e **Refazer simulação** reinicia. O botão **Continuar** do passo 3 só habilita com o WhatsApp confirmado como conectado; com o WhatsApp não configurado ou simulado a etapa continua obrigatória e pendente. Nenhuma escrita, rota nova, provedor, proposta real ou envio. O clique autenticado do Aranha segue **PENDENTE**.

### Onboarding guiado — identidade da assistente (02/01, Em revisão)

O PR do ADR 0472 está **em revisão**, sem merge e sem deploy: a assistente do onboarding usa a **mesma planta dos dois mascotes oficiais da casa** — a **Ana é o mascote verde-lima da Wandora**, com emblema **W**, e o **Félix é o mascote azul/roxo do escritório**, com emblema infinito. A geometria do robô (cabeça arredondada, visor escuro com dois olhos brilhantes, touca de três fios, orelhas em disco, tronco, braços com luvas, pernas e botas) é uma só; mudam paleta e marca no peito. O onboarding exibe somente a variante `ana` no passo 1 (**Conheça a Ana**) e, em tamanho menor, no aviso da aprovação simulada do passo 5. Nenhum robô novo foi inventado; não há imagem externa, asset binário, dependência nova, escrita, rota nova, conexão ou envio. O clique autenticado do Aranha segue **PENDENTE**.
