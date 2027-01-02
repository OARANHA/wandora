# ADR 0479 — Skill sync no runtime da Ana pelo bridge Paperclip→Core V1

- Status: **Em revisão — código e testes locais; sem merge e sem deploy**
- Data: 2027-01-02
- Escopo: fechar o limite honesto do ADR 0478/PR #489 (skills de bastidor registradas/linkadas no Paperclip, mas não materializadas no runtime da Ana). Sem merge, sem deploy, sem gasto, sem envio, sem alteração de preço/governança de IA.
- Dependência: o PR #489 (ADR 0478, ainda aberto) registra as três skills de bastidor por segmento e persiste `desiredSkills` na Ana. Esta fatia é independente no código e usa o mesmo contrato oficial do Paperclip.

## 1. REAL NOW verificado ao vivo (2027-01-02)

Leitura somente leitura pela credencial de operador já em custódia do Platform Admin (token nunca lido, impresso ou copiado):

```text
Paperclip          = v2026.1221.0 / commit f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7
GET /api/health    = 200
GET /api/skills/catalog = 17 entradas embutidas
Ana (96aa56f8-2b85-4585-92ce-540d5e890daf, adapterType=wandora_mastra, status=idle)
  desiredSkills = company/b98e1128-54df-42ce-ac38-823162af3741/conversa-whatsapp,
                  company/b98e1128-54df-42ce-ac38-823162af3741/calculadora-falta-clinica,
                  company/b98e1128-54df-42ce-ac38-823162af3741/rascunho-abordagem-venda
GET /api/agents/:id/skills = supported:false, mode:"unsupported", entries:0,
  warning:"This adapter does not implement skill sync yet."
```

O código-fonte do Paperclip no commit exato `f5ed6c43` foi conferido (somente leitura):

- o Paperclip já é dono do catálogo da empresa, versões, política, atribuição `desiredSkills`, log de atividade (`agent.skills_synced` com ator) e revogação (remover atribuição ou apagar a company skill);
- um adapter externo participa do skill sync implementando `listSkills`/`syncSkills` (`ServerAdapterModule` em `packages/adapter-utils/src/types.ts`);
- na execução, o Paperclip resolve as skills desejadas da empresa e entrega `config.paperclipRuntimeSkills` (com `key`, `runtimeName`, `source`, `sourceStatus`, `versionId`) e a preferência explícita `config.paperclipSkillSync.desiredSkills` ao adapter;
- o adapter `wandora_mastra` v0.8.0 não declarava `listSkills`/`syncSkills`, não lia `ctx.config.paperclipRuntimeSkills` e o corpo HMAC até o Core não tinha campo de skill; o parser do Core descartava o que não estava no allow-list e o runtime Mastra não recebia skills.

Conclusão de reuso: **não criar catálogo, atribuição, versão, auditoria de liberação ou revogação paralelos na Wandora.** O Paperclip continua autoridade de controle; a Wandora só transporta, valida e materializa a skill liberada na execução.

## 2. Contrato mínimo (V1)

### 2.1 Fonte e escopo (adapter → bridge)

- Fonte: somente `ctx.config.paperclipRuntimeSkills` resolvido pelo Paperclip para a execução e a preferência explícita `ctx.config.paperclipSkillSync.desiredSkills`.
- Chaves aceitas: apenas `company/<paperclipCompanyId>/<slug>` da mesma empresa do agente. Chaves `company/<outraEmpresa>/...` falham fechado (`wandora_skill_scope_invalid`).
- Skills embutidas/operacionais do Paperclip (`paperclipai/paperclip/...`) não são encaminhadas: este adapter remoto não expõe as ferramentas locais do Paperclip à Ana.
- Sem preferência explícita e com entradas de runtime presentes: falha fechado (`wandora_skill_assignment_required`), nunca herda entrada antiga silenciosamente.
- Revogação: entrada de `paperclipRuntimeSkills` que não está mais em `desiredSkills` é ignorada (não chega à execução). Se a skill desejada sumiu, está `sourceStatus: "missing"` ou o `SKILL.md` não é legível: falha fechado (`wandora_skill_unavailable`) antes do bridge; a execução não segue com instrução parcial ou ausente.

### 2.2 Transporte e integridade

Cada skill liberada é lida do snapshot do Paperclip (`<source>/SKILL.md`) e entra no corpo JSON já assinado por HMAC (mesmo `timestamp.body` e mesmo segredo de custódia em arquivo):

```json
{
  "skills": [
    {
      "key": "company/<companyId>/<slug>",
      "runtimeName": "<slug>",
      "versionId": "<uuid|null>",
      "sha256": "<sha256 hex do conteúdo utf8>",
      "content": "<texto exato do SKILL.md>"
    }
  ]
}
```

Limites: até 12 skills, 24.000 caracteres por skill e 64.000 no total. O token de execução do Paperclip continua só no header `x-wandora-paperclip-run-token`; a chave de modelo continua só no corpo assinado; conteúdo de skill nunca entra em header, URL, log ou mensagem de erro.

No Core (`POST /internal/v1/paperclip/execution`), a ordem continua fail-closed:

1. HMAC + janela de relógio sobre o corpo exato (corpo adulterado → `401 unauthorized`, antes de identidade/runtime);
2. token de execução opaco e identidade Paperclip (`/api/agents/me`);
3. parser valida forma, escopo da mesma empresa, duplicidade, limites e `sha256(content)` (hash divergente → `400 invalid-skill-integrity`; forma/escopo inválidos → `400 invalid-execution-request`);
4. `PaperclipExecutionService` entrega as skills validadas ao `AgentTaskRuntime`;
5. o payload do modelo Mastra recebe `skills: [{ name, content }]` ao lado de `officialFacts`, `houseRules`, `employeeGuidance` e `workContext`, com instrução explícita de que skill é orientação operacional aprovada, subordinada às Regras da Casa e à política interna, nunca fato oficial nem autorização de efeito externo.

### 2.3 Skill sync declarado e estado honesto

- `wandora_mastra` v0.9.0 passa a declarar `listSkills`/`syncSkills` com `supported: true`, `mode: "ephemeral"`.
- Estado exibido: `configured` para skill de empresa desejada com conteúdo disponível ("será materializada na próxima execução; não há instalação local persistente"), `missing` para desejada ausente/sem conteúdo e `available` para não desejada. Nenhuma instalação persistente é fingida.
- `syncSkills` continua sendo, no Paperclip, persistência de `desiredSkills`; o adapter apenas reflete o snapshot resolvido.

### 2.4 Auditoria

- **Quem liberou o quê por empresa**: permanece no Paperclip (`company.skill_created` + `agent.skills_synced`, com ator e empresa), sem cópia/duplicação na Wandora.
- **O que chegou à execução**: o Core registra um evento estruturado `wandora.paperclip.skills-applied` com `executionId`, `organizationId`, `employeeId` e, por skill, `key`, `versionId` e `sha256` — sem conteúdo, sem token, sem credencial. A execução também não recebe o `key` no prompt (só `name` e `content`), evitando vazar identificadores do provedor para o modelo.

## 3. Casos cobertos por teste automatizado

1. **Liberada chega**: skill em `desiredSkills` + `paperclipRuntimeSkills` → adapter assina e envia `skills[]` → parser do Core valida hash/escopo → serviço entrega ao runtime → payload Mastra contém nome e conteúdo.
2. **Revogada não chega**: skill removida de `desiredSkills` (mesmo com entrada obsoleta remanescente em `paperclipRuntimeSkills`) não é encaminhada; skill desejada ausente falha fechado antes do bridge.
3. **Adulterada é recusada**: corpo alterado depois da assinatura → `401` sem chamar identidade/runtime; hash divergente com assinatura válida → `400 invalid-skill-integrity` sem chamar identidade/runtime; escopo de outra empresa → `400`.

## 4. Limites e rollback

- Sem merge e sem deploy; nenhum run, envio, Pix, cobrança, gasto ou alteração de preço/governança foi executado. A Ana em produção continua com o adapter v0.8.0 até deploy autorizado pelo Aranha.
- A materialização vale para execuções seguintes ao deploy do adapter v0.9.0 e do Core com o parser. A remoção do bloco `skills` no Core invalida o contrato de execução; o rollback é reverter o PR (adapter/Core) sem tocar no catálogo do Paperclip.
- `listSkills`/`syncSkills` foram exercitados contra o contrato oficial do Paperclip no código-fonte `f5ed6c43` (e no pin de CI `dffc2b3`), não contra a imagem de produção alterada; o adapter em produção permanece intocado.
