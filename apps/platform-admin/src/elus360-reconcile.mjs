import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { appendAudit, buildAuditEntry, normalizeAuditActor } from './audit.mjs';
import { prepareElus360JournalEvent } from './elus360-journal.mjs';
import { ELUS360_SLUG } from './packages.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class Elus360ReconcileError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'Elus360ReconcileError';
    this.code = code;
  }
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Strict read-only parser matching the Core owner-console projection
 * (ADR 0444/0445). Invalid documents, events or ambiguous company states fail
 * closed instead of guessing a current state.
 */
export function parseElus360JournalStates(raw) {
  let document;
  try {
    document = JSON.parse(raw);
  } catch {
    throw new Elus360ReconcileError('elus360-journal-invalid-json', 'Journal do ELUS360 inválido: JSON inválido.');
  }
  if (!isPlainObject(document) || document.version !== 1 || !isPlainObject(document.events)) {
    throw new Elus360ReconcileError('elus360-journal-invalid-shape', 'Journal do ELUS360 inválido: formato inesperado.');
  }
  if (document.invites !== undefined && !isPlainObject(document.invites)) {
    throw new Elus360ReconcileError('elus360-journal-invalid-shape', 'Journal do ELUS360 inválido: convites inválidos.');
  }
  if (document.provisioning !== undefined && !isPlainObject(document.provisioning)) {
    throw new Elus360ReconcileError('elus360-journal-invalid-shape', 'Journal do ELUS360 inválido: provisionamento inválido.');
  }
  const perCompany = new Map();
  for (const event of Object.values(document.events)) {
    if (!isPlainObject(event)) {
      throw new Elus360ReconcileError('elus360-journal-event-invalid', 'Journal do ELUS360 inválido: evento inválido.');
    }
    if (event.status !== 'processed') continue;
    if (typeof event.companyId !== 'string' || !UUID_RE.test(event.companyId)) {
      throw new Elus360ReconcileError('elus360-journal-company-invalid', 'Journal do ELUS360 inválido: empresa inválida.');
    }
    const companyId = event.companyId.toLowerCase();
    const activation = event.activation;
    if (
      !isPlainObject(activation)
      || typeof activation.companyId !== 'string'
      || activation.companyId.toLowerCase() !== companyId
    ) {
      throw new Elus360ReconcileError('elus360-journal-binding-invalid', 'Journal do ELUS360 inválido: vínculo do evento inválido.');
    }
    let parsed;
    if (activation.status === 'activated' || activation.status === 'already_active' || activation.status === 'deactivated') {
      if (typeof activation.connectionId !== 'string' || !UUID_RE.test(activation.connectionId)) {
        throw new Elus360ReconcileError('elus360-journal-connection-invalid', 'Journal do ELUS360 inválido: conexão inválida.');
      }
      if (typeof event.updatedAt !== 'string' || Number.isNaN(Date.parse(event.updatedAt))) {
        throw new Elus360ReconcileError('elus360-journal-updated-at-invalid', 'Journal do ELUS360 inválido: data inválida.');
      }
      parsed = {
        state: activation.status === 'deactivated' ? 'inactive' : 'active',
        timestamp: Date.parse(event.updatedAt),
      };
    } else {
      parsed = { state: 'unknown', timestamp: null };
    }
    const list = perCompany.get(companyId);
    if (list) list.push(parsed);
    else perCompany.set(companyId, [parsed]);
  }
  const states = new Map();
  for (const [companyId, events] of perCompany) {
    if (events.some((event) => event.state === 'unknown')) {
      states.set(companyId, 'ambiguous');
      continue;
    }
    let latestTimestamp = -Infinity;
    let latest = [];
    for (const event of events) {
      const timestamp = event.timestamp ?? -Infinity;
      if (timestamp > latestTimestamp) {
        latestTimestamp = timestamp;
        latest = [event];
      } else if (timestamp === latestTimestamp) {
        latest.push(event);
      }
    }
    if (latest.length !== 1) {
      states.set(companyId, 'ambiguous');
      continue;
    }
    states.set(companyId, latest[0]?.state === 'inactive' ? 'inactive' : 'active');
  }
  return states;
}

function connectionSource(connection) {
  return connection?.config?.sourceTemplateKey
    ?? connection?.transportConfig?.sourceTemplateKey
    ?? connection?.sourceTemplateKey
    ?? null;
}

/**
 * Reads the live ELUS360 connection state per Paperclip company. Any ambiguous
 * response (multiple active ELUS360 connections, invalid ids or booleans) is
 * reported as a problem and never guessed as enabled or disabled.
 */
export async function collectPaperclipElus360LiveState({ apiBase, token, fetchImpl = fetch }) {
  if (typeof apiBase !== 'string' || !apiBase.trim()) throw new Elus360ReconcileError('paperclip-api-missing', 'Paperclip API base não informado.');
  if (typeof token !== 'string' || token.trim().length < 8) throw new Elus360ReconcileError('paperclip-auth-missing', 'Token de operador do Paperclip indisponível.');
  const base = apiBase.replace(/\/+$/, '');
  const get = async (path) => {
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new Elus360ReconcileError('paperclip-unavailable', 'Paperclip não respondeu.');
    }
    let payload = null;
    try { payload = await response.json(); } catch { payload = null; }
    if (!response.ok) {
      throw new Elus360ReconcileError('paperclip-rejected', `Paperclip recusou a leitura (${response.status}).`);
    }
    return payload;
  };
  const companiesPayload = await get('/api/companies');
  const companies = Array.isArray(companiesPayload)
    ? companiesPayload
    : Array.isArray(companiesPayload?.companies) ? companiesPayload.companies : null;
  if (!Array.isArray(companies)) {
    throw new Elus360ReconcileError('paperclip-invalid-response', 'Resposta inválida do Paperclip para empresas.');
  }
  const result = [];
  for (const company of companies) {
    if (!isPlainObject(company) || typeof company.id !== 'string' || !UUID_RE.test(company.id)) {
      throw new Elus360ReconcileError('paperclip-company-invalid', 'Empresa inválida retornada pelo Paperclip.');
    }
    const companyId = company.id.toLowerCase();
    const connectionsPayload = await get(`/api/companies/${encodeURIComponent(companyId)}/tools/connections`);
    const connections = Array.isArray(connectionsPayload)
      ? connectionsPayload
      : Array.isArray(connectionsPayload?.connections) ? connectionsPayload.connections : null;
    if (!Array.isArray(connections)) {
      throw new Elus360ReconcileError('paperclip-invalid-response', 'Resposta inválida do Paperclip para conexões.');
    }
    const matches = connections.filter((item) => (
      isPlainObject(item)
      && item.status !== 'archived'
      && connectionSource(item) === ELUS360_SLUG
    ));
    const entry = { companyId, companyStatus: typeof company.status === 'string' ? company.status : 'unknown', exists: false, connectionId: null, enabled: null, problem: null };
    if (matches.length > 1) {
      entry.problem = 'multiple-elus360-connections';
    } else if (matches.length === 1) {
      const connection = matches[0];
      if (typeof connection.id !== 'string' || !UUID_RE.test(connection.id)) {
        entry.problem = 'invalid-connection-id';
      } else if (typeof connection.enabled !== 'boolean') {
        entry.problem = 'invalid-enabled-state';
      } else {
        entry.exists = true;
        entry.connectionId = connection.id.toLowerCase();
        entry.enabled = connection.enabled;
      }
    }
    result.push(entry);
  }
  return result.sort((left, right) => left.companyId.localeCompare(right.companyId));
}

/**
 * Compares live Paperclip state with the canonical journal. Pure function:
 * it never writes files.
 */
export function buildElus360ReconciliationPlan({ journalRaw, liveCompanies }) {
  const journalStates = parseElus360JournalStates(journalRaw);
  if (!Array.isArray(liveCompanies)) {
    throw new Elus360ReconcileError('live-state-invalid', 'Estado vivo do Paperclip inválido.');
  }
  const liveById = new Map();
  for (const live of liveCompanies) {
    if (!isPlainObject(live) || typeof live.companyId !== 'string' || !UUID_RE.test(live.companyId)) {
      throw new Elus360ReconcileError('live-state-invalid', 'Empresa inválida no estado vivo.');
    }
    const companyId = live.companyId.toLowerCase();
    if (liveById.has(companyId)) throw new Elus360ReconcileError('live-state-duplicate', 'Empresa duplicada no estado vivo.');
    liveById.set(companyId, { ...live, companyId });
  }

  const divergences = [];
  const ambiguities = [];
  const inSync = [];

  for (const [companyId, journalState] of [...journalStates.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (!liveById.has(companyId)) {
      ambiguities.push({ type: 'journal-company-not-live', companyId, journalState });
    }
  }

  for (const [companyId, live] of [...liveById.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const journalState = journalStates.get(companyId);
    if (live.problem) {
      ambiguities.push({ type: 'live-ambiguous', companyId, problem: live.problem });
      continue;
    }
    if (journalState === 'ambiguous') {
      ambiguities.push({ type: 'journal-ambiguous', companyId });
      continue;
    }
    if (live.companyStatus === 'archived' && (journalState !== undefined || live.enabled === true)) {
      ambiguities.push({ type: 'company-archived', companyId, journalState: journalState ?? null });
      continue;
    }
    if (!live.exists) {
      if (journalState !== undefined) {
        ambiguities.push({ type: 'journal-state-without-live-connection', companyId, journalState });
      } else {
        inSync.push({ companyId, state: 'not-installed' });
      }
      continue;
    }
    if (live.enabled === null || typeof live.enabled !== 'boolean') {
      ambiguities.push({ type: 'live-ambiguous', companyId, problem: 'invalid-enabled-state' });
      continue;
    }
    if (journalState === undefined) {
      if (live.enabled === true) {
        divergences.push({
          type: 'enabled_without_journal_event',
          companyId,
          connectionId: live.connectionId,
          journalState: null,
          liveEnabled: true,
          desiredEnabled: true,
          desiredJournalState: 'active',
          plannedActivationStatus: 'already_active',
        });
      } else {
        inSync.push({ companyId, state: 'disabled-without-journal-event' });
      }
      continue;
    }
    if (journalState === 'active' && live.enabled === false) {
      divergences.push({
        type: 'journal_active_live_disabled',
        companyId,
        connectionId: live.connectionId,
        journalState: 'active',
        liveEnabled: false,
        desiredEnabled: false,
        desiredJournalState: 'inactive',
        plannedActivationStatus: 'deactivated',
      });
    } else if (journalState === 'inactive' && live.enabled === true) {
      divergences.push({
        type: 'journal_inactive_live_enabled',
        companyId,
        connectionId: live.connectionId,
        journalState: 'inactive',
        liveEnabled: true,
        desiredEnabled: true,
        desiredJournalState: 'active',
        plannedActivationStatus: 'already_active',
      });
    } else {
      inSync.push({ companyId, state: journalState });
    }
  }

  return {
    summary: {
      companies: liveById.size,
      journalCompanies: journalStates.size,
      divergences: divergences.length,
      ambiguities: ambiguities.length,
      inSync: inSync.length,
    },
    divergences,
    ambiguities,
    inSync,
  };
}

/**
 * Reads the journal, compares it with live Paperclip state and, only when
 * mode === 'apply', writes one processed event per divergence using the same
 * atomic v1 writer as the Office toggle (source=reconcile) and appends an
 * audit entry with who/when. Dry-run is the default and never writes.
 */
export async function reconcileElus360Journal({
  filePath,
  liveCompanies,
  mode = 'dry-run',
  actor = null,
  auditFile = null,
  now = () => new Date(),
  eventIdFactory = () => `reconcile_${randomUUID()}`,
}) {
  if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) {
    throw new Elus360ReconcileError('elus360-journal-not-configured', 'Journal do ELUS360 não configurado.');
  }
  if (mode !== 'dry-run' && mode !== 'apply') {
    throw new Elus360ReconcileError('invalid-mode', 'Modo inválido: use dry-run ou apply.');
  }
  let journalRaw;
  try {
    journalRaw = await readFile(filePath, 'utf8');
  } catch {
    throw new Elus360ReconcileError('elus360-journal-unreadable', 'Não foi possível ler o journal do ELUS360.');
  }
  const plan = buildElus360ReconciliationPlan({ journalRaw, liveCompanies });
  if (mode === 'dry-run') {
    return {
      mode: 'dry-run',
      generatedAt: now().toISOString(),
      ...plan,
      applied: [],
    };
  }
  if (!auditFile) {
    throw new Elus360ReconcileError('audit-not-configured', 'Arquivo de auditoria não configurado para apply.');
  }
  const validatedActor = normalizeAuditActor(actor);
  if (plan.ambiguities.length > 0) {
    const error = new Elus360ReconcileError('elus360-reconcile-ambiguous', 'Há ambiguidades; nenhuma escrita foi feita.');
    error.plan = plan;
    throw error;
  }
  const applied = [];
  for (const divergence of plan.divergences) {
    const prepared = await prepareElus360JournalEvent({
      filePath,
      companyId: divergence.companyId,
      connectionId: divergence.connectionId,
      enabled: divergence.desiredEnabled,
      beforeEnabled: divergence.liveEnabled,
      source: 'reconcile',
      now: now(),
      eventId: eventIdFactory(),
    });
    await prepared.commit();
    const audit = buildAuditEntry({
      actor: validatedActor,
      action: 'elus360.journal.reconcile',
      target: {
        type: 'company',
        id: divergence.companyId,
        plugin: ELUS360_SLUG,
        connectionId: divergence.connectionId,
      },
      summary: `Reconciliar journal do ELUS360 (${divergence.type})`,
      before: { journalState: divergence.journalState, liveEnabled: divergence.liveEnabled },
      after: {
        journalState: divergence.desiredJournalState,
        liveEnabled: divergence.desiredEnabled,
        journalEventId: prepared.eventId,
        source: 'reconcile',
        activationStatus: prepared.event.activation.status,
      },
      now,
    });
    await appendAudit(auditFile, audit);
    applied.push({
      companyId: divergence.companyId,
      connectionId: divergence.connectionId,
      type: divergence.type,
      eventId: prepared.eventId,
      activationStatus: prepared.event.activation.status,
      updatedAt: prepared.event.updatedAt,
      auditId: audit.id,
    });
  }
  return {
    mode: 'apply',
    generatedAt: now().toISOString(),
    ...plan,
    applied,
  };
}
