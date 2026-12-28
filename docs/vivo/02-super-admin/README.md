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
- **Projeção de plano/ELUS360 no console do dono** (ADRs 0444/0445, PRs #449/#450, deploy 28/12 20:19 UTC): código instalado em produção e projeção ligada **somente leitura** no Core lendo o journal ELUS360; empresas sem evento canônico no journal seguem **não informado**, sem preço, cobrança ou botão.
- **Journal no liga/desliga do ELUS360 e projeção somente leitura** (ADR 0445, PR #450, deploy 28/12 20:19 UTC): o Platform Admin monta o diretório real do journal (`/opt/wandora/stacks/elus360-activation/data` em `/run/elus360-activation`, rw, arquivo `0600`) e o toggle ELUS360 grava evento v1 atômico (`activated`/`already_active`/`deactivated`) com auditoria; sem journal configurado o toggle falha fechado 503. O Core lê o mesmo journal **somente leitura** (`ro`) via `WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE=/run/elus360-activation/activation-state.json`. Provas de produção: owner-console 401 sem token e 401 com token errado; projeção #447 401/401/200; mount `ro` do Core com escrita recusada (`EROFS`); probe do módulo de journal (prepare/abort, hash inalterado). Nenhum toggle real de empresa foi acionado na janela.

## O que está pronto em `main`, aguardando deploy

- **Curadoria de Plugins & pacotes** com cards, ícones reais e estado por empresa (PR #434; CI 4/4; sem deploy).
- **Perfil da empresa no checkout de teste** (PR #433; CI 4/4; sem deploy).
- **Aprovações nativas Ask first também no Escritório** (PRs #431/#432; E2E GREEN em janela; sem deploy).
- **Auxiliares ocultos v1**: apenas leitura no Escritório (contador x/2, vínculos não identificáveis). PR #435 mergeado em `d6e7fd2`, CI 4/4; sem deploy.

## Em revisão

- **Reconciliação histórica do journal ELUS360** (ADR 0446): CLI/script com dry-run por padrão que lista divergências entre conexões ELUS360 vivas no Paperclip e o journal v1; `--apply` exige ator/auditoria, grava eventos atômicos `reconcile_<uuid>` com `source=reconcile` e é idempotente; nunca altera o Paperclip; ambiguidade ou journal inválido falha fechado sem escrita. PR em revisão, CI verde; **sem aplicação em produção**.
- **Permissões de setores internos no Paperclip (parcial)**: Vendas e General ficaram sem criação de agentes e sem grant explícito de atribuição de tarefas; o Escritório mostra "Não pode criar outros agentes" e sinaliza que a atribuição de tarefas ainda é efetiva pela regra padrão do Paperclip (`simple_default`), pendente de patch upstream/decisão de vínculo. Ver ADR 0436.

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

ADRs 0412–0419, 0422, 0429–0433, 0444–0446; [CHANGELOG](../CHANGELOG.md); `docs/CANONICAL_STATE.md` e os ADRs recentes.
