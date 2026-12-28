import { readFile } from 'node:fs/promises';
import { PRODUCTS } from './clients.mjs';

const PRODUCT_KEYS = new Set(PRODUCTS.map((product) => product.key));
const PRODUCT_LABELS = new Map(PRODUCTS.map((product) => [product.key, product.label]));
const IDENTITY = /^[A-Za-z0-9._-]{1,80}$/;
const MODEL_PROVIDER = /^[a-z][a-z0-9_-]{1,40}$/;
const MODEL_ID = /^[A-Za-z0-9._/-]{1,160}$/;
const SOURCE_KEY = /^[A-Za-z0-9._:-]{1,120}$/;
const HEALTH_VALUES = new Set(['green', 'yellow', 'red']);
const HEALTH_LABELS = { green: 'Saudável', yellow: 'Atenção', red: 'Crítico' };
const COMPANY_STATUSES = new Set(['active', 'paused', 'archived']);
const AGENT_STATUSES = new Set(['idle', 'paused', 'running', 'error', 'pending', 'archived']);
const CONNECTOR_STATUSES = new Set(['active', 'draft', 'paused', 'disabled', 'error']);
const KEY_CUSTODY = new Set(['paperclip_secret_ref', 'missing', 'not_applicable']);
const APPROVAL_STATUSES = new Set(['pending', 'revision_requested', 'approved', 'rejected', 'cancelled']);
const FINANCIAL_PATTERN = /stripe|pagamento|payment|invoice|fatura|charge|cobran|refund|reembol|billing|finance|pre[cç]o|price|subscription|assinatura|transfer|pix|cart[aã]o|bank/i;
const FORBIDDEN_KEYS = new Set(['secretId', 'accessToken', 'refreshToken', 'refresh_token', 'access_token', 'apiKey', 'password', 'authorization', 'secret']);
export const AUXILIARY_CAP = 2;

export class OfficeSourceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'OfficeSourceError';
    this.code = code;
  }
}

const invalid = (message) => new OfficeSourceError('office-source-invalid', message);

const nonEmpty = (value, max = 200) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
const optionalString = (value, max, pattern) => value === undefined || value === null
  || (typeof value === 'string' && value.trim().length <= max && (!pattern || pattern.test(value.trim())));
const isoDate = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const optionalIso = (value) => value === undefined || value === null || isoDate(value);
const safeInteger = (value, min, max) => value === undefined || value === null
  || (Number.isInteger(value) && value >= min && value <= max);
const optionalCount = (value, max = 1_000_000_000) => value === undefined || value === null
  || (Number.isInteger(value) && value >= 0 && value <= max);

function assertSecretless(value, depth = 0) {
  if (depth > 12 || value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) assertSecretless(item, depth + 1);
    return;
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) throw invalid('Office snapshot contains a forbidden secret field.');
    assertSecretless(value[key], depth + 1);
  }
}

function normalizeModel(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('Agent model must be an object.');
  const keys = Object.keys(value);
  if (keys.some((key) => !['providerId', 'modelId', 'source'].includes(key))) {
    throw invalid('Agent model contains unsupported fields.');
  }
  const providerId = value.providerId;
  const modelId = value.modelId;
  if (typeof providerId !== 'string' || !MODEL_PROVIDER.test(providerId)) throw invalid('Agent model provider is invalid.');
  if (typeof modelId !== 'string' || !MODEL_ID.test(modelId)) throw invalid('Agent model id is invalid.');
  if (value.source !== undefined && value.source !== 'agent') throw invalid('Agent model source is invalid.');
  return { providerId, modelId, source: 'agent' };
}

function normalizeTokens(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('Agent tokens must be an object.');
  const fields = ['input', 'output', 'cached', 'total'];
  if (Object.keys(value).some((key) => !fields.includes(key))) throw invalid('Agent tokens contains unsupported fields.');
  const tokens = {};
  for (const field of fields) {
    const raw = value[field] ?? 0;
    if (!Number.isInteger(raw) || raw < 0 || raw > 1_000_000_000_000) throw invalid('Agent token count is invalid.');
    tokens[field] = raw;
  }
  return tokens;
}

function normalizeAgent(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid('Agent entry must be an object.');
  if (!IDENTITY.test(value.id ?? '') || !nonEmpty(value.name)) throw invalid('Agent id or name is invalid.');
  if (typeof value.status !== 'string' || !AGENT_STATUSES.has(value.status)) throw invalid('Agent status is invalid.');
  if (!optionalString(value.role, 80, SOURCE_KEY)) throw invalid('Agent role is invalid.');
  if (!optionalString(value.title, 120)) throw invalid('Agent title is invalid.');
  if (!optionalString(value.adapterType, 80, SOURCE_KEY)) throw invalid('Agent adapter type is invalid.');
  if (!optionalString(value.reportsTo, 80, IDENTITY)) throw invalid('Agent manager reference is invalid.');
  if (!optionalString(value.instructions, 4000)) throw invalid('Agent instructions are invalid.');
  if (!optionalString(value.lastRunStatus, 40, SOURCE_KEY)) throw invalid('Agent last run status is invalid.');
  if (value.lastHeartbeatAt !== undefined && value.lastHeartbeatAt !== null && !isoDate(value.lastHeartbeatAt)) {
    throw invalid('Agent last heartbeat is invalid.');
  }
  if (!optionalCount(value.costCents)) throw invalid('Agent cost is invalid.');
  const keyCustody = value.keyCustody ?? 'not_applicable';
  if (!KEY_CUSTODY.has(keyCustody)) throw invalid('Agent key custody is invalid.');
  return {
    id: value.id,
    name: value.name.trim(),
    title: value.title?.trim() || null,
    role: value.role?.trim() || null,
    status: value.status,
    adapterType: value.adapterType?.trim() || null,
    reportsTo: value.reportsTo ?? null,
    model: normalizeModel(value.model),
    keyCustody,
    instructions: value.instructions?.trim() || null,
    lastHeartbeatAt: value.lastHeartbeatAt ?? null,
    lastRunStatus: value.lastRunStatus?.trim() || null,
    tokens: normalizeTokens(value.tokens),
    costCents: value.costCents ?? null,
  };
}

function buildAuxiliaryHierarchy(agents, observable) {
  if (!observable) {
    return {
      identification: 'unidentified',
      reason: 'reports-to-unavailable',
      cap: AUXILIARY_CAP,
      employees: [],
      unidentified: agents.map((agent) => ({ agentId: agent.id, reason: 'reports-to-unavailable' })),
    };
  }
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const invalidReason = new Map();
  for (const agent of agents) {
    if (!agent.reportsTo) continue;
    const seen = new Set([agent.id]);
    let current = agent;
    while (current.reportsTo) {
      if (seen.has(current.reportsTo)) {
        invalidReason.set(agent.id, 'cycle');
        break;
      }
      seen.add(current.reportsTo);
      const parent = byId.get(current.reportsTo);
      if (!parent) {
        invalidReason.set(agent.id, 'unknown-parent');
        break;
      }
      current = parent;
    }
  }
  const depthById = new Map();
  for (const agent of agents) {
    if (invalidReason.has(agent.id)) continue;
    let depth = 0;
    let current = agent;
    while (current.reportsTo) {
      const parent = byId.get(current.reportsTo);
      if (!parent) {
        invalidReason.set(agent.id, 'unknown-parent');
        break;
      }
      depth += 1;
      current = parent;
    }
    if (!invalidReason.has(agent.id)) depthById.set(agent.id, depth);
  }
  const employees = [];
  const employeeById = new Map();
  const unidentified = [];
  for (const agent of agents) {
    if (invalidReason.has(agent.id)) {
      unidentified.push({ agentId: agent.id, reason: invalidReason.get(agent.id) });
      continue;
    }
    const depth = depthById.get(agent.id);
    if (depth === 0) {
      const entry = { agentId: agent.id, auxiliaryIds: [], count: 0, cap: AUXILIARY_CAP, overCap: false };
      employeeById.set(agent.id, entry);
      employees.push(entry);
    } else if (depth > 1) {
      unidentified.push({ agentId: agent.id, reason: 'nested-depth' });
    }
  }
  for (const agent of agents) {
    if (!agent.reportsTo || invalidReason.has(agent.id) || depthById.get(agent.id) !== 1) continue;
    const employee = employeeById.get(agent.reportsTo);
    if (!employee) {
      unidentified.push({ agentId: agent.id, reason: 'unknown-parent' });
      continue;
    }
    employee.auxiliaryIds.push(agent.id);
  }
  for (const employee of employees) {
    employee.count = employee.auxiliaryIds.length;
    employee.overCap = employee.count > AUXILIARY_CAP;
  }
  return { identification: 'reliable', reason: null, cap: AUXILIARY_CAP, employees, unidentified };
}

function normalizeConnector(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid('Connector entry must be an object.');
  if (!IDENTITY.test(value.id ?? '') || !nonEmpty(value.name)) throw invalid('Connector id or name is invalid.');
  if (typeof value.status !== 'string' || !CONNECTOR_STATUSES.has(value.status)) throw invalid('Connector status is invalid.');
  if (typeof value.enabled !== 'boolean') throw invalid('Connector enabled flag is invalid.');
  if (!optionalString(value.source, 120, SOURCE_KEY)) throw invalid('Connector source is invalid.');
  if (!optionalString(value.method, 80, SOURCE_KEY)) throw invalid('Connector method is invalid.');
  if (!safeInteger(value.installedAgents, 0, 1000) || !safeInteger(value.askFirstTools, 0, 1000)) {
    throw invalid('Connector counts are invalid.');
  }
  return {
    id: value.id,
    name: value.name.trim(),
    status: value.status,
    enabled: value.enabled,
    source: value.source?.trim() || null,
    method: value.method?.trim() || null,
    installedAgents: value.installedAgents ?? null,
    askFirstTools: value.askFirstTools ?? null,
  };
}

function normalizeWorkItem(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid('Work history entry must be an object.');
  if (!IDENTITY.test(value.id ?? '') || !optionalString(value.identifier, 40, SOURCE_KEY)) throw invalid('Work history id is invalid.');
  if (!nonEmpty(value.title, 300)) throw invalid('Work history title is invalid.');
  if (!optionalString(value.status, 40, SOURCE_KEY)) throw invalid('Work history status is invalid.');
  if (!optionalString(value.assigneeAgentId, 80, IDENTITY)) throw invalid('Work history assignee is invalid.');
  if (!optionalString(value.assigneeName, 120)) throw invalid('Work history assignee name is invalid.');
  for (const field of ['createdAt', 'startedAt', 'completedAt', 'updatedAt']) {
    if (value[field] !== undefined && value[field] !== null && !isoDate(value[field])) throw invalid('Work history date is invalid.');
  }
  return {
    id: value.id,
    identifier: value.identifier?.trim() || null,
    title: value.title.trim(),
    status: value.status?.trim() || null,
    assigneeAgentId: value.assigneeAgentId ?? null,
    assigneeName: value.assigneeName?.trim() || null,
    createdAt: value.createdAt ?? null,
    startedAt: value.startedAt ?? null,
    completedAt: value.completedAt ?? null,
    updatedAt: value.updatedAt ?? null,
  };
}

function normalizeApproval(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid('Approval entry must be an object.');
  if (!IDENTITY.test(value.id ?? '')) throw invalid('Approval id is invalid.');
  if (!optionalString(value.type, 60, SOURCE_KEY)) throw invalid('Approval type is invalid.');
  if (!optionalString(value.status, 40) || (value.status && !APPROVAL_STATUSES.has(value.status))) throw invalid('Approval status is invalid.');
  if (!optionalString(value.title, 300)) throw invalid('Approval title is invalid.');
  if (!optionalString(value.summary, 600)) throw invalid('Approval summary is invalid.');
  if (!optionalString(value.requestedByAgentId, 80, IDENTITY)) throw invalid('Approval requester is invalid.');
  if (!optionalIso(value.createdAt)) throw invalid('Approval date is invalid.');
  const text = `${value.title ?? ''} ${value.summary ?? ''} ${value.type ?? ''}`;
  return {
    id: value.id,
    type: value.type?.trim() || null,
    status: value.status?.trim() || 'pending',
    title: value.title?.trim() || null,
    summary: value.summary?.trim() || null,
    requestedByAgentId: value.requestedByAgentId ?? null,
    createdAt: value.createdAt ?? null,
    financial: value.financial === true || FINANCIAL_PATTERN.test(text),
  };
}

function normalizeCostSummary(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('Company cost summary is invalid.');
  const allowed = ['monthSpendCents', 'monthBudgetCents', 'tokensTotal', 'costTotalCents', 'unpricedAgents', 'openTasks', 'doneTasks', 'pendingApprovals'];
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw invalid('Company cost summary contains unsupported fields.');
  const result = {};
  for (const key of allowed) {
    if (!optionalCount(value[key])) throw invalid('Company cost summary value is invalid.');
    result[key] = value[key] ?? 0;
  }
  return result;
}

function deriveHealth(company) {
  const reasons = [];
  if (company.status === 'archived') reasons.push('Empresa arquivada');
  const failedAgents = company.agents.filter((agent) => agent.status === 'error');
  if (failedAgents.length > 0) reasons.push(`${failedAgents.length} agente(s) com erro`);
  if (reasons.length > 0) return { status: 'red', label: HEALTH_LABELS.red, reasons };

  if (company.status !== 'active') reasons.push('Empresa fora de operação');
  if (company.agents.length === 0) reasons.push('Sem agentes cadastrados');
  else if (company.agents.every((agent) => agent.status === 'paused')) reasons.push('Todos os agentes pausados');
  const degradedConnectors = company.connectors.filter(
    (connector) => connector.enabled && (connector.status === 'error' || connector.status === 'paused'),
  );
  if (degradedConnectors.length > 0) reasons.push(`${degradedConnectors.length} conector(es) com atenção`);
  if (reasons.length > 0) return { status: 'yellow', label: HEALTH_LABELS.yellow, reasons };
  return { status: 'green', label: HEALTH_LABELS.green, reasons: [] };
}

function normalizeHealth(value, company) {
  if (value === undefined || value === null) return deriveHealth(company);
  if (typeof value === 'string' && HEALTH_VALUES.has(value)) {
    return { status: value, label: HEALTH_LABELS[value], reasons: [] };
  }
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('Company health is invalid.');
  if (!HEALTH_VALUES.has(value.status)) throw invalid('Company health status is invalid.');
  const reasons = value.reasons ?? [];
  if (!Array.isArray(reasons) || reasons.length > 8 || reasons.some((reason) => !nonEmpty(reason, 160))) {
    throw invalid('Company health reasons are invalid.');
  }
  return {
    status: value.status,
    label: HEALTH_LABELS[value.status],
    reasons: reasons.map((reason) => reason.trim()),
  };
}

function normalizeCompany(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid('Company entry must be an object.');
  if (!IDENTITY.test(value.id ?? '') || !nonEmpty(value.name)) throw invalid('Company id or name is invalid.');
  if (!optionalString(value.prefix, 20, SOURCE_KEY)) throw invalid('Company prefix is invalid.');
  const status = value.status ?? 'active';
  if (!COMPANY_STATUSES.has(status)) throw invalid('Company status is invalid.');
  if (!Array.isArray(value.agents) || value.agents.length > 50) throw invalid('Company agents must be an array of up to 50 items.');
  if (!Array.isArray(value.connectors) || value.connectors.length > 100) throw invalid('Company connectors must be an array of up to 100 items.');
  if (!Array.isArray(value.packages) || value.packages.length > 5) throw invalid('Company packages must be an array of up to 5 items.');
  if (new Set(value.packages).size !== value.packages.length || value.packages.some((key) => !PRODUCT_KEYS.has(key))) {
    throw invalid('Company packages are invalid or duplicated.');
  }
  const agents = value.agents.map(normalizeAgent);
  const connectors = value.connectors.map(normalizeConnector);
  const workHistory = value.workHistory === undefined || value.workHistory === null ? [] : value.workHistory;
  if (!Array.isArray(workHistory) || workHistory.length > 50) throw invalid('Company work history is invalid.');
  const approvals = value.approvals === undefined || value.approvals === null ? [] : value.approvals;
  if (!Array.isArray(approvals) || approvals.length > 50) throw invalid('Company approvals are invalid.');
  const hierarchyObservable = value.hierarchyObservable === true;
  const company = {
    id: value.id,
    name: value.name.trim(),
    prefix: value.prefix?.trim() || null,
    status,
    packages: value.packages.map((key) => ({ key, label: PRODUCT_LABELS.get(key) })),
    agents,
    hierarchyObservable,
    auxiliaries: buildAuxiliaryHierarchy(agents, hierarchyObservable),
    connectors,
    workHistory: workHistory.map(normalizeWorkItem),
    approvals: approvals.map(normalizeApproval),
    costSummary: normalizeCostSummary(value.costSummary),
  };
  company.health = normalizeHealth(value.health, company);
  return company;
}

export async function loadOfficeSnapshot(filePath) {
  if (!filePath) {
    throw new OfficeSourceError('office-source-unconfigured', 'Office snapshot file is not configured.');
  }
  let raw;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch {
    throw new OfficeSourceError('office-source-unavailable', 'Office snapshot could not be read.');
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new OfficeSourceError('office-source-invalid', 'Office snapshot is not valid JSON.');
  }
  assertSecretless(parsed);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)
    || !isoDate(parsed.generatedAt) || !Array.isArray(parsed.companies) || parsed.companies.length > 1000) {
    throw new OfficeSourceError('office-source-invalid', 'Office snapshot header is invalid.');
  }
  const companies = parsed.companies.map(normalizeCompany);
  if (new Set(companies.map((company) => company.id)).size !== companies.length) {
    throw new OfficeSourceError('office-source-invalid', 'Office snapshot contains duplicate company ids.');
  }
  companies.sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));

  const summary = {
    companies: companies.length,
    agents: companies.reduce((total, company) => total + company.agents.length, 0),
    connectors: companies.reduce((total, company) => total + company.connectors.length, 0),
    packages: Object.fromEntries(PRODUCTS.map((product) => [product.key, 0])),
    health: { green: 0, yellow: 0, red: 0 },
  };
  for (const company of companies) {
    summary.health[company.health.status] += 1;
    for (const pkg of company.packages) summary.packages[pkg.key] += 1;
  }
  const plugins = Array.isArray(parsed.plugins)
    ? parsed.plugins
      .filter((plugin) => typeof plugin?.pluginKey === 'string' && /^[A-Za-z0-9._:-]{1,120}$/.test(plugin.pluginKey))
      .map((plugin) => ({
        pluginKey: plugin.pluginKey,
        status: typeof plugin.status === 'string' ? plugin.status.trim().slice(0, 40) : null,
        version: typeof plugin.version === 'string' ? plugin.version.trim().slice(0, 40) : null,
      }))
    : [];
  return { generatedAt: parsed.generatedAt, plugins, companies, summary };
}
