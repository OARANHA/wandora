import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { appendAudit, buildAuditEntry, normalizeAuditActor } from './audit.mjs';
import { prepareElus360JournalEvent } from './elus360-journal.mjs';
import { ELUS360_SLUG } from './packages.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TERMINAL_STATUS = new Set(['activated', 'already_active', 'deactivated']);

export class Elus360ReconcileError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'Elus360ReconcileError';
    this.code = code;
  }
}

const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function requireUuid(value, field) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new Elus360ReconcileError(`elus360-reconcile-${field}-invalid`, `Identificador inválido no journal do ELUS360 (${field}).`);
  }
  return value.toLowerCase();
}

export function parseElus360JournalStates(raw) {
  let document;
  try {
    document = JSON.parse(raw);
  } catch {
    throw new Elus360ReconcileError('elus360-journal-invalid-json', 'Journal do ELUS360 inválido.');
  }
  if (!isPlainObject(document) || document.version !== 1 || !isPlainObject(document.events)) {
    throw new Elus360ReconcileError('elus360-journal-invalid-shape', 'Formato do journal do ELUS360 inválido.');
  }
  if (document.invites !== undefined && !isPlainObject(document.invites)) {
    throw new Elus360ReconcileError('elus360-journal-invalid-shape', 'Convites do journal do ELUS360 inválidos.');
  }
  if (document.provisioning !== undefined && !isPlainObject(document.provisioning)) {
    throw new Elus360ReconcileError('elus360-journal-invalid-shape', 'Provisionamento do journal do ELUS360 inválido.');
  }

  const perCompany = new Map();
  for (const [eventId, event] of Object.entries(document.events)) {
    if (!isPlainObject(event)) {
      throw new Elus360ReconcileError('elus360-journal-event-invalid', 'Evento inválido no journal do ELUS360.');
    }
    if (event.status !== 'processed') continue;
    const companyId = requireUuid(event.companyId, 'company');
    const activation = event.activation;
    if (!isPlainObject(activation)) {
      throw new Elus360ReconcileError('elus360-journal-event-invalid', 'Ativação inválida no journal do ELUS360.');
    }
    if (requireUuid(activation.companyId, 'activation-company') !== companyId) {
      throw new Elus360ReconcileError('elus360-journal-binding-invalid', 'Vínculo de empresa inválido no journal do ELUS360.');
    }
    const connectionId = requireUuid(activation.connectionId, 'connection');
    if (!TERMINAL_STATUS.has(activation.status)) {
      throw new Elus360ReconcileError('elus360-journal-status-unknown', 'Status de ativação desconhecido no journal do ELUS360.');
    }
    if (typeof event.updatedAt !== 'string' || Number.isNaN(Date.parse(event.updatedAt))) {
      throw new Elus360ReconcileError('elus360-journal-updated-at-invalid', 'Data inválida no journal do ELUS360.');
    }
    const list = perCompany.get(companyId) ?? [];
    list.push({
      eventId,
      timestamp: Date.parse(event.updatedAt),
      state: activation.status === 'deactivated' ? 'inactive' : 'active',
      connectionId,
    });
    perCompany.set(companyId, list);
  }

  const states = new Map();
  for (const [companyId, events] of perCompany) {
    let latest = null;
    for (const event of events) {
      if (!latest || event.timestamp > latest.timestamp) {
        latest = event;
      } else if (event.timestamp === latest.timestamp) {
        throw new Elus360ReconcileError('elus360-journal-state-ambiguous', 'Empate de estados no journal do ELUS360; reconciliação bloqueada.');
      }
    }
    states.set(companyId, {
      state: latest.state,
      eventId: latest.eventId,
      updatedAt: new Date(latest.timestamp).toISOString(),
      connectionId: latest.connectionId,
    });
  }
  return states;
}

export async function readElus360JournalStates(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0') || !isAbsolute(filePath)) {
    throw new Elus360ReconcileError('elus360-journal-not-configured', 'Journal do ELUS360 não configurado com caminho absoluto.');
  }
  let raw;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch {
    throw new Elus360ReconcileError('elus360-journal-unreadable', 'Não foi possível ler o journal do ELUS360.');
  }
  return parseElus360JournalStates(raw);
}

function asArray(payload, key, label) {
  if (Array.isArray(payload)) return payload;
  if (isPlainObject(payload) && Array.isArray(payload[key])) return payload[key];
  throw new Elus360ReconcileError('paperclip-response-invalid', `Resposta inválida do Paperclip (${label}).`);
}

async function paperclipGet({ apiBase, token, fetchImpl, path }) {
  let response;
  try {
    response = await fetchImpl(`${apiBase}${path}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Elus360ReconcileError('paperclip-unavailable', 'Paperclip não respondeu.');
  }
  let text;
  try {
    text = await response.text();
  } catch {
    throw new Elus360ReconcileError('paperclip-response-invalid', 'Não foi possível ler a resposta do Paperclip.');
  }
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      if (response.ok) {
        throw new Elus360ReconcileError('paperclip-response-invalid', 'Resposta não-JSON do Paperclip.');
      }
    }
  }
  if (!response.ok) {
    throw new Elus360ReconcileError('paperclip-rejected', `Paperclip recusou a leitura (HTTP ${response.status}).`);
  }
  if (payload === null) {
    throw new Elus360ReconcileError('paperclip-response-invalid', 'Resposta vazia do Paperclip.');
  }
  return payload;
}

function liveSource(connection) {
  const raw = connection?.config?.sourceTemplateKey
    ?? connection?.transportConfig?.sourceTemplateKey
    ?? connection?.sourceTemplateKey
    ?? null;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

function blocked(companyId, reason, extra = {}) {
  return {
    companyId,
    connectionId: extra.connectionId ?? null,
    liveEnabled: typeof extra.liveEnabled === 'boolean' ? extra.liveEnabled : null,
    journalState: extra.journalState ?? null,
    action: 'blocked',
    reason,
  };
}

export async function planElus360JournalReconciliation({
  apiBase,
  token,
  stateFile,
  fetchImpl = fetch,
  now = () => new Date(),
}) {
  if (typeof apiBase !== 'string' || !/^https?:\/\//.test(apiBase)) {
    throw new Elus360ReconcileError('paperclip-config-invalid', 'API base do Paperclip inválida.');
  }
  if (typeof token !== 'string' || token.trim().length < 8) {
    throw new Elus360ReconcileError('paperclip-config-invalid', 'Token do operador do Paperclip inválido.');
  }
  if (typeof fetchImpl !== 'function') throw new Elus360ReconcileError('invalid-fetch', 'Cliente HTTP inválido.');

  const journalStates = await readElus360JournalStates(stateFile);
  const normalizedBase = apiBase.replace(/\/+$/, '');

  const rawCompanies = asArray(
    await paperclipGet({ apiBase: normalizedBase, token: token.trim(), fetchImpl, path: '/api/companies' }),
    'companies',
    'companies',
  );
  const companies = [];
  const seenCompanies = new Set();
  for (const company of rawCompanies) {
    if (!isPlainObject(company) || typeof company.id !== 'string' || !UUID_RE.test(company.id)) {
      throw new Elus360ReconcileError('paperclip-company-invalid', 'Empresa inválida na resposta do Paperclip.');
    }
    const companyId = company.id.toLowerCase();
    if (seenCompanies.has(companyId)) {
      throw new Elus360ReconcileError('paperclip-company-ambiguous', 'Empresa duplicada na resposta do Paperclip.');
    }
    seenCompanies.add(companyId);
    companies.push(companyId);
  }

  const divergences = [];
  let aligned = 0;
  let elus360Connections = 0;
  for (const companyId of companies) {
    const rawConnections = asArray(
      await paperclipGet({
        apiBase: normalizedBase,
        token: token.trim(),
        fetchImpl,
        path: `/api/companies/${companyId}/tools/connections`,
      }),
      'connections',
      'connections',
    );
    const matches = [];
    for (const connection of rawConnections) {
      if (!isPlainObject(connection)) {
        throw new Elus360ReconcileError('paperclip-connection-invalid', 'Conexão inválida na resposta do Paperclip.');
      }
      if (liveSource(connection) !== ELUS360_SLUG) continue;
      if (connection.status === 'archived') continue;
      matches.push(connection);
    }
    elus360Connections += matches.length;
    const journal = journalStates.get(companyId) ?? null;
    const journalState = journal?.state ?? 'not-configured';

    if (matches.length > 1) {
      divergences.push(blocked(companyId, 'multiple-elus360-connections', { journalState }));
      continue;
    }
    const connection = matches[0] ?? null;
    if (!connection) {
      if (journalState === 'active') {
        divergences.push(blocked(companyId, 'journal-active-without-live-connection', { journalState }));
      } else {
        aligned += 1;
      }
      continue;
    }
    if (typeof connection.id !== 'string' || !UUID_RE.test(connection.id)) {
      divergences.push(blocked(companyId, 'live-connection-id-invalid', { journalState }));
      continue;
    }
    const connectionId = connection.id.toLowerCase();
    if (typeof connection.enabled !== 'boolean') {
      divergences.push(blocked(companyId, 'live-enabled-invalid', { journalState, connectionId }));
      continue;
    }
    const liveEnabled = connection.enabled;
    if (liveEnabled === true && journalState !== 'active') {
      divergences.push({
        companyId,
        connectionId,
        liveEnabled,
        journalState,
        action: 'activate',
        reason: journalState === 'inactive' ? 'live-enabled-journal-inactive' : 'live-enabled-journal-missing',
        desiredEnabled: true,
        journalEventId: journal?.eventId ?? null,
      });
    } else if (liveEnabled === false && journalState === 'active') {
      divergences.push({
        companyId,
        connectionId,
        liveEnabled,
        journalState,
        action: 'deactivate',
        reason: 'live-disabled-journal-active',
        desiredEnabled: false,
        journalEventId: journal?.eventId ?? null,
      });
    } else {
      aligned += 1;
    }
  }

  for (const [companyId, journal] of journalStates) {
    if (!seenCompanies.has(companyId)) {
      divergences.push(blocked(companyId, 'journal-company-not-found', { journalState: journal.state, connectionId: journal.connectionId }));
    }
  }

  const blockedCount = divergences.filter((item) => item.action === 'blocked').length;
  const toActivate = divergences.filter((item) => item.action === 'activate').length;
  const toDeactivate = divergences.filter((item) => item.action === 'deactivate').length;
  return {
    generatedAt: now().toISOString(),
    stateFile,
    summary: {
      companiesChecked: companies.length,
      journalCompanies: journalStates.size,
      elus360Connections,
      aligned,
      divergences: divergences.length,
      toActivate,
      toDeactivate,
      blocked: blockedCount,
    },
    divergences,
  };
}

export async function applyElus360JournalReconciliation({
  plan,
  stateFile,
  auditFile,
  actor,
  now = () => new Date(),
}) {
  if (!isPlainObject(plan) || !Array.isArray(plan.divergences)) {
    throw new Elus360ReconcileError('elus360-reconcile-plan-invalid', 'Plano de reconciliação inválido.');
  }
  if (plan.divergences.some((item) => item?.action === 'blocked')) {
    throw new Elus360ReconcileError('elus360-reconcile-ambiguous', 'Reconciliação bloqueada por ambiguidade; nenhuma escrita foi feita.');
  }
  const actions = [];
  const seenCompanies = new Set();
  for (const item of plan.divergences) {
    if (!isPlainObject(item)) throw new Elus360ReconcileError('elus360-reconcile-plan-invalid', 'Divergência inválida no plano.');
    if (item.action !== 'activate' && item.action !== 'deactivate') {
      throw new Elus360ReconcileError('elus360-reconcile-plan-invalid', 'Ação inválida no plano de reconciliação.');
    }
    if (typeof item.connectionId !== 'string' || !UUID_RE.test(item.connectionId)
      || typeof item.companyId !== 'string' || !UUID_RE.test(item.companyId)) {
      throw new Elus360ReconcileError('elus360-reconcile-plan-invalid', 'Divergência inválida no plano.');
    }
    if (seenCompanies.has(item.companyId)) {
      throw new Elus360ReconcileError('elus360-reconcile-plan-invalid', 'Empresa duplicada no plano de reconciliação.');
    }
    seenCompanies.add(item.companyId);
    actions.push(item);
  }
  if (typeof auditFile !== 'string' || !auditFile.trim()) {
    throw new Elus360ReconcileError('elus360-reconcile-audit-not-configured', 'Arquivo de auditoria é obrigatório no apply.');
  }
  let validatedActor;
  try {
    validatedActor = normalizeAuditActor(actor);
  } catch {
    throw new Elus360ReconcileError('elus360-reconcile-actor-invalid', 'Ator de auditoria inválido: subject e email são obrigatórios.');
  }
  const applied = [];
  for (const item of actions) {
    const enabled = item.action === 'activate';
    let prepared;
    try {
      prepared = await prepareElus360JournalEvent({
        filePath: stateFile,
        companyId: item.companyId,
        connectionId: item.connectionId,
        enabled,
        beforeEnabled: enabled ? false : true,
        source: 'reconcile',
        eventIdPrefix: 'reconcile',
        now: now(),
      });
    } catch (error) {
      throw new Elus360ReconcileError(
        error?.code ?? 'elus360-reconcile-journal-failed',
        'Não foi possível preparar o evento de reconciliação no journal do ELUS360.',
      );
    }
    let committed;
    try {
      committed = await prepared.commit();
    } catch (error) {
      await prepared.abort().catch(() => undefined);
      throw new Elus360ReconcileError(
        error?.code ?? 'elus360-reconcile-commit-failed',
        'Não foi possível gravar o evento de reconciliação no journal do ELUS360.',
      );
    }
    const entry = buildAuditEntry({
      actor: validatedActor,
      action: 'company.plugin.reconcile',
      target: { type: 'company', id: item.companyId, plugin: ELUS360_SLUG, connectionId: item.connectionId },
      summary: `Reconciliar journal ELUS360 (${item.action}) com o estado vivo do Paperclip`,
      before: { liveEnabled: item.liveEnabled, journalState: item.journalState },
      after: {
        enabled,
        journalEventId: committed.eventId,
        source: 'reconcile',
        activationStatus: committed.event.activation.status,
      },
      now,
    });
    try {
      await appendAudit(auditFile, entry);
    } catch {
      throw new Elus360ReconcileError('elus360-reconcile-audit-failed', 'Evento gravado no journal, mas a auditoria falhou.');
    }
    applied.push({
      companyId: item.companyId,
      connectionId: item.connectionId,
      action: item.action,
      enabled,
      journalEventId: committed.eventId,
      activationStatus: committed.event.activation.status,
      auditId: entry.id,
    });
  }
  return { applied, appliedCount: applied.length };
}
