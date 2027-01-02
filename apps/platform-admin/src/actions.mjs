import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { appendAudit, buildAuditEntry, normalizeAuditActor } from './audit.mjs';
import { Elus360JournalError, prepareElus360JournalEvent } from './elus360-journal.mjs';
import { allowedConnectionMethods, ELUS360_SLUG, ELUS360_TOOLS, findPackage, PACKAGE_IDS } from './packages.mjs';
import { readPackageAssignments, writePackageAssignment } from './package-store.mjs';
import { createElus360CheckoutSession, createElus360PaymentLink, loadElus360TestPriceContext, provisioningMetadata, StripeSourceError } from './stripe.mjs';
import {
  actionFields,
  parseActionAuditEvents,
  parseCanonicalArguments,
  parsePendingActionRequestItem,
  resolveActionToolFromAudit,
} from './paperclip-action-requests.mjs';

export const ALLOWED_MODELS = [
  { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1017' },
  { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
  { providerId: 'mistral', modelId: 'mistral-small-2603' },
];

const MODEL_ALLOWLIST = new Set(ALLOWED_MODELS.map((model) => `${model.providerId}/${model.modelId}`));
const IDENTITY = /^[A-Za-z0-9._-]{1,80}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HIRE_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const HIRE_CONTROL = /[\u0000-\u001f\u007f]/;
const cleanHireText = (value, min, max) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max || HIRE_CONTROL.test(trimmed)) return null;
  return trimmed;
};
const FINANCIAL_PATTERN = /stripe|pagamento|payment|invoice|fatura|charge|cobran|refund|reembol|billing|finance|pre[cç]o|price|subscription|assinatura|transfer|pix|cart[aã]o|bank/i;
const ELUS360_BRIDGE_SECRET_KEY = 'wandora.elus360.bridge-token';

export class ActionError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = 'ActionError';
    this.code = code;
    this.status = status;
  }
}

const isAllowedModel = (providerId, modelId) => MODEL_ALLOWLIST.has(`${providerId}/${modelId}`);

const POLICY_SELECTOR_FIELDS = Object.freeze([
  ['catalogEntryId', 'catalogEntryIds', 'catalogEntryId'],
  ['toolName', 'toolNames', 'toolName'],
  ['riskLevel', 'riskLevels', 'riskLevel'],
  ['connectionId', 'connectionIds', 'connectionId'],
  ['applicationId', 'applicationIds', 'applicationId'],
]);
const KNOWN_POLICY_SELECTOR_KEYS = new Set(POLICY_SELECTOR_FIELDS.flatMap(([single, many]) => [single, many]));
const CONNECTOR_RISK_LEVELS = new Set(['read', 'write', 'destructive']);

function connectionSourceKey(connection) {
  const raw = connection?.config?.sourceTemplateKey
    ?? connection?.transportConfig?.sourceTemplateKey
    ?? connection?.sourceTemplateKey
    ?? null;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

function connectionMethodKey(connection) {
  const raw = connection?.config?.connectionMethodKey
    ?? connection?.transportConfig?.connectionMethodKey
    ?? connection?.connectionMethodKey
    ?? null;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

function policyMatchesEntry(policy, entry, context) {
  const selector = policy?.selectors && typeof policy.selectors === 'object' && !Array.isArray(policy.selectors)
    ? policy.selectors
    : {};
  const config = policy?.config && typeof policy.config === 'object' && !Array.isArray(policy.config)
    ? policy.config
    : {};
  const values = {
    catalogEntryId: entry.catalogEntryId ?? entry.id ?? null,
    toolName: entry.toolName ?? entry.name ?? null,
    riskLevel: entry.riskLevel ?? null,
    connectionId: context.connectionId ?? null,
    applicationId: context.applicationId ?? null,
  };
  for (const [single, many, valueKey] of POLICY_SELECTOR_FIELDS) {
    let singleValue = selector[single];
    if ((singleValue === undefined || singleValue === null || singleValue === '')
      && single === 'catalogEntryId') {
      singleValue = config.catalogEntryId;
    }
    const manyValues = Array.isArray(selector[many])
      ? selector[many].filter((value) => typeof value === 'string' && value.trim().length > 0)
      : [];
    const hasSingle = typeof singleValue === 'string' && singleValue.trim().length > 0;
    if (!hasSingle && manyValues.length === 0) continue;
    const actual = values[valueKey];
    if (hasSingle && actual !== singleValue) return false;
    if (manyValues.length > 0 && !manyValues.includes(actual)) return false;
  }
  for (const [key, raw] of Object.entries(selector)) {
    if (KNOWN_POLICY_SELECTOR_KEYS.has(key)) continue;
    if (raw === null || raw === undefined) continue;
    if (typeof raw === 'string' && raw.trim() === '') continue;
    if (Array.isArray(raw) && raw.length === 0) continue;
    if (typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).length === 0) continue;
    // Selector fora do contexto verificado (ex.: agente específico) não conta como guarda universal.
    return false;
  }
  return true;
}

function policyOrder(left, right) {
  const priority = (left?.priority ?? 100) - (right?.priority ?? 100);
  if (priority !== 0) return priority;
  return (Date.parse(left?.createdAt ?? '') || 0) - (Date.parse(right?.createdAt ?? '') || 0);
}

function effectivePolicyGuard(policies, entry, context) {
  const matching = policies
    .filter((policy) => policy && policy.enabled !== false
      && !(policy.config && typeof policy.config === 'object' && policy.config.source === 'connection_intent')
      && !(policy.conditions && typeof policy.conditions === 'object' && Object.keys(policy.conditions).length > 0)
      && policyMatchesEntry(policy, entry, context))
    .sort(policyOrder);
  const block = matching.find((policy) => policy.policyType === 'block');
  if (block) return { guarded: true, guard: 'block', policyId: block.id ?? null };
  if (entry.riskLevel === 'read') return { guarded: true, guard: 'read', policyId: null };
  if (entry.riskLevel === 'destructive') return { guarded: false };
  for (const policy of matching) {
    if (policy.policyType === 'require_approval') {
      return { guarded: true, guard: 'require_approval', policyId: policy.id ?? null };
    }
    if (policy.policyType === 'allow' || policy.policyType === 'trust_rule') return { guarded: false };
  }
  return { guarded: false };
}

function normalizeConnectorCatalog(payload) {
  const entries = Array.isArray(payload) ? payload : Array.isArray(payload?.catalog) ? payload.catalog : null;
  if (!entries) throw new ActionError('connector-catalog-invalid', 409, 'Catálogo da conexão inválido no sistema.');
  if (entries.length === 0) {
    throw new ActionError('connector-catalog-empty', 409, 'Catálogo da conexão vazio; atualize o catálogo no sistema antes de ligar.');
  }
  const seen = new Set();
  const list = [];
  for (const entry of entries) {
    const rawName = entry?.toolName ?? entry?.name;
    const toolName = typeof rawName === 'string' ? rawName.trim() : '';
    if (!toolName) throw new ActionError('connector-catalog-invalid', 409, 'Ferramenta sem nome no catálogo da conexão.');
    if (seen.has(toolName)) throw new ActionError('connector-catalog-invalid', 409, 'Catálogo da conexão com ferramenta duplicada.');
    const riskRaw = entry?.riskLevel;
    if (!CONNECTOR_RISK_LEVELS.has(riskRaw)) {
      throw new ActionError('connector-catalog-invalid', 409, 'Ferramenta com risco inválido no catálogo da conexão.');
    }
    const destructive = riskRaw === 'destructive' || entry?.isDestructive === true;
    const item = {
      id: typeof entry?.id === 'string' && entry.id ? entry.id : (typeof entry?.catalogEntryId === 'string' && entry.catalogEntryId ? entry.catalogEntryId : null),
      toolName,
      riskLevel: destructive ? 'destructive' : riskRaw,
    };
    seen.add(toolName);
    list.push(item);
  }
  return list;
}

function requireOperatorActor(actor) {
  try {
    return normalizeAuditActor(actor);
  } catch {
    throw new ActionError('invalid-actor', 403, 'Ator do operador inválido: subject e email são obrigatórios.');
  }
}

function toolGatewayApproval(approval) {
  if (approval?.type !== 'request_board_approval') return null;
  const payload = approval.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  if (payload.source !== 'tool_gateway') return null;
  const actionRequestId = typeof payload.actionRequestId === 'string' && IDENTITY.test(payload.actionRequestId)
    ? payload.actionRequestId
    : null;
  const companyId = typeof approval.companyId === 'string' && IDENTITY.test(approval.companyId)
    ? approval.companyId
    : null;
  return { actionRequestId, companyId };
}

export function isFinancialApproval(approval) {
  const text = JSON.stringify({
    type: approval?.type,
    title: approval?.title,
    summary: approval?.summary,
    payload: approval?.payload,
  });
  return approval?.financial === true || FINANCIAL_PATTERN.test(text);
}

export function createActionService({ apiBase, getToken, auditFile, stripe = null, dataDir = null, elus360ActivationStateFile = null, elusBridgeToken = null, fetchImpl = fetch, now = () => new Date() }) {
  const base = String(apiBase).replace(/\/+$/, '');

  const request = async (method, path, body, { allowNotFound = false } = {}) => {
    const token = typeof getToken === 'function' ? await getToken() : null;
    if (!token) throw new ActionError('paperclip-auth-unavailable', 503, 'Token de operador do Paperclip indisponível.');
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ActionError('paperclip-unavailable', 502, 'Paperclip não respondeu.');
    }
    if (allowNotFound && response.status === 404) return null;
    let payload = null;
    try { payload = await response.json(); } catch { payload = null; }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new ActionError('paperclip-auth-failed', 502, 'Paperclip recusou a identidade de operador.');
      }
      if (response.status === 404) throw new ActionError('not-found', 404, 'Recurso não encontrado no Paperclip.');
      const message = typeof payload?.error === 'string' ? payload.error.slice(0, 200) : `HTTP ${response.status}`;
      throw new ActionError('paperclip-rejected', response.status >= 400 && response.status < 500 ? 409 : 502, message);
    }
    return payload;
  };

  const ensureElus360BridgeSecret = async (companyId) => {
    if (typeof elusBridgeToken !== 'string' || elusBridgeToken.length < 24) {
      throw new ActionError('bridge-token-unavailable', 503, 'Segredo do bridge ELUS360 não configurado.');
    }
    let secretsPayload;
    try {
      secretsPayload = await request('GET', `/api/companies/${companyId}/secrets`);
    } catch (error) {
      if (error instanceof ActionError) {
        throw new ActionError('bridge-secret-custody-failed', 502, 'Não foi possível consultar os segredos da empresa no Paperclip.');
      }
      throw error;
    }
    const secrets = Array.isArray(secretsPayload)
      ? secretsPayload
      : (secretsPayload && typeof secretsPayload === 'object' && Array.isArray(secretsPayload.secrets) ? secretsPayload.secrets : null);
    if (!secrets) {
      throw new ActionError('paperclip-invalid-response', 502, 'Resposta inválida do Paperclip ao consultar segredos.');
    }
    const existing = secrets.find((secret) => secret && secret.key === ELUS360_BRIDGE_SECRET_KEY
      && secret.status === 'active' && typeof secret.id === 'string' && secret.id.trim().length > 0);
    if (existing) return { id: existing.id, created: false };
    let created;
    try {
      created = await request('POST', `/api/companies/${companyId}/secrets`, {
        name: 'ELUS360 Bridge Token',
        key: ELUS360_BRIDGE_SECRET_KEY,
        provider: 'local_encrypted',
        managedMode: 'paperclip_managed',
        value: elusBridgeToken,
        description: 'Token do bridge ELUS360 custodiado para a empresa',
      });
    } catch (error) {
      if (error instanceof ActionError) {
        throw new ActionError('bridge-secret-custody-failed', 502, 'Não foi possível custodiar o segredo do bridge no Paperclip.');
      }
      throw error;
    }
    const secretId = created?.secret?.id ?? created?.id;
    if (typeof secretId !== 'string' || !secretId.trim()) {
      throw new ActionError('bridge-secret-custody-failed', 502, 'Paperclip não confirmou a custódia do segredo do bridge.');
    }
    return { id: secretId, created: true };
  };

  const validateElus360Profile = (companyProfile, customerEmail) => {
    if (!companyProfile || typeof companyProfile !== 'object' || Array.isArray(companyProfile)) {
      throw new ActionError('stripe-profile-invalid', 400, 'Perfil da empresa completo é obrigatório para o link de pagamento.');
    }
    let email = typeof customerEmail === 'string' && customerEmail.trim() ? customerEmail.trim().toLowerCase() : null;
    try {
      provisioningMetadata(companyProfile, email);
    } catch (error) {
      if (error instanceof StripeSourceError) {
        throw new ActionError(error.code, 400, error.code === 'stripe-profile-invalid'
          ? 'Perfil da empresa inválido para o checkout.'
          : 'Checkout ELUS360 recusado pela salvaguarda de teste.');
      }
      throw error;
    }
  };

  const writeAudit = async (entry) => {
    const record = buildAuditEntry({ ...entry, now });
    await appendAudit(auditFile, record);
    return record;
  };

  const failAudit = async (entry, error) => {
    const record = buildAuditEntry({ ...entry, result: 'error', error: error?.code ?? 'error', now });
    try { await appendAudit(auditFile, record); } catch { /* keep original failure */ }
  };

  const listPendingActionRequests = async (companyId) => {
    const payload = await request('GET', `/api/companies/${companyId}/tools/action-requests?status=pending`);
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.actionRequests)) {
      throw new ActionError('paperclip-invalid-response', 502, 'Resposta inválida do Paperclip para ações pendentes.');
    }
    return payload.actionRequests;
  };

  const loadActionRequestDecision = async ({ companyId, actionRequestId }) => {
    if (!IDENTITY.test(companyId ?? '') || !IDENTITY.test(actionRequestId ?? '')) {
      throw new ActionError('invalid-request', 400, 'Ação pendente inválida.');
    }
    const auditPayload = await request(
      'GET',
      `/api/tool-gateway/audit?companyId=${companyId}&outcome=asked_first&limit=100&window=all`,
    );
    if (!auditPayload || typeof auditPayload !== 'object' || !Array.isArray(auditPayload.events)) {
      throw new ActionError('paperclip-invalid-response', 502, 'Resposta inválida do Paperclip para auditoria.');
    }
    const auditMap = parseActionAuditEvents(auditPayload.events);
    const resolved = resolveActionToolFromAudit(auditMap, actionRequestId);
    if (!resolved) throw new ActionError('not-found', 404, 'Ação pendente não encontrada nesta empresa.');
    const items = await listPendingActionRequests(companyId);
    let pending = null;
    for (const item of items) {
      if (item?.request?.id !== actionRequestId) continue;
      const parsed = parsePendingActionRequestItem(item, companyId);
      if (!parsed || parsed.id !== actionRequestId) {
        throw new ActionError('not-found', 404, 'Ação pendente não encontrada nesta empresa.');
      }
      pending = parsed;
      break;
    }
    return { toolName: resolved.toolName, audit: resolved.audit, pending };
  };

  const approveActionRequestDecision = async ({ operator, companyId, actionRequestId }) => {
    const auditBase = {
      actor: operator,
      action: 'approval.approve',
      target: { type: 'approval', id: actionRequestId },
      summary: 'Aprovar escrita pendente · ação Ask first do Paperclip',
    };
    try {
      const decision = await loadActionRequestDecision({ companyId, actionRequestId });
      auditBase.summary = `Aprovar escrita pendente · ${decision.toolName}`;
      const detailsSource = decision.pending
        ? decision.pending.canonicalArgumentsSummary
        : decision.audit.argumentsSummary;
      const args = parseCanonicalArguments(detailsSource);
      const fields = args ? actionFields(decision.toolName, args) : [];
      if (!args || fields.length === 0) {
        throw new ActionError('details-unavailable', 409, 'Não foi possível carregar o que será gravado; atualize a fila antes de aprovar.');
      }
      const alreadyApproved = decision.pending === null;
      const actionResult = await request(
        'POST',
        `/api/tool-gateway/action-requests/${actionRequestId}/approve`,
        { companyId },
      );
      if (!actionResult || typeof actionResult.status !== 'string') {
        throw new ActionError('paperclip-invalid-response', 502, 'Resposta inválida do Paperclip para a ação.');
      }
      let executionStatus = 'pending';
      if (actionResult.status === 'executed') executionStatus = 'executed';
      else if (actionResult.status === 'failed') executionStatus = 'failed';
      else if (['rejected', 'denied', 'cancelled', 'expired'].includes(actionResult.status)) {
        throw new ActionError('approval-not-pending', 409, 'A ação nativa já foi decidida.');
      }
      const record = await writeAudit({
        ...auditBase,
        before: { status: alreadyApproved ? 'already-approved' : 'pending', financial: false },
        after: { status: 'approved', financial: false, alreadyApproved, toolGateway: true, actionRequest: true, executionStatus },
      });
      return {
        result: {
          approvalId: actionRequestId,
          status: 'approved',
          financial: false,
          toolGateway: true,
          actionRequest: true,
          executionStatus,
          alreadyApproved,
        },
        audit: record,
      };
    } catch (error) {
      await failAudit(auditBase, error);
      throw error;
    }
  };

  const rejectActionRequestDecision = async ({ operator, companyId, actionRequestId, decisionNote }) => {
    const auditBase = {
      actor: operator,
      action: 'approval.reject',
      target: { type: 'approval', id: actionRequestId },
      summary: 'Recusar escrita pendente · ação Ask first do Paperclip',
    };
    try {
      const decision = await loadActionRequestDecision({ companyId, actionRequestId });
      auditBase.summary = `Recusar escrita pendente · ${decision.toolName}`;
      const alreadyRejected = decision.pending === null;
      const actionResult = await request(
        'POST',
        `/api/tool-gateway/action-requests/${actionRequestId}/decline`,
        {
          companyId,
          ...(typeof decisionNote === 'string' && decisionNote.trim() ? { reason: decisionNote.trim() } : {}),
        },
      );
      if (!actionResult || typeof actionResult.status !== 'string') {
        throw new ActionError('paperclip-invalid-response', 502, 'Resposta inválida do Paperclip para a ação.');
      }
      if (['approved', 'executing', 'executed', 'failed'].includes(actionResult.status)) {
        throw new ActionError('approval-not-pending', 409, 'A ação nativa já foi aprovada e não pode ser recusada.');
      }
      const record = await writeAudit({
        ...auditBase,
        before: { status: alreadyRejected ? 'already-rejected' : 'pending', financial: false },
        after: { status: 'rejected', financial: false, alreadyRejected, toolGateway: true, actionRequest: true },
      });
      return {
        result: {
          approvalId: actionRequestId,
          status: 'rejected',
          financial: false,
          alreadyRejected,
          toolGateway: true,
          actionRequest: true,
        },
        audit: record,
      };
    } catch (error) {
      await failAudit(auditBase, error);
      throw error;
    }
  };

  const service = {
    async setCompanyStatus({ actor, companyId, status }) {
      const operator = requireOperatorActor(actor);
      if (!IDENTITY.test(companyId ?? '')) throw new ActionError('invalid-request', 400, 'Empresa inválida.');
      if (!['active', 'paused'].includes(status)) throw new ActionError('invalid-request', 400, 'Status deve ser active ou paused.');
      const auditBase = {
        actor: operator, action: 'company.status', target: { type: 'company', id: companyId },
        summary: status === 'active' ? 'Liberar empresa' : 'Pausar empresa',
      };
      try {
        const current = await request('GET', `/api/companies/${companyId}`);
        const updated = await request('PATCH', `/api/companies/${companyId}`, { status });
        const record = await writeAudit({
          ...auditBase,
          before: { status: current?.status ?? null },
          after: { status: updated?.status ?? status },
        });
        return { result: { companyId, status: updated?.status ?? status }, audit: record };
      } catch (error) {
        await failAudit(auditBase, error);
        throw error;
      }
    },

    async setAgentModel({ actor, agentId, providerId, modelId }) {
      const operator = requireOperatorActor(actor);
      if (!IDENTITY.test(agentId ?? '')) throw new ActionError('invalid-request', 400, 'Agente inválido.');
      if (typeof providerId !== 'string' || typeof modelId !== 'string' || !isAllowedModel(providerId, modelId)) {
        throw new ActionError('model-not-allowed', 400, 'Modelo fora da allow-list aprovada.');
      }
      const auditBase = {
        actor: operator, action: 'agent.model', target: { type: 'agent', id: agentId },
        summary: `Trocar modelo para ${providerId}/${modelId}`,
      };
      try {
        const current = await request('GET', `/api/agents/${agentId}`);
        if (!current || typeof current !== 'object') throw new ActionError('not-found', 404, 'Agente não encontrado.');
        const adapterConfig = current.adapterConfig && typeof current.adapterConfig === 'object' && !Array.isArray(current.adapterConfig)
          ? current.adapterConfig
          : {};
        const nextConfig = { ...adapterConfig, model: { providerId, modelId } };
        const updated = await request('PATCH', `/api/agents/${agentId}`, { adapterConfig: nextConfig });
        const custodyOf = (agent) => (agent?.adapterConfig?.env?.WANDORA_MODEL_API_KEY?.type === 'secret_ref'
          ? 'paperclip_secret_ref'
          : (agent?.adapterType === 'wandora_mastra' ? 'missing' : 'not_applicable'));
        const beforeCustody = custodyOf(current);
        const afterCustody = custodyOf(updated ?? current);
        const record = await writeAudit({
          ...auditBase,
          before: { model: current.adapterConfig?.model ?? null, keyCustody: beforeCustody },
          after: { model: updated?.adapterConfig?.model ?? { providerId, modelId }, keyCustody: afterCustody },
        });
        return { result: { agentId, model: updated?.adapterConfig?.model ?? { providerId, modelId }, keyCustody: afterCustody }, audit: record };
      } catch (error) {
        await failAudit(auditBase, error);
        throw error;
      }
    },

    async setConnectorEnabled({ actor, companyId, connectionId, enabled }) {
      const operator = requireOperatorActor(actor);
      if (!IDENTITY.test(companyId ?? '')) throw new ActionError('invalid-request', 400, 'Empresa inválida.');
      if (!IDENTITY.test(connectionId ?? '')) throw new ActionError('invalid-request', 400, 'Conexão inválida.');
      if (typeof enabled !== 'boolean') throw new ActionError('invalid-request', 400, 'Estado da conexão inválido.');
      if (!dataDir) throw new ActionError('package-store-unavailable', 503, 'Armazenamento de pacotes indisponível.');
      const auditBase = {
        actor: operator, action: 'connector.enabled', target: { type: 'company', id: companyId, connector: connectionId },
        summary: enabled ? 'Ligar conexão' : 'Desligar conexão',
      };
      try {
        const assignments = await readPackageAssignments(dataDir);
        const assignment = assignments[companyId];
        const pkg = assignment ? findPackage(assignment.segment) : null;
        if (!pkg) {
          throw new ActionError('package-not-assigned', 409, 'Aplique o pacote do segmento à empresa antes de ligar/desligar conexões.');
        }
        const current = await request('GET', `/api/tool-connections/${connectionId}`, undefined, { allowNotFound: true });
        if (!current || typeof current !== 'object') throw new ActionError('not-found', 404, 'Conexão não encontrada no sistema.');
        if (current.companyId !== companyId) {
          throw new ActionError('connection-company-mismatch', 403, 'Esta conexão não pertence à empresa informada.');
        }
        if (current.status === 'archived') {
          throw new ActionError('connection-archived', 409, 'Conexão arquivada não pode ser alterada.');
        }
        const source = connectionSourceKey(current);
        const app = pkg.apps.find((item) => item.kind === 'connector' && item.slug === source) ?? null;
        if (!app) {
          throw new ActionError('connector-not-in-package', 400, 'Conexão fora do pacote curado aplicado à empresa.');
        }
        const method = connectionMethodKey(current);
        const allowedMethods = allowedConnectionMethods(app);
        if (!method) {
          throw new ActionError('connector-method-missing', 409, 'Conexão sem método identificado no sistema.');
        }
        if (!allowedMethods.includes(method)) {
          throw new ActionError('connector-method-not-allowed', 409, 'Método da conexão fora da lista aprovada do pacote (não é leitura nem escrita Ask first aprovada).');
        }
        let guardSummary = null;
        if (enabled === true) {
          const catalogEntries = normalizeConnectorCatalog(
            await request('GET', `/api/tool-connections/${connectionId}/catalog`),
          );
          const policiesPayload = await request('GET', `/api/companies/${companyId}/tools/policies`);
          const policies = Array.isArray(policiesPayload) ? policiesPayload : policiesPayload?.policies ?? [];
          const context = {
            connectionId,
            applicationId: typeof current.applicationId === 'string' ? current.applicationId : null,
          };
          const guardChecks = [];
          for (const entry of catalogEntries) {
            if (entry.riskLevel === 'read') continue;
            const guard = effectivePolicyGuard(policies, entry, context);
            if (!guard.guarded) {
              const code = entry.riskLevel === 'destructive'
                ? 'connector-destructive-guard-missing'
                : 'connector-approval-guard-missing';
              const message = entry.riskLevel === 'destructive'
                ? 'Ferramenta destrutiva da conexão precisa de política de bloqueio (block) antes de ligar.'
                : 'Escrita da conexão precisa de Ask first (require_approval) antes de ligar.';
              throw new ActionError(code, 409, message);
            }
            guardChecks.push({ tool: entry.toolName, risk: entry.riskLevel, guard: guard.guard });
          }
          guardSummary = {
            totalTools: catalogEntries.length,
            readTools: catalogEntries.filter((entry) => entry.riskLevel === 'read').length,
            writeTools: guardChecks.filter((entry) => entry.risk === 'write').length,
            destructiveTools: guardChecks.filter((entry) => entry.risk === 'destructive').length,
            guards: guardChecks,
          };
        }
        const beforeEnabled = current.enabled ?? null;
        const updated = await request('PATCH', `/api/tool-connections/${connectionId}`, { enabled });
        const afterEnabled = typeof updated?.enabled === 'boolean' ? updated.enabled : enabled;
        const afterStatus = typeof updated?.status === 'string' ? updated.status : (current.status ?? null);
        const record = await writeAudit({
          ...auditBase,
          target: { type: 'company', id: companyId, connector: connectionId, app: app.slug, method },
          summary: `${enabled ? 'Ligar' : 'Desligar'} conexão ${app.name} (${pkg.label})`,
          before: { enabled: beforeEnabled, status: current.status ?? null, method },
          after: { enabled: afterEnabled, status: afterStatus, method, changed: beforeEnabled !== afterEnabled, guards: guardSummary },
        });
        return {
          result: {
            companyId, connectionId, appSlug: app.slug, appName: app.name, segment: pkg.id, method,
            enabled: afterEnabled, status: afterStatus, changed: beforeEnabled !== afterEnabled, guards: guardSummary,
          },
          audit: record,
        };
      } catch (error) {
        await failAudit(auditBase, error);
        throw error;
      }
    },

    async approveApproval({ actor, approvalId, decisionNote = null, aranhaConfirmed = false, companyId = null }) {
      const operator = requireOperatorActor(actor);
      if (!IDENTITY.test(approvalId ?? '')) throw new ActionError('invalid-request', 400, 'Aprovação inválida.');
      if (companyId !== null && (typeof companyId !== 'string' || !IDENTITY.test(companyId))) {
        throw new ActionError('invalid-request', 400, 'Empresa inválida.');
      }
      if (decisionNote !== null && (typeof decisionNote !== 'string' || decisionNote.length > 4000)) {
        throw new ActionError('invalid-request', 400, 'Nota de decisão inválida.');
      }
      let current;
      try {
        current = await request('GET', `/api/approvals/${approvalId}`);
      } catch (error) {
        if (companyId && error instanceof ActionError && error.code === 'not-found') {
          return await approveActionRequestDecision({ operator, companyId, actionRequestId: approvalId });
        }
        throw error;
      }
      if (!current || typeof current !== 'object') throw new ActionError('not-found', 404, 'Aprovação não encontrada.');
      const toolAction = toolGatewayApproval(current);
      const canReconcileApprovedToolAction = current.status === 'approved'
        && Boolean(toolAction?.actionRequestId && toolAction.companyId);
      if (current.status && current.status !== 'pending' && !canReconcileApprovedToolAction) {
        throw new ActionError('approval-not-pending', 409, 'Esta aprovação não está mais pendente.');
      }
      const alreadyApproved = current.status === 'approved';
      const financial = isFinancialApproval(current);
      const auditBase = {
        actor: operator, action: financial ? 'approval.approve.financial' : 'approval.approve',
        target: { type: 'approval', id: approvalId },
        summary: `${financial ? 'Aprovar escrita financeira (confirmação do Aranha)' : 'Aprovar escrita pendente'} · ${typeof current.type === 'string' ? current.type : 'approval'}`,
      };
      if (financial && aranhaConfirmed !== true) {
        await failAudit(auditBase, { code: 'aranha-confirmation-required' });
        throw new ActionError('aranha-confirmation-required', 409, 'Escrita financeira exige confirmação explícita do Aranha.');
      }
      try {
        if (toolAction && (!toolAction.companyId || !toolAction.actionRequestId)) {
          throw new ActionError('approval-action-missing', 409, 'A aprovação nativa não traz o identificador seguro da ação.');
        }
        let updated = current;
        if (!alreadyApproved) {
          updated = await request('POST', `/api/approvals/${approvalId}/approve`, {
            ...(typeof decisionNote === 'string' && decisionNote.trim() ? { decisionNote: decisionNote.trim() } : {}),
          });
        }
        let executionStatus = null;
        if (toolAction) {
          const actionResult = await request(
            'POST',
            `/api/tool-gateway/action-requests/${toolAction.actionRequestId}/approve`,
            { companyId: toolAction.companyId },
          );
          if (actionResult?.status === 'executed') executionStatus = 'executed';
          else if (actionResult?.status === 'failed') executionStatus = 'failed';
          else if (actionResult?.status === 'rejected' || actionResult?.status === 'denied') {
            throw new ActionError('approval-not-pending', 409, 'A ação nativa já foi recusada.');
          } else executionStatus = 'pending';
        }
        const record = await writeAudit({
          ...auditBase,
          before: { status: current.status ?? 'pending', financial },
          after: {
            status: updated?.status ?? 'approved',
            financial,
            alreadyApproved,
            ...(toolAction ? { toolGateway: true, executionStatus } : {}),
          },
        });
        return {
          result: {
            approvalId,
            status: updated?.status ?? 'approved',
            financial,
            ...(toolAction ? { toolGateway: true, executionStatus, alreadyApproved } : {}),
          },
          audit: record,
        };
      } catch (error) {
        await failAudit(auditBase, error);
        throw error;
      }
    },

    async rejectApproval({ actor, approvalId, decisionNote = null, companyId = null }) {
      const operator = requireOperatorActor(actor);
      if (!IDENTITY.test(approvalId ?? '')) throw new ActionError('invalid-request', 400, 'Aprovação inválida.');
      if (companyId !== null && (typeof companyId !== 'string' || !IDENTITY.test(companyId))) {
        throw new ActionError('invalid-request', 400, 'Empresa inválida.');
      }
      if (decisionNote !== null && (typeof decisionNote !== 'string' || decisionNote.length > 4000)) {
        throw new ActionError('invalid-request', 400, 'Nota de decisão inválida.');
      }
      let current;
      try {
        current = await request('GET', `/api/approvals/${approvalId}`);
      } catch (error) {
        if (companyId && error instanceof ActionError && error.code === 'not-found') {
          return await rejectActionRequestDecision({
            operator,
            companyId,
            actionRequestId: approvalId,
            decisionNote,
          });
        }
        throw error;
      }
      if (!current || typeof current !== 'object') throw new ActionError('not-found', 404, 'Aprovação não encontrada.');
      if (current.status && current.status !== 'pending' && current.status !== 'rejected') {
        throw new ActionError('approval-not-pending', 409, 'Esta aprovação não está mais pendente.');
      }
      const alreadyRejected = current.status === 'rejected';
      const toolAction = toolGatewayApproval(current);
      const financial = isFinancialApproval(current);
      const auditBase = {
        actor: operator,
        action: financial ? 'approval.reject.financial' : 'approval.reject',
        target: { type: 'approval', id: approvalId },
        summary: `Recusar escrita pendente · ${typeof current.type === 'string' ? current.type : 'approval'}`,
      };
      try {
        if (toolAction?.companyId && toolAction.actionRequestId) {
          const actionResult = await request(
            'POST',
            `/api/tool-gateway/action-requests/${toolAction.actionRequestId}/decline`,
            {
              companyId: toolAction.companyId,
              ...(typeof decisionNote === 'string' && decisionNote.trim() ? { reason: decisionNote.trim() } : {}),
            },
          );
          if (['approved', 'executing', 'executed'].includes(actionResult?.status)) {
            throw new ActionError('approval-not-pending', 409, 'A ação nativa já foi aprovada e não pode ser recusada.');
          }
        } else if (toolAction) {
          throw new ActionError('approval-action-missing', 409, 'A aprovação nativa não traz o identificador seguro da ação.');
        }
        const updated = alreadyRejected
          ? current
          : await request('POST', `/api/approvals/${approvalId}/reject`, {
              ...(typeof decisionNote === 'string' && decisionNote.trim() ? { decisionNote: decisionNote.trim() } : {}),
            });
        const record = await writeAudit({
          ...auditBase,
          before: { status: current.status ?? 'pending', financial },
          after: {
            status: updated?.status ?? 'rejected',
            financial,
            alreadyRejected,
            ...(toolAction ? { toolGateway: true } : {}),
          },
        });
        return {
          result: {
            approvalId,
            status: updated?.status ?? 'rejected',
            financial,
            alreadyRejected,
            ...(toolAction ? { toolGateway: true } : {}),
          },
          audit: record,
        };
      } catch (error) {
        await failAudit(auditBase, error);
        throw error;
      }
    },

    async setCompanyPlugin({ actor, companyId, pluginSlug, enabled }) {
      const operator = requireOperatorActor(actor);
      if (!IDENTITY.test(companyId ?? '')) throw new ActionError('invalid-request', 400, 'Empresa inválida.');
      if (typeof pluginSlug !== 'string' || !/^[A-Za-z0-9._:-]{1,120}$/.test(pluginSlug)) {
        throw new ActionError('invalid-request', 400, 'Plugin inválido.');
      }
      if (typeof enabled !== 'boolean') throw new ActionError('invalid-request', 400, 'Estado do plugin inválido.');
      if (!dataDir) throw new ActionError('package-store-unavailable', 503, 'Armazenamento de pacotes indisponível.');
      const auditBase = {
        actor: operator, action: 'company.plugin',
        target: { type: 'company', id: companyId, plugin: pluginSlug },
        summary: `${enabled ? 'Ativar' : 'Desativar'} plugin ${pluginSlug}`,
      };
      try {
        const assignments = await readPackageAssignments(dataDir);
        const assignment = assignments[companyId];
        const pkg = assignment ? findPackage(assignment.segment) : null;
        if (!pkg) {
          throw new ActionError('package-not-assigned', 409, 'Aplique o pacote do segmento à empresa antes de ativar/desativar plugins.');
        }
        const plugin = pkg.apps.find((app) => app.slug === pluginSlug && app.kind === 'plugin');
        if (!plugin) {
          throw new ActionError('plugin-not-in-package', 400, 'Plugin não pertence ao pacote aplicado.');
        }
        const current = await request('GET', `/api/companies/${companyId}`);
        if (!current || typeof current !== 'object') throw new ActionError('not-found', 404, 'Empresa não encontrada.');
        if (current.status === 'archived') {
          throw new ActionError('company-archived', 409, 'Empresa arquivada não pode ter plugin alterado.');
        }
        const connectionsPayload = await request('GET', `/api/companies/${companyId}/tools/connections`);
        const connections = Array.isArray(connectionsPayload) ? connectionsPayload : connectionsPayload?.connections ?? [];
        const matches = connections.filter((item) => {
          if (!item || item.status === 'archived') return false;
          const source = item.config?.sourceTemplateKey
            ?? item.transportConfig?.sourceTemplateKey
            ?? item.sourceTemplateKey
            ?? null;
          return source === plugin.slug;
        });
        if (matches.length > 1) {
          throw new ActionError(
            'plugin-connection-ambiguous',
            409,
            'Mais de uma conexão não arquivada corresponde a este plugin na empresa; resolva no Paperclip antes de alterar.',
          );
        }
        const connection = matches[0];
        if (!connection || typeof connection.id !== 'string') {
          throw new ActionError(
            'plugin-connection-missing',
            409,
            'Plugin sem conexão nesta empresa. Para ELUS360, gere o checkout de teste e conclua o pagamento; conexões OAuth/API key entram pelo sistema.',
          );
        }
        let approvalGuards = null;
        if (enabled === true && plugin.slug === ELUS360_SLUG) {
          const catalogPayload = await request('GET', `/api/tool-connections/${connection.id}/catalog`);
          const entries = Array.isArray(catalogPayload)
            ? catalogPayload
            : catalogPayload?.catalog ?? catalogPayload?.entries ?? [];
          const expected = new Set([...ELUS360_TOOLS.read, ...ELUS360_TOOLS.approval]);
          const byName = new Map();
          let malformedCatalog = false;
          for (const entry of entries) {
            const rawName = entry?.toolName ?? entry?.name;
            const name = typeof rawName === 'string' ? rawName.trim() : '';
            if (!name) {
              malformedCatalog = true;
              break;
            }
            if (byName.has(name)) {
              throw new ActionError('plugin-catalog-invalid', 409, 'Catálogo do plugin com ferramenta duplicada.');
            }
            byName.set(name, entry);
          }
          const invalidCatalog = malformedCatalog
            || entries.some((entry) => entry?.riskLevel === 'destructive' || entry?.isDestructive === true)
            || byName.size !== expected.size
            || [...expected].some((name) => !byName.has(name));
          if (invalidCatalog) {
            throw new ActionError('plugin-catalog-invalid', 409, 'Catálogo do ELUS360 diferente da superfície revisada de 8 leituras e 4 escritas.');
          }
          const policiesPayload = await request('GET', `/api/companies/${companyId}/tools/policies`);
          const policies = Array.isArray(policiesPayload) ? policiesPayload : policiesPayload?.policies ?? [];
          const writeGuards = ELUS360_TOOLS.approval.map((name) => {
            const entry = byName.get(name);
            const catalogEntryId = entry?.id ?? entry?.catalogEntryId ?? null;
            const guarded = typeof catalogEntryId === 'string' && policies.some((policy) => policy?.enabled !== false
              && policy?.policyType === 'require_approval'
              && (policy?.selectors?.catalogEntryId === catalogEntryId || policy?.config?.catalogEntryId === catalogEntryId));
            return { tool: name, guarded };
          });
          if (writeGuards.some((item) => !item.guarded)) {
            throw new ActionError(
              'plugin-approval-guard-missing',
              409,
              'As 4 escritas do ELUS360 precisam estar em Ask first (require_approval) antes de ativar o plugin.',
            );
          }
          approvalGuards = writeGuards.length;
        }
        const beforeEnabled = connection.enabled ?? null;
        const isElus360 = plugin.slug === ELUS360_SLUG;
        let journalWrite = null;
        if (isElus360) {
          if (!elus360ActivationStateFile) {
            throw new ActionError('elus360-journal-not-configured', 503, 'Journal de ativação do ELUS360 não configurado; o plugin não foi alterado.');
          }
          try {
            journalWrite = await prepareElus360JournalEvent({
              filePath: elus360ActivationStateFile,
              companyId,
              connectionId: connection.id,
              enabled,
              beforeEnabled,
              now: now(),
            });
          } catch (error) {
            if (error instanceof Elus360JournalError && error.code === 'elus360-journal-not-configured') {
              throw new ActionError(error.code, 503, 'Journal de ativação do ELUS360 não configurado; o plugin não foi alterado.');
            }
            if (error instanceof Elus360JournalError) {
              throw new ActionError(error.code, 503, 'Não foi possível preparar o registro do estado do ELUS360; o plugin não foi alterado.');
            }
            throw error;
          }
        }
        let updatedPayload;
        try {
          updatedPayload = await request('PATCH', `/api/tool-connections/${connection.id}`, { enabled });
        } catch (error) {
          if (journalWrite) await journalWrite.abort();
          throw error;
        }
        const updated = updatedPayload?.connection ?? updatedPayload ?? {};
        if (typeof updated.enabled === 'boolean' && updated.enabled !== enabled) {
          if (journalWrite) await journalWrite.abort();
          if (typeof beforeEnabled === 'boolean') {
            await request('PATCH', `/api/tool-connections/${connection.id}`, { enabled: beforeEnabled }).catch(() => undefined);
          }
          throw new ActionError('paperclip-state-mismatch', 502, 'O Paperclip não confirmou o novo estado do plugin; a alteração foi revertida.');
        }
        const afterEnabled = enabled;
        const afterStatus = typeof updated.status === 'string' ? updated.status : (connection.status ?? null);
        const changed = beforeEnabled !== afterEnabled;
        if (journalWrite) {
          try {
            await journalWrite.commit();
          } catch {
            let rolledBack = false;
            if (typeof beforeEnabled === 'boolean') {
              try {
                const rollbackPayload = await request('PATCH', `/api/tool-connections/${connection.id}`, { enabled: beforeEnabled });
                const rollback = rollbackPayload?.connection ?? rollbackPayload ?? {};
                rolledBack = (typeof rollback.enabled === 'boolean' ? rollback.enabled : beforeEnabled) === beforeEnabled;
              } catch { rolledBack = false; }
            }
            if (rolledBack) {
              throw new ActionError('elus360-journal-write-failed', 503, 'Não foi possível registrar o estado no journal do ELUS360; a alteração no Paperclip foi revertida.');
            }
            throw new ActionError('elus360-journal-write-failed-rollback-failed', 502, 'Não foi possível registrar o estado no journal do ELUS360 nem reverter o Paperclip; verifique o estado antes de tentar de novo.');
          }
        }
        const record = await writeAudit({
          ...auditBase,
          target: { type: 'company', id: companyId, plugin: plugin.slug, connectionId: connection.id },
          summary: `${enabled ? 'Ativar' : 'Desativar'} plugin ${plugin.name} (${pkg.label})`,
          before: { enabled: beforeEnabled, status: connection.status ?? null, approvalGuards },
          after: {
            enabled: afterEnabled, status: afterStatus, approvalGuards, changed,
            ...(journalWrite ? { journalEventId: journalWrite.eventId } : {}),
          },
        });
        return {
          result: {
            companyId, pluginSlug: plugin.slug, pluginName: plugin.name, segment: pkg.id,
            connectionId: connection.id, enabled: afterEnabled, status: afterStatus, changed, approvalGuards,
            ...(journalWrite ? { journalEventId: journalWrite.eventId } : {}),
          },
          audit: record,
        };
      } catch (error) {
        await failAudit(auditBase, error);
        throw error;
      }
    },

    async createElus360Checkout({ actor, companyId, customerEmail = null, companyProfile = null }) {
      const operator = requireOperatorActor(actor);
      if (!IDENTITY.test(companyId ?? '')) throw new ActionError('invalid-request', 400, 'Empresa inválida.');
      if (!stripe?.secretKey || !stripe?.elus360PriceId) {
        throw new ActionError('stripe-checkout-unavailable', 503, 'Checkout de teste do ELUS360 não configurado.');
      }
      const auditBase = {
        actor: operator, action: 'company.checkout.elus360', target: { type: 'company', id: companyId },
        summary: 'Gerar checkout ELUS360 (Stripe modo teste)',
      };
      try {
        const current = await request('GET', `/api/companies/${companyId}`);
        if (!current || typeof current !== 'object') throw new ActionError('not-found', 404, 'Empresa não encontrada.');
        if (current.status === 'archived') {
          throw new ActionError('company-archived', 409, 'Empresa arquivada não pode receber checkout.');
        }
        let checkout;
        try {
          checkout = await createElus360CheckoutSession({
            secretKey: stripe.secretKey,
            apiBase: stripe.apiBase,
            priceId: stripe.elus360PriceId,
            companyId,
            customerEmail,
            provisioningProfile: companyProfile,
            successUrl: stripe.successUrl,
            cancelUrl: stripe.cancelUrl,
            fetchImpl,
          });
        } catch (error) {
          if (error instanceof StripeSourceError) {
            const status = error.code === 'stripe-email-invalid' || error.code === 'stripe-company-invalid' || error.code === 'stripe-url-invalid' || error.code === 'stripe-profile-invalid'
              ? 400
              : error.code === 'stripe-price-missing' || error.code === 'stripe-unavailable'
                ? 503
                : error.code === 'stripe-live-data-rejected' || error.code === 'stripe-product-mismatch' || error.code === 'stripe-price-inactive' || error.code === 'stripe-price-not-recurring'
                  ? 409
                  : 502;
            const message = error.code === 'stripe-profile-invalid'
              ? 'Perfil da empresa inválido para o checkout.'
              : 'Checkout ELUS360 recusado pela salvaguarda de teste.';
            throw new ActionError(error.code, status, message);
          }
          throw error;
        }
        const record = await writeAudit({
          ...auditBase,
          before: { status: current.status ?? null },
          after: {
            sessionId: checkout.sessionId,
            priceId: checkout.priceId,
            productName: checkout.productName,
            amountCents: checkout.amountCents,
            currency: checkout.currency,
            billingCycle: checkout.billingCycle,
            livemode: false,
            provisioningProfile: Boolean(companyProfile),
            expiresAt: checkout.expiresAt,
          },
        });
        return {
          result: {
            companyId,
            checkout: {
              sessionId: checkout.sessionId,
              url: checkout.url,
              expiresAt: checkout.expiresAt,
              priceId: checkout.priceId,
              productName: checkout.productName,
              amountCents: checkout.amountCents,
              currency: checkout.currency,
              billingCycle: checkout.billingCycle,
              testMode: true,
            },
          },
          audit: record,
        };
      } catch (error) {
        await failAudit(auditBase, error);
        throw error;
      }
    },

    async createElus360PaymentLink({ actor, companyId, customerEmail = null, companyProfile = null, pricePlan = 'elus360' }) {
      const operator = requireOperatorActor(actor);
      if (!IDENTITY.test(companyId ?? '')) throw new ActionError('invalid-request', 400, 'Empresa inválida.');
      if (!['elus360', 'funcionario'].includes(pricePlan)) throw new ActionError('invalid-request', 400, 'Plano inválido.');
      const priceId = pricePlan === 'funcionario' ? stripe?.funcionarioPriceId : stripe?.elus360PriceId;
      if (!stripe?.secretKey || !priceId) {
        throw new ActionError(
          'stripe-checkout-unavailable',
          503,
          pricePlan === 'funcionario' ? 'Preço de teste do plano Funcionário Digital não configurado.' : 'Checkout de teste do ELUS360 não configurado.',
        );
      }
      validateElus360Profile(companyProfile, customerEmail);
      if (typeof elusBridgeToken !== 'string' || elusBridgeToken.length < 24) {
        throw new ActionError('bridge-token-unavailable', 503, 'Segredo do bridge ELUS360 não configurado.');
      }
      const auditBase = {
        actor: operator, action: 'company.payment-link.elus360', target: { type: 'company', id: companyId },
        summary: 'Gerar link de pagamento ELUS360 (Stripe modo teste)',
      };
      try {
        const current = await request('GET', `/api/companies/${companyId}`);
        if (!current || typeof current !== 'object') throw new ActionError('not-found', 404, 'Empresa não encontrada.');
        if (current.status === 'archived') {
          throw new ActionError('company-archived', 409, 'Empresa arquivada não pode receber checkout.');
        }
        const bridgeSecret = await ensureElus360BridgeSecret(companyId);
        let paymentLink;
        try {
          paymentLink = await createElus360PaymentLink({
            secretKey: stripe.secretKey,
            apiBase: stripe.apiBase,
            priceId,
            companyId,
            customerEmail,
            provisioningProfile: companyProfile,
            ...(pricePlan === 'funcionario'
              ? { expectedAmountCents: 29700, expectedInterval: 'month', productPattern: /funcion[aá]rio\s+digital|elus\s*360/i }
              : {}),
            fetchImpl,
          });
        } catch (error) {
          if (error instanceof StripeSourceError) {
            const status = error.code === 'stripe-email-invalid' || error.code === 'stripe-company-invalid' || error.code === 'stripe-profile-invalid'
              ? 400
              : error.code === 'stripe-price-missing' || error.code === 'stripe-unavailable'
                ? 503
                : error.code === 'stripe-live-data-rejected' || error.code === 'stripe-product-mismatch' || error.code === 'stripe-price-inactive' || error.code === 'stripe-price-not-recurring' || error.code === 'stripe-price-amount-mismatch' || error.code === 'stripe-price-interval-mismatch'
                  ? 409
                  : 502;
            const message = error.code === 'stripe-profile-invalid'
              ? 'Perfil da empresa inválido para o checkout.'
              : error.code === 'stripe-price-amount-mismatch' || error.code === 'stripe-price-interval-mismatch'
                ? 'Preço de teste diferente do plano exibido.'
                : 'Link ELUS360 recusado pela salvaguarda de teste.';
            throw new ActionError(error.code, status, message);
          }
          throw error;
        }
        const record = await writeAudit({
          ...auditBase,
          before: { status: current.status ?? null },
          after: {
            paymentLinkId: paymentLink.paymentLinkId,
            priceId: paymentLink.priceId,
            productName: paymentLink.productName,
            amountCents: paymentLink.amountCents,
            currency: paymentLink.currency,
            billingCycle: paymentLink.billingCycle,
            livemode: false,
            provisioningProfile: true,
            bridgeSecretCustodied: true,
            bridgeSecretCreated: bridgeSecret.created,
            testMode: true,
            ...(pricePlan === 'funcionario' ? { plan: 'funcionario' } : {}),
          },
        });
        return {
          result: {
            companyId,
            paymentLink: {
              id: paymentLink.paymentLinkId,
              url: paymentLink.url,
              priceId: paymentLink.priceId,
              productName: paymentLink.productName,
              amountCents: paymentLink.amountCents,
              currency: paymentLink.currency,
              billingCycle: paymentLink.billingCycle,
              testMode: true,
              provisioningProfile: true,
            },
          },
          audit: record,
        };
      } catch (error) {
        await failAudit(auditBase, error);
        throw error;
      }
    },

    async setCompanyPackage({ actor, companyId, segment }) {
      const operator = requireOperatorActor(actor);
      if (!IDENTITY.test(companyId ?? '')) throw new ActionError('invalid-request', 400, 'Empresa inválida.');
      if (!PACKAGE_IDS.includes(segment)) throw new ActionError('invalid-package', 400, 'Pacote de plugins inválido.');
      if (!dataDir) throw new ActionError('package-store-unavailable', 503, 'Armazenamento de pacotes indisponível.');
      const pkg = findPackage(segment);
      const auditBase = {
        actor: operator, action: 'company.package', target: { type: 'company', id: companyId },
        summary: `Aplicar pacote ${pkg.label} (teste)`,
      };
      try {
        const current = await request('GET', `/api/companies/${companyId}`);
        if (!current || typeof current !== 'object') throw new ActionError('not-found', 404, 'Empresa não encontrada.');
        if (current.status === 'archived') throw new ActionError('company-archived', 409, 'Empresa arquivada.');
        const before = await readPackageAssignments(dataDir);
        const previous = before[companyId]?.segment ?? null;
        const updatedAt = now().toISOString();
        const updatedBy = operator;
        await writePackageAssignment(dataDir, companyId, { segment, updatedAt, updatedBy });
        const record = await writeAudit({
          ...auditBase,
          before: { segment: previous },
          after: { segment, label: pkg.label, testMode: true },
        });
        return { result: { companyId, segment, label: pkg.label, updatedAt }, audit: record };
      } catch (error) {
        await failAudit(auditBase, error);
        throw error;
      }
    },
  };

  const hireLedgerPath = () => join(dataDir, 'hire-intake.json');
  const readHireLedger = async () => {
    if (!dataDir) throw new ActionError('hire-intake-unavailable', 503, 'Cadastro guiado indisponível.');
    try {
      const raw = await readFile(hireLedgerPath(), 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1
        || !parsed.requests || typeof parsed.requests !== 'object' || Array.isArray(parsed.requests)) {
        throw new Error('invalid-hire-ledger');
      }
      return parsed;
    } catch (error) {
      if (error?.code === 'ENOENT') return { version: 1, requests: {} };
      throw new ActionError('hire-intake-ledger-unavailable', 503, 'Registro do cadastro guiado indisponível.');
    }
  };
  const writeHireLedger = async (ledger) => {
    if (!dataDir) throw new ActionError('hire-intake-unavailable', 503, 'Cadastro guiado indisponível.');
    try {
      await mkdir(dataDir, { recursive: true });
      const file = hireLedgerPath();
      const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
      await writeFile(temp, `${JSON.stringify(ledger, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      await rename(temp, file);
    } catch {
      throw new ActionError('hire-intake-ledger-unavailable', 503, 'Registro do cadastro guiado indisponível.');
    }
  };

  service.createElus360Hire = async ({ actor, requestKey, name, companyName, email, website = '', companyProfile = null }) => {
    const operator = requireOperatorActor(actor);
    if (!dataDir) throw new ActionError('hire-intake-unavailable', 503, 'Cadastro guiado indisponível.');
    if (typeof requestKey !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(requestKey)) {
      throw new ActionError('invalid-request', 400, 'Requisição inválida.');
    }
    const cleanName = cleanHireText(name, 2, 120);
    const cleanCompany = cleanHireText(companyName, 2, 160);
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!cleanName || !cleanCompany || cleanEmail.length > 254 || HIRE_CONTROL.test(cleanEmail) || !HIRE_EMAIL_RE.test(cleanEmail)) {
      throw new ActionError('invalid-request', 400, 'Dados do cadastro inválidos.');
    }
    if (typeof website === 'string' && website.trim() !== '') {
      throw new ActionError('invalid-request', 400, 'Dados do cadastro inválidos.');
    }
    validateElus360Profile(companyProfile, cleanEmail);
    if (typeof elusBridgeToken !== 'string' || elusBridgeToken.length < 24) {
      throw new ActionError('bridge-token-unavailable', 503, 'Segredo do bridge ELUS360 não configurado.');
    }
    if (!stripe?.secretKey || !stripe?.funcionarioPriceId) {
      throw new ActionError('stripe-hire-unavailable', 503, 'Link de pagamento do plano não configurado.');
    }
    try {
      await loadElus360TestPriceContext({
        secretKey: stripe.secretKey,
        apiBase: stripe.apiBase,
        priceId: stripe.funcionarioPriceId,
        fetchImpl,
        expectedAmountCents: 29700,
        expectedInterval: 'month',
        productPattern: /funcion[aá]rio\s+digital|elus\s*360/i,
      });
    } catch (error) {
      if (error instanceof StripeSourceError) {
        const status = error.code === 'stripe-price-missing' || error.code === 'stripe-unavailable'
          ? 503
          : error.code === 'stripe-live-data-rejected' || error.code === 'stripe-product-mismatch' || error.code === 'stripe-price-inactive' || error.code === 'stripe-price-not-recurring' || error.code === 'stripe-price-amount-mismatch' || error.code === 'stripe-price-interval-mismatch'
            ? 409
            : 502;
        const message = error.code === 'stripe-price-amount-mismatch' || error.code === 'stripe-price-interval-mismatch'
          ? 'Preço de teste diferente do plano exibido.'
          : 'Link ELUS360 recusado pela salvaguarda de teste.';
        throw new ActionError(error.code, status, message);
      }
      throw error;
    }
    const auditBase = {
      actor: operator,
      action: 'company.hire.elus360',
      target: { type: 'hire-intake', id: requestKey },
      summary: 'Cadastro guiado da Ana (Stripe modo teste)',
    };
    const ledger = await readHireLedger();
    const existing = ledger.requests[requestKey];
    if (existing?.status === 'completed' && existing.result) {
      return { result: existing.result, audit: null, replayed: true };
    }
    if (existing && existing.status !== 'company-created' && existing.status !== 'failed') {
      const error = new ActionError('hire-intake-in-progress', 409, 'Cadastro em andamento. Tente novamente em instantes.');
      throw error;
    }
    let companyId = existing?.status === 'company-created' && typeof existing.companyId === 'string' && UUID_RE.test(existing.companyId)
      ? existing.companyId
      : null;
    let createdAt = existing?.createdAt ?? now().toISOString();
    if (!companyId) {
      ledger.requests[requestKey] = { status: 'creating', startedAt: now().toISOString() };
      await writeHireLedger(ledger);
      let created;
      try {
        created = await request('POST', '/api/companies', { name: cleanCompany });
      } catch (error) {
        const definite = error instanceof ActionError && error.status < 500 && error.code !== 'paperclip-auth-failed';
        if (definite) {
          delete ledger.requests[requestKey];
          await writeHireLedger(ledger).catch(() => undefined);
        }
        await failAudit(auditBase, error);
        throw error;
      }
      companyId = created && typeof created === 'object' ? (created.id ?? created.company?.id ?? null) : null;
      if (typeof companyId !== 'string' || !UUID_RE.test(companyId)) {
        const error = new ActionError('paperclip-invalid-response', 502, 'Resposta inválida do Paperclip ao criar a empresa.');
        await failAudit(auditBase, error);
        throw error;
      }
      createdAt = now().toISOString();
      ledger.requests[requestKey] = {
        status: 'company-created',
        companyId,
        createdAt,
        updatedAt: now().toISOString(),
      };
      await writeHireLedger(ledger);
      await writeAudit({
        ...auditBase,
        target: { type: 'company', id: companyId },
        summary: 'Criar empresa pelo cadastro guiado da Ana (Stripe modo teste)',
        before: null,
        after: { companyId, plan: 'funcionario', testMode: true },
      });
    }
    let linkOutcome;
    try {
      linkOutcome = await service.createElus360PaymentLink({
        actor: operator,
        companyId,
        customerEmail: cleanEmail,
        companyProfile,
        pricePlan: 'funcionario',
      });
    } catch (error) {
      throw error;
    }
    const paymentLink = linkOutcome.result.paymentLink;
    const result = { company: { id: companyId }, paymentLink };
    ledger.requests[requestKey] = {
      status: 'completed',
      companyId,
      createdAt,
      completedAt: now().toISOString(),
      result,
    };
    await writeHireLedger(ledger);
    return { result, audit: linkOutcome.audit, replayed: false };
  };

  return service;
}
