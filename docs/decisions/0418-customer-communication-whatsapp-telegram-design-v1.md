# ADR 0418 — Comunicação do cliente: WhatsApp e Telegram na experiência do dono e dos clientes dele

- Status: **DESENHO + BASE EXISTENTE VERIFICADA / TELEGRAM E VOZ PENDENTES DE CREDENCIAL E MIGRAÇÃO**
- Data: 2026-12-27
- Fontes de mercado consultadas em 2026-12-27: `https://respond.io/` (HTTP 200; plataforma de conversas com IA, inbox de equipe e canais WhatsApp/Instagram/TikTok/Facebook), `https://www.kommo.com/` (HTTP 200; CRM com automação por mensageria), `https://business.whatsapp.com/products/business-platform` (HTTP 200; API oficial WhatsApp Business Platform). Manychat e Take Blip responderam 403 ao acesso automatizado direto e não foram usados como evidência.

## O que o mercado faz (e onde deixa o leigo na mão)

- Respond.io e Kommo vendem inbox omnichannel + IA + automação, mas exigem configurar fluxos, canais, equipe e CRM; o dono precisa operar um painel e entender funis.
- WhatsApp Business Platform oferece mensageria oficial e templates, porém a configuração técnica (número, templates, webhooks, janela de 24h) é hostil para o pequeno negócio.
- O que falta: uma funcionária digital que fale com o dono no canal que ele já usa, entenda texto ou áudio em linguagem natural, execute o que é seguro, peça aprovação quando necessário e mantenha o cliente dele atendido no WhatsApp/Telegram sem painéis complicados.

## Diferencial Wandora proposto

1. **Canal do dono (WhatsApp ou Telegram)**: o dono escreve ou manda áudio como falaria com uma funcionária. A Ana entende, responde em PT-BR simples, consulta fatos oficiais da empresa e propõe/executa trabalho interno. Nada de menu, palavra-chave ou fluxo BPMN.
2. **Canal dos clientes dele**: WhatsApp via Evolution API (já existe inbound/outbound de texto no `apps/messaging-gateway`, com JWT de webhook, HMAC Gates→Core, idempotência e entrega incerta sem reenvio cego) e Telegram Bot API (novo adaptador) sob o mesmo contrato normalizado.
3. **Aprovação explícita**: resposta a cliente, desconto, prazo, contrato ou qualquer efeito sensível fica em Ask first/`human-send-proposal`; o dono aprova no Paperclip/na conversa com a Ana antes de qualquer envio. Escrita financeira continua fora dos agentes e sempre com aprovação explícita do Aranha.
4. **Áudio**: mensagem de voz é baixada do provedor, transcrita por STT configurável (preferência local sem custo por uso; provedor pago só com chave e aprovação do Aranha) e entra no mesmo contrato de texto; se a transcrição falhar, a Ana pede para repetir ou digitar, sem inventar conteúdo.
5. **Identidade e isolamento**: cada conexão de mensageria pertence a uma empresa; Telegram usa `tg:<id>` como endereço canônico de canal, nunca finge ser telefone E.164. Dono e cliente são relações distintas: o dono só é reconhecido por vínculo explícito de identidade/membro da empresa; o cliente é atendido pelo bot da empresa.
6. **Baixo atrito**: uma tela só para conectar o canal (QR do WhatsApp ou bot do Telegram), testar "oi" e pronto; o resto acontece na conversa.

## Situação real do código (2026-12-27)

- **WhatsApp**: `apps/messaging-gateway` suporta Evolution API 2.3.7 inbound text + outbound text opt-in; rotas privadas, segredos em arquivo, single-instance binding por `organizationId`/`connectionId`. O Core ainda aceita somente sender telefone E.164 e o enum de canal do banco é `whatsapp`; áudio é ignorado hoje (`unsupported-non-text-message`).
- **Telegram**: ainda não existe adaptador nem rota; Bot API oficial exige webhook HTTPS com `X-Telegram-Bot-Api-Secret-Token` e token de bot do BotFather (credencial do Aranha). O desenho técnico exige: adaptador de webhook, `sendMessage` outbound idempotente, enum de canal `telegram` (migração própria), `customerAddress` `tg:<id>` no Core/ingress e teste com bot real. **PENDENTE**: token do bot, migração e deploy não foram executados neste turno; sem token não há como validar entrega real.
- **Áudio**: precisa de provedor de transcrição configurado e testado; **PENDENTE** de escolha/credencial do Aranha (local no host dele é a rota sem gasto; API paga exigiria aprovação de custo).
- **Aprovações**: já existe o contrato supervisionado no Core/Web (`/work` + `/proposals/:id/send` com versão de confirmação, idempotência e estado de entrega incerta) e o Ask first do Paperclip; a conversa no WhatsApp/Telegram do dono deve chamar esse mesmo contrato, não criar um segundo fluxo de aprovação.

## Próximo passo vendável

1. Conectar o Telegram Bot do Aranha com token em arquivo read-only, aplicar migração de canal e validar "dono manda texto → Ana responde → pedido a cliente aparece para aprovação → aprovação envia" em ambiente de teste.
2. Ligar transcrição de áudio (primeiro local no host do Aranha, sem gasto) e testar 3 áudios reais curtos.
3. Empacotar onboarding "conecte seu WhatsApp/Telegram em 2 minutos" e oferta beta com o Funcionário Digital; não prometer WhatsApp/Telegram como ativos antes do teste real acima.
