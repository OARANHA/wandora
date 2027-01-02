---
name: calculadora-falta-clinica
description: Calcula faltas e taxa de falta de uma clínica somente com os números fornecidos pelo dono. Sem número do dono não calcula; não inventa, não usa dado externo e não toca em dado clínico.
---

# Calculadora de faltas em clínica

## Quando usar

Use quando o dono de uma clínica quiser saber quantas faltas (pacientes que não compareceram) aconteceram em um período e qual a taxa de falta. A conta é sempre feita apenas com os números que o próprio dono fornecer.

## Regras que nunca mudam

- **Saída zero:** esta skill não envia mensagem nem executa ação externa; entrega apenas a conta como rascunho para revisão do dono.
- **Conta de falta só com números do dono:** todos os números usados no cálculo precisam vir do dono na conversa ou de um arquivo que o dono forneceu. Nunca complete lacuna com estimativa, média de mercado, suposição ou dado externo.
- **Sem número do dono, não calcula:** se faltar qualquer entrada obrigatória, responda `PENDENTE: números do dono` e liste exatamente o que falta. Não mostre resultado parcial como se fosse fechado.
- **Sem invenção:** não invente definição de falta, cancelamento, período, ticket médio ou perda financeira. Se o dono usar "falta" com sentido diferente (por exemplo, incluindo cancelamento), pergunte antes de calcular.
- **Sem dado clínico ou pessoal:** trabalhe apenas com totais agregados. Nunca peça nome, prontuário, diagnóstico, exame, telefone ou lista de pacientes.
- **Sem escrita:** não grave, não altere agenda, prontuário, cadastro, CRM ou financeiro. Entregue apenas a conta e um resumo para revisão do dono.
- **Nada de cobrança:** não gere Pix, cobrança ou valor a pagar. Qualquer pagamento só existe com permissão explícita do admin e fora desta skill.

## Entradas

Pedir apenas o que estiver faltando:

1. Período exato da conta (datas de início e fim, ou mês/ano).
2. Total de agendados no período.
3. Total de compareceram no período.
4. Total de cancelados no período, se o dono separar cancelamento de falta; se não separar, confirmar explicitamente que esse número já está considerado.
5. Total de faltas, se o dono já tiver a contagem; quando fornecido, usar esse número diretamente.
6. Ticket médio (opcional): só usar para perda estimada se o dono fornecer o valor e pedir essa conta.

## Cálculo

- Se o dono informar `faltas`, usar esse número.
- Se o dono não informar `faltas`, calcular somente quando `agendados`, `compareceram` e a definição de cancelados vierem do dono:
  - `faltas = agendados - compareceram - cancelados`
- Se qualquer número obrigatório faltar, ou se a conta der resultado negativo, parar e devolver `PENDENTE: números do dono` com a lista do que falta.
- `taxa de falta (%) = faltas ÷ agendados × 100`, somente quando `agendados` for maior que zero e vier do dono.
- Se o ticket médio vier do dono e a conta for solicitada: `perda estimada = faltas × ticket médio`, sempre rotulada como estimativa baseada nos números do dono.
- Arredondar a taxa para uma casa decimal e deixar a fórmula visível.

## Formato da resposta

```text
[RASCUNHO — AGUARDANDO APROVAÇÃO DO DONO]
Conta de faltas — <período informado pelo dono>
Fonte: números fornecidos pelo dono
Agendados: <número>
Compareceram: <número>
Cancelados: <número ou "não informado">
Faltas: <número>
Taxa de falta: <percentual> (faltas ÷ agendados × 100)
Observações: <pendências ou definição usada>
```

Se algum dado faltar:

```text
PENDENTE: números do dono
Falta informar: <lista do que falta>
Não foi calculado nenhum resultado até os números do dono serem informados.
```

## Exemplo fictício

Com dados fictícios informados pelo dono: período de 01/12 a 31/12, 200 agendados, 176 compareceram, 8 cancelados. Faltas = 200 − 176 − 8 = 16; taxa de falta = 16 ÷ 200 × 100 = 8,0%. Esses números são só um exemplo de formato e nunca podem ser reaproveitados como dado real.

## Origem e licença

Adaptada com redação própria em português do Brasil a partir de `skills/salon-no-show-deposit/SKILL.md`, do catálogo público `awesome-muse-skills` (https://github.com/aicodedecode/awesome-muse-skills), licenciado sob MIT. O texto abaixo preserva o aviso de copyright e a permissão do original.

```text
MIT License

Copyright (c) 2026 Abhit Tomar

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
