# Documentação viva da Wandora

Porta de entrada para entender e operar a Wandora em linguagem de negócio. A organização é por leitor, não por tecnologia.

Esta pasta é a camada de leitura humana. Ela não substitui as fontes de autoridade do repositório: `AGENTS.md`, ADRs em `docs/decisions/`, `docs/CAPABILITY_AUTHORITY.md`, `docs/architecture.md` e `docs/CANONICAL_STATE.md`. Em conflito, valem a fonte oficial e a evidência de runtime mais recente.

## As quatro camadas

| Camada | Para quem | Responde | O que não entra |
|---|---|---|---|
| [01-dono](01-dono/README.md) | Dono(a) da empresa | Como contratar, acompanhar a funcionária, aprovar e ensinar | Termos de infraestrutura, IDs internos, detalhes de código |
| [02-super-admin](02-super-admin/README.md) | Aranha / operador | Escritório, pacotes, plugins, modelo por agente, auxiliares | Dados de cliente, segredos, credenciais |
| [03-ana](03-ana/README.md) | Quem ensina a Ana / vendas | Base de conhecimento oficial, limites e o que a Ana pode usar | Promessas de features não deployadas; dados clínicos |
| [04-engenharia](04-engenharia/README.md) | Engenharia / agentes | Índice para ADRs, estado canônico, inventário e pendências | Cópia de ADR, estado canônico ou código |

O [CHANGELOG.md](CHANGELOG.md) é vendável: diz o que pode ser anunciado, o que está pronto mas ainda não deployado e o que não pode ser prometido.

## Auditoria e matriz de produto (transversal)

- [Auditoria de produto tela por tela — Wandora × ELUS360 (2026-12-28)](auditoria-matriz-produto-2026-12-28/README.md): matriz das telas do cliente e do Escritório, funcionalidades candidatas a toggle, o que o ELUS360 já entrega sem duplicar e proposta de pacotes/limites para revisão do Aranha.
- [Checklist de clique autenticado do Aranha — pós-#468 (2026-12-29)](checklist-clique-autenticado-2026-12-29.md): roteiro curto e **pendente** de verificação humana no app (Meu Escritório, Minha funcionária, Aprovações, Trabalho) e no Escritório (teste x real, ficha Ana + auxiliares, Pacotes e plugins, Console da empresa com resumo/uso/checklist/histórico).
- [Reavaliação das três áreas após #464–#468 (2026-12-29)](reavaliacao-tres-areas-pos-464-468-2026-12-29.md): inspeção somente leitura do Console da empresa, do admin da empresa e da área do dono; o que está provado, o que segue RED/PENDENTE e o que depende do Aranha.
- [Reavaliação da tela do cliente leigo (2026-12-29)](reavaliacao-tela-cliente-2026-12-29.md): auditoria tela a tela de Meu Escritório, Conexões, Minha funcionária, Aprovações e Trabalho contra o critério do Aranha; defeito de copy em Aprovações corrigido no ADR 0456, termos restantes corrigidos no ADR 0457, `provedor` no convite/recuperação corrigido no ADR 0458 a mensagem de sessão inválida de `auth.ts` corrigida no ADR 0459 e a varredura final de jargão (`neste build` e `contas provisionadas`) corrigida no ADR 0460 o cartão de primeiros passos do dono no painel inicial no ADR 0461 as leituras honestas de Empresa e Equipe no ADR 0462 o resumo honesto do dia no painel inicial no ADR 0463 e os contadores honestos com a fila real de aprovações no ADR 0464 (agora **em produção**, deploy web de 29/12 12:34 UTC) o aviso de corte de 50 itens na lista de Trabalho no ADR 0465 e o onboarding guiado do dono — passo 1 somente leitura — no ADR 0466 (ambos **em produção** desde o deploy web de 29/12 19:30 UTC, `candidate-3077b69d7e1e`; passos 2 a 5 do onboarding ainda não prontos); clique autenticado do Aranha ainda **PENDENTE**.

## Regra de vida (obrigatória)

1. Toda feature mergeada atualiza o [CHANGELOG.md](CHANGELOG.md) e a camada afetada no mesmo PR ou no PR imediatamente seguinte.
2. Nada entra como **Disponível** antes do deploy confirmado em produção. Merge + CI verde, sem deploy, é **Pronto, aguardando deploy**.
3. Cada item tem um estado explícito:
   - **Disponível**: confirmado em produção, com evidência de runtime/deploy.
   - **Pronto, aguardando deploy**: mergeado em `main`, CI verde, ainda não em produção.
   - **Em revisão**: PR aberto, ainda sem merge.
   - **Em desenho**: ADR/plano, sem implementação.
   - **Não anunciar**: existe em código ou teste, mas não pode ser prometido ao cliente.
4. A evidência de "Disponível" é runtime/deploy (data e imagem/SHA quando houver), nunca apenas CI verde ou merge.
5. Prints só com dados sintéticos ou mascarados. Nunca colocar token, senha, segredo, e-mail, telefone ou dado de cliente real. O repositório é público.
6. A camada de engenharia não duplica ADRs nem `docs/CANONICAL_STATE.md`; ela aponta para a fonte.
7. Em conflito entre esta pasta e as fontes oficiais, vale a fonte oficial e a evidência de runtime mais recente.

## Checklist de PR de feature

- [ ] O comportamento mudou? Atualizei o `CHANGELOG.md`.
- [ ] A camada afetada (dono, super-admin, Ana ou engenharia) foi atualizada?
- [ ] O estado é honesto: Disponível / Pronto, aguardando deploy / Em revisão / Em desenho / Não anunciar?
- [ ] "Disponível" tem evidência de deploy/runtime?
- [ ] Nenhum segredo, dado pessoal ou dado de cliente real entrou em texto ou print?
- [ ] ADR e `CANONICAL_STATE.md` foram apontados, não copiados?
- [ ] A pendência de documentação, se não couber neste PR, virou o próximo PR pequeno?

## O que já existe no acervo (reconciliação 2026-12-28)

O acervo encontrado na reconciliação (antes deste PR) tem 364 arquivos em `docs/`: 305 ADRs em `docs/decisions/` (0001–0433, com lacunas; o ADR 0434 é criado neste PR), 21 em `docs/infra/`, 14 em `docs/operations/`, 6 em `docs/research/`, 5 em `docs/product/`, 6 em um relatório E2E e 7 documentos de topo (`CANONICAL_STATE.md`, `architecture.md`, `CAPABILITY_AUTHORITY.md`, `CAPABILITY_COLLISION_MATRIX.md`, `MASTRA_CAPABILITY_MAP.md`, `PAPERCLIP_CAPABILITY_MAP.md` e `WANDORA_PROJECT_SOURCE.md`).

O inventário detalhado, as lacunas e as pendências de reconciliação estão em [04-engenharia/README.md](04-engenharia/README.md).

## Relação com as fontes oficiais

Ordem de autoridade para agentes e contribuidores (não muda):

1. `AGENTS.md`
2. ADRs aceitos em `docs/decisions/`
3. `docs/CAPABILITY_AUTHORITY.md`
4. `docs/architecture.md`
5. `docs/CANONICAL_STATE.md`
6. README/runbook do componente
