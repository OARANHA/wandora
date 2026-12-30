# ADR 0469 — Ligação do AgentMail atrás do adapter de e-mail: configuração por nome, custódia sem valor, identidade da Ana e destinatário de teste do onboarding

- Status: **EM REVISÃO (PR aberto; sem merge, sem deploy e sem envio real)**
- Data: 2026-12-30
- Base: `main` `1974cdc3b6a9f74ae55abd53bbde863175a3eaae`
- Estende: ADR 0468 (provedor AgentMail atrás do adapter, desligado por padrão), ADR 0437 (contrato da caixa de e-mail), ADR 0440 (ficha do Escritório), ADR 0416/0422 (custódia e convite de onboarding)

## 1. Missão e decisão

O pedido recebido (Atlas, contexto do Aranha em 2026-12-30) é preparar a ligação completa **atrás do adapter AgentMail já mergeado (#486, desligado)**:

- configuração apenas por **nome de variável / referência**, sem valor de segredo;
- **caixa da Ana** (`ana-wandora@agentmail.to`) como identidade já existente, vinculada por endereço exato sem criar nova caixa;
- **usuário de teste do onboarding** (`teste-onboarding@agentmail.to`) pronto para receber convite quando a chave estiver na custódia do servidor;
- provas **fail-closed** sem chave e com a configuração presente por nome;
- sem merge, sem deploy e sem envio real.

Decisão desta fatia:

1. A única custódia que o Core lê é um **arquivo de segredo no host**, referenciado por nome de variável (`WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE=/run/secrets/wandora/agentmail.api-key`), montado somente leitura pelo overlay `infra/stacks/core/compose.employee-mailbox-agentmail.yaml`. O nome da referência no cofre do Paperclip (`wandora.employee-mailbox.agentmail-api-key`, `secret_ref`) fica declarado no manifesto sem valor; **o Core não lê o cofre do Paperclip diretamente** (não existe ponte de leitura de valor), então o passo de colagem que resta é no arquivo do host.
2. O arquivo é lido **no momento da chamada** com `O_NOFOLLOW`. Arquivo ausente, vazio, curto ou com espaço interno resolve para `null` e a operação falha fechado com `provider-not-configured`, auditada, com **zero chamada de rede**; o processo não cai no boot.
3. O adapter ganha `bindExistingMailbox({ organizationId, employeeId, address })`: consulta `GET /v0/inboxes/search?q=<endereço>&limit=10`, aceita somente correspondência **exata** e inbox não desativada, não cria nem altera nada no provedor, e guarda a referência opaca do provedor só no estado interno. A caixa da Ana é vinculada por `ana-wandora@agentmail.to`.
4. O destinatário de teste do onboarding é declarado no manifesto como `teste-onboarding@agentmail.to` com `inviteSent: false`. A intenção de convite da Ana para esse endereço é validada e congelada com a assinatura supervisionada; sem chave ou com o envio desligado, a confirmação é bloqueada **antes de qualquer chamada de envio**.
5. Falhas de pré-despacho (`provider-not-configured`, `provider-send-disabled`, `invalid-payload`, `invalid-scope`) no `confirmSend` não marcam mais a intenção como incerta: o bloqueio é auditado com o motivo e a intenção continua apta para depois que a custódia existir. Só falha/ambiguidade de transporte continua `delivery-uncertain`, sem retry.
6. Nenhuma caixa real foi chamada, nenhum e-mail saiu, nenhuma rota HTTP/UI/persistência foi criada e a projeção do Escritório continua **não configurada** até a janela de ativação.

## 2. Configuração por nome (sem valor)

| Nome | Onde | Efeito |
|---|---|---|
| `WANDORA_EMPLOYEE_MAILBOX_ENABLED=true` | overlay | Liga o adapter (padrão do Core continua `false`) |
| `WANDORA_EMPLOYEE_MAILBOX_PROVIDER=agentmail` | overlay | Seleciona o provedor AgentMail |
| `WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_ENABLED=true` | overlay | Segundo interruptor explícito do provedor |
| `WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SEND_ENABLED=false` | overlay (padrão) | Envio desligado por padrão; só `true` explícito libera o provedor de envio |
| `WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE=/run/secrets/wandora/agentmail.api-key` | Core (nome do caminho) | Onde o Core lê a chave no momento da chamada |
| `WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_HOST` | operador/Compose | Caminho do arquivo no host montado em `:ro` |
| `wandora.employee-mailbox.agentmail-api-key` (`secret_ref`) | manifesto/Paperclip | Nome de referência da mesma chave no cofre do Paperclip; sem valor no repositório |

Variáveis com sufixo `_KEY`, `_TOKEN`, `_SECRET` ou `_PASSWORD` continuam proibidas em env do Core (`employee_mailbox_secret_in_env_forbidden`). O novo nome termina em `_FILE` e carrega somente o caminho.

### 2.1 Passo exato que resta para o Aranha

**Onde:** no servidor, no arquivo do host `/opt/wandora/stacks/core/secrets/agentmail-api-key` (modo `0600`), com o mesmo valor da chave AgentMail já guardada no cofre do Atlas. O overlay monta esse arquivo somente leitura em `/run/secrets/wandora/agentmail.api-key`.

**O que fazer:** criar/gravar o arquivo no servidor com a chave (por exemplo com um editor seguro ou `install -m 600 /dev/null ...` seguido de escrita sem eco), definir `WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_HOST=/opt/wandora/stacks/core/secrets/agentmail-api-key` na janela de deploy e aplicar o overlay `compose.employee-mailbox-agentmail.yaml`. Não colar a chave em chat, Git, `.env`, variável de ambiente do Core ou arquivo do repositório. A colagem na tela de Secrets do Paperclip **não** é lida pelo Core nesta fatia; serve apenas como referência nominal declarada.

## 3. Arquivos alterados

- `apps/core/src/employee-mailbox/agentmail-wiring.ts` (novo): nomes de custódia, leitura segura do arquivo no momento da chamada, `describeAgentMailWiring` sem valor e constantes de identidade (`ana-wandora@agentmail.to`, `teste-onboarding@agentmail.to`).
- `apps/core/src/employee-mailbox/agentmail-provider.ts`: `findMailboxByAddress` via busca oficial de inboxes, correspondência exata, recusa de inbox desativada/ambígua/resposta inválida, sem corpo de erro upstream.
- `apps/core/src/employee-mailbox/adapter.ts`: fiação automática do resolvedor de arquivo por env nomeada; `bindExistingMailbox`; projeções `listConfiguredMailboxes`; bloqueio pré-despacho sem marcar incerteza.
- `apps/core/src/employee-mailbox/contracts.ts`: método de busca no contrato de provedor e ações de auditoria `mailbox.bound` / `mailbox.bind-reused`.
- `apps/core/test/employee-mailbox-agentmail-wiring.test.ts` (novo): 5 testes RED→GREEN.
- `apps/core/config/agentmail-wiring-v1.json` (novo) + `integrations/agentmail/wiring-v1/README.md` (novo): manifesto por nome, sem segredo.
- `infra/stacks/core/compose.employee-mailbox-agentmail.yaml` (novo) + `infra/stacks/core/README.md`: overlay opt-in com envio desligado por padrão e montagem `:ro`.
- `.github/workflows/core-ci.yml`: validação de render do novo overlay (nomes, montagem `ro`, envio `false` por padrão, sem valor).
- `docs/vivo/CHANGELOG.md` e `docs/vivo/03-ana/README.md`: **Em revisão**, sem anunciar disponível.

## 4. Provas fail-closed sem chave e por nome

- Configuração com todos os nomes e `WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE` apontando para arquivo ausente: `provisionManagedMailbox` e `bindExistingMailbox` falham com `provider-not-configured`, auditam a negativa, `getMailbox` devolve `null` e `listConfiguredMailboxes` fica vazio; **zero requisições** no transporte falso e **zero chamadas** ao `fetch` global.
- Arquivo vazio, só espaços, curto ou com espaço interno: mesmo resultado fail-closed; `describeAgentMailWiring` informa `secretFileAvailable=false` e `onboardingInviteState='waiting-custody'` sem expor valor.
- Sem a variável de arquivo e sem resolvedor injetado: adaptador indisponível `provider-not-configured`, sem rede.
- Com arquivo contendo chave sintética e transporte falso: a busca da inbox da Ana usa `GET /v0/inboxes/search?q=ana-wandora%40agentmail.to&limit=10` com `Authorization: Bearer <sintético>`, vincula a inbox existente sem `POST`, é idempotente, rejeita colisão entre empresas e não vaza endereço, referência do provedor, chave ou assunto na auditoria.
- Convite ao destinatário de teste `teste-onboarding@agentmail.to`: intenção congelada com assinatura; com envio desligado bloqueia `provider-send-disabled`; com envio ligado e arquivo removido bloqueia `provider-not-configured` sem marcar `delivery-uncertain` e sem chamar `/messages/send`; ao restaurar o arquivo o status volta a `ready`.
- Busca do provedor falha fechado em inbox desativada, correspondência ambígua ou resposta inválida.

## 5. Verificação local e ambiente

- **Onde executou:** clone leve em `work/round-agentmail-wiring/repo` na VPS do OpenBot (Ubuntu 24.04.5, Linux 6.8, x86_64), Node v22.23.2, trabalho leve. `E:\laboratorios` está no computador do Aranha e a Computer Use não está disponível nesta tarefa vinda de outro agente; nada pesado foi executado na VPS.
- **Disco:** raiz com 15 GB totais, **3,3 GB livres (78% usado)** após `npm ci` de `apps/core` (~170 MB); round com ~186 MB.
- **RED** na base `1974cdc3`: o novo teste falha por ausência de `agentmail-wiring.js` (`evidence/red-wiring.out`).
- **GREEN**: `npm run typecheck` exit 0; `npm run build` exit 0; testes focados (adapter + agentmail + wiring + office identity + owner console) 28/28; suíte unitária do Core (52 arquivos, 230 testes) 230/230; `git diff --check` limpo.
- Testes de integração com PostgreSQL não rodaram localmente (sem banco local); o CI Core os executa com banco. Nenhuma chamada real a `api.agentmail.to`; `fetch` global espião com contagem zero.

## 6. Limites e próximos passos

- Sem merge, sem deploy, sem produção alterada, sem chave real no servidor, sem caixa real criada, sem chamada real ao AgentMail, sem envio real e sem gasto.
- O vínculo da Ana e o convite ao usuário de teste ficam em memória do adapter nesta fatia; persistência durável, rota autenticada, UI do Escritório e ativação do envio seguem em janela própria, depois da custódia e de revisão.
- O overlay mantém o envio desligado por padrão; ativar `WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SEND_ENABLED=true` exige decisão explícita do Aranha e aprovação `owner` por intenção congelada.
- Rollback: reverter o commit/branch; nenhum estado de produção, banco, Paperclip, provedor ou DNS foi tocado.
