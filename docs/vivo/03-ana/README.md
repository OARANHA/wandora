# Camada 3 — Ana e a base de conhecimento viva

Para quem ensina a Ana e mantém o conteúdo que ela usa para atender, qualificar e apoiar vendas. Aqui só entra o que já está deployado.

## O que a Ana usa hoje em produção

- **Fatos e regras oficiais da empresa**: `Empresa > Regras da Casa` e `Informações da empresa`. O dono/admin cria, corrige com histórico preservado e retira; o member lê.
- **Fontes privadas anexadas** (PDF, DOCX, XLSX, CSV, TXT, PNG, JPG até 10 MB): ficam guardadas como evidência privada e associadas ao fato/regra. O histórico e a proveniência fazem parte da base.
- **Projeção para o trabalho da Ana**: o runtime recebe apenas os fatos/regras ativos daquela empresa. Fatos retirados ficam fora; a Ana não escreve na base oficial.
- **Desenvolvimento da Ana**: os 4 marcos (Papel, Comportamento, Prática, Experiência) e aprendizados aprovados pelo dono.
- **Leitura do CRM ELUS360** pelo plugin oficial (8 leituras), quando a empresa tem o plugin ativo. As 4 escritas estão em Ask first e dependem de aprovação humana.

## Limites que precisam estar claros

- A Ana não inventa fato que não está na base. Se faltar informação, ela deve dizer que não sabe e pedir o dado.
- Desconto, prazo, condição de pagamento ou qualquer compromisso exigem aprovação humana; a Ana não fecha isso sozinha.
- A Ana não envia mensagem externa pelo app enquanto o envio supervisionado estiver desligado em produção.
- Dados clínicos e prontuários não entram na camada comercial nem na base de vendas.

## Estado após #455–#468 (29/12)

- Os PRs #455–#462 não mudaram o runtime, o grounding nem as permissões da Ana: base oficial de fatos/regras, arquivos como evidência privada, 8 leituras do CRM pelo plugin e 4 escritas em Ask first continuam como acima.
- O que mudou foi a leitura no **Escritório do administrador**: ficha própria da funcionária e dos auxiliares internos, abas da empresa, canais uma vez por empresa e linguagem leiga. O e-mail da funcionária e o canal do dono no WhatsApp seguem **Não configurado**, sem caixa, número, vínculo ou envio real.
- Auxiliares internos existem apenas como **leitura** no Escritório (contador `x/2`); criação, invisibilidade no app do cliente, bloqueio de mensageria e teto de uso seguem em desenho.
- Os PRs #464–#468 (Escritório `office-v11-4a5e6fd7cd8b`, 29/12 04:06 UTC) também mexeram apenas no **Escritório do administrador** em modo somente leitura: Console da empresa, checklist, histórico, uso e limites e resumo com próximas ações. O runtime, o grounding e as permissões da Ana não mudaram; a [reavaliação das três áreas pós-#464–#468](../reavaliacao-tres-areas-pos-464-468-2026-12-29.md) registra o que está provado e o que segue pendente.
- O **clique autenticado** do Aranha no Escritório e no app segue **PENDENTE** ([checklist](../checklist-clique-autenticado-2026-12-29.md)).
- Nada de preço, cobrança, governança de IA ou gasto foi alterado nesta sequência.

## O que NÃO existe (não anunciar)

- Pipeline RAG vetorial, embeddings, chunking ou retrieval automático.
- Leitura automática do conteúdo dos arquivos anexados pelo runtime. Hoje o arquivo é evidência; o fato/regra associado é o que entra no grounding.
- Memória Mastra canônica como fonte de verdade.
- Caixa de e-mail própria da Ana: existe o desenho e o esqueleto simulado do adapter no Core (ADR 0437), sem provedor real ativo, sem caixa e sem envio. A primeira fatia do provedor AgentMail atrás do adapter está **em revisão** em PR (ADR 0468), atrás de configuração desligada por padrão, sem chave, sem chamada real e sem envio. A ligação de custódia por nome, o vínculo da inbox existente da Ana (`ana-wandora@agentmail.to`) e o destinatário de teste do onboarding (`teste-onboarding@agentmail.to`) também estão **em revisão** em PR próprio (ADR 0469), ainda sem chave no servidor, sem chamada real, sem envio e sem anunciar caixa disponível. A ficha do Escritório mostra esse estado como **não configurado** (ADR 0440, em revisão). Áudio/STT e Telegram seguem fora.
- Catálogo de vendas separado da base oficial da empresa.

## Como manter a base de vendas

1. O dono aprova o fato ou a regra oficial (preço, oferta, horário, política, o que não prometer).
2. O texto entra em linguagem simples, com uma fonte/proveniência.
3. Se a informação mudar, corrija preservando o histórico; não apague o passado.
4. Se a informação deixar de valer, retire-a da base ativa.
5. Nunca copie dado de cliente real, e-mail, telefone ou conversa para este guia ou para exemplos.

## Páginas desta camada (a produzir)

- `base-oficial.md` — fatos, regras, arquivos, histórico e proveniência.
- `vendas-e-qualificacao.md` — o que a Ana pode dizer, o que precisa de aprovação e o que não pode prometer.
- `desenvolvimento.md` — os 4 marcos e o que vira aprendizado aprovado.
- `limites-e-termos.md` — grounding, RAG, memória e por que a diferença importa.

## Fontes para conferir

ADRs 0169–0197 (grounding e arquivos), 0264–0274 (desenvolvimento), 0408/0413 (modelo e custódia), 0412 (plugin ELUS360), 0430–0433 (aprovações e auxiliares), 0437 (e-mail da funcionária, fase 1).
