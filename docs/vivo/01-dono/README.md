# Camada 1 — Dono(a) da empresa

Para quem vai usar a Wandora no dia a dia do negócio, sem termos técnicos. O objetivo é responder, em linguagem simples: como contratar, acompanhar a funcionária, aprovar o que precisa de decisão e ensinar a empresa.

## O que já está disponível

- Entrar por convite e concluir o cadastro da empresa. O cadastro público está fechado.
- Ver a equipe e contratar/ativar a Ana como funcionária digital supervisionada, quando a empresa estiver elegível.
- Acompanhar **Trabalho**, **Conversas** e o que precisa de **atenção humana**.
- Ensinar a empresa em **Empresa > Regras da Casa** e **Informações da empresa**: criar, corrigir com histórico, retirar, anexar arquivo privado e baixar.
- Acompanhar o desenvolvimento da Ana nos 4 marcos: Papel, Comportamento, Prática e Experiência.

## Disponível em produção: painel inicial somente leitura

O **Console do dono v1** (ADR 0443) está disponível em produção desde o deploy de 28/12 15:39 UTC. A página inicial mostra em linguagem simples:

- **Sua funcionária**: quem trabalha com você, se está ativa ou pausada e que o trabalho é supervisionado.
- **O que ela fez**: os trabalhos mais recentes registrados para a sua empresa, com estado e prévia do resultado.
- **Aprovações pendentes**: o que está esperando a sua decisão (a mesma atenção humana que aparece em Trabalho), sem botão de aprovar ou enviar nesta tela.
- **Plano e ELUS360**: a projeção do #450 (ADRs 0444/0445) está ligada em produção em modo somente leitura e usa o journal de ativação do ELUS360. Para o ELUS360, a tela pode mostrar ativo, **ELUS360 DESATIVADO.**, não informado ou indisponível (fail-closed) conforme o vínculo da empresa e o estado canônico do journal; a divergência histórica da empresa Wandora foi reconciliada e auditada em 28/12 21:06 UTC (ADR 0446) e agora aparece como ativa. O plano contratado segue não informado. Sem valor, preço, cobrança ou botão.

A tela é somente leitura: não envia mensagens, não altera dados e não mexe em dinheiro.

### Em revisão (ainda não disponível)

O cartão **Minha funcionária** (ADR 0448) está em revisão, sem merge e sem deploy. Quando chegar a produção, ele mostrará na mesma página inicial:

- nome, função e status em linguagem simples (**Trabalhando** / **Pausada**);
- o que a funcionária pode fazer e o que ela não faz sem aprovação do dono (desconto, preço especial, prazo de entrega, condição de pagamento e compromisso contratual);
- o ELUS360 ativo ou não, conforme a projeção já existente do journal;
- **e-mail da funcionária** e **canal do dono no WhatsApp** sempre como **Em preparação**, nunca como ativo ou conectado, porque não há caixa, número, provedor ou envio real ligados;
- **auxiliares internos não aparecem** para o dono.

## O que ainda não está disponível (não prometer)

- Fila unificada de **Aprovações** no app. Ela está pronta para deploy, mas ainda não está em produção; hoje a atenção humana aparece em Trabalho.
- Enviar respostas a clientes pelo app. O envio está desligado em produção.
- Provisionamento automático depois do checkout: hoje o convite leva ao cadastro e a Ana não nasce pronta automaticamente.
- Auxiliares internos/ocultos: a leitura no Escritório está pronta, mas ainda não deployada; não há criação nem ocultação no app.
- Cadastro público, venda real, Telegram, áudio e caixa de e-mail própria da Ana.
- Mostrar plano contratado no app: o plano segue **não informado**. O ELUS360 já é projetado somente leitura a partir do journal v1; a divergência histórica da empresa Wandora (plugin habilitado ao vivo no Paperclip sem evento no journal) foi reconciliada e auditada em 28/12 21:06 UTC (ADR 0446) e a projeção agora retorna ativa. Empresas sem estado no journal continuam fail-closed (não informado). Não há cobrança ou pagamento.
- Canal do dono pelo WhatsApp: existe só o desenho e o esqueleto simulado no Core (vínculo por código e decisão `APROVAR`/`RECUSAR` sem envio real, ADR 0438). Ainda não há provedor Meta, webhook, persistência nem tela de vínculo; não prometer.
- **Meu Escritório** (em revisão, ADR 0447): a seção **MEU ESCRITÓRIO** na sidebar e a página `/office` vão mostrar os cartões de conexão (WhatsApp do dono, e-mail/Gmail, assistente pessoal ex.: Muse, outros aplicativos do pacote) com estado honesto **não configurado** ou **simulado**, e explicam o fluxo de vínculo do WhatsApp só como simulação. Sem botão de conectar, sem OAuth, sem envio, sem vínculo real e sem provedor; não anunciar como disponível antes de merge e deploy.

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
