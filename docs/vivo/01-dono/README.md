# Camada 1 — Dono(a) da empresa

Para quem vai usar a Wandora no dia a dia do negócio, sem termos técnicos. O objetivo é responder, em linguagem simples: como contratar, acompanhar a funcionária, aprovar o que precisa de decisão e ensinar a empresa.

## O que já está disponível

- Entrar por convite e concluir o cadastro da empresa. O cadastro público está fechado.
- Ver a equipe e contratar/ativar a Ana como funcionária digital supervisionada, quando a empresa estiver elegível.
- Acompanhar **Trabalho**, **Conversas** e o que precisa de **atenção humana**.
- Ensinar a empresa em **Empresa > Regras da Casa** e **Informações da empresa**: criar, corrigir com histórico, retirar, anexar arquivo privado e baixar.
- Acompanhar o desenvolvimento da Ana nos 4 marcos: Papel, Comportamento, Prática e Experiência.

## Em revisão, ainda não disponível: painel inicial somente leitura

O PR do **Console do dono v1** (ADR 0443) está em revisão e **não está em produção**. Quando for aprovado e implantado, a página inicial passa a mostrar em linguagem simples:

- **Sua funcionária**: quem trabalha com você, se está ativa ou pausada e que o trabalho é supervisionado.
- **O que ela fez**: os trabalhos mais recentes registrados para a sua empresa, com estado e prévia do resultado.
- **Aprovações pendentes**: o que está esperando a sua decisão (a mesma atenção humana que aparece em Trabalho), sem botão de aprovar ou enviar nesta tela.
- **Plano e ELUS360**: aparece **não informado** enquanto o sistema não tiver uma fonte confiável para o plano da empresa. A fatia 2 (ADR 0444) adiciona uma projeção fail-closed desligada por padrão; em produção o plano e o ELUS360 seguem **não informados**, sem valor, preço ou botão de cobrança.

A tela é somente leitura: não envia mensagens, não altera dados e não mexe em dinheiro. Enquanto o PR não for mergeado e implantado, o painel disponível continua sendo o atual.

## O que ainda não está disponível (não prometer)

- Fila unificada de **Aprovações** no app. Ela está pronta para deploy, mas ainda não está em produção; hoje a atenção humana aparece em Trabalho.
- Enviar respostas a clientes pelo app. O envio está desligado em produção.
- Provisionamento automático depois do checkout: hoje o convite leva ao cadastro e a Ana não nasce pronta automaticamente.
- Auxiliares internos/ocultos: a leitura no Escritório está pronta, mas ainda não deployada; não há criação nem ocultação no app.
- Cadastro público, venda real, Telegram, áudio e caixa de e-mail própria da Ana.
- Mostrar plano contratado ou inclusão do ELUS360 no app: o console em produção mostra **não informado**; a fonte canônica combinada (ativação + conexão viva do Paperclip) ainda não está ligada ao Core, e a projeção opcional segue desligada por padrão (ADR 0444). Não há cobrança ou pagamento.
- Canal do dono pelo WhatsApp: existe só o desenho e o esqueleto simulado no Core (vínculo por código e decisão `APROVAR`/`RECUSAR` sem envio real, ADR 0438). Ainda não há provedor Meta, webhook, tela no app nem Escritório; não prometer.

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
