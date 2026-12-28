# ADR 0441 — Pacotes de nicho v1 no Escritório (dado versionado e capacidade efetiva fail-closed)

- Status: **IMPLEMENTADO EM CÓDIGO / TESTES LOCAIS VERDES / PR ABERTO SEM MERGE**
- Data: 2026-12-28
- Base: `main` `e32d5afd44b9e809d00342aa68d5f8e3d78698fc` (merge do #445)
- Estende: ADR 0432 (curadoria de plugins e cards no Escritório), ADR 0433 (auxiliares ocultos), ADR 0435 (ficha de identidade única)
- Desenho de origem: três camadas, pacotes de nicho e plugins no Escritório (documento de 2026-12-28; nada implantado por ele)

## Contexto

O desenho de três camadas separa a funcionária visível (camada 1), a equipe interna oculta sob a Ana (camada 2) e o especialista visível (camada 3). O pacote de nicho da camada 2 é uma receita curada e versionada: define o que a equipe interna pode fazer, quais ferramentas do pacote de ferramentas do segmento usa, quais regras do dono são obrigatórias, o que escala para humano e qual é o gatilho de upsell.

O #434 já entregou a curadoria de plugins/conectores por segmento (allow-list default-deny, leitura x escrita Ask first, justificativa em pt-BR, exclusões por risco e ELUS360 como plugin nos três pacotes). Esta fatia adiciona a camada do pacote de nicho sobre essa curadoria, sem duplicar o catálogo de apps nem inventar runtime.

## 1. Catálogo Paperclip

- Esta fatia não adiciona nem reclassifica app, método ou risco no catálogo.
- Referência reutilizada da verificação viva de 2026-12-28 registrada no #434 e em `packages.mjs` (`CATALOG_REFERENCE`): `v2026.1221.0`, commit `f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7`, 101 conectores embutidos + 1 plugin ELUS360 = 102 entradas.
- Não houve nova consulta ao Paperclip nesta rodada (o ambiente desta tarefa não tem rota direta ao container e o Portainer permanece preservado conforme decisão do Aranha). Nenhuma afirmação nova sobre o catálogo foi feita.

## 2. Dado versionado (`apps/platform-admin/src/niche-packages.mjs`)

`NICHE_CATALOG_REFERENCE` registra `schemaVersion: 1`, revisão e a referência do catálogo de ferramentas. `NICHE_PACKAGES` define, por segmento:

- `eletrica-servicos` → `nicho-eletrica-servicos` (v1.0.0)
- `loja-comercio` → `nicho-loja-comercio` (v1.0.0)
- `clinica` → `nicho-clinica` (v1.0.0)

Cada pacote tem:

- `prompt`: objetivo, vocabulário, perguntas de qualificação e o que nunca faz (texto curto, em português simples);
- `ownerRules`: slots obrigatórios (`key`, rótulo, detalhe) **sem valor**. O valor aprovado é dado da empresa no Core, nunca do repositório;
- `limits`: tarefa única (`maxTaskDepth=1`), teto de 2 auxiliares, `usageCap` com `tokens=null` e `executionsPerDay=null` (pendente de definição comercial e medição no backend), gatilhos de escalonamento e upsell;
- `compatibility`: pacote de ferramentas do próprio segmento, plugins incluídos (ELUS360) e planos compatíveis vazios (fail-closed até existir plano aprovado);
- ferramentas e exclusões vêm do pacote curado do segmento (#434), sem cópia paralela.

A validação do catálogo roda na importação e falha fechado se: id/segmento duplicado ou desconhecido, versão inválida, pacote de ferramentas ausente, plugin declarado fora do pacote, slot de regra com `value`, ou teto de uso com número/enforcement inventado.

## 3. Capacidade efetiva = interseção, fail-closed

`evaluateNicheCapacity` calcula a capacidade por empresa como a interseção:

1. pacote de nicho (definição versionada);
2. pacote de ferramentas do segmento aplicado à empresa (`plugin-packages.json`, ação auditada `company.package`);
3. plugins/conectores realmente ligados e ativos na empresa (com método dentro da allow-list do app; plugin ELUS360 conectado);
4. plano compatível aprovado;
5. regras do dono aprovadas (todos os slots obrigatórios);
6. teto de uso por auxiliar configurado e aplicado.

O servidor (`GET /internal/v1/platform/office`) expõe `nichePackages`, `nicheCatalogReference` e `nicheCapacities[companyId]`, calculados com os dados daquela empresa (conectores da própria empresa e atribuição da própria empresa; nada vaza entre empresas).

Hoje o backend não fornece plano de nicho, regras aprovadas nem teto de uso por auxiliar; o coletor não expõe esses dados. Por isso o servidor passa `null` nesses campos e a capacidade efetiva é sempre `false`, com os motivos em linguagem simples e o detalhe por ferramenta (pronta no pacote de ferramentas x bloqueada na camada de nicho). Nenhum número é inventado.

## 4. Escritório (layout claro atual preservado)

- Página `Plugins & pacotes`: nova seção **Pacotes de nicho (equipe interna)** com cards reconhecíveis (`niche-card`), mantendo papel/branco/acento ácido atuais, sem copiar o layout preto do Paperclip.
- Cada card mostra: versão, segmento, resumo, o que a equipe pode fazer, perguntas de qualificação, o que nunca faz, ferramentas do pacote (ícones reais e riscos), slots de regra do dono todos como `pendente`, limites/escalonamento/upsell, compatibilidade, exclusões por risco e estado por empresa.
- Ficha da empresa: painel **Pacotes de nicho desta empresa** com a capacidade efetiva daquela empresa e, por ferramenta, o que está pronto e o que bloqueia.
- Um aviso vermelho explícito informa: **Ativar/desativar pacote de nicho: indisponível nesta versão (fail-closed)**. Não existe botão nem rota de toggle de pacote de nicho; um toggle aqui só mudaria a tela. O que já é real e auditado continua sendo o pacote de ferramentas do segmento e o controle de conectores/plugin na ficha da empresa.

## 5. Ativação/desativação: onde o backend sustenta e onde não sustenta

| Ação | Backend sustenta? | Evidência/tratamento |
|---|---|---|
| Aplicar pacote de ferramentas do segmento por empresa (`company.package`) | Sim | Ação auditada existente, exige superadmin, empresa existente e pacote curado; é consumida pelas guardas de conector/plugin. |
| Ligar/desligar conector curado (`connector.enabled`) | Sim | Exige pacote aplicado, conector da empresa, método curado, catálogo válido, Ask first e block; auditoria com ator/data/empresa/antes/depois. |
| Ativar/desativar plugin ELUS360 do pacote (`company.plugin`) | Sim | Exige pacote aplicado, conexão da empresa e as 4 escritas em Ask first; auditoria completa. |
| Ativar/desativar pacote de nicho por empresa | **Não** | Sem injeção na execução, sem plano, sem regras aprovadas e sem teto; UI fail-closed, sem rota/toggle, ADR registra o que falta. |

## 6. O que falta para ativar o pacote de nicho (não implementado)

1. Injeção do pacote na execução (adapter/Core recebendo alma base interna + pacote/versão/hash + regras aprovadas e compondo em memória, com limite de tamanho e falha fechada).
2. Marcador explícito de camada/tipo no Paperclip (`funcionária`, `especialista`, `auxiliar interno`) em vez de inferir pelo reporte.
3. Plano comercial do pacote de nicho (quais planos liberam cada pacote) e sua checagem no backend.
4. Coleta e aprovação das regras do dono no Core, com data e versão por empresa.
5. Medição e aplicação do teto de uso por auxiliar (tokens, custo, execuções; aviso em 80% e parada no teto).
6. Bloqueio no gateway de mensageria/envio/escrita externa para auxiliares (camada 2 sem canal).
7. Remediação completa de permissões dos agentes internos (resíduo `simple_default` de `tasks:assign` documentado na ADR 0436).
8. Ação auditada própria de ativar/desativar pacote de nicho, só depois de 1–5 existirem e serem consumidos pelo runtime (nunca declarativa sem efeito).

## 7. Testes e negativos

- `npm run verify` em `apps/platform-admin` (Node 22.23.2): **54/54 verdes** (53 anteriores + 1 novo de pacotes de nicho; testes de servidor estendidos).
- Cobertura nova: catálogo versionado dos três segmentos, ELUS360 presente nos três pacotes, nenhum valor de regra do dono no repositório, teto sem número inventado, pacote de nicho inexistente, isolamento entre empresas (atribuição e conectores da empresa A não valem para B), capacidade sempre `false` mesmo com camadas simuladas preenchidas (ativação na execução ausente), rota `actions/niche-package` inexistente (404), `company-package` sem token 401 e com token comum 403, página sem `data-niche-toggle`, cards e aviso fail-closed presentes.
- Testes existentes preservados: conector/plugin exigem pacote aplicado, isolamento, método curado, Ask first/bloqueio; `plugin-not-in-package` cobre plugin fora do pacote; pacote inexistente 400.

## 8. Não-objetivos

- Não mergear nem implantar nesta rodada; PR único com CI 100% para revisão/merge na rodada seguinte.
- Não alterar Paperclip, schema, migração 021 ou policy ELUS360.
- Não criar rota/toggle de pacote de nicho que só altere a tela.
- Não inventar plano, regra do dono, teto, preço, frete ou prazo.
- Não tocar Stripe produção, caixa, domínio/DNS, provedor novo, VPS ou Portainer.
