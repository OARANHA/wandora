import { readFile } from 'node:fs/promises';
import { PRODUCTS } from './clients.mjs';
import { buildAgentIdentityServices, normalizeIdentityServices } from './identity-services.mjs';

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
const IDENTITY_SOURCES = new Set(['core', 'paperclip', 'unknown']);
const BUNDLE_MODES = new Set(['managed', 'external']);
const INSTRUCTION_ORIGINS = new Set(['capabilities', 'plugin-managed', 'paperclip-bundle']);
const SIGNAL_KEY = /^[A-Za-z0-9._:-]{1,120}$/;
const TEST_COMPANY_MARKERS = /\b(canary|e2e|proof)\b/gi;

export function testCompanyMarkers(name) {
  if (typeof name !== 'string') return [];
  const matches = name.match(TEST_COMPANY_MARKERS) || [];
  return [...new Set(matches.map((marker) => marker.toLowerCase()))];
}

export function isTestCompanyName(name) {
  return testCompanyMarkers(name).length > 0;
}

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

function nullableBoolean(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'boolean') throw invalid(`${label} is invalid.`);
  return value;
}

function normalizePermissions(value) {
  if (value === undefined || value === null) return { canCreateAgents: null, canCreateSkills: null };
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('Agent permissions are invalid.');
  if (Object.keys(value).some((key) => !['canCreateAgents', 'canCreateSkills'].includes(key))) {
    throw invalid('Agent permissions contain unsupported fields.');
  }
  return {
    canCreateAgents: nullableBoolean(value.canCreateAgents, 'Agent canCreateAgents'),
    canCreateSkills: nullableBoolean(value.canCreateSkills, 'Agent canCreateSkills'),
  };
}

function normalizeAccess(value) {
  if (value === undefined || value === null) return { canAssignTasks: null, taskAssignSource: null };
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('Agent access is invalid.');
  if (Object.keys(value).some((key) => !['canAssignTasks', 'taskAssignSource'].includes(key))) {
    throw invalid('Agent access contains unsupported fields.');
  }
  if (!optionalString(value.taskAssignSource, 40, SIGNAL_KEY)) throw invalid('Agent task assignment source is invalid.');
  return {
    canAssignTasks: nullableBoolean(value.canAssignTasks, 'Agent canAssignTasks'),
    taskAssignSource: value.taskAssignSource?.trim() || null,
  };
}

function normalizeBudget(value) {
  if (value === undefined || value === null) return { monthlyCents: null, spentCents: null };
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('Agent budget is invalid.');
  if (Object.keys(value).some((key) => !['monthlyCents', 'spentCents'].includes(key))) {
    throw invalid('Agent budget contains unsupported fields.');
  }
  const cents = (raw, label) => {
    if (raw === undefined || raw === null) return null;
    if (!Number.isInteger(raw) || raw < 0 || raw > 1_000_000_000_000) throw invalid(`${label} is invalid.`);
    return raw;
  };
  return {
    monthlyCents: cents(value.monthlyCents, 'Agent monthly budget'),
    spentCents: cents(value.spentCents, 'Agent spent budget'),
  };
}

function normalizeSignals(value) {
  const empty = {
    mode: null, sector: null, runtimePending: null, reportsToRole: null,
    setupAdapterPending: false, pluginKey: null, agentKey: null,
  };
  if (value === undefined || value === null) return empty;
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('Agent signals are invalid.');
  const allowed = Object.keys(empty);
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw invalid('Agent signals contain unsupported fields.');
  for (const key of ['mode', 'sector', 'runtimePending', 'reportsToRole', 'pluginKey', 'agentKey']) {
    const max = key === 'runtimePending' || key === 'pluginKey' || key === 'agentKey' ? 120 : 80;
    if (!optionalString(value[key], max, SIGNAL_KEY)) throw invalid(`Agent signal ${key} is invalid.`);
  }
  if (value.setupAdapterPending !== undefined && typeof value.setupAdapterPending !== 'boolean') {
    throw invalid('Agent setup pending signal is invalid.');
  }
  return {
    mode: value.mode?.trim() || null,
    sector: value.sector?.trim() || null,
    runtimePending: value.runtimePending?.trim() || null,
    reportsToRole: value.reportsToRole?.trim() || null,
    setupAdapterPending: value.setupAdapterPending === true,
    pluginKey: value.pluginKey?.trim() || null,
    agentKey: value.agentKey?.trim() || null,
  };
}

function normalizeBundle(value) {
  const empty = { mode: null, entryFile: null, filePaths: [], hasFiles: false, entryText: null };
  if (value === undefined || value === null) return empty;
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('Agent instructions bundle is invalid.');
  if (Object.keys(value).some((key) => !['mode', 'entryFile', 'filePaths', 'hasFiles', 'entryText'].includes(key))) {
    throw invalid('Agent instructions bundle contains unsupported fields.');
  }
  if (value.mode !== undefined && value.mode !== null && !BUNDLE_MODES.has(value.mode)) {
    throw invalid('Agent instructions bundle mode is invalid.');
  }
  if (!optionalString(value.entryFile, 120, /^[A-Za-z0-9._/-]+$/)) throw invalid('Agent instructions bundle entry is invalid.');
  const filePaths = value.filePaths === undefined || value.filePaths === null ? [] : value.filePaths;
  if (!Array.isArray(filePaths) || filePaths.length > 20
    || filePaths.some((path) => typeof path !== 'string' || path.length > 160 || !/^[A-Za-z0-9._/-]+$/.test(path))) {
    throw invalid('Agent instructions bundle files are invalid.');
  }
  if (value.hasFiles !== undefined && typeof value.hasFiles !== 'boolean') throw invalid('Agent instructions bundle flag is invalid.');
  if (!optionalString(value.entryText, 4000)) throw invalid('Agent instructions bundle text is invalid.');
  return {
    mode: value.mode ?? null,
    entryFile: value.entryFile?.trim() || null,
    filePaths: [...new Set(filePaths)],
    hasFiles: value.hasFiles === true || filePaths.length > 0,
    entryText: value.entryText?.trim() || null,
  };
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
  if (!optionalString(value.instructionsOrigin, 40, SOURCE_KEY)) throw invalid('Agent instructions origin is invalid.');
  if (value.instructionsOrigin !== undefined && value.instructionsOrigin !== null
    && !INSTRUCTION_ORIGINS.has(value.instructionsOrigin.trim())) {
    throw invalid('Agent instructions origin is invalid.');
  }
  if (value.identitySource !== undefined && value.identitySource !== null && !IDENTITY_SOURCES.has(value.identitySource)) {
    throw invalid('Agent identity source is invalid.');
  }
  if (!optionalString(value.pauseReason, 60, SIGNAL_KEY)) throw invalid('Agent pause reason is invalid.');
  if (!optionalString(value.lastRunStatus, 40, SOURCE_KEY)) throw invalid('Agent last run status is invalid.');
  for (const field of ['lastHeartbeatAt', 'updatedAt']) {
    if (value[field] !== undefined && value[field] !== null && !isoDate(value[field])) {
      throw invalid(`Agent ${field} is invalid.`);
    }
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
    identitySource: value.identitySource ?? null,
    model: normalizeModel(value.model),
    keyCustody,
    instructions: value.instructions?.trim() || null,
    instructionsOrigin: value.instructionsOrigin?.trim() || null,
    lastHeartbeatAt: value.lastHeartbeatAt ?? null,
    updatedAt: value.updatedAt ?? null,
    lastRunStatus: value.lastRunStatus?.trim() || null,
    pauseReason: value.pauseReason?.trim() || null,
    permissions: normalizePermissions(value.permissions),
    access: normalizeAccess(value.access),
    budget: normalizeBudget(value.budget),
    signals: normalizeSignals(value.signals),
    bundle: normalizeBundle(value.bundle),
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
const SOURCE_LABELS = {
  core: 'Core / Wandora (funcionária visível)',
  paperclip: 'Paperclip (agente interno)',
  unknown: 'Origem não identificada na leitura',
};
const SOUL_ORIGIN_LABELS = {
  'core-mirror': 'Alma no Core/Wandora (resumo legível espelhado)',
  'paperclip-bundle': 'Pacote de instruções gerenciado no Paperclip',
  'paperclip-capabilities': 'Capacidades registradas no Paperclip',
  'paperclip-plugin': 'Identidade gerenciada por plugin no Paperclip',
  none: 'Sem instruções registradas na leitura',
};

function buildIdentitySheet(agent, agents, connectors, companyStatus, identityServices) {
  const source = agent.identitySource || (agent.reportsTo ? 'paperclip' : 'core');
  const kind = source === 'paperclip' ? 'internal' : source === 'core' ? 'visible' : 'unknown';
  const kindLabel = kind === 'internal' ? 'Agente interno' : kind === 'visible' ? 'Funcionária visível' : 'Origem não identificada';
  const manager = agent.reportsTo ? agents.find((candidate) => candidate.id === agent.reportsTo) : null;
  const soulText = agent.instructions || null;
  let soulOrigin = 'none';
  if (soulText) {
    if (source === 'paperclip' && agent.instructionsOrigin === 'paperclip-bundle') soulOrigin = 'paperclip-bundle';
    else if (source === 'paperclip' && agent.instructionsOrigin === 'plugin-managed') soulOrigin = 'paperclip-plugin';
    else if (source === 'paperclip') soulOrigin = 'paperclip-capabilities';
    else if (source === 'core') soulOrigin = 'core-mirror';
    else soulOrigin = 'unknown';
  }

  const can = [];
  const cannot = [];
  const addUnique = (list, text) => { if (text && !list.includes(text)) list.push(text); };
  const canCreate = agent.permissions.canCreateAgents;
  const canAssign = agent.access.canAssignTasks;
  const permissionsReadable = typeof canCreate === 'boolean' && typeof canAssign === 'boolean';
  if (canCreate === true) addUnique(can, 'Criar outros agentes');
  if (canCreate === false) addUnique(cannot, 'Criar outros agentes');
  if (canAssign === true) {
    addUnique(can, agent.access.taskAssignSource === 'simple_default'
      ? 'Atribuir tarefas (regra padrão do Paperclip para membro ativo)'
      : 'Atribuir tarefas');
  }
  if (canAssign === false) addUnique(cannot, 'Atribuir tarefas');
  if (!permissionsReadable) {
    addUnique(cannot, 'Permissões não legíveis na leitura (tratadas como negadas até nova coleta)');
  }
  if (agent.role === 'ceo') addUnique(can, 'Representar a empresa e assinar respostas');
  if (kind === 'internal') {
    addUnique(can, 'Executar trabalho interno supervisionado');
    addUnique(cannot, 'Falar com o cliente final ou enviar mensagens externas');
    addUnique(cannot, 'Aprovar em nome do dono');
  }

  const reviewFlags = [];
  if (kind === 'internal' && (canCreate === true || canAssign === true)) {
    reviewFlags.push({
      code: 'excess-permission-internal',
      message: 'Revisar permissões: setor interno supervisionado não deve criar agentes nem atribuir tarefas; isso passa pela Ana e pelo teto de auxiliares.',
    });
  }
  if (kind === 'internal' && canAssign === true && agent.access.taskAssignSource === 'simple_default') {
    reviewFlags.push({
      code: 'assign-simple-default-residual',
      message: 'Atribuir tarefas continua efetivo pela regra padrão de membro ativo do Paperclip (simple_default); remover exige patch upstream ou mudança de vínculo, não só o toggle de permissão.',
    });
  }
  if (!permissionsReadable) {
    reviewFlags.push({
      code: 'permission-unreadable',
      message: 'Permissão não legível na leitura; a ficha falha fechada e não presume permissão.',
    });
  }

  const reasons = [];
  if (agent.pauseReason === 'manual') reasons.push('Pausa manual no Paperclip');
  else if (agent.pauseReason === 'setup') reasons.push('Pausado: setup do adaptador pendente no Paperclip');
  else if (agent.pauseReason === 'budget') reasons.push('Pausado: orçamento mensal esgotado');
  else if (agent.pauseReason) reasons.push(`Pausado no Paperclip (${agent.pauseReason})`);
  else if (agent.status === 'paused') reasons.push('Pausado no Paperclip');
  if (agent.budget.monthlyCents === 0) reasons.push('Orçamento mensal de US$ 0,00 (sem verba alocada)');
  if (agent.signals.runtimePending === 'wandora_mastra_sector_binding') {
    reasons.push('Sem binding de setor no Core (runtime pendente)');
  } else if (agent.signals.runtimePending) {
    reasons.push(`Runtime pendente no Core: ${agent.signals.runtimePending}`);
  }
  if (agent.signals.setupAdapterPending) reasons.push('Sem motor configurado (setup do adaptador pendente)');
  if (agent.adapterType === 'process') reasons.push('Sem motor Wandora (adaptador process)');
  if (companyStatus === 'paused') reasons.push('Empresa pausada');
  if (agent.status === 'error') reasons.push('Agente em erro; verifique os logs no Paperclip');

  let stateKey = 'unknown';
  let stateLabel = 'Estado não identificado';
  if (agent.status === 'error') { stateKey = 'error'; stateLabel = 'Erro'; }
  else if (agent.status === 'archived') { stateKey = 'archived'; stateLabel = 'Arquivado'; }
  else if (agent.status === 'paused') {
    stateKey = agent.adapterType === 'process' ? 'paused-no-engine' : 'paused';
    stateLabel = agent.adapterType === 'process' ? 'Pausado · sem motor' : 'Pausado';
  } else if (agent.status === 'pending') { stateKey = 'pending'; stateLabel = 'Pendente'; }
  else if (agent.adapterType === 'wandora_mastra') {
    stateKey = 'active';
    stateLabel = agent.status === 'running' ? 'Ativo · executando' : 'Ativo · ocioso';
  } else {
    stateKey = 'no-engine';
    stateLabel = `Sem motor (${agent.adapterType || 'adaptador ausente'})`;
  }

  const activeConnectors = connectors
    .filter((connector) => connector.enabled && connector.status === 'active')
    .map((connector) => connector.name)
    .slice(0, 20);
  const pluginKeys = agent.signals.pluginKey ? [agent.signals.pluginKey] : [];

  return {
    kind,
    kindLabel,
    source,
    sourceLabel: SOURCE_LABELS[source] || SOURCE_LABELS.unknown,
    who: {
      name: agent.name,
      role: agent.role,
      title: agent.title,
      reportsTo: agent.reportsTo,
      reportsToName: manager?.name || null,
      reportsToLabel: manager
        ? `${manager.name} (${manager.title || manager.role || 'gestor'})`
        : agent.reportsTo ? 'gestor não encontrado na leitura' : 'sem gestor (funcionária raiz)',
    },
    soul: {
      text: soulText,
      hasText: Boolean(soulText),
      origin: soulOrigin,
      originLabel: SOUL_ORIGIN_LABELS[soulOrigin] || SOUL_ORIGIN_LABELS.none,
    },
    can,
    cannot,
    permissionReview: {
      needed: reviewFlags.length > 0,
      flags: reviewFlags,
    },
    tools: {
      connectors: activeConnectors,
      pluginKeys,
      note: 'Conexões e plugins ativos da empresa na leitura; vínculo individual por agente não é inferido.',
    },
    state: {
      key: stateKey,
      label: stateLabel,
      adapterType: agent.adapterType,
      reasons: reasons.slice(0, 8),
    },
    cost: {
      tokensTotal: agent.tokens?.total ?? 0,
      costCents: agent.costCents,
      budgetMonthlyCents: agent.budget.monthlyCents,
      spentMonthlyCents: agent.budget.spentCents,
    },
    activity: {
      lastHeartbeatAt: agent.lastHeartbeatAt,
      lastRunStatus: agent.lastRunStatus,
      updatedAt: agent.updatedAt,
      hasActivity: Boolean(agent.lastHeartbeatAt || agent.lastRunStatus),
    },
    services: buildAgentIdentityServices(identityServices, agent, kind),
  };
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
  if (degradedConnectors.length > 0) reasons.push(`${degradedConnectors.length} ${degradedConnectors.length === 1 ? 'conexão' : 'conexões'} com atenção`);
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
  const identityServices = normalizeIdentityServices(value.identityServices, agents);
  const connectors = value.connectors.map(normalizeConnector);
  const workHistory = value.workHistory === undefined || value.workHistory === null ? [] : value.workHistory;
  if (!Array.isArray(workHistory) || workHistory.length > 50) throw invalid('Company work history is invalid.');
  const approvals = value.approvals === undefined || value.approvals === null ? [] : value.approvals;
  if (!Array.isArray(approvals) || approvals.length > 50) throw invalid('Company approvals are invalid.');
  const hierarchyObservable = value.hierarchyObservable === true;
  const testMarkers = testCompanyMarkers(value.name);
  const company = {
    id: value.id,
    name: value.name.trim(),
    prefix: value.prefix?.trim() || null,
    status,
    test: testMarkers.length > 0,
    testMarkers,
    packages: value.packages.map((key) => ({ key, label: PRODUCT_LABELS.get(key) })),
    agents,
    hierarchyObservable,
    identityServices,
    auxiliaries: buildAuxiliaryHierarchy(agents, hierarchyObservable),
    connectors,
    workHistory: workHistory.map(normalizeWorkItem),
    approvals: approvals.map(normalizeApproval),
    costSummary: normalizeCostSummary(value.costSummary),
  };
  for (const agent of company.agents) {
    agent.identity = buildIdentitySheet(agent, company.agents, company.connectors, company.status, company.identityServices);
  }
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

  const summarize = (list) => {
    const totals = {
      companies: list.length,
      agents: list.reduce((total, company) => total + company.agents.length, 0),
      connectors: list.reduce((total, company) => total + company.connectors.length, 0),
      health: { green: 0, yellow: 0, red: 0 },
    };
    for (const company of list) totals.health[company.health.status] += 1;
    return totals;
  };
  const summary = {
    companies: companies.length,
    agents: companies.reduce((total, company) => total + company.agents.length, 0),
    connectors: companies.reduce((total, company) => total + company.connectors.length, 0),
    packages: Object.fromEntries(PRODUCTS.map((product) => [product.key, 0])),
    health: { green: 0, yellow: 0, red: 0 },
    real: summarize(companies.filter((company) => !company.test)),
    test: summarize(companies.filter((company) => company.test)),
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
