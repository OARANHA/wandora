# 0434 — Documentação viva da Wandora em camadas por leitor

- Status: **PROPOSTA NESTE PR / SOMENTE DOCUMENTAÇÃO / SEM EFEITO DE RUNTIME**
- Data: 2026-12-28
- Escopo: criar a porta de entrada por leitor (`docs/vivo/`) e a regra de vida do changelog vendável, sem alterar código, runtime, produção ou deploy.

## Contexto

O repositório já tem 364 arquivos em `docs/`, incluindo 305 ADRs (0001–0433, com lacunas), `docs/CANONICAL_STATE.md`, `architecture.md`, `CAPABILITY_AUTHORITY.md`, documentos de produto e um relatório E2E. É acervo suficiente para engenharia, mas não existe uma porta de entrada por leitor nem um changelog vendável que separe o que está em produção do que está apenas mergeado ou em revisão.

O risco concreto é anunciar como disponível algo que fechou GREEN em CI ou em janela E2E, mas ainda não foi deployado. Os relatórios de 27–28/12/2026 mostram essa diferença em várias frentes: aprovações nativas, provisionamento pós-checkout, curadoria de plugins e auxiliares ocultos.

## Decisão

1. **Quatro camadas por leitor em `docs/vivo/`**:
   - `01-dono/` — dono(a) da empresa: contratar, acompanhar, aprovar e ensinar, em linguagem de negócio e com prints;
   - `02-super-admin/` — Aranha/operador: Escritório, pacotes, plugins, modelo por agente e auxiliares;
   - `03-ana/` — base de conhecimento viva que a Ana usa, só com o que está deployado;
   - `04-engenharia/` — índice para ADRs e estado canônico, inventário e pendências, sem duplicar.
2. **Changelog vendável em `docs/vivo/CHANGELOG.md`**, com estados explícitos: Disponível, Pronto (aguardando deploy), Em revisão, Em desenho e Não anunciar.
3. **Regra de vida obrigatória**: toda feature mergeada atualiza o changelog e a camada afetada no mesmo PR ou no PR imediatamente seguinte. Nada entra como Disponível antes do deploy confirmado em produção. "Disponível" exige evidência de runtime/deploy, não apenas merge e CI verde.
4. **Fronteira de autoridade preservada**: `docs/vivo/` é derivada e nunca substitui `AGENTS.md`, ADRs, `CAPABILITY_AUTHORITY.md`, `architecture.md` ou `CANONICAL_STATE.md`. Em conflito, valem a fonte oficial e a evidência de runtime mais recente.
5. **Prints e dados**: prints só com dados sintéticos ou mascarados; sem token, senha, segredo, e-mail, telefone ou dado de cliente real. O repositório é público.
6. **Reconciliação explícita**: o changelog registra a data da última reconciliação e aponta para a base de produção na camada de engenharia. Divergências entre ADR e runtime viram pendência registrada, não promessa de venda.

## Escopo do primeiro PR

- esqueleto das quatro camadas com o que já está disponível, o que está aguardando deploy e o que não pode ser anunciado;
- changelog inicial a partir do que fechou GREEN com CI verde, separando produção de merge/pré-deploy;
- ponteiros mínimos em `README.md` e `AGENTS.md` para a regra de vida.

## Não-objetivos

- alterar código, configuração, runtime, produção ou deploy;
- reescrever ADRs, `CANONICAL_STATE.md` ou o histórico;
- criar feature, ativar cobrança, Telegram, áudio, envio de resposta ou auxiliares ocultos;
- transformar a documentação viva em nova fonte de autoridade.

## Consequências e pendências

- Os guias finais do dono (com prints sintéticos) e da Ana ficam para PRs pequenos seguintes.
- O `CANONICAL_STATE.md` precisa de reconciliação própria para 0406–0433.
- A divergência entre o ADR 0429 (default 1214 em produção) e o runtime de 28/12 (Core restaurado em 1017) deve ser confirmada antes de anunciar o padrão global.
- Relatórios E2E GREEN que hoje estão fora do repositório devem ser versionados ou referenciados sem dados sensíveis.
- Não há workflow de CI específico de documentação; o PR roda os checks existentes e uma verificação local de links, segredos e PII.
