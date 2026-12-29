# ADR 0466 — Onboarding guiado do dono na Wandora (inventário, desenho e primeira fatia)

- Status: **EM REVISÃO (PR aberto; primeira fatia somente leitura; sem merge e sem deploy)**
- Data: 2026-12-29
- Base: `main 8759fbe1` (merge do #482)
- Escopo: pacote fechado Wandora + ELUS360 nos bastidores, cliente nunca vê o ELUS; onboarding no layout Wandora reaproveitando a lógica guiada do onboarding do ELUS360; cinco passos em linguagem de dono leigo.
- Limites permanentes respeitados: sem conexão WhatsApp real nova, sem envio real, sem gasto, Stripe somente teste, sem segredo em chat/Git/arquivo, sem build na VPS da Wandora.

## 0. Decisão em uma frase

O primeiro acesso do dono passa a ser um guia em tela cheia, um passo por vez e com progresso visível, na identidade visual da Wandora; esta primeira fatia entrega o casco guiado e o passo 1 (boas-vindas da Ana) somente leitura, derivado das leituras que o app já faz, sem criar estado durável, rota de escrita, conexão ou envio.

O desenho de produto abaixo foi fechado com o Aranha em 2026-12-29 e **não é redesenhado** aqui. Este documento registra o inventário do que já existe, o desenho técnico do fluxo completo e o recorte exato da primeira fatia.

## 1. Inventário do que já existe e pode ser reutilizado

| Capacidade existente | Onde está | O que já está provado | Limite honesto |
|---|---|---|---|
| **Compra e provisionamento pós-compra (teste)** | ADR 0422; ADR 0431; `integrations/paperclip/elus360-activation-v1/`; `apps/core/src/provisioning/elus360-provisioning.ts`; rota interna `POST /internal/v1/provisioning/elus360`; E2E registrado em `docs/e2e-provisioning-ad670d43-20261228/REPORT.md` | Checkout Stripe **teste** com perfil → ativação idempotente → organização + membership owner + perfil no Core → convite Supabase → Ana criada/ativa e vinculada ao Paperclip; replay do mesmo evento não duplica; login pelo link administrativo de recuperação entrou no app e viu a Ana. | Não está ativo em produção (flag/overlay desligados); não houve cobrança real; o E2E usou empresa sintética e foi limpo. Não é uma tela de onboarding: depois do login o dono cai no app comum. |
| **Meu Escritório no app do cliente** | ADR 0447; `apps/web/src/pages/OfficePage.tsx`; `apps/web/src/officeConnections.ts`; Core `apps/core/src/supervision/human-office-connections.ts`; `GET /api/v1/organizations/:id/office-connections` | Página `/office` com quatro cartões em estado honesto (WhatsApp do dono, e-mail/Gmail, assistente pessoal e outros aplicativos); leitura fail-closed por empresa; `connected` reservado e nunca inventado; sem botão de conexão real. | WhatsApp só aparece como **não configurado** ou **simulado**; não há provedor real, OAuth, vínculo real nem envio. Não serve como passo 3 obrigatório sozinho. |
| **Vínculo do WhatsApp do dono — fase 1 simulada (#441)** | ADR 0438; `apps/core/src/owner-whatsapp-channel/contracts.ts`; `apps/core/src/owner-whatsapp-channel/adapter.ts`; testes em `apps/core/test/owner-whatsapp-channel-adapter.test.ts` | Esqueleto em memória: código de uso único `XXXX-XXXX` (TTL 10 min, hash em repouso, limite de tentativas), checagem de dono/número/empresa ativa, comando `APROVAR`/`RECUSAR <código>` ligado à proposta canônica, uso único, isolamento por empresa, auditoria sem PII e `realSend: false`. | **Não é conexão real**: sem persistência, sem rota HTTP, sem webhook, sem provedor Meta/Evolution para o canal do dono e sem envio. Não pode ser apresentado ao cliente como WhatsApp conectado. Reutilizável como referência de consentimento, prova de posse e auditoria, não como provedor. |
| **Plugin ELUS360 no Paperclip** | ADR 0412; ADR 0416; ADR 0455; `integrations/paperclip/plugins/elus360-v1/`; `integrations/paperclip/elus360-activation-v1/` | Plugin `wandora.elus360-v1` instalável por empresa, com 12 ferramentas (**8 leituras** de conversas/leads/casos humanos e **4 escritas em Ask first**: atribuir conversa, criar tarefa, atualizar lead, mover etapa de lead), perfil `defaultAction=deny` e binding exclusivo da Ana; leitura real já executada; ativação por evento Stripe teste idempotente. | Não expõe catálogo de produtos, preço, expediente nem envio de WhatsApp; as 4 escritas ainda não foram executadas com credencial real no E2E de produto. É o ELUS360 de bastidor: o cliente não deve ver o nome. |
| **API de operador / superfície interna** | `apps/platform-admin/src/server.mjs` (`/internal/v1/platform/office`, `/clients`, `/audit`, `/actions/*`); `apps/core/src/runtime/human-supervision.ts` (rotas internas de provisionamento com HMAC); docs 0442/0449/0450–0455 | Escritório lê snapshot somente leitura e audita ações; rota interna de provisionamento é assinada por HMAC e opt-in; service token Cloudflare Access só leitura quando configurado. | É superfície de operação/administração, **não** API pública de onboarding do cliente. Não há hoje rota de progresso de onboarding, de rascunho ou de conexão de WhatsApp do dono. Nada nesta fatia cria rota de operador nova. |
| **Lógica guiada do onboarding do ELUS360** | Repositório do ELUS360: `app/onboarding/layout.tsx`, `app/onboarding/_components/Stepper.tsx`, `OnboardingActions.tsx`, `app/onboarding/page.tsx`, `lib/onboarding/passos.ts`; testes `tests/unit/onboarding-stepper-*.test.tsx` | Fonte única da ordem dos passos; indicador com uma única lista, `aria-current="step"`, progresso no celular e coluna no desktop; passo pulado não vira concluído; rodapé de ações com secundária antes da primária no DOM; um passo por vez. | É lógica de outro produto (Next/Server Actions). Reaproveitamos o **desenho de interação e as regras de progresso**, não o código, as rotas, os textos nem a identidade visual. |
| **Leituras do app do dono já existentes** | `apps/web/src/ownerConsole.ts`; `ownerScreenReads.ts`; `ownerFirstSteps.ts`; `OwnerFirstStepsCard.tsx`; Dashboard | `GET /api/v1/organizations/:id/owner-console` devolve funcionárias, aprovações exigidas, plano/ELUS360 fail-closed e canal do dono; `GET /profile` e `GET /digital-employees` são leituras já usadas; o cartão de primeiros passos já resume o que falta. | A projeção de plano só conhece `not-configured`/`active`/`inactive`/`unavailable`; **não há valor/preço nem nome de plano contratado** (ADR 0444 proíbe inventar). Não há leitura de "o que vende" ou "expediente" fora da base oficial de fatos/regras. |

### 1.1 O que isso significa para o desenho

1. O pacote pós-compra já cria a empresa, o dono e a Ana antes do primeiro login; o onboarding **não deve recriar** organização, funcionária, vínculo ou convite.
2. O cliente entra pelo login/convite já existente e o onboarding é uma jornada do app, não um segundo cadastro.
3. O nome ELUS360 não aparece em nenhum texto, rota, botão ou estado visível ao dono.
4. O que o app já sabe (Ana, status, aprovações exigidas, perfil, conexões) é lido pelas mesmas rotas; o que o app ainda não sabe (valor do plano, catálogo, expediente) não é inventado: ou vem de fonte canônica aprovada, ou fica em estado honesto.

## 2. Desenho de produto fechado com o Aranha

### 2.1 Casca

- Layout Wandora em tela cheia (identidade visual da Wandora: papel `#f8f4e8`, tinta `#09090b`, lima `#d2e823`, display Dela Gothic One, bordas grossas, botões grandes).
- Um passo por vez, com progresso visível: os **cinco passos** aparecem no indicador; no desktop, coluna vertical; no celular, "Etapa N de 5 · rótulo" com barra.
- Linguagem de dono leigo, sem termos de bastidor, sem jargão de engenharia e sem o nome ELUS360.
- Botão **Falar com gente** visível em todos os passos (link público para `https://wandora.com.br`, sem criar canal ou promessa nova).
- **Fazer depois** em todos os passos, exceto o WhatsApp, que é obrigatório.
- Sem período de teste grátis (decisão do Aranha: trial não por agora, por custo e travas).
- Confiança ao longo de todo o fluxo: dados não vendidos (LGPD sem juridiquês), cancelar fácil, o número continua sendo do dono, conversas antigas do WhatsApp não vêm junto, e o ciclo propor → decidir explicado.

### 2.2 Os cinco passos

| # | Passo (rótulo no indicador) | O que a tela mostra/coleta | Pode "fazer depois"? | Fonte/efeito |
|---|---|---|---|---|
| 1 | **Conheça a Ana** | Quem é a Ana, o que faz, o que não faz sem permissão, plano/valor escolhido visível, sem teste grátis, itens de confiança e botão falar com gente. | Sim | Leitura de `owner-console` (funcionária, status e lista de aprovações) + copy fixa de confiança; **sem escrita**. Valor do plano vem de fonte canônica quando existir; hoje fica honesto (ver §2.4). |
| 2 | **Sua empresa** | Nome, ramo, o que vende e expediente dela. | Sim | Reuso: nome e ramo de `organization_profiles`; "o que vende" e "expediente" como fatos/regras oficiais em `organization_grounding` (Proveniência `owner_statement`), sem criar tabela nova. Escrita futura via Core, com idempotência; nada nesta fatia. |
| 3 | **WhatsApp (obrigatório)** | Duas opções lado a lado, explicadas em linguagem simples: **QR Code** rápido, não oficial, com risco de bloqueio dito com clareza; **caminho oficial** com cadastro incorporado e formulários pré-preenchidos. IA não aparece (embutida, nada a configurar). | **Não** | Depende de persistência, rota autenticada, webhook assinado e provedor (Meta oficial e/ou QR não oficial) com custódia de segredo. Não usar o esqueleto #441 como se fosse conexão real. Fatia própria com revisão de segurança e autorização. |
| 4 | **Catálogo e regras** | Catálogo e regras na linguagem do dono: preço pode falar ou não, horário de atendimento e demais regras da casa. | Sim | Reuso da base oficial de fatos/regras (`organization_grounding`) e, para catálogo, do que o ELUS360 já oferece por plugin/ponte; a Wandora **não** duplica catálogo. Expor leitura/escrita de catálogo pelo plugin exige fatia própria. |
| 5 | **Primeira aprovação** | Uma aprovação de teste **simulada** para o dono entender o ciclo propor → decidir; nada é enviado, gravado ou executado de verdade. | Sim | Sem criar proposta real, sem enviar, sem aprovar de fato. Reutiliza a mesma semântica de aprovação supervisionada da Ana; simulação local na tela (sem rota de escrita). |

### 2.3 Regras de "fazer depois"

- Passo 1, 2, 4 e 5 podem ser pulados; pular não marca como concluído (mesma regra do onboarding do ELUS360).
- Passo 3 (WhatsApp) não pode ser pulado; sem conexão confirmada, ele permanece pendente e obrigatório.
- "Fazer depois" não apaga o que já foi preenchido em passos anteriores, quando houver persistência; na primeira fatia, sem persistência, o botão apenas volta ao painel sem gravar nada.

### 2.4 Lacuna de dados do plano/valor (não inventar)

O desenho pede plano/valor escolhido visível. O estado real verificado em 28–29/12 (ADR 0444) é que a projeção do console do dono só conhece ativação/desativação e **não** tem nome de plano, valor, cobrança ou Stripe de produção; o contrato proíbe inventar preço. A primeira fatia mostra o bloco **Plano escolhido** com estado honesto ("Ainda não informado neste painel") e a orientação "fale com a equipe da Wandora para confirmar o valor"; também deixa explícito **sem teste grátis**. Quando existir uma fonte canônica segura de plano e valor (por exemplo, o resultado do checkout Stripe em modo test/produção sob decisão do Aranha), o bloco passa a exibir nome e valor sem mudar o desenho do passo.

## 3. Desenho técnico

### 3.1 Fronteira e autoridade

| Camada | Responsabilidade nesta jornada |
|---|---|
| **Wandora Web (`apps/web`)** | Casco visual, passos, progresso, leitura das rotas existentes, normalização fail-closed e copy leiga. Não lê segredo, não fala com provedor, não grava direto em banco. |
| **Wandora Core (`apps/core`)** | Dono do contrato de leitura já existente (`owner-console`, `profile`, `grounding`, `office-connections`) e, em fatias futuras, das escritas de onboarding/regras e da projeção de conexão. |
| **ELUS360 (bastidor)** | Catálogo/CRM/WhatsApp reais atrás de plugin/ponte e contrato Wandora; nunca visível ao cliente. Não é chamado pelo navegador. |
| **Provedores de WhatsApp** | Atrás do gateway/adaptador Wandora; conexão real apenas em fatia própria, com segredo em custódia e sem expor provedor ao cliente. |
| **Paperclip / Platform Admin** | Operação interna e controle; não é o backend do onboarding do cliente. |

### 3.2 Rota e casca

- Nova rota autenticada `/onboarding` no Web, filha da mesma sessão protegida (`SessionGate`) e renderizada em tela cheia, sem a barra lateral do painel.
- `SessionGate` mantém o gate de sessão: anônimo → `/login`; conta sem empresa → cadastro existente; sessão autenticada em `/onboarding` → `<Outlet />` (tela cheia); demais rotas → `AppShell`.
- Entrada nesta fatia: link **Começar pelo início** no cartão de primeiros passos do painel inicial. Redirecionamento automático de primeiro login fica para a fatia de persistência (para não prender clientes atuais sem estado concluído).
- Sem rota de escrita, sem alteração de nginx, sem migração e sem mudança de contrato Core nesta fatia.

### 3.3 Modelo puro dos passos

`apps/web/src/ownerOnboarding.ts` é a fonte única da ordem e das regras:

- `OWNER_ONBOARDING_STEPS`: os cinco passos na ordem, com `label`, `canSkip` e `built` (recorte atual).
- `ownerOnboardingProgress(key)`: posição, total, percentual e rótulo (base do indicador e da barra).
- `canSkipOwnerOnboardingStep(key)`: falso somente para `whatsapp`.
- `nextOwnerOnboardingStep` / `previousOwnerOnboardingStep`: navegação determinística.
- `buildOwnerOnboardingWelcome(consoleData)`: normaliza o que a tela pode afirmar sobre Ana, aprovações e plano; leitura ausente ou código desconhecido de aprovação vira estado honesto (nunca inventa regra nem valor).

O indicador `OwnerOnboardingStepper.tsx` segue as regras do onboarding do ELUS360, com a identidade Wandora: uma única lista acessível, `aria-current="step"` na etapa atual, marco de concluída separado do atual, `sr-only` no celular e barra com `Etapa N de 5`.

### 3.4 Passo 1 nesta fatia (somente leitura)

- Lê `GET /api/v1/organizations/:id/owner-console` pela função existente `loadOwnerConsole` (norma fail-closed já testada), com a mesma chave de consulta do painel.
- Mostra funcionária confirmada (nome, Trabalhando/Pausada), o que ela faz, o que não faz sem o dono (lista derivada de `approvalRequiredFor`), bloco de plano honesto, itens de confiança e **Falar com gente**.
- Se a leitura falhar: mostra erro em linguagem simples, nada é presumido e há **Tentar novamente**.
- Se a empresa ainda não estiver selecionada (múltiplas empresas): oferece a escolha da empresa; conta sem empresa mostra estado honesto e caminho para o painel.
- **Fazer depois** volta ao painel (`/`) sem gravar. **Continuar** fica desabilitado nesta fatia com aviso de que a próxima etapa ainda não está pronta; nenhuma simulação de avanço é feita.

### 3.5 Persistência e fatias seguintes (não implementadas)

1. **Persistência mínima de progresso**: decisão de produto/arquitetura pendente; candidato é um estado Wandora-owned por empresa (passo, estado pendente/concluído/pulado, timestamps), com RLS e acesso só de dono/admin, sem duplicar dados de perfil, funcionária ou conexão. Enquanto não existir, o onboarding não grava nada.
2. **Entrada automática do novo cliente**: redirecionar para `/onboarding` apenas quem tem onboarding pendente, sem afetar clientes atuais; depende da persistência acima.
3. **Passo 2 (empresa)**: leitura/escrita via Core usando perfil existente (nome/ramo) e base oficial de fatos/regras (o que vende/expediente), com idempotência e auditoria.
4. **Passo 3 (WhatsApp)**: provedor real atrás de contrato Wandora, dois caminhos (QR não oficial com risco/consentimento explícito; oficial com cadastro incorporado e formulários pré-preenchidos), persistência, rota autenticada, webhook assinado, revogação e auditoria. Sem provedor real, o passo permanece bloqueante e honesto.
5. **Passo 4 (catálogo/regras)**: regras na base oficial existente; catálogo pelo plugin/ponte do ELUS360, sem duplicar catálogo na Wandora.
6. **Passo 5 (aprovação simulada)**: simulação local sem efeito real, reutilizando a semântica de proposta/decisão da Ana, sem criar proposta real nem enviar.

### 3.6 Privacidade, segurança e limites

- Nenhum segredo, token, telefone ou credencial nesta fatia; nenhuma chamada a provedor.
- Nenhuma escrita em banco, Paperclip, Stripe ou Core; nenhuma nova rota de API; nenhuma alteração de nginx.
- Nenhuma exposição de ELUS360 ao cliente; o teste-guarda novo falha se o nome aparecer nos arquivos da tela.
- Nenhum `fetch(` direto na página/ajudante; apenas a leitura existente via `authFetch` dentro de `loadOwnerConsole`.
- Nenhum armazenamento local/sessão usado para fingir persistência.

## 4. Verificação e prova

- Execução na máquina do Aranha, clone `E:\laboratorios\wandora`, branch `feat/onboarding-guia-dono-v1` sobre `main 8759fbe1`; Node v24.6.0/npm 10.9.3; instalação em `E:\laboratorios\wandora\apps\web` com cache em `E:\laboratorios\_npm-cache`.
- Disco antes/depois no início da rodada: E com 50,3 GB livres; C e D apertados; limpeza segura de temporários com mais de 2 dias em C liberou de 4,5 GB para 9,7 GB livres antes do build. Nada da VPS da Wandora foi usado para build.
- Teste-guarda `apps/web/scripts/verify-owner-onboarding-v1.mjs` entra na cadeia de `npm run build` e cobre passos, progresso, regra de pular, boas-vindas com dados válidos/ausentes/desconhecidos, itens de confiança, rota, tela cheia, link de entrada, ausência de escrita/`fetch` direto/armazenamento local e ausência de ELUS360.
- `npm run typecheck` e `npm run build` (cadeia completa de verificadores + Vite) executados na máquina do Aranha; resultados registrados no relatório da rodada e no PR.

## 5. Rollback

Reverter o commit/branch. Nenhum estado de produção, banco, Paperclip, Stripe, migração, DNS, provedor ou nginx foi alterado.
