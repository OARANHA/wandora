# Changelog vendável da Wandora

Última reconciliação: **2026-12-28** (relatórios de runtime de 27–28/12; #431–#435 sem deploy; #435 mergeado em `d6e7fd2`).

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

Ressalvas: o piloto de compra é **somente Stripe teste**, não cria automaticamente a Ana no Core e não configura o provisionamento pós-checkout em produção. Leitura do CRM está provada; as 4 escritas estão configuradas em Ask first, mas ainda não foram executadas com credencial real.

## Pronto, aguardando deploy

Está mergeado em `main` com CI verde, mas **não está em produção**. Não anunciar como disponível.

| O que muda | Evidência | Observação |
|---|---|---|
| Aprovações em uma fila só no app: respostas propostas e as 4 escritas ELUS360 em Ask first; aprovar/recusar com auditoria; o Escritório também decide. | ADR 0430; PRs #431/#432; E2E GREEN em 28/12 | Produção ainda roda Core/Web anteriores; `/approvals` não é a fila unificada e o envio de resposta está desligado. |
| Provisionamento pós-checkout em modo teste: pagamento → organização → Ana ativa e vinculada. | ADR 0422; E2E GREEN de 28/12 | Código em `main`; flag desligada em produção e ativador de produção sem provisionamento configurado. |
| Perfil da empresa no checkout de teste, com validação e sem PII na auditoria. | ADR 0431; PR #433; CI 4/4 | Mergeado em `main`; sem deploy. |
| Curadoria de Plugins & pacotes com cards, ícones reais e estado por empresa. | ADR 0432; PR #434; CI 4/4 | Mergeado em `main`; sem deploy. |
| Auxiliares ocultos v1: somente leitura no Escritório, contador x/2 e vínculos não identificáveis. | ADR 0433; PR #435; CI 4/4; merge em `d6e7fd2` | Mergeado em `main`; sem deploy. Criação, invisibilidade no app, bloqueio de mensageria e teto de uso **não** estão implementados. |

## Em revisão

Nenhum item no momento.

## Em desenho / não iniciado

- Criação guardada de auxiliares, invisibilidade no app do cliente, regra de nunca falar com dono/cliente, teto de uso e auditoria (ADR 0433 §4).
- Caixa de e-mail própria da Ana, canal Telegram e áudio/STT.
- Outras frentes registradas em ADR sem implementação ou ativação em produção.

## Não anunciar como disponível

- **Venda real / Stripe produção**: todo o fluxo de cobrança é somente modo teste (`livemode=false`); `livemode=true` falha fechado.
- **Envio de resposta ao cliente pelo app / resposta automática**: a flag de envio supervisionado está desligada em produção; o E2E usou gateway simulado e foi revertido.
- **Fila `/approvals` em produção**: a fila unificada está pronta em `main`, mas não deployada; a atenção humana real aparece em Trabalho.
- **Provisionamento automático após o checkout**: testado em janela, não ativo em produção.
- **Modelo padrão global 1214**: o ADR 0429 registra deploy, mas os relatórios de runtime de 28/12 mostram o Core restaurado em 1017; confirmar em runtime antes de anunciar como padrão.
- **RAG vetorial, embeddings, chunking ou leitura automática de arquivos**: não existe. A base oficial é composta de fatos/regras aprovados e arquivos de evidência privados.
- **Auxiliares ocultos completos**: a leitura no Escritório está pronta em `main` (#435, `d6e7fd2`), sem deploy; criação, invisibilidade no app, bloqueio de mensageria e teto de uso continuam em desenho.
- **Telegram, áudio/STT e caixa de e-mail da Ana**: não ativos.
- **Prontuários/dados clínicos no CRM ou na IA**: fora da camada comercial; não oferecer como integração.
- **Curadoria/ícones de plugins (#434) e leitura de auxiliares (#435) no Escritório**: ainda não deployados.

## Base de produção reconciliada

A base de produção e as pendências de reconciliação ficam em [04-engenharia/README.md](04-engenharia/README.md).
