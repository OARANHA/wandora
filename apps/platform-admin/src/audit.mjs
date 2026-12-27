import { appendFile, mkdir, readFile, chmod } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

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

export function buildAuditEntry({ actor, action, target, summary, before, after, result = 'ok', error = null, now = () => new Date() }) {
  return sanitize({
    id: randomUUID(),
    at: now().toISOString(),
    actor: {
      subject: actor?.subject ?? null,
      email: actor?.email ?? null,
    },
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
