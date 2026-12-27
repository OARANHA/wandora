import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TelegramEventError,
  normalizeTelegramUpdate,
  verifyTelegramSecret,
  parseTelegramRecipient,
  signCoreRequest,
  verifyCoreRequest,
  createTelegramOutboundSender,
} from '../src/telegram.mjs';

const CONNECTION = '22222222-2222-2222-2222-222222222222';
const SECRET = 'telegram-webhook-secret-1234567890';

function update(overrides = {}) {
  return {
    update_id: 1001,
    message: {
      message_id: 42,
      date: 1_790_000_000,
      chat: { id: 123456789, type: 'private' },
      from: { id: 123456789, is_bot: false, first_name: 'Cliente' },
      text: '  Oi, quero um orçamento  ',
      ...overrides,
    },
  };
}

test('webhook secret timing-safe e normalizacao de texto privado', async () => {
  assert.equal(verifyTelegramSecret(SECRET, SECRET), true);
  assert.equal(verifyTelegramSecret('wrong', SECRET), false);
  assert.equal(verifyTelegramSecret('', SECRET), false);

  const event = await normalizeTelegramUpdate({ connectionId: CONNECTION, update: update() });
  assert.equal(event.connectionId, CONNECTION);
  assert.equal(event.sender, 'tg:123456789');
  assert.equal(event.text, 'Oi, quero um orçamento');
  assert.equal(event.occurredAt, new Date(1_790_000_000 * 1000).toISOString());
  assert.match(event.eventId, /^evt_[a-f0-9]{32}$/);
  const replay = await normalizeTelegramUpdate({ connectionId: CONNECTION, update: update() });
  assert.equal(replay.eventId, event.eventId);
  assert.equal(JSON.stringify(event).includes('Cliente'), false);
});

test('voz exige transcritor e usa o mesmo contrato', async () => {
  const voiceUpdate = update({ text: undefined, voice: { file_id: 'file_voice_1', duration: 4 } });
  await assert.rejects(
    () => normalizeTelegramUpdate({ connectionId: CONNECTION, update: voiceUpdate }),
    (error) => error instanceof TelegramEventError && error.code === 'voice-transcription-unavailable',
  );
  const transcribed = [];
  const event = await normalizeTelegramUpdate({
    connectionId: CONNECTION,
    update: voiceUpdate,
    transcribe: async ({ fileId }) => { transcribed.push(fileId); return 'Quero agendar uma visita'; },
  });
  assert.equal(event.text, 'Quero agendar uma visita');
  assert.deepEqual(transcribed, ['file_voice_1']);
});

test('rejeita grupo, bot, update sem mensagem e sender invalido', async () => {
  for (const [mutate, ignored] of [
    [(u) => { u.message.chat.type = 'group'; }, true],
    [(u) => { u.message.from.is_bot = true; }, false],
    [(u) => { u.message.chat.id = 999; }, false],
    [(u) => { u.message = undefined; }, true],
    [(u) => { u.message.photo = [{}]; u.message.text = undefined; }, true],
  ]) {
    const u = update();
    mutate(u);
    await assert.rejects(
      () => normalizeTelegramUpdate({ connectionId: CONNECTION, update: u }),
      (error) => error instanceof TelegramEventError && error.ignored === ignored,
    );
  }
});

test('HMAC Core e envio Telegram idempotente sem reenvio incerto', async () => {
  assert.equal(parseTelegramRecipient('tg:123456789'), '123456789');
  assert.throws(() => parseTelegramRecipient('+5551999999999'));
  const ts = '1790000000';
  const body = '{"x":1}';
  const sig = signCoreRequest('secret-core', ts, body);
  assert.equal(verifyCoreRequest({ secret: 'secret-core', timestamp: ts, signature: sig, rawBody: body, nowMs: 1790000000_000 }), true);
  assert.equal(verifyCoreRequest({ secret: 'secret-core', timestamp: ts, signature: sig, rawBody: '{}', nowMs: 1790000000_000 }), false);

  let calls = 0;
  const sender = createTelegramOutboundSender({
    connectionId: CONNECTION,
    botToken: 'bot-token-placeholder-1234567890',
    baseUrl: 'https://telegram.test',
    fetchImpl: async (url, init) => {
      calls += 1;
      assert.equal(url, 'https://telegram.test/botbot-token-placeholder-1234567890/sendMessage');
      const sent = JSON.parse(init.body);
      assert.equal(sent.chat_id, '123456789');
      if (calls === 1) return new Response(JSON.stringify({ ok: true }), { status: 200 });
      return new Response('{}', { status: 500 });
    },
  });
  const command = { connectionId: CONNECTION, recipient: 'tg:123456789', text: 'Olá', idempotencyKey: 'idem-1' };
  const first = await sender(command);
  assert.equal(first.kind, 'accepted');
  const replay = await sender(command);
  assert.equal(replay.kind, 'accepted');
  assert.equal(calls, 1);
  const conflict = await sender({ ...command, text: 'Outro' });
  assert.equal(conflict.kind, 'idempotency-conflict');
  const mismatch = await sender({ ...command, recipient: '+5551999999999' });
  assert.equal(mismatch.kind, 'connection-mismatch');
});
