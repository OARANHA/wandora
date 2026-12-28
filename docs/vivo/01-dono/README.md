# Camada 1 — Dono(a) da empresa

Para quem vai usar a Wandora no dia a dia do negócio, sem termos técnicos. O objetivo é responder, em linguagem simples: como contratar, acompanhar a funcionária, aprovar o que precisa de decisão e ensinar a empresa.

## O que já está disponível

- Entrar por convite e concluir o cadastro da empresa. O cadastro público está fechado.
- Ver a equipe e contratar/ativar a Ana como funcionária digital supervisionada, quando a empresa estiver elegível.
- Acompanhar **Trabalho**, **Conversas** e o que precisa de **atenção humana**.
- Ensinar a empresa em **Empresa > Regras da Casa** e **Informações da empresa**: criar, corrigir com histórico, retirar, anexar arquivo privado e baixar.
- Acompanhar o desenvolvimento da Ana nos 4 marcos: Papel, Comportamento, Prática e Experiência.

## O que ainda não está disponível (não prometer)

- Fila unificada de **Aprovações** no app. Ela está pronta para deploy, mas ainda não está em produção; hoje a atenção humana aparece em Trabalho.
- Enviar respostas a clientes pelo app. O envio está desligado em produção.
- Provisionamento automático depois do checkout: hoje o convite leva ao cadastro e a Ana não nasce pronta automaticamente.
- Auxiliares internos/ocultos: a leitura no Escritório está pronta, mas ainda não deployada; não há criação nem ocultação no app.
- Cadastro público, venda real, Telegram, áudio e caixa de e-mail própria da Ana.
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
