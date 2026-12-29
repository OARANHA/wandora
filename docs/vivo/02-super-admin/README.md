# Camada 2 — Super admin (Aranha / operador)

Para quem opera o Escritório e o console protegido. O objetivo é explicar o que existe, o que está pronto para deploy e o que ainda não pode ser usado.

## O que já está disponível em produção

- **Escritório** em `control.wandora.com.br/escritorio/`, atrás do Cloudflare Access e do login de superadmin.
- Visão geral, empresas, ficha da empresa, saúde, auditoria e financeiro **somente em modo teste**.
- Ações auditadas: pausar/liberar empresa, aplicar pacote de segmento, ativar/desativar o plugin ELUS360 com Ask first, ligar/desligar conector com guardas e trocar o modelo por agente dentro da allow-list.
- Checkout ELUS360 de teste por empresa (versão em produção ainda sem coleta de perfil) e webhook real de teste.
- Console Paperclip protegido como superfície operacional de empresas, agentes, plugins, aprovações e segredos.
- Manager da Evolution (diagnóstico do WhatsApp) sem rota pública: acessível só por túnel SSH/loopback na VPS (ver abaixo).
- **Pacotes de nicho v1** no Escritório (ADR 0441, deploy 28/12): a página `Plugins & pacotes` e a ficha da empresa mostram cards por segmento (elétrica/serviços, loja/comércio, clínica) com versão, o que a equipe interna pode fazer, perguntas de qualificação, o que nunca faz, slots de regra do dono (todos pendentes), limites, escalonamento, upsell e ferramentas do pacote curado. Por empresa, a **capacidade efetiva** aparece **bloqueada (fail-closed)** e **não há botão nem rota de ativar/desativar pacote de nicho**: o backend ainda não injeta o pacote na execução, não guarda plano nem regras aprovadas e não mede o teto por auxiliar. O pacote de ferramentas do segmento e os controles de conector/plugin continuam reais e auditados.
- **Ficha de identidade: e-mail da funcionária e canal do dono no WhatsApp** (ADR 0440, deploy 28/12): a ficha em `Funcionários` mostra os dois estados em linguagem simples. Hoje aparece **Não configurado** porque só existe o esqueleto simulado no Core, sem provedor, caixa, número, vínculo ou envio real. A ficha também lista o que está desligado e o que falta decisão do Aranha para ligar de verdade. Somente leitura, superadmin atrás do Access.
- **Projeção somente leitura do Core para a ficha** (ADR 0442, PR #447, deploy 28/12 15:10 UTC): a rota interna `GET /internal/v1/office/identity-services` está habilitada no Core com token de serviço em arquivo montado e restrito, distinto dos demais segredos; o Escritório consome o contrato estrito `identityServices` por empresa/agente e continua mostrando **Não configurado** porque não há estado simulado configurado. Provado por dentro da rede privada: sem token 401, token errado 401, token correto 200 sem PII (organizações vazias). Sem caixa real, número, vínculo, DNS, webhook ou envio real; snapshot do Escritório coerente e sem token.
- **Projeção de plano/ELUS360 no console do dono** (ADR 0444/0445/0446, PRs #450/#451, deploy 28/12 20:19 e 21:05 UTC): a projeção está **ligada em modo somente leitura** no Core, com o diretório do journal montado `ro` e `WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE` apontando para o arquivo; a tela aceita ativo, **ELUS360 DESATIVADO.** (desativação explícita), não informado e indisponível, sem preço, cobrança ou botão. Após a reconciliação de 28/12 21:06 UTC, a projeção do Core resolve `active` para a empresa Wandora (`5c150649…` → Paperclip `b98e1128…`); as demais empresas sem estado no journal seguem fail-closed.
- **Journal no liga/desliga do ELUS360 no Escritório** (ADR 0445, PR #450, deploy 28/12 20:19 UTC; imagem do Escritório atualizada no #451 para `office-v3-dd997cf97710` em 28/12 21:05 UTC): o Platform Admin recebeu o diretório real do journal montado `rw` em `/run/elus360-activation` (`WANDORA_ELUS360_ACTIVATION_DATA_HOST_DIR`), com `WANDORA_ELUS360_ACTIVATION_STATE_FILE` apontando para `/run/elus360-activation/activation-state.json`; o Core monta o mesmo diretório `ro`. O arquivo permanece `0600` do uid/gid 1000:1000 e a troca atômica usa o mesmo diretório. O caminho de escrita foi validado e o journal ficou íntegro ao final.
- **Core/Web no acumulado #455/#456** (mergeados e implantados em 28/12 22:45 UTC sobre `main 87a843dc`; o #457 é somente docs): Core `wandora/core:organization-adapter-candidate-87a843dc62f0` e Web `wandora/web:candidate-87a843dc62f0`, com **Meu Escritório** (`/office` e rota somente leitura `office-connections`) e o cartão **Minha funcionária** no console do dono. O Escritório permaneceu em `office-v3-dd997cf97710` sem recriação; envio supervisionado e ponte de aprovações Paperclip seguem **desligados** (`WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false`). Backup prévio em `/opt/wandora/backups/deploy-1930-20261228T223816Z`; imagens de rollback de `3dd297e` preservadas; journal sha256 `f55ee292…` inalterado; disco 25G livres (88%).
- **Core/Web #459 — Aprovações e Trabalho com estado honesto** (mergeado e implantado em 28/12 23:10 UTC sobre `main 58178b59`): Core `wandora/core:organization-adapter-candidate-58178b59497e` e Web `wandora/web:candidate-58178b59497e`, com a fila de Aprovações legível mesmo com `WANDORA_HUMAN_SEND_PROPOSAL_ENABLED=false`, aprovação fail-closed (`409 send-unavailable`) sem envio e Trabalho isolando funcionária sem vínculo. O Escritório permaneceu em `office-v3-dd997cf97710` sem recriação; provas de health, rotas 401/302, contrato/leitura, isolamento entre empresas e recusa em fixture com rollback registradas no relatório; backup em `/opt/wandora/backups/deploy-2000-20261228T230920Z`; imagens de rollback de `87a843dc` e `3dd297e` preservadas; journal sha256 `f55ee292…` inalterado; disco 25G livres (88%). Clique autenticado do dono na tela ainda não verificado.
- **Escritório #458 — separação visual de teste e real (PR 1)** (mergeado e implantado em 28/12 23:36 UTC sobre `main e9500b69`): imagem `wandora/platform-admin:office-v4-e9500b697e1b` (revisão `e9500b69…`, healthy, restarts 0). Empresas `canary`/`E2E`/`proof` recebem selo **TESTE** e ficam fora das contagens e alertas da Visão geral, em seção recolhida, sem remover dados; autores `.test` recebem selo **TESTE**; o Financeiro de teste exibe **MODO TESTE** (sem `livemode=false`). Provas sem sessão humana: snapshot real com 3 reais (28PRO, MEDICSPRO, Wandora) e 3 de teste (Canary, E2E, Proof), bundle com selos presentes, `healthz`/`readyz` 200, `control.wandora.com.br/escritorio/` 302 Access, nenhuma empresa removida/alterada no Paperclip (6 empresas, 8 policies com hash `79418bbd…`), contagens, migração 021, journal (`f55ee292…`) e Stripe teste intactos, envio real/aprovações desligados, disco 25G livres (88%). Core/Web/Paperclip/ativador não foram recriados; backup em `/opt/wandora/backups/deploy-2030-20261228T233608Z`; imagem de rollback `office-v3-dd997cf97710` preservada. Clique autenticado do Aranha na tela ainda não verificado.
- **Escritório — acumulado #460+#461 implantado em 29/12 00:37 UTC sobre `main 18ea6e54`**: imagem `wandora/platform-admin:office-v5-18ea6e548528` (revisão `18ea6e54…`, healthy, restarts 0) com o service token Cloudflare Access somente leitura do #460 (fail-closed: `WANDORA_CLOUDFLARE_ACCESS_*` vazias, caminho desligado e escrita negada) e a ficha própria do funcionário/auxiliar, abas/índice e canais uma vez por empresa do #461. Provas sem sessão humana: 5 abas e ficha do funcionário/auxiliar renderizadas com o snapshot real pelo HTML/módulos implantados, canais uma vez por empresa, 401 com token ausente/errado/asserção Cloudflare falsa, 7 containers healthy com restarts 0, healthz/readyz 200 e 302 Access. Backup em `/opt/wandora/backups/deploy-2130-20261229T003638Z`; rollback `office-v4-e9500b697e1b`; contagens, migração 021, journal (`f55ee292…`), policies ELUS360 (`79418bbd…`) e Stripe teste intactos; disco 24G livres (88%). Core/Web/Paperclip/ativador não foram recriados. Clique autenticado do Aranha na tela ainda não verificado.
- **Escritório — leitura leiga e consistência visual (#462) implantado em 29/12 01:07 UTC sobre `main 542b640f`**: imagem `wandora/platform-admin:office-v6-542b640f726b` (revisão `542b640f726b…`, healthy, restarts 0) com largura total, contraste maior, logo `W` e avatar de empresa com iniciais, códigos internos recolhidos em **Código interno**, jargão traduzido (`última leitura`, `servidor`, `conexões`, `situação`/`status`, `administrador`) e nome consistente **Pacotes e plugins**, preservando #458/#460/#461. Provas sem sessão humana: renderização com o snapshot real (6 empresas, 3 reais e 3 de teste; avatares `28`/`ME`/`WA`; 6 códigos recolhidos; 5 abas; ficha da Ana com auxiliares General/Vendas; canais uma vez por empresa), 7/7 containers running/healthy com restarts 0, `healthz`/`readyz` 200, `control.wandora.com.br/escritorio/` 302 Access, 401 fail-closed sem token/token errado/asserção Cloudflare falsa e `WANDORA_CLOUDFLARE_ACCESS_*` vazias (nada configurado no Cloudflare/VPS). Integridade pré/pós idêntica (contagens, migração 021, policies ELUS360 `79418bbd…`, journal `f55ee292…`, auditoria `57d46790…`), Stripe somente teste, disco 24G livres (88%). Backup em `/opt/wandora/backups/deploy-2200-20261229T010636Z`; rollback `office-v5-18ea6e548528`; Core/Web/Paperclip/ativador não recriados. Clique autenticado do Aranha ainda **PENDENTE** no [checklist](../checklist-clique-autenticado-2026-12-29.md).

- **Reconciliação histórica do journal ELUS360** (ADR 0446, PR #451 mergeado, deploy 28/12 21:05 UTC, aplicação 28/12 21:06 UTC): o Escritório `office-v3-dd997cf97710` contém `/app/scripts/reconcile-elus360-journal.mjs` e `/app/src/elus360-reconcile.mjs`. O dry-run (somente leitura, sem `PATCH` no Paperclip) encontrou exatamente 1 divergência (`enabled_without_journal_event` para `b98e1128-54df-42ce-ac38-823162af3741`, conexão `db8fd179-c63d-4eb2-821b-b2c685b0e4b2`), 0 ambiguidades e 5 empresas em sincronia; journal e auditoria ficaram inalterados no dry-run. O apply, com backup prévio em `/opt/wandora/backups/reconcile-1800-20261228T210627Z`, gravou o evento `processed` `reconcile_995cf70f-b763-4be5-a0d6-c072208831e3` (`source=reconcile`, `activation.status=already_active`, `updatedAt=2026-12-28T21:06:28.221Z`) e a auditoria `09da72c9-7854-442a-b255-bdd38cc906e0` (at `2026-12-28T21:06:28.228Z`, action `elus360.journal.reconcile`, ator `elus-nexus` / `elus-nexus@wandora.test`). A segunda execução do apply foi idempotente (`divergences: 0`, `applied: []`, hashes do journal e da auditoria inalterados). O journal passou de 2 para 3 eventos, preservando os eventos antigos e o convite; sha256 antes `820f8074…`, depois `f55ee292…`, modo `0600`; a auditoria permaneceu `0600`; contagens e policies do Paperclip não mudaram.

- **Escritório #464 — Console da empresa somente leitura implantado em 29/12 02:08 UTC sobre `main 0c77008a`**: imagem `wandora/platform-admin:office-v7-0c77008ae8e9` (revisão `0c77008a…`, healthy, restarts 0) com a nova aba inicial `Console da empresa` (funcionárias, canais com `Envio real: desligado`, aprovações pendentes, pacotes/plugins e uso) derivada na rota existente `/office`; nenhuma rota de escrita nova (`POST /office` 405). Provas sem clique humano: sessão de operador (JWT ES256 efêmero assinado em memória para o subject operador existente) devolveu 200 em `/office` com `companyConsole` nas 6 empresas (3 reais e 3 de teste), 24/24 probes fail-closed 401, 7/7 containers healthy com restarts 0, `healthz`/`readyz` 200 e 302 Access; contagens, migração 021 com RLS, 8 policies ELUS360 (`79418bbd…`), journal (`f55ee292…`), auditoria da janela (`62072aff…`) intactos, envs Cloudflare Access preservadas, envio real desligado, Stripe somente teste e disco 88% (23,8G livres). Backup em `/opt/wandora/backups/deploy-2300-20261229T020829Z`; rollback `office-v6-542b640f726b`; Core/Web/Paperclip/ativador não recriados. Clique autenticado do Aranha ainda **PENDENTE**.
- **Escritório #465 — Checklist de implantação por empresa implantado em 29/12 02:35 UTC sobre `main e57c8b5f`**: imagem `wandora/platform-admin:office-v8-e57c8b5f384d` (revisão `e57c8b5f…`, healthy, restarts 0) com `companyChecklist` nas 6 empresas (3 reais e 3 de teste) na rota existente `/office`, nove itens por empresa, status Pronto/Pendente/Não configurado e falha fechada (canais/e-mail `not-configured`, resumo nunca `ready` sem evidência); `POST /office` 405, 24/24 probes fail-closed 401, 7/7 containers healthy com restarts 0, `healthz`/`readyz` 200 e 302 Access. Backup em `/opt/wandora/backups/deploy-2330-20261229T023534Z`; rollback `office-v7-0c77008ae8e9`; contagens, migração 021 com RLS, 8 policies ELUS360 (`79418bbd…`), journal (`f55ee292…`), auditoria da janela (`d9365e5a…`) intactos, envs Cloudflare Access preservadas, envio real desligado, Stripe somente teste e disco 88% (23,8G livres). Core/Web/Paperclip/ativador não recriados. Clique autenticado do Aranha ainda **PENDENTE**.
- **Histórico de auditoria por empresa (ADR 0452, em revisão, sem merge/deploy)**: bloco somente leitura dentro do Console da empresa com as últimas 10 ações auditadas por empresa a partir do `audit.jsonl` existente, leitura estrita, allowlist de campos, atores mascarados e `Histórico indisponível` quando a fonte está ilegível; sem rota nova, sem escrita e sem coleta nova.

## O que está pronto em `main`, aguardando deploy

- **Curadoria de Plugins & pacotes** com cards, ícones reais e estado por empresa (PR #434; CI 4/4; sem deploy).
- **Perfil da empresa no checkout de teste** (PR #433; CI 4/4; sem deploy).
- **Aprovações nativas Ask first também no Escritório** (PRs #431/#432; E2E GREEN em janela; sem deploy).
- **Auxiliares ocultos v1**: apenas leitura no Escritório (contador x/2, vínculos não identificáveis). PR #435 mergeado em `d6e7fd2`, CI 4/4; sem deploy.

## Em revisão

- **Checklist de implantação por empresa (ADR 0451, PR em revisão)**: derivado do snapshot na rota `/office`, sem rota nova/escrita/coleta; ver bullet acima.

- Itens 4, 5, 6 e 11 da inspeção do Aranha seguem pendentes de print/build do Aranha; sem causa raiz afirmada.
- A reconciliação histórica do journal ELUS360 (ADR 0446, PR #451) foi mergeada e aplicada em 28/12 21:06 UTC (ver seção acima).
- **Permissões de setores internos no Paperclip (parcial)**: Vendas e General ficaram sem criação de agentes e sem grant explícito de atribuição de tarefas; o Escritório mostra "Não pode criar outros agentes" e sinaliza que a atribuição de tarefas ainda é efetiva pela regra padrão do Paperclip (`simple_default`), pendente de patch upstream/decisão de vínculo. Ver ADR 0436.

### Pendências honestas desta área (29/12)

- **Clique autenticado do Aranha**: PENDENTE para teste x real, ficha Ana + auxiliares, canais, **Pacotes e plugins** e leitura leiga/visual; ver [checklist](../checklist-clique-autenticado-2026-12-29.md).
- **Service token Cloudflare Access do Atlas**: o caminho está instalado e fail-closed com as três variáveis vazias; o app Access dedicado ao caminho `/escritorio` e o token continuam dependendo do passo do Aranha no Cloudflare. Nada foi configurado no Cloudflare nem na VPS por esta sequência.
- **Portainer**: aguarda decisão do Aranha; nenhuma mudança de exposição ou política foi feita.
- **Itens 4, 5, 6 e 11 da inspeção do Aranha**: seguem **PENDENTES/RED** até print/build autenticado; sem causa raiz afirmada.
- **Observabilidade**: fora de produção; sem ativação nesta sequência. **Stripe**: somente teste; sem preço, gasto ou cobrança real. **Governança de IA**: sem alteração.

## Em desenho

- Criação, invisibilidade no app do cliente, bloqueio de mensageria e teto de uso (ADR 0433 §4), não implementação.
- Ativação real do pacote de nicho: injeção na execução, marcador de camada no Paperclip, plano, regras do dono aprovadas e teto medido/aplicado (ADR 0441 §6), não implementação.

## Acesso ao Manager da Evolution

O endereço público `manager.wandora.com.br` não tem mais rota: não abre página nem API pela internet. Para usar o Manager, abra um túnel SSH até a VPS e acesse pelo navegador local:

```sh
ssh -N -L 18081:127.0.0.1:8081 <operador>@<vps>
# depois abra: http://127.0.0.1:18081/manager
```

A porta local 18081 já é aceita pela configuração do Manager. A API privilegiada continua exigindo a chave do Evolution, que nunca deve ir para chat, log, print ou Git. O acesso de diagnóstico direto na VPS é `http://127.0.0.1:8081`. Fonte: ADR 0439.

## Regras de operação

- Stripe somente teste. `livemode=true` é rejeitado antes de qualquer escrita.
- Sem gasto não autorizado. Compra, cobrança, deploy e mudança em produção exigem autorização específica.
- Segredo nunca em chat, Git, print, log, auditoria ou snapshot. Use a custódia do host/Paperclip.
- Build fora da VPS da Wandora. Deploy é efeito separado, com evidência de saúde e rollback.
- Dados clínicos e prontuários ficam fora do CRM comercial e da camada de IA.
- Não use o Escritório para criar conexão de terceiro sem OAuth/API key; o painel não inventa credencial.

## Páginas desta camada (a produzir)

- `escritorio-visao-geral.md` — navegação, ficha da empresa, saúde e auditoria.
- `pacotes-e-plugins.md` — pacotes por segmento, Ask first, ativar/desativar e limites.
- `modelo-por-agente.md` — allow-list, custódia da chave e padrão global.
- `auxiliares-ocultos.md` — o que existe hoje (leitura) e o que ainda é desenho.
- `financeiro-teste.md` — o que o painel mostra e por que não é caixa real.

## Fontes para conferir

ADRs 0412–0419, 0422, 0429–0433; [CHANGELOG](../CHANGELOG.md); `docs/CANONICAL_STATE.md` e os ADRs recentes.
