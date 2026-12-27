import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TG_SENDER_RE = /^tg:[0-9]{5,20}$/;
const TG_CHAT_RE = /^tg:[0-9]{5,20}$/;

export class TelegramEventError extends Error {
  constructor(code, message, { ignored = false } = {}) {
    super(message);
    this.name = 'TelegramEventError';
    this.code = code;
    this.ignored = ignored;
  }
}

export function verifyTelegramSecret(headerSecret, configuredSecret) {
  if (typeof headerSecret !== 'string' || typeof configuredSecret !== 'string') return false;
  if (headerSecret.length === 0 || configuredSecret.length === 0) return false;
  const actual = Buffer.from(headerSecret, 'utf8');
  const expected = Buffer.from(configuredSecret, 'utf8');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function normalizeTelegramUpdate({ connectionId, update, transcribe = null }) {
  if (!UUID_RE.test(connectionId ?? '')) throw new TelegramEventError('invalid-connection', 'connectionId must be a UUID.');
  if (!update || typeof update !== 'object' || Array.isArray(update)) {
    throw new TelegramEventError('invalid-update', 'Telegram update is invalid.');
  }
  if (!Number.isSafeInteger(update.update_id) || update.update_id < 0) {
    throw new TelegramEventError('invalid-update', 'Telegram update_id is missing.');
  }
  const message = update.message;
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    throw new TelegramEventError('ignored-update-type', 'Only new messages are accepted.', { ignored: true });
  }
  const chat = message.chat;
  const from = message.from;
  if (!chat || !from || !Number.isSafeInteger(chat.id) || !Number.isSafeInteger(from.id) || from.is_bot === true) {
    throw new TelegramEventError('invalid-sender', 'Telegram sender is invalid.');
  }
  if (chat.type !== 'private') {
    throw new TelegramEventError('ignored-non-private-chat', 'Only private chats are accepted.', { ignored: true });
  }
  if (String(chat.id) !== String(from.id)) {
    throw new TelegramEventError('sender-chat-mismatch', 'Private chat must match sender.');
  }
  const occurredMs = Number.isInteger(message.date) && message.date > 0 ? message.date * 1000 : Date.now();
  const occurredAt = new Date(occurredMs).toISOString();
  const messageId = Number.isSafeInteger(message.message_id) ? message.message_id : 0;
  const eventId = `evt_${createHash('sha256').update(`${connectionId}:${update.update_id}:${chat.id}:${messageId}`).digest('hex').slice(0, 32)}`;

  let text = null;
  if (typeof message.text === 'string') {
    text = message.text.trim();
  } else if (message.voice && typeof message.voice === 'object' && typeof message.voice.file_id === 'string') {
    if (typeof transcribe !== 'function') {
      throw new TelegramEventError('voice-transcription-unavailable', 'Voice transcription is not configured.', { ignored: true });
    }
    let transcript;
    try {
      transcript = await transcribe({ fileId: message.voice.file_id, durationSeconds: Number.isInteger(message.voice.duration) ? message.voice.duration : null });
    } catch {
      throw new TelegramEventError('voice-transcription-failed', 'Voice transcription failed.', { ignored: true });
    }
    if (typeof transcript !== 'string' || transcript.trim().length === 0) {
      throw new TelegramEventError('voice-transcription-empty', 'Voice transcription returned no text.', { ignored: true });
    }
    text = transcript.trim();
  } else {
    throw new TelegramEventError('ignored-non-text-message', 'Unsupported Telegram message content.', { ignored: true });
  }
  if (text.length < 1 || text.length > 12_000) {
    throw new TelegramEventError('invalid-message-text', 'Message text length is invalid.');
  }
  return {
    eventId,
    connectionId,
    sender: `tg:${from.id}`,
    text,
    occurredAt,
  };
}

export function parseTelegramRecipient(value) {
  if (typeof value !== 'string' || !TG_CHAT_RE.test(value)) {
    throw new TelegramEventError('invalid-telegram-recipient', 'Recipient must be tg:<numeric id>.');
  }
  return value.slice(3);
}

export function signCoreRequest(secret, timestamp, rawBody) {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return `sha256=${digest}`;
}

export function verifyCoreRequest({ secret, timestamp, signature, rawBody, nowMs, maxSkewSeconds = 300 }) {
  if (!timestamp || !signature || !/^\d{10}$/.test(timestamp)) return false;
  const nowSeconds = Math.floor(nowMs / 1000);
  if (Math.abs(nowSeconds - Number(timestamp)) > maxSkewSeconds) return false;
  const expected = Buffer.from(signCoreRequest(secret, timestamp, rawBody));
  const actual = Buffer.from(signature);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function createTelegramOutboundSender({ connectionId, botToken, baseUrl = 'https://api.telegram.org', fetchImpl = fetch, timeoutMs = 10_000 }) {
  if (!UUID_RE.test(connectionId ?? '')) throw new Error('connectionId is required.');
  if (typeof botToken !== 'string' || botToken.length < 20) throw new Error('Telegram bot token is required.');
  const attempts = new Map();
  return async (command) => {
    if (command?.connectionId !== connectionId) return { kind: 'connection-mismatch' };
    let chatId;
    try { chatId = parseTelegramRecipient(command.recipient); }
    catch { return { kind: 'connection-mismatch' }; }
    const fingerprint = createHash('sha256').update(JSON.stringify({ recipient: command.recipient, text: command.text })).digest('hex');
    const prior = attempts.get(command.idempotencyKey);
    if (prior) {
      if (prior.fingerprint !== fingerprint) return { kind: 'idempotency-conflict' };
      if (prior.state === 'succeeded') return { kind: 'accepted', result: { accepted: true, requestId: command.idempotencyKey } };
      return { kind: 'delivery-uncertain' };
    }
    attempts.set(command.idempotencyKey, { state: 'pending', fingerprint });
    let response;
    try {
      response = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: command.text, disable_web_page_preview: true }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      attempts.set(command.idempotencyKey, { state: 'uncertain', fingerprint });
      return { kind: 'delivery-uncertain' };
    }
    if (!response.ok) {
      attempts.set(command.idempotencyKey, { state: 'uncertain', fingerprint });
      return { kind: 'delivery-uncertain' };
    }
    const result = { accepted: true, requestId: command.idempotencyKey };
    attempts.set(command.idempotencyKey, { state: 'succeeded', fingerprint, result });
    return { kind: 'accepted', result };
  };
}
