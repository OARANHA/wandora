import { appendFile, mkdir, readFile, chmod } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const ACTOR_SUBJECT_MAX = 255;
const ACTOR_EMAIL_MAX = 320;

export class InvalidAuditActorError extends Error {
  constructor() {
    super('Ator do operador inválido: subject e email são obrigatórios.');
    this.name = 'InvalidAuditActorError';
    this.code = 'invalid-actor';
  }
}

export function normalizeAuditActor(actor) {
  if (!actor || typeof actor !== 'object' || Array.isArray(actor)) throw new InvalidAuditActorError();
  const subject = typeof actor.subject === 'string' ? actor.subject.trim() : '';
  const email = typeof actor.email === 'string' ? actor.email.trim() : '';
  if (
    !subject || subject.length > ACTOR_SUBJECT_MAX || CONTROL_CHARS.test(subject)
    || !email || email.length > ACTOR_EMAIL_MAX || CONTROL_CHARS.test(email)
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new InvalidAuditActorError();
  }
  return { subject, email };
}

const SAFE_KEYS = new Set([
  'id', 'at', 'actor', 'action', 'target', 'summary', 'before', 'after', 'result', 'error', 'requestId',
]);
const FORBIDDEN_KEYS = new Set(['secretId', 'accessToken', 'refreshToken', 'refresh_token', 'access_token', 'apiKey', 'password', 'authorization', 'secret']);

function sanitize(value, depth = 0) {
  if (depth > 8) return null;
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') return value.slice(0, 1000);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitize(item, depth + 1));
  if (typeof value === 'object') {
    const result = {};
    for (const [key, child] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      result[key] = sanitize(child, depth + 1);
    }
    return result;
  }
  return null;
}

export function buildServiceAuditEntry({ service = 'atlas-service-token', action, target, summary, result = 'ok', error = null, now = () => new Date() }) {
  const subject = typeof service === 'string' ? service.trim() : '';
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(subject)) throw new Error('Service audit identity is invalid.');
  return sanitize({
    id: randomUUID(),
    at: now().toISOString(),
    actor: { subject, serviceToken: true },
    action,
    target,
    summary,
    before: null,
    after: null,
    result,
    error,
  });
}

export function buildAuditEntry({ actor, action, target, summary, before, after, result = 'ok', error = null, now = () => new Date() }) {
  const validatedActor = normalizeAuditActor(actor);
  return sanitize({
    id: randomUUID(),
    at: now().toISOString(),
    actor: validatedActor,
    action,
    target,
    summary,
    before,
    after,
    result,
    error,
  });
}

export async function appendAudit(filePath, entry) {
  if (!filePath) throw new Error('Audit file is not configured.');
  await mkdir(dirname(filePath), { recursive: true });
  const line = `${JSON.stringify(entry)}\n`;
  await appendFile(filePath, line, { encoding: 'utf8', mode: 0o600 });
  try { await chmod(filePath, 0o600); } catch { /* best effort on read-only mounts */ }
  return entry;
}

export async function readAudit(filePath, limit = 200) {
  if (!filePath) return [];
  let raw;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch {
    return [];
  }
  const max = Math.max(1, Math.min(Number(limit) || 200, 500));
  const entries = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const clean = {};
        for (const [key, value] of Object.entries(parsed)) {
          if (SAFE_KEYS.has(key)) clean[key] = value;
        }
        entries.push(clean);
      }
    } catch { /* ignore corrupted line, keep append-only history */ }
  }
  return entries.slice(-max).reverse();
}

/**
 * Leitura estrita para histórico por empresa: devolve somente campos
 * allowlistados (at, ator mínimo, action, target.type/id e result) e falha
 * fechado (readable:false) quando o arquivo não pode ser lido ou contém
 * linha inválida. Nunca devolve summary, before, after, error ou token.
 */
export async function readAuditStrict(filePath, limit = 500) {
  if (!filePath) return { readable: false, entries: [] };
  let raw;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch {
    return { readable: false, entries: [] };
  }
  const max = Math.max(1, Math.min(Number(limit) || 500, 2000));
  const entries = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      return { readable: false, entries: [] };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { readable: false, entries: [] };
    }
    const actor = parsed.actor && typeof parsed.actor === 'object' && !Array.isArray(parsed.actor) ? parsed.actor : null;
    const target = parsed.target && typeof parsed.target === 'object' && !Array.isArray(parsed.target) ? parsed.target : null;
    entries.push({
      at: typeof parsed.at === 'string' ? parsed.at : null,
      actor: actor ? {
        email: typeof actor.email === 'string' ? actor.email : null,
        serviceToken: actor.serviceToken === true,
        subject: typeof actor.subject === 'string' ? actor.subject : null,
      } : null,
      action: typeof parsed.action === 'string' ? parsed.action : null,
      target: target ? {
        type: typeof target.type === 'string' ? target.type : null,
        id: typeof target.id === 'string' ? target.id : null,
      } : null,
      result: typeof parsed.result === 'string' ? parsed.result : null,
    });
  }
  return { readable: true, entries: entries.slice(-max) };
}
