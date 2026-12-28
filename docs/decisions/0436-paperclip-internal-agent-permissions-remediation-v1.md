# ADR 0436 — Remediação de permissões de setores internos no Paperclip (v1, parcial com bloqueio upstream)

- Status: **PARCIAL EM PRODUÇÃO (canCreateAgents removido; canAssignTasks efetivo bloqueado por `simple_default` do Paperclip v2026.1221.0) / PR ABERTO SEM MERGE**
- Data: 2026-12-28
- Base: `main` `789a828a28c991616e2acb47381597b03193f8c6`
- Estende: ADR 0433 (auxiliares ocultos e teto x/2), ADR 0435 (ficha de identidade e achado de permissões excessivas)

## 1. Problema

A ficha de identidade (ADR 0435) encontrou permissões excessivas nos setores internos supervisionados da empresa Wandora (`b98e1128-54df-42ce-ac38-823162af3741`):

| Agente | Estado antes (Paperclip v2026.1221.0, commit `f5ed6c4`) | Excesso |
|---|---|---|
| **Ana** (CEO, raiz) | `permissions={canCreateAgents:true, canCreateSkills:true}`, `access={canAssignTasks:true, taskAssignSource:ceo_role}`, 15 grants | Nenhum: é a única com criação/delegação |
| **Vendas** (setor interno, reporta à Ana) | `permissions={canCreateAgents:true, canCreateSkills:true}`, `access={canAssignTasks:true, taskAssignSource:agent_creator}`, 15 grants (inclui `tasks:assign`, `tasks:assign_scope`, `tasks:manage_active_checkouts`) | Podia criar agentes e tinha permissão explícita de atribuir tarefas |
| **General** (setor interno, reporta à Ana) | `permissions={canCreateAgents:true, canCreateSkills:true}`, `access={canAssignTasks:true, taskAssignSource:agent_creator}`, 0 grants | Podia criar agentes; atribuição vinha do criador |

Regra de governança: setor interno supervisionado não cria agentes nem delega tarefas; isso passa pela Ana (CEO) e respeita o teto de 2 auxiliares por funcionária (ADR 0433).

## 2. Via oficial usada (sem clique solto)

- Configuração versionada no repositório: `integrations/paperclip/agent-permissions/wandora-internal-sectors-v1.json` (empresa, agentes-alvo, desejado, agentes protegidos).
- Módulo: `apps/platform-admin/src/paperclip-agent-permissions.mjs` — valida a config, lê os detalhes (`GET /api/agents/:id`), falha fechado se permissão não for legível, verifica isolamento de empresa e deriva de Ana antes de qualquer escrita, e só então aplica o **endpoint oficial**:
  - `PATCH /api/agents/:id/permissions` com `{canCreateAgents:false, canAssignTasks:false}` (o schema oficial exige os dois booleanos; `canCreateSkills` é preservado pelo merge do serviço).
- CLI: `apps/platform-admin/scripts/remediate-paperclip-agent-permissions.mjs` — dry-run por padrão, `--apply` explícito, evidência sanitizada opcional, nunca grava token; sai com código 2 quando há resíduo efetivo após aplicar.
- A escrita mínima em produção foi executada por essa via oficial em 2026-12-28T10:09:19Z–20Z, somente nos dois setores internos, com snapshot antes/depois.

## 3. O que foi escrito em produção (mínimo, reversível, auditado)

- `PATCH /api/agents/f3436782-2f14-4c7d-8c0b-08927c122c01/permissions` (Vendas) → HTTP 200.
- `PATCH /api/agents/55053206-823e-4dc2-be61-23e1722af630/permissions` (General) → HTTP 200.
- **Ana não recebeu escrita**; permaneceu `ceo`, `canCreateAgents=true`, `canCreateSkills=true`, `access={canAssignTasks:true, taskAssignSource:ceo_role}`, 15 grants.
- Nenhuma outra escrita: sem mudança de status, adapter, modelo, orçamento, membro, Stripe, caixa, DNS, banco/migração 021 ou policy ELUS360.

### Antes → depois (relido da API oficial)

| Campo | Vendas antes | Vendas depois | General antes | General depois |
|---|---|---|---|---|
| `permissions.canCreateAgents` | `true` | **`false`** | `true` | **`false`** |
| `permissions.canCreateSkills` | `true` | `true` | `true` | `true` |
| `permissions.canAssignTasks` (persistido) | ausente | **`false`** | ausente | **`false`** |
| grant `tasks:assign` | presente | **removido** | ausente | ausente |
| grant `agents:create` | ausente | ausente | ausente | ausente |
| `access.canAssignTasks` efetivo | `true` (`agent_creator`) | **`true` (`simple_default`)** | `true` (`agent_creator`) | **`true` (`simple_default`)** |
| `tasks:assign_scope` | presente | preservado (`subtreeRootAgentId=Vendas`) | ausente | ausente |

Auditoria nativa do Paperclip (`activity_log`): 2 linhas `action=agent.permissions_updated`, com `details={canCreateAgents:false, canAssignTasks:false, canCreateSkills:true, trustPreset:"standard"}` em `2026-12-28T10:09:19.976Z` (General) e `2026-12-28T10:09:20.418Z` (Vendas).

## 4. Bloqueio real remanescente (canAssignTasks efetivo)

O Paperclip `v2026.1221.0` mantém a atribuição de tarefas efetiva para qualquer agente da empresa com membership ativo, mesmo com `canAssignTasks=false` persistido e sem o grant `tasks:assign`:

- `server/src/routes/agents.ts` → `buildAgentAccessState`: sem `canAssignTasks`/grant explícito, membro `active` retorna `canAssignTasks=true, taskAssignSource="simple_default"`.
- `server/src/services/authorization.ts` → no modo simples, agente não `pending_approval`/`terminated` atribui tarefa visível sem exigir o grant `tasks:assign`; `paused` continua "simple assignable".
- Não há endpoint oficial de status de membro que desligue isso com honestidade: suspender o membership só muda o espelho (`access`), não a regra de enforcement; `low_trust_review` muda todo o regime de confiança e não é a semântica do setor; `terminated` destruiria o agente.
- Portanto **não existe via oficial/config em v2026.1221.0 para tornar `canAssignTasks` efetivamente falso** nesses dois agentes sem patch upstream de negação explícita (ou decisão de status de membro/agente fora desta fatia). Por instrução, a frente para aqui e o ponto exato fica documentado; não foi iniciado patch de imagem do Paperclip nem outra frente.

Consequência honesta: `canCreateAgents` está remediado nos dois setores; `canAssignTasks` **continua efetivo por regra padrão do Paperclip** (`simple_default`) e segue sinalizado na ficha do Escritório como pendência (`assign-simple-default-residual`). O bloqueio de criação foi provado pela regra oficial: sem `canCreateAgents`, sem grant `agents:create` e sem grant `tasks:assign`; já a delegação exige a próxima fatia (patch upstream mínimo ou decisão de vínculo).

## 5. Escritório / ficha

- A ficha já lê `permissions` e `access` do snapshot e agora:
  - mostra **"Criar outros agentes" em Não pode** para Vendas e General, e mantém Ana em Pode;
  - mostra `Atribuir tarefas (regra padrão do Paperclip para membro ativo)` quando a origem é `simple_default`, sem esconder o resíduo;
  - sinaliza `excess-permission-internal` + `assign-simple-default-residual` enquanto a atribuição efetiva existir;
  - **falha fechada** se `canCreateAgents` ou `canAssignTasks` não for legível: mostra "Permissões não legíveis no snapshot (tratadas como negadas até nova coleta)" e flag `permission-unreadable`, sem presumir permissão.
- Snapshot real pós-escrita coletado em produção (somente GET) e passado pelo loader real: Ana `can=[Criar outros agentes, Atribuir tarefas, Representar a empresa...]` sem alerta; Vendas/General `cannot=[Criar outros agentes, ...]` com os dois alertas.

## 6. Testes e garantias

`apps/platform-admin` (Node 22.23.2): **49/49 verdes** (`npm run verify`).

Novos testes cobrem:
- config versionada estrita (schema, duplicidade, booleanos);
- dry-run sem escrita, preservação da Ana, detecção de resíduo `simple_default`;
- `--apply` com mock: PATCH somente em Vendas/General, nunca em Ana; relê e detecta resíduo; sem token no resultado;
- idempotência: segunda execução não reescreve;
- isolamento entre empresas: detalhe de outra empresa falha fechado antes de PATCH;
- permissão não legível ou agente ausente falha fechado;
- deriva da Ana bloqueia qualquer escrita antes do PATCH;
- rollback restaura os booleanos originais e remove o grant `tasks:assign` recriado só quando ele não existia antes (General);
- ficha pós-remediação e ficha com permissão não legível (fail-closed).

## 7. Rollback documentado

O resultado da ferramenta gera `rollback` no mesmo formato para os dois agentes:

- Vendas: `PATCH /api/agents/f3436782-2f14-4c7d-8c0b-08927c122c01/permissions` com `{canCreateAgents:true, canAssignTasks:true, canCreateSkills:true}` (o endpoint oficial recria o grant `tasks:assign`, que existia antes).
- General: o mesmo PATCH restaura `canCreateAgents:true`, mas recria `tasks:assign` que **não** existia antes; em seguida `PATCH /api/agents/55053206-823e-4dc2-be61-23e1722af630/permission-grants` com `{permissionKey:"tasks:assign", enabled:false}` para voltar ao estado exato anterior.
- Nenhum rollback foi executado; o estado atual é o remediado (parcial).

## 8. Fora de escopo / não feito

- Sem patch/rebuild/deploy do Paperclip; sem deploy do Platform Admin; sem merge (revisão e merge ficam com o Atlas).
- Sem alteração de membership, status, adapter, modelo, orçamento, Stripe, caixa, domínio, DNS, migração 021 ou policy ELUS360.
- Sem início da frente de e-mail AgentMail nem da fatia do canal do dono (WhatsApp).
