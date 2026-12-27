# Wandora Telegram Channel V1 (base)

Adaptador de transporte Telegram Bot API para o contrato de canal da Wandora. Implementa verificação timing-safe do `X-Telegram-Bot-Api-Secret-Token`, normalização de mensagens privadas de texto e de voz (via transcritor injetado), endereço canônico `tg:<id>` (nunca telefone falso), HMAC Core→Gateway e envio `sendMessage` idempotente sem reenvio após incerteza.

Testes locais:

```bash
node --test integrations/telegram-channel-v1/test/*.test.mjs
```

## Pendências explícitas para ativar o canal

1. Token do bot do BotFather em arquivo read-only (não existe no repositório).
2. Migração do enum `wandora.messaging_channel` para incluir `telegram` e aceite de `tg:<id>` no ingress/Core (`PHONE_RE` atual só aceita E.164); o Core também precisa rotear outbound por conexão de canal, hoje fixo em um `outboundConnectionId` whatsapp.
3. Provedor de transcrição de voz (preferência local sem custo por uso; API paga exige aprovação do Aranha).
4. Webhook público TLS dedicado do bot e teste real de entrega; até lá o canal não deve ser anunciado como ativo.
