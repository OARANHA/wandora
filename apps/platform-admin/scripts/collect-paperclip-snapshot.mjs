#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  ACTION_REQUEST_APPROVAL_TYPE,
  ACTION_REQUEST_TOOLS,
  actionFields,
  actionSummary,
  parseActionAuditEvents,
  parseCanonicalArguments,
  parsePendingActionRequestItem,
  resolveActionToolFromAudit,
} from '../src/paperclip-action-requests.mjs';

const SAFE_MODEL_PROVIDER = /^[a-z][a-z0-9_-]{1,40}$/;
const SAFE_MODEL_ID = /^[A-Za-z0-9._/-]{1,160}$/;
const SAFE_IDENTITY = /^[A-Za-z0-9._-]{1,80}$/;
const SAFE_SOURCE = /^[A-Za-z0-9._:-]{1,120}$/;
const FORBIDDEN_KEYS = new Set(['secretId', 'accessToken', 'refreshToken', 'refresh_token', 'access_token', 'apiKey', 'password', 'authorization', 'secret']);
const FINANCIAL_PATTERN = /stripe|pagamento|payment|invoice|fatura|charge|cobran|refund|reembol|billing|finance|pre[cç]o|price|subscription|assinatura|transfer|pix|cart[aã]o|bank/i;

function agentModel(agent) {
  const raw = agent?.adapterConfig?.model;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const providerId = raw.providerId;
  const modelId = raw.modelId;
  if (typeof providerId !== 'string' || !SAFE_MODEL_PROVIDER.test(providerId)) return null;
  if (typeof modelId !== 'string' || !SAFE_MODEL_ID.test(modelId)) return null;
  return { providerId, modelId, source: 'agent' };
}

function agentKeyCustody(agent) {
  if (agent?.adapterType !== 'wandora_mastra') return 'not_applicable';
  const binding = agent?.adapterConfig?.env?.WANDORA_MODEL_API_KEY;
  return binding && typeof binding === 'object' && binding.type === 'secret_ref'
    ? 'paperclip_secret_ref'
    : 'missing';
}

function agentSoul(agent) {
  if (typeof agent?.capabilities === 'string' && agent.capabilities.trim()) {
    return { text: agent.capabilities.trim().slice(0, 4000), origin: 'capabilities' };
  }
  const managed = agent?.metadata?.pluginManagedAgent?.instructions;
  if (typeof managed === 'string' && managed.trim()) {
    return { text: managed.trim().slice(0, 4000), origin: 'plugin-managed' };
  }
  return { text: null, origin: null };
}

const safeKey = (value, max = 120) => (
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max
  && /^[A-Za-z0-9._:-]+$/.test(value.trim())
    ? value.trim()
    : null
);
const nullableBoolean = (value) => (typeof value === 'boolean' ? value : null);
const finiteCents = (value) => {
  const numeric = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return Number.isFinite(numeric) && numeric >= 0 && numeric <= 1_000_000_000_000 ? Math.round(numeric) : null;
};

function agentPermissions(agent) {
  const permissions = agent?.permissions && typeof agent.permissions === 'object' && !Array.isArray(agent.permissions)
    ? agent.permissions
    : {};
  return {
    canCreateAgents: nullableBoolean(permissions.canCreateAgents),
    canCreateSkills: nullableBoolean(permissions.canCreateSkills),
  };
}

function agentAccess(detail) {
  const access = detail?.access && typeof detail.access === 'object' && !Array.isArray(detail.access)
    ? detail.access
    : null;
  return {
    canAssignTasks: nullableBoolean(access?.canAssignTasks),
    taskAssignSource: safeKey(access?.taskAssignSource, 40),
  };
}

function agentBudget(agent) {
  return {
    monthlyCents: finiteCents(agent?.budgetMonthlyCents),
    spentCents: finiteCents(agent?.spentMonthlyCents),
  };
}

function agentSignals(agent) {
  const metadata = agent?.metadata && typeof agent.metadata === 'object' && !Array.isArray(agent.metadata)
    ? agent.metadata
    : {};
  const pluginManaged = metadata.pluginManagedAgent && typeof metadata.pluginManagedAgent === 'object'
    ? metadata.pluginManagedAgent
    : null;
  const managedResource = metadata.paperclipManagedResource && typeof metadata.paperclipManagedResource === 'object'
    ? metadata.paperclipManagedResource
    : null;
  return {
    mode: safeKey(metadata.mode, 40),
    sector: safeKey(metadata.sector, 40),
    runtimePending: safeKey(metadata.runtimePending, 120),
    reportsToRole: safeKey(metadata.reportsToRole, 80),
    setupAdapterPending: metadata.setupAdapterPending === true,
    pluginKey: safeKey(pluginManaged?.pluginKey ?? managedResource?.pluginKey, 120),
    agentKey: safeKey(pluginManaged?.agentKey ?? managedResource?.resourceKey, 120),
  };
}

function agentBundle(bundle, entryText = null) {
  const files = Array.isArray(bundle?.files) ? bundle.files : [];
  const filePaths = [...new Set(files
    .map((file) => file?.path)
    .filter((path) => typeof path === 'string' && /^[A-Za-z0-9._/-]{1,160}$/.test(path)))]
    .slice(0, 20);
  return {
    mode: bundle?.mode === 'managed' || bundle?.mode === 'external' ? bundle.mode : null,
    entryFile: typeof bundle?.entryFile === 'string' && /^[A-Za-z0-9._/-]{1,120}$/.test(bundle.entryFile)
      ? bundle.entryFile
      : null,
    filePaths,
    hasFiles: filePaths.length > 0,
    entryText: typeof entryText === 'string' && entryText.trim() ? entryText.trim().slice(0, 4000) : null,
  };
}

function normalizeAgents(value) {
  const list = Array.isArray(value) ? value : Array.isArray(value?.agents) ? value.agents : [];
  const valid = list
    .filter((agent) => SAFE_IDENTITY.test(agent?.id ?? '') && typeof agent?.name === 'string' && agent.name.trim());
  const hierarchyObservable = list.length === valid.length
    && valid.every((agent) => Object.prototype.hasOwnProperty.call(agent, 'reportsTo')
      && (agent.reportsTo === null || agent.reportsTo === undefined
        || (typeof agent.reportsTo === 'string' && SAFE_IDENTITY.test(agent.reportsTo))));
  const agents = valid.map((agent) => {
    const soul = agentSoul(agent);
    const hasReportsTo = Object.prototype.hasOwnProperty.call(agent, 'reportsTo');
    return {
      id: agent.id,
      name: agent.name.trim(),
      title: typeof agent.title === 'string' ? agent.title.trim().slice(0, 120) : null,
      role: typeof agent.role === 'string' ? agent.role.trim().slice(0, 80) : null,
      status: typeof agent.status === 'string' ? agent.status : 'unknown',
      adapterType: typeof agent.adapterType === 'string' ? agent.adapterType.slice(0, 80) : null,
      reportsTo: typeof agent.reportsTo === 'string' && SAFE_IDENTITY.test(agent.reportsTo) ? agent.reportsTo : null,
      identitySource: hasReportsTo ? (agent.reportsTo ? 'paperclip' : 'core') : 'unknown',
      model: agentModel(agent),
      keyCustody: agentKeyCustody(agent),
      instructions: soul.text,
      instructionsOrigin: soul.origin,
      lastHeartbeatAt: typeof agent.lastHeartbeatAt === 'string' && !Number.isNaN(Date.parse(agent.lastHeartbeatAt))
        ? agent.lastHeartbeatAt
        : null,
      updatedAt: typeof agent.updatedAt === 'string' && !Number.isNaN(Date.parse(agent.updatedAt))
        ? agent.updatedAt
        : null,
      pauseReason: safeKey(agent.pauseReason, 60),
      permissions: agentPermissions(agent),
      access: agentAccess(null),
      budget: agentBudget(agent),
      signals: agentSignals(agent),
      bundle: agentBundle(null),
    };
  });
  return { agents, hierarchyObservable };
}

function connectorSource(connection) {
  const raw = connection?.config?.sourceTemplateKey ?? connection?.sourceTemplateKey;
  return typeof raw === 'string' && SAFE_SOURCE.test(raw) ? raw : null;
}

function connectorMethod(connection) {
  const raw = connection?.config?.connectionMethodKey
    ?? connection?.transportConfig?.connectionMethodKey
    ?? connection?.connectionMethodKey;
  return typeof raw === 'string' && SAFE_SOURCE.test(raw) ? raw : null;
}

function normalizeConnections(value) {
  const list = Array.isArray(value) ? value : Array.isArray(value?.connections) ? value.connections : [];
  return list
    .filter((connection) => SAFE_IDENTITY.test(connection?.id ?? '') && typeof connection?.name === 'string' && connection.name.trim())
    .map((connection) => ({
      id: connection.id,
      name: connection.name.trim(),
      status: typeof connection.status === 'string' ? connection.status : 'unknown',
      enabled: connection.enabled === true,
      source: connectorSource(connection),
      method: connectorMethod(connection),
      installedAgents: Number.isInteger(connection.installedAgents) ? connection.installedAgents : null,
      askFirstTools: Number.isInteger(connection.askFirstTools) ? connection.askFirstTools : null,
    }));
}

function companyPackages(companyStatus, connections) {
  const packages = companyStatus === 'archived' ? [] : ['funcionario-digital'];
  const hasElus360 = connections.some(
    (connection) => connection.enabled
      && connection.status === 'active'
      && (/elus360/i.test(connection.name) || (connection.source && /elus360/i.test(connection.source))),
  );
  if (hasElus360) packages.push('elus360');
  return packages;
}

function stripSecrets(value, depth = 0) {
  if (depth > 8 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => stripSecrets(item, depth + 1));
  const result = {};
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    result[key] = stripSecrets(child, depth + 1);
  }
  return result;
}

function normalizeWorkHistory(payload, agents) {
  const list = Array.isArray(payload) ? payload : Array.isArray(payload?.issues) ? payload.issues : [];
  const names = new Map(agents.map((agent) => [agent.id, agent.name]));
  return list
    .filter((issue) => SAFE_IDENTITY.test(issue?.id ?? '') && typeof issue?.title === 'string' && issue.title.trim())
    .slice(0, 25)
    .map((issue) => ({
      id: issue.id,
      identifier: typeof issue.identifier === 'string' ? issue.identifier.slice(0, 40) : null,
      title: issue.title.trim().slice(0, 300),
      status: typeof issue.status === 'string' ? issue.status.slice(0, 40) : null,
      assigneeAgentId: typeof issue.assigneeAgentId === 'string' ? issue.assigneeAgentId : null,
      assigneeName: typeof issue.assigneeAgentId === 'string' ? names.get(issue.assigneeAgentId) ?? null : null,
      createdAt: typeof issue.createdAt === 'string' ? issue.createdAt : null,
      startedAt: typeof issue.startedAt === 'string' ? issue.startedAt : null,
      completedAt: typeof issue.completedAt === 'string' ? issue.completedAt : null,
      updatedAt: typeof issue.updatedAt === 'string' ? issue.updatedAt : null,
    }));
}

function normalizeApprovals(payload) {
  const list = Array.isArray(payload) ? payload : Array.isArray(payload?.approvals) ? payload.approvals : [];
  return list
    .filter((approval) => SAFE_IDENTITY.test(approval?.id ?? ''))
    .slice(0, 25)
    .map((approval) => {
      const payloadText = approval.payload ? JSON.stringify(stripSecrets(approval.payload)).slice(0, 560) : '';
      const title = typeof approval.payload?.title === 'string'
        ? approval.payload.title.slice(0, 300)
        : typeof approval.payload?.toolName === 'string'
          ? `Escrita pendente: ${approval.payload.toolName}`.slice(0, 300)
          : `Aprovação pendente (${typeof approval.type === 'string' ? approval.type : 'approval'})`;
      const summary = payloadText || null;
      const text = `${title} ${summary ?? ''} ${approval.type ?? ''}`;
      return {
        id: approval.id,
        type: typeof approval.type === 'string' ? approval.type.slice(0, 60) : null,
        status: typeof approval.status === 'string' ? approval.status : 'pending',
        title,
        summary,
        requestedByAgentId: typeof approval.requestedByAgentId === 'string' ? approval.requestedByAgentId : null,
        createdAt: typeof approval.createdAt === 'string' ? approval.createdAt : null,
        financial: FINANCIAL_PATTERN.test(text),
      };
    });
}

function normalizeActionRequests(payload, auditPayload, approvalsPayload, companyId) {
  const list = Array.isArray(payload?.actionRequests) ? payload.actionRequests : [];
  const auditEvents = Array.isArray(auditPayload?.events) ? auditPayload.events : [];
  const auditMap = parseActionAuditEvents(auditEvents);
  const approvalsList = Array.isArray(approvalsPayload)
    ? approvalsPayload
    : Array.isArray(approvalsPayload?.approvals) ? approvalsPayload.approvals : [];
  const formalActionIds = new Set();
  for (const approval of approvalsList) {
    const actionId = approval?.payload?.actionRequestId;
    if (typeof actionId === 'string' && SAFE_IDENTITY.test(actionId)) formalActionIds.add(actionId);
  }
  const seen = new Set();
  const items = [];
  for (const item of list) {
    const parsed = parsePendingActionRequestItem(item, companyId);
    if (!parsed || formalActionIds.has(parsed.id) || seen.has(parsed.id)) continue;
    const resolved = resolveActionToolFromAudit(auditMap, parsed.id);
    if (!resolved) continue;
    const args = parseCanonicalArguments(parsed.canonicalArgumentsSummary);
    const fields = args ? actionFields(resolved.toolName, args) : [];
    const summary = fields.length > 0 ? actionSummary(resolved.toolName, args) : null;
    const meta = ACTION_REQUEST_TOOLS[resolved.toolName];
    seen.add(parsed.id);
    items.push({
      id: parsed.id,
      type: ACTION_REQUEST_APPROVAL_TYPE,
      status: 'pending',
      title: meta.label.slice(0, 300),
      summary,
      requestedByAgentId: parsed.requestedByAgentId,
      createdAt: parsed.createdAt,
      financial: false,
    });
  }
  return items;
}

function costSummary(dashboard, agents, approvals) {
  const tokensTotal = agents.reduce((total, agent) => total + (agent.tokens?.total ?? 0), 0);
  const costTotalCents = agents.reduce((total, agent) => total + (agent.costCents ?? 0), 0);
  const unpricedAgents = agents.filter((agent) => (agent.tokens?.total ?? 0) > 0 && (agent.costCents ?? 0) === 0).length;
  return {
    monthSpendCents: Number.isInteger(dashboard?.costs?.monthSpendCents) ? dashboard.costs.monthSpendCents : 0,
    monthBudgetCents: Number.isInteger(dashboard?.costs?.monthBudgetCents) ? dashboard.costs.monthBudgetCents : 0,
    tokensTotal,
    costTotalCents,
    unpricedAgents,
    openTasks: Number.isInteger(dashboard?.tasks?.open) ? dashboard.tasks.open : 0,
    doneTasks: Number.isInteger(dashboard?.tasks?.done) ? dashboard.tasks.done : 0,
    pendingApprovals: Number.isInteger(dashboard?.pendingApprovals) ? dashboard.pendingApprovals : approvals.length,
  };
}

export async function collectPaperclipSnapshot({
  apiBase,
  token,
  fetchImpl = fetch,
  clients = [],
  now = () => new Date(),
}) {
  if (typeof apiBase !== 'string' || !apiBase.trim()) throw new Error('Paperclip API base is required.');
  if (typeof token !== 'string' || token.trim().length < 8) throw new Error('Paperclip operator token is required.');
  const base = apiBase.replace(/\/+$/, '');

  const get = async (path, { optional = false } = {}) => {
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      if (optional) return null;
      throw error;
    }
    if (optional && response.status === 404) return null;
    if (!response.ok) throw new Error(`Paperclip API ${path} returned HTTP ${response.status}.`);
    return response.json();
  };

  const [companiesPayload, pluginsPayload] = await Promise.all([
    get('/api/companies'),
    get('/api/plugins', { optional: true }),
  ]);
  const pluginList = Array.isArray(pluginsPayload) ? pluginsPayload : Array.isArray(pluginsPayload?.plugins) ? pluginsPayload.plugins : [];
  const plugins = pluginList
    .filter((plugin) => typeof plugin?.pluginKey === 'string' && /^[A-Za-z0-9._:-]{1,120}$/.test(plugin.pluginKey))
    .slice(0, 100)
    .map((plugin) => ({
      pluginKey: plugin.pluginKey,
      status: typeof plugin.status === 'string' ? plugin.status.slice(0, 40) : null,
      version: typeof plugin.version === 'string' ? plugin.version.slice(0, 40) : null,
    }));
  const companiesList = Array.isArray(companiesPayload)
    ? companiesPayload
    : Array.isArray(companiesPayload?.companies) ? companiesPayload.companies : [];
  const companies = [];
  for (const company of companiesList) {
    if (!SAFE_IDENTITY.test(company?.id ?? '') || typeof company?.name !== 'string' || !company.name.trim()) continue;
    const companyId = encodeURIComponent(company.id);
    const [agentsPayload, connectionsPayload, issuesPayload, dashboardPayload, approvalsPayload, actionRequestsPayload, auditPayload] = await Promise.all([
      get(`/api/companies/${companyId}/agents`),
      get(`/api/companies/${companyId}/tools/connections`),
      get(`/api/companies/${companyId}/issues?limit=25`, { optional: true }),
      get(`/api/companies/${companyId}/dashboard`, { optional: true }),
      get(`/api/companies/${companyId}/approvals?status=pending`, { optional: true }),
      get(`/api/companies/${companyId}/tools/action-requests?status=pending`, { optional: true }),
      get(`/api/tool-gateway/audit?companyId=${companyId}&outcome=asked_first&limit=100&window=all`, { optional: true }),
    ]);
    const { agents, hierarchyObservable } = normalizeAgents(agentsPayload);
    const [runtimeStates, agentDetails, agentBundles] = await Promise.all([
      Promise.all(agents.map((agent) => (
        get(`/api/agents/${encodeURIComponent(agent.id)}/runtime-state`, { optional: true })
      ))),
      Promise.all(agents.map((agent) => (
        get(`/api/agents/${encodeURIComponent(agent.id)}`, { optional: true })
      ))),
      Promise.all(agents.map((agent) => (
        get(`/api/agents/${encodeURIComponent(agent.id)}/instructions-bundle`, { optional: true })
      ))),
    ]);
    for (let index = 0; index < agents.length; index += 1) {
      const state = runtimeStates[index];
      if (state && typeof state === 'object') {
        const input = Number.isInteger(state.totalInputTokens) && state.totalInputTokens > 0 ? state.totalInputTokens : 0;
        const output = Number.isInteger(state.totalOutputTokens) && state.totalOutputTokens > 0 ? state.totalOutputTokens : 0;
        const cached = Number.isInteger(state.totalCachedInputTokens) && state.totalCachedInputTokens > 0 ? state.totalCachedInputTokens : 0;
        agents[index].tokens = { input, output, cached, total: input + output };
        agents[index].costCents = Number.isInteger(state.totalCostCents) && state.totalCostCents >= 0 ? state.totalCostCents : null;
        agents[index].lastRunStatus = typeof state.lastRunStatus === 'string' ? state.lastRunStatus : null;
      }
      const detail = agentDetails[index] && typeof agentDetails[index] === 'object' ? agentDetails[index] : null;
      if (detail) {
        agents[index].permissions = agentPermissions(detail);
        agents[index].access = agentAccess(detail);
        agents[index].budget = agentBudget(detail);
        const pauseReason = safeKey(detail.pauseReason, 60);
        if (pauseReason) agents[index].pauseReason = pauseReason;
        if (typeof detail.updatedAt === 'string' && !Number.isNaN(Date.parse(detail.updatedAt))) {
          agents[index].updatedAt = detail.updatedAt;
        }
        agents[index].signals = agentSignals(detail);
      }
      const bundle = agentBundle(agentBundles[index]);
      if (bundle.entryFile && bundle.filePaths.includes(bundle.entryFile)) {
        const filePayload = await get(
          `/api/agents/${encodeURIComponent(agents[index].id)}/instructions-bundle/file?path=${encodeURIComponent(bundle.entryFile)}`,
          { optional: true },
        );
        const content = typeof filePayload?.content === 'string' ? filePayload.content : null;
        if (content && content.trim()) {
          bundle.entryText = content.trim().slice(0, 4000);
          agents[index].instructions = bundle.entryText;
          agents[index].instructionsOrigin = 'paperclip-bundle';
        }
      }
      agents[index].bundle = bundle;
    }
    const connectors = normalizeConnections(connectionsPayload);
    const workHistory = normalizeWorkHistory(issuesPayload, agents);
    const approvals = normalizeApprovals(approvalsPayload);
    const actionApprovals = normalizeActionRequests(actionRequestsPayload, auditPayload, approvalsPayload, company.id);
    const allApprovals = [...approvals, ...actionApprovals];
    const status = typeof company.status === 'string' ? company.status : 'active';
    companies.push({
      id: company.id,
      name: company.name.trim(),
      prefix: typeof company.issuePrefix === 'string' ? company.issuePrefix : null,
      status,
      packages: companyPackages(status, connectors),
      agents,
      hierarchyObservable,
      connectors,
      workHistory,
      approvals: allApprovals,
      costSummary: costSummary(dashboardPayload, agents, allApprovals),
    });
  }
  companies.sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
  return {
    generatedAt: now().toISOString(),
    clients,
    plugins,
    companies,
  };
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith('--')) continue;
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${key}.`);
    args[key.slice(2)] = value;
    index += 1;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiBase = args['api-base'] ?? process.env.PAPERCLIP_API_BASE ?? 'http://127.0.0.1:3100';
  let token = process.env.PAPERCLIP_API_TOKEN?.trim();
  if (!token && args['auth-file']) {
    const auth = JSON.parse(await readFile(args['auth-file'], 'utf8'));
    const credentials = auth?.credentials ?? {};
    const match = Object.entries(credentials).find(([url]) => url.replace(/\/+$/, '') === apiBase.replace(/\/+$/, ''));
    token = match?.[1]?.token;
  }
  if (!token) throw new Error('Provide PAPERCLIP_API_TOKEN or --auth-file with credentials for the API base.');
  let clients = [];
  if (args['clients-file']) {
    const existing = JSON.parse(await readFile(args['clients-file'], 'utf8'));
    if (Array.isArray(existing.clients)) clients = existing.clients;
  }
  const snapshot = await collectPaperclipSnapshot({ apiBase, token, clients });
  process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'snapshot collection failed'}\n`);
    process.exit(1);
  });
}
