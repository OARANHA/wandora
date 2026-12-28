import { open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class Elus360JournalError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'Elus360JournalError';
    this.code = code;
  }
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateDocument(raw) {
  let document;
  try {
    document = JSON.parse(raw);
  } catch {
    throw new Elus360JournalError('elus360-journal-invalid-json', 'Journal do ELUS360 inválido.');
  }
  if (!isPlainObject(document) || document.version !== 1 || !isPlainObject(document.events)) {
    throw new Elus360JournalError('elus360-journal-invalid-shape', 'Formato do journal do ELUS360 inválido.');
  }
  if (document.invites !== undefined && !isPlainObject(document.invites)) {
    throw new Elus360JournalError('elus360-journal-invalid-shape', 'Convites do journal do ELUS360 inválidos.');
  }
  if (document.provisioning !== undefined && !isPlainObject(document.provisioning)) {
    throw new Elus360JournalError('elus360-journal-invalid-shape', 'Provisionamento do journal do ELUS360 inválido.');
  }
  return document;
}

function emptyDocument() {
  return { version: 1, events: {}, invites: {} };
}

function assertUuid(value, field) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new Elus360JournalError(`elus360-journal-${field}-invalid`, `Identificador inválido no journal do ELUS360 (${field}).`);
  }
  return value.toLowerCase();
}

async function writeTempAtomically(filePath, document) {
  const directory = dirname(filePath);
  const temp = `${filePath}.tmp-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}`;
  let handle = null;
  try {
    handle = await open(temp, 'wx', 0o600);
    await handle.writeFile(`${JSON.stringify(document, null, 2)}\n`, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    return temp;
  } catch {
    if (handle) await handle.close().catch(() => undefined);
    await unlink(temp).catch(() => undefined);
    throw new Elus360JournalError('elus360-journal-unwritable', 'Não foi possível gravar o journal do ELUS360.');
  }
}

/**
 * Prepares an activation/deactivation event for the existing v1 journal without
 * touching the live file yet. The full next document is written to a same-dir
 * temporary file (0600, fsynced). Only commit() atomically replaces the journal
 * with rename(); abort() removes the temporary file. Any read/validation/write
 * failure throws before the Paperclip connection is changed.
 */
export async function prepareElus360JournalEvent({
  filePath,
  companyId,
  connectionId,
  enabled,
  beforeEnabled = null,
  source = 'office-toggle',
  now = new Date(),
  eventId = null,
  eventIdPrefix = 'office_toggle',
}) {
  if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0') || !isAbsolute(filePath)) {
    throw new Elus360JournalError('elus360-journal-not-configured', 'Journal do ELUS360 não configurado com caminho absoluto.');
  }
  const company = assertUuid(companyId, 'company');
  const connection = assertUuid(connectionId, 'connection');
  if (typeof enabled !== 'boolean') {
    throw new Elus360JournalError('elus360-journal-state-invalid', 'Estado do plugin inválido para o journal.');
  }
  if (typeof eventIdPrefix !== 'string' || !/^[a-z][a-z0-9_-]{0,40}$/.test(eventIdPrefix)) {
    throw new Elus360JournalError('elus360-journal-prefix-invalid', 'Prefixo de evento inválido no journal do ELUS360.');
  }
  const timestamp = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(timestamp.getTime())) {
    throw new Elus360JournalError('elus360-journal-time-invalid', 'Horário inválido para o journal.');
  }

  let document;
  try {
    document = validateDocument(await readFile(filePath, 'utf8'));
  } catch (error) {
    if (error && typeof error === 'object' && error.code === 'ENOENT') {
      document = emptyDocument();
    } else if (error instanceof Elus360JournalError) {
      throw error;
    } else {
      throw new Elus360JournalError('elus360-journal-unreadable', 'Não foi possível ler o journal do ELUS360.');
    }
  }

  const events = document.events;
  let id = typeof eventId === 'string' && eventId.trim() ? eventId.trim() : `${eventIdPrefix}_${randomUUID()}`;
  while (Object.prototype.hasOwnProperty.call(events, id)) {
    id = `${eventIdPrefix}_${randomUUID()}`;
  }
  let eventTime = timestamp.getTime();
  for (const existing of Object.values(events)) {
    if (!isPlainObject(existing) || existing.status !== 'processed') continue;
    if (typeof existing.companyId !== 'string' || existing.companyId.toLowerCase() !== company) continue;
    const existingTime = typeof existing.updatedAt === 'string' ? Date.parse(existing.updatedAt) : Number.NaN;
    if (!Number.isNaN(existingTime) && existingTime >= eventTime) eventTime = existingTime + 1;
  }
  const activationStatus = enabled === false
    ? 'deactivated'
    : (beforeEnabled === true ? 'already_active' : 'activated');
  const event = {
    status: 'processed',
    companyId: company,
    activation: {
      status: activationStatus,
      companyId: company,
      connectionId: connection,
      source,
    },
    updatedAt: new Date(eventTime).toISOString(),
  };
  const nextDocument = {
    ...document,
    version: 1,
    events: { ...events, [id]: event },
    invites: { ...(document.invites ?? {}) },
  };
  if (document.provisioning !== undefined) {
    nextDocument.provisioning = { ...document.provisioning };
  }

  const temp = await writeTempAtomically(filePath, nextDocument);
  const directory = dirname(filePath);
  return {
    eventId: id,
    event,
    async commit() {
      try {
        await rename(temp, filePath);
      } catch {
        await unlink(temp).catch(() => undefined);
        throw new Elus360JournalError('elus360-journal-commit-failed', 'Não foi possível aplicar o journal do ELUS360.');
      }
      try {
        const dirHandle = await open(directory, 'r');
        try { await dirHandle.sync(); } finally { await dirHandle.close(); }
      } catch { /* directory fsync is best effort */ }
      return { eventId: id, event };
    },
    async abort() {
      await unlink(temp).catch(() => undefined);
    },
  };
}
