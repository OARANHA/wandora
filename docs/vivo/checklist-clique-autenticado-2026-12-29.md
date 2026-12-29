# Checklist de clique autenticado do Aranha — pós-#468 (2026-12-29)

Status: **PENDENTE**. Nenhum agente executou este clique: a sessão autenticada humana (Cloudflare Access + Supabase) no navegador não foi simulada. As provas de deploy são de runtime, HTML/módulos implantados e snapshot real, sem sessão humana.

Como usar: abra o app e o Escritório com a sua conta, percorra os itens, marque **OK** ou **RED** e guarde print com dados mascarados quando falhar. Nunca cole token, senha, segredo, e-mail ou dado de cliente real no print ou no relato.

## Área do dono (app)

- [ ] **Meu Escritório** (`/office`): os quatro cartões de conexão aparecem em estado honesto (WhatsApp só como **Simulado** quando configurado ou **Não configurado**; os demais **Não configurado**). Sem botão de conectar, sem OAuth e sem envio.
- [ ] **Minha funcionária** (painel inicial): nome, função e status; o que pode fazer e o que não faz sem aprovação; ELUS360 conforme o journal; e-mail da funcionária e canal do dono sempre como **Em preparação**; nenhum auxiliar interno aparece.
- [ ] **Aprovações**: a fila mostra propostas pendentes mesmo com o envio desligado; tentar aprovar deve falhar fechado (mensagem de envio indisponível, nada enviado); recusar não envia nada. Anotar a mensagem visível e o resultado.
- [ ] **Trabalho**: a lista carrega; funcionária sem vínculo não derruba a tela; contadores aparecem em `—` quando a leitura está incompleta ou em erro.

## Escritório do administrador

- [ ] **Teste x real**: a Visão geral separa **Empresas reais** (3) das **Empresas de teste** recolhidas (3) com selo **TESTE**; o Financeiro mostra **MODO TESTE** e não exibe `livemode=false`.
- [ ] **Ficha Ana + auxiliares**: em uma empresa real, abrir **Pessoas > Ana** e conferir a ficha própria (quem é, pode/não pode, modelo, custo), a seção **Auxiliares internos** com contador `x/2` e os botões **Abrir ficha** para General e Vendas; abrir um auxiliar e confirmar o rótulo **Agente interno**, sem seção de auxiliares; nenhum canal aparece na ficha de funcionário.
- [ ] **Pacotes e plugins**: o menu e a página usam o nome **Pacotes e plugins**; os cards mostram risco e estado por empresa; a capacidade de nicho segue **bloqueada (fail-closed)** e não existe botão de ativar/desativar pacote de nicho.
- [ ] **Leitura leiga e visual**: conteúdo em largura total, textos secundários legíveis, avatar de empresa com iniciais, códigos internos recolhidos em **Código interno**, jargão traduzido na tela (**última leitura**, **servidor**, **situação/status**, **administrador**) e sem quebra de layout em tela menor.
- [ ] **Console da empresa**: na aba inicial de uma empresa real, conferir o **Resumo da empresa e próximas ações** (5 linhas fixas: Implantação, Última ação registrada, Custo registrado, Limite de gasto mensal e Teto de uso; até 6 ações somente leitura derivadas do checklist), o **Checklist de implantação** (9 itens), o **Histórico de auditoria** (últimas 10 ações, atores mascarados) e **Uso e limites** por empresa e por funcionária; onde falta registro deve aparecer `não registrado` ou `não configurado`, sem botão de ação, sem e-mail/chave/token e sem valor inventado.

## Critério de saída

Todos os itens **OK** = clique autenticado GREEN. Qualquer **RED**: registrar tela, texto esperado x visto, horário e imagem mascarada; não corrigir direto em produção.
