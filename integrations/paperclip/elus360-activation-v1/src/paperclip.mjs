export const ELUS360_PLUGIN_KEY = 'wandora.elus360-v1';
export const ELUS360_APP_SLUG = 'elus360';
export const ELUS360_BRIDGE_METHOD_KEY = 'bridge';
export const ELUS360_SECRET_KEY = 'wandora.elus360.bridge-token';
export const ORGANIZATION_ADAPTER_PLUGIN_KEY = 'wandora.organization-adapter-v1';
export const ORGANIZATION_ADAPTER_SECRET_KEY = 'wandora-organization-adapter-hmac';
export const MODEL_CREDENTIAL_SECRET_KEY = 'wandora.model-api-key';

export const ELUS360_READ_TOOL_NAMES = Object.freeze([
  'elus360_count_conversations',
  'elus360_list_conversations',
  'elus360_get_conversation',
  'elus360_get_conversation_history',
  'elus360_count_leads',
  'elus360_list_leads',
  'elus360_list_human_cases',
  'elus360_get_human_case',
]);

export const ELUS360_WRITE_TOOL_NAMES = Object.freeze([
  'elus360_assign_conversation',
  'elus360_create_task',
  'elus360_update_lead',
  'elus360_move_lead_stage',
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ActivationError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'ActivationError';
    this.code = code;
    this.status = status;
  }
}

export class PaperclipApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'PaperclipApiError';
    this.status = status;
  }
}

function requireUuid(value, label) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new ActivationError('invalid-company-id', `${label} must be a uuid.`, 422);
  }
  return value;
}

function asArray(value, key) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object' && Array.isArray(value[key])) return value[key];
  return [];
}

export class PaperclipApi {
  constructor({ baseUrl, token, fetchImpl = globalThis.fetch }) {
    if (!baseUrl || !token) {
      throw new ActivationError('paperclip-config-missing', 'Paperclip API base URL and token are required.');
    }
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  async request(method, path, body) {
    const headers = {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/json',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
    });
    const text = await response.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!response.ok) {
      const message = parsed && typeof parsed === 'object' && typeof parsed.error === 'string'
        ? parsed.error
        : `Paperclip API request failed with HTTP ${response.status}`;
      throw new PaperclipApiError(response.status, message);
    }
    return parsed;
  }

  get(path) {
    return this.request('GET', path);
  }

  post(path, body) {
    return this.request('POST', path, body);
  }

  patch(path, body) {
    return this.request('PATCH', path, body);
  }
}

export async function resolveDefaultAgentId(api, companyId) {
  const agents = asArray(await api.get(`/api/companies/${companyId}/agents`), 'agents');
  const candidates = agents.filter((agent) => agent
    && typeof agent.id === 'string'
    && agent.role === 'ceo'
    && agent.status !== 'terminated');
  return candidates.length === 1 ? candidates[0].id : null;
}

function selectCatalogPolicy(catalog) {
  const entries = Array.isArray(catalog) ? catalog : [];
  const byName = new Map();
  for (const entry of entries) {
    const name = entry?.toolName ?? entry?.name;
    if (typeof name !== 'string') continue;
    if (byName.has(name)) {
      throw new ActivationError('catalog-duplicate-tool', `ELUS360 catalog contains duplicate tool: ${name}.`, 422);
    }
    byName.set(name, entry);
  }
  const expected = new Set([...ELUS360_READ_TOOL_NAMES, ...ELUS360_WRITE_TOOL_NAMES]);
  for (const name of byName.keys()) {
    if (!expected.has(name)) {
      throw new ActivationError('catalog-unexpected-tool', `ELUS360 catalog contains unexpected tool: ${name}.`, 422);
    }
  }
  for (const name of expected) {
    const entry = byName.get(name);
    if (!entry || typeof entry.id !== 'string') {
      throw new ActivationError('catalog-incomplete', `ELUS360 catalog is missing tool: ${name}.`, 422);
    }
    if (entry.riskLevel === 'destructive' || entry.isDestructive === true) {
      throw new ActivationError('catalog-destructive-tool', `ELUS360 catalog contains destructive tool: ${name}.`, 422);
    }
  }
  const readIds = ELUS360_READ_TOOL_NAMES.map((name) => byName.get(name).id);
  const writeIds = ELUS360_WRITE_TOOL_NAMES.map((name) => byName.get(name).id);
  for (const name of ELUS360_READ_TOOL_NAMES) {
    const entry = byName.get(name);
    if (entry.riskLevel !== 'read' && entry.isReadOnly !== true) {
      throw new ActivationError('catalog-read-mismatch', `ELUS360 read tool has unexpected risk: ${name}.`, 422);
    }
  }
  for (const name of ELUS360_WRITE_TOOL_NAMES) {
    const entry = byName.get(name);
    if (entry.riskLevel !== 'write' && entry.isWrite !== true) {
      throw new ActivationError('catalog-write-mismatch', `ELUS360 write tool has unexpected risk: ${name}.`, 422);
    }
  }
  const quarantinedIds = entries
    .filter((entry) => entry?.status === 'quarantined' || entry?.quarantinedAt)
    .map((entry) => entry.id)
    .filter((id) => typeof id === 'string');
  return {
    entries,
    readIds,
    writeIds,
    allIds: [...readIds, ...writeIds],
    quarantinedIds,
  };
}

async function fetchConnectionCatalog(api, connectionId) {
  const response = await api.get(`/api/tool-connections/${connectionId}/catalog`);
  return asArray(response, 'catalog');
}

function uniqueAgentIds(...values) {
  const seen = new Set();
  const result = [];
  for (const value of values.flat()) {
    if (typeof value === 'string' && value && !seen.has(value)) {
      seen.add(value);
      result.push(value);
    }
  }
  return result;
}

function finalizeBody(policy, agentIds = []) {
  const body = {
    enabledCatalogEntryIds: policy.allIds,
    askFirstCatalogEntryIds: policy.writeIds,
    access: { agentIds: uniqueAgentIds(agentIds) },
  };
  // The host expects reviewedCatalogEntryIds to contain exactly the currently
  // quarantined entries; sending all active entries fails its review check.
  if (policy.quarantinedIds.length > 0) body.reviewedCatalogEntryIds = policy.quarantinedIds;
  if (policy.quarantinedIds.length > 0) {
    body.enabledCatalogEntryIds = [...new Set([...policy.allIds, ...policy.quarantinedIds])];
  }
  return body;
}

function boundAgentIds(profile) {
  const bindings = asArray({ bindings: profile?.bindings }, 'bindings');
  return uniqueAgentIds(
    bindings
      .filter((binding) => binding?.targetType === 'agent' && typeof binding?.targetId === 'string')
      .map((binding) => binding.targetId),
  );
}

async function readConnectionConfiguration(api, connectionId, policy) {
  const configuration = await api.get(`/api/tool-connections/${connectionId}/profile-configuration`);
  const profiles = asArray(configuration, 'profiles');
  const strictProfile = profiles.find((candidate) => candidate && candidate.defaultAction === 'deny'
    && Array.isArray(candidate.entries)
    && candidate.entries.length === policy.allIds.length);
  const bindingProfile = strictProfile
    ?? profiles.find((candidate) => candidate && candidate.defaultAction === 'deny')
    ?? profiles[0];
  const agentIds = boundAgentIds(bindingProfile);
  const entryIds = new Set(Array.isArray(strictProfile?.entries)
    ? strictProfile.entries.map((entry) => entry?.catalogEntryId)
    : []);
  const configured = Boolean(strictProfile && policy.allIds.every((id) => entryIds.has(id)));
  return { configured, agentIds };
}

export async function activateElus360ForCompany(api, {
  companyId,
  agentId,
  resolveAgent = false,
}) {
  requireUuid(companyId, 'companyId');
  if (agentId !== undefined && agentId !== null) requireUuid(agentId, 'agentId');

  const plugins = asArray(await api.get('/api/plugins'), 'plugins');
  const plugin = plugins.find((candidate) => candidate?.pluginKey === ELUS360_PLUGIN_KEY);
  if (!plugin || typeof plugin.id !== 'string') {
    throw new ActivationError('plugin-missing', 'ELUS360 plugin is not installed on this Paperclip instance.', 409);
  }
  if (plugin.status !== 'ready') {
    throw new ActivationError('plugin-not-ready', `ELUS360 plugin is not ready (current status: ${plugin.status}).`, 409);
  }

  const effectiveAgentId = agentId ?? (resolveAgent ? await resolveDefaultAgentId(api, companyId) : null);

  const gallery = await api.get(`/api/companies/${companyId}/tools/gallery`);
  const pluginApps = asArray(gallery, 'pluginApps');
  const app = pluginApps.find((candidate) => candidate?.plugin?.pluginKey === ELUS360_PLUGIN_KEY
    && candidate?.plugin?.appSlug === ELUS360_APP_SLUG);
  if (!app || typeof app.slug !== 'string') {
    throw new ActivationError('plugin-app-missing', 'ELUS360 connector app is not available in the company gallery.', 409);
  }
  const method = asArray(app.methods, 'methods').find((candidate) => candidate?.key === ELUS360_BRIDGE_METHOD_KEY);
  if (!method || method.transport !== 'plugin' || method.auth !== 'none') {
    throw new ActivationError('plugin-method-mismatch', 'ELUS360 connector method is not the reviewed bridge method.', 409);
  }

  const secrets = asArray(await api.get(`/api/companies/${companyId}/secrets`), 'secrets');
  const secret = secrets.find((candidate) => candidate?.key === ELUS360_SECRET_KEY && candidate?.status === 'active');
  if (!secret || typeof secret.id !== 'string') {
    throw new ActivationError(
      'secret-missing',
      'Company secret wandora.elus360.bridge-token is not custodied in Paperclip. Ask the owner to paste it in Secrets.',
      409,
    );
  }

  const configPath = `/api/plugins/${plugin.id}/config?companyId=${encodeURIComponent(companyId)}`;
  const existingConfig = await api.get(configPath);
  const existingRef = existingConfig?.configJson?.bridgeToken;
  const desiredRef = { type: 'secret_ref', secretId: secret.id };
  if (!existingRef || existingRef.type !== 'secret_ref' || existingRef.secretId !== secret.id) {
    await api.post(`/api/plugins/${plugin.id}/config`, {
      companyId,
      configJson: { bridgeToken: desiredRef },
    });
  }

  const connections = asArray(await api.get(`/api/companies/${companyId}/tools/connections`), 'connections');
  const existing = connections.find((connection) => {
    if (connection?.status === 'archived') return false;
    const source = connection?.config?.sourceTemplateKey
      ?? connection?.transportConfig?.sourceTemplateKey
      ?? connection?.sourceTemplateKey;
    return source === app.slug;
  });

  if (existing?.status === 'active' && existing?.enabled !== false) {
    const catalog = await fetchConnectionCatalog(api, existing.id);
    const policy = selectCatalogPolicy(catalog);
    const configuration = await readConnectionConfiguration(api, existing.id, policy);
    const existingAgentIds = configuration.agentIds;
    const derivedAgentId = effectiveAgentId ?? (existingAgentIds.length > 0
      ? [...existingAgentIds].sort()[0]
      : null);
    const agentAlreadyBound = effectiveAgentId !== null && existingAgentIds.includes(effectiveAgentId);
    if (configuration.configured && (effectiveAgentId === null || agentAlreadyBound)) {
      return {
        status: 'already_active',
        companyId,
        pluginId: plugin.id,
        connectionId: existing.id,
        secretId: secret.id,
        agentId: derivedAgentId,
        agentIds: existingAgentIds,
        catalog: {
          read: ELUS360_READ_TOOL_NAMES,
          write: ELUS360_WRITE_TOOL_NAMES,
          writeInAskFirst: ELUS360_WRITE_TOOL_NAMES,
        },
      };
    }
    const targetAgentIds = uniqueAgentIds(existingAgentIds, effectiveAgentId ? [effectiveAgentId] : []);
    const finishBody = finalizeBody(policy, targetAgentIds);
    await api.post(`/api/companies/${companyId}/tools/apps/${existing.id}/finish`, finishBody);
    return {
      status: 'active_configured',
      companyId,
      pluginId: plugin.id,
      connectionId: existing.id,
      secretId: secret.id,
      agentId: effectiveAgentId ?? derivedAgentId,
      agentIds: targetAgentIds,
      catalog: {
        read: ELUS360_READ_TOOL_NAMES,
        write: ELUS360_WRITE_TOOL_NAMES,
        writeInAskFirst: ELUS360_WRITE_TOOL_NAMES,
      },
      finish: finishBody,
    };
  }

  const connectBody = {
    galleryKey: app.slug,
    connectionMethodKey: ELUS360_BRIDGE_METHOD_KEY,
    name: 'ELUS360',
  };
  if (existing && existing.status === 'draft') connectBody.resumeConnectionId = existing.id;
  const connected = await api.post(`/api/companies/${companyId}/tools/apps/connect`, connectBody);
  const connectionId = connected?.connectionId ?? connected?.connection?.id;
  if (typeof connectionId !== 'string') {
    throw new ActivationError('connect-response-invalid', 'Paperclip connect did not return a connection id.', 502);
  }
  const catalog = Array.isArray(connected?.catalog) && connected.catalog.length > 0
    ? connected.catalog
    : await fetchConnectionCatalog(api, connectionId);
  const policy = selectCatalogPolicy(catalog);
  const targetAgentIds = uniqueAgentIds(effectiveAgentId ? [effectiveAgentId] : []);
  const finishBody = finalizeBody(policy, targetAgentIds);
  const finished = await api.post(`/api/companies/${companyId}/tools/apps/${connectionId}/finish`, finishBody);
  return {
    status: 'activated',
    companyId,
    pluginId: plugin.id,
    connectionId,
    secretId: secret.id,
    agentId: effectiveAgentId,
    agentIds: targetAgentIds,
    connectionStatus: finished?.connection?.status ?? 'active',
    catalog: {
      read: ELUS360_READ_TOOL_NAMES,
      write: ELUS360_WRITE_TOOL_NAMES,
      writeInAskFirst: ELUS360_WRITE_TOOL_NAMES,
    },
    finish: finishBody,
  };
}

const MANAGED_CATALOG_AGENT_KEY = 'ana-commercial-v1';

function isManagedCatalogAgent(agent) {
  if (!agent || typeof agent.id !== 'string' || agent.status === 'terminated') return false;
  const metadata = agent.metadata && typeof agent.metadata === 'object' && !Array.isArray(agent.metadata)
    ? agent.metadata
    : null;
  const managed = metadata?.pluginManagedAgent;
  const resource = metadata?.paperclipManagedResource;
  if (!managed || typeof managed !== 'object' || managed.agentKey !== MANAGED_CATALOG_AGENT_KEY) return false;
  return managed.pluginKey === ORGANIZATION_ADAPTER_PLUGIN_KEY
    || resource?.pluginKey === ORGANIZATION_ADAPTER_PLUGIN_KEY;
}

export async function resolveManagedCatalogAgentId(api, companyId) {
  requireUuid(companyId, 'companyId');
  const agents = asArray(await api.get(`/api/companies/${companyId}/agents`), 'agents');
  const candidates = agents.filter(isManagedCatalogAgent);
  if (candidates.length === 0) return null;
  if (candidates.length > 1) {
    throw new ActivationError(
      'managed-agent-ambiguous',
      'More than one managed Ana agent exists for this company.',
      409,
    );
  }
  return candidates[0].id;
}

export async function ensureOrganizationAdapterConfig(api, { companyId, secret }) {
  requireUuid(companyId, 'companyId');
  if (typeof secret !== 'string' || secret.length < 32 || secret.length > 8_192) {
    throw new ActivationError('organization-adapter-secret-invalid', 'Organization adapter HMAC secret is invalid.', 422);
  }
  const plugins = asArray(await api.get('/api/plugins'), 'plugins');
  const plugin = plugins.find((candidate) => candidate?.pluginKey === ORGANIZATION_ADAPTER_PLUGIN_KEY);
  if (!plugin || typeof plugin.id !== 'string' || plugin.status !== 'ready') {
    throw new ActivationError(
      'organization-adapter-plugin-unavailable',
      'Organization adapter plugin is not installed or not ready on this Paperclip instance.',
      409,
    );
  }

  const secrets = asArray(await api.get(`/api/companies/${companyId}/secrets`), 'secrets');
  let companySecret = secrets.find((candidate) => candidate?.key === ORGANIZATION_ADAPTER_SECRET_KEY
    && candidate?.status === 'active'
    && typeof candidate?.id === 'string');
  if (!companySecret) {
    const created = await api.post(`/api/companies/${companyId}/secrets`, {
      name: 'Wandora Organization Adapter HMAC',
      key: ORGANIZATION_ADAPTER_SECRET_KEY,
      provider: 'local_encrypted',
      managedMode: 'paperclip_managed',
      value: secret,
      description: 'HMAC for signed Wandora organization adapter webhooks',
    });
    const secretId = created?.secret?.id ?? created?.id;
    if (typeof secretId !== 'string' || !secretId.trim()) {
      throw new ActivationError('organization-adapter-secret-create-failed', 'Paperclip did not return the created organization adapter secret id.', 502);
    }
    companySecret = { id: secretId, key: ORGANIZATION_ADAPTER_SECRET_KEY, status: 'active' };
  }

  const configPath = `/api/plugins/${plugin.id}/config?companyId=${encodeURIComponent(companyId)}`;
  const existingConfig = await api.get(configPath);
  const existingRef = existingConfig?.configJson?.hmacSecret;
  const desiredRef = { type: 'secret_ref', secretId: companySecret.id };
  if (!existingRef || existingRef.type !== 'secret_ref' || existingRef.secretId !== companySecret.id) {
    await api.post(`/api/plugins/${plugin.id}/config`, {
      companyId,
      configJson: { hmacSecret: desiredRef },
    });
  }
  return { pluginId: plugin.id, secretId: companySecret.id };
}

function activeModelCredentialSecrets(secrets) {
  return asArray(secrets, 'secrets').filter((candidate) => candidate
    && candidate.key === MODEL_CREDENTIAL_SECRET_KEY
    && candidate.status === 'active'
    && typeof candidate.id === 'string'
    && candidate.id.trim().length > 0);
}

function isValidModelSourceKey(value) {
  return typeof value === 'string'
    && value.length >= 16
    && value.length <= 4_096
    && !/[\r\n\0]/.test(value);
}

export async function resolveModelCredentialSecret(api, { companyId }) {
  requireUuid(companyId, 'companyId');
  const secrets = await api.get(`/api/companies/${companyId}/secrets`);
  const active = activeModelCredentialSecrets(secrets);
  if (active.length === 0) {
    throw new ActivationError(
      'model-credential-missing',
      'A empresa não tem credencial de modelo ativa na custódia do Paperclip; a Ana não pode ser ativada sem ela.',
      409,
    );
  }
  if (active.length > 1) {
    throw new ActivationError(
      'model-credential-ambiguous',
      'Mais de uma credencial de modelo ativa foi encontrada na custódia do Paperclip.',
      409,
    );
  }
  return { secretId: active[0].id.trim() };
}

/**
 * Resolve a credencial de modelo da empresa; quando ela ainda não existe e há
 * uma fonte controlada configurada, copia o valor para o cofre da empresa.
 * O valor nunca é incluído em resultado, estado, erro ou log.
 */
export async function ensureModelCredentialSecret(api, { companyId, sourceKey = null }) {
  requireUuid(companyId, 'companyId');
  let secrets;
  try {
    secrets = await api.get(`/api/companies/${companyId}/secrets`);
  } catch {
    throw new ActivationError(
      'model-credential-list-failed',
      'Não foi possível consultar a credencial de modelo na custódia do Paperclip.',
      502,
    );
  }
  const active = activeModelCredentialSecrets(secrets);
  if (active.length > 1) {
    throw new ActivationError(
      'model-credential-ambiguous',
      'Mais de uma credencial de modelo ativa foi encontrada na custódia do Paperclip.',
      409,
    );
  }
  if (active.length === 1) return { secretId: active[0].id.trim(), created: false };
  if (!sourceKey) {
    throw new ActivationError(
      'model-credential-missing',
      'A empresa não tem credencial de modelo ativa na custódia do Paperclip; a Ana não pode ser ativada sem ela.',
      409,
    );
  }
  if (!isValidModelSourceKey(sourceKey)) {
    throw new ActivationError(
      'model-credential-source-invalid',
      'A fonte controlada da credencial de modelo é inválida; a Ana não pode receber a credencial.',
      503,
    );
  }
  let created;
  try {
    created = await api.post(`/api/companies/${companyId}/secrets`, {
      name: 'DeepInfra API Key — Ana',
      key: MODEL_CREDENTIAL_SECRET_KEY,
      provider: 'local_encrypted',
      managedMode: 'paperclip_managed',
      value: sourceKey,
      description: 'Credencial de modelo da Ana custodiada para a empresa',
    });
  } catch {
    throw new ActivationError(
      'model-credential-copy-failed',
      'Não foi possível custodiar a credencial de modelo da empresa no Paperclip.',
      502,
    );
  }
  const secretId = typeof created?.secret?.id === 'string'
    ? created.secret.id.trim()
    : (typeof created?.id === 'string' ? created.id.trim() : '');
  if (!secretId) {
    throw new ActivationError(
      'model-credential-copy-failed',
      'O Paperclip não confirmou a criação da credencial de modelo da empresa.',
      502,
    );
  }
  let readback;
  try {
    readback = await api.get(`/api/companies/${companyId}/secrets`);
  } catch {
    throw new ActivationError(
      'model-credential-copy-unconfirmed',
      'Não foi possível confirmar a credencial de modelo da empresa no Paperclip.',
      502,
    );
  }
  const confirmed = activeModelCredentialSecrets(readback);
  if (confirmed.length !== 1 || confirmed[0].id.trim() !== secretId) {
    throw new ActivationError(
      'model-credential-copy-unconfirmed',
      'A credencial de modelo da empresa não foi confirmada na custódia do Paperclip.',
      502,
    );
  }
  return { secretId, created: true };
}

export async function bindManagedAgentModelCredential(api, { companyId, agentId, secretId }) {
  requireUuid(companyId, 'companyId');
  requireUuid(agentId, 'agentId');
  requireUuid(secretId, 'secretId');
  const readAgent = () => api.get(`/api/agents/${agentId}`);
  const isBound = (agent) => {
    const ref = agent?.adapterConfig?.env?.WANDORA_MODEL_API_KEY;
    return Boolean(ref && typeof ref === 'object' && !Array.isArray(ref)
      && ref.type === 'secret_ref' && ref.secretId === secretId);
  };
  let current;
  try {
    current = await readAgent();
  } catch {
    throw new ActivationError(
      'model-credential-bind-failed',
      'Não foi possível ler a Ana no Paperclip para vincular a credencial de modelo.',
      502,
    );
  }
  if (!current || typeof current !== 'object' || current.id !== agentId
    || (typeof current.companyId === 'string' && current.companyId !== companyId)
    || (typeof current.adapterType === 'string' && current.adapterType !== 'wandora_mastra')) {
    throw new ActivationError(
      'model-credential-bind-failed',
      'A Ana retornada pelo Paperclip não corresponde ao vínculo gerido da empresa.',
      502,
    );
  }
  if (isBound(current)) return { bound: true, changed: false };

  const adapterConfig = current.adapterConfig && typeof current.adapterConfig === 'object'
    && !Array.isArray(current.adapterConfig)
    ? current.adapterConfig
    : {};
  const env = adapterConfig.env && typeof adapterConfig.env === 'object' && !Array.isArray(adapterConfig.env)
    ? adapterConfig.env
    : {};
  const desiredRef = { type: 'secret_ref', secretId, version: 'latest' };
  const nextConfig = { ...adapterConfig, env: { ...env, WANDORA_MODEL_API_KEY: desiredRef } };
  let patchFailed = false;
  try {
    await api.patch(`/api/agents/${agentId}`, { adapterConfig: nextConfig });
  } catch {
    patchFailed = true;
  }
  let readback;
  try {
    readback = await readAgent();
  } catch {
    throw new ActivationError(
      'model-credential-bind-failed',
      'Não foi possível confirmar o vínculo da credencial de modelo da Ana no Paperclip.',
      502,
    );
  }
  if (!readback || typeof readback !== 'object' || readback.id !== agentId || !isBound(readback)) {
    throw new ActivationError(
      'model-credential-bind-failed',
      patchFailed
        ? 'O Paperclip não confirmou o vínculo da credencial de modelo da Ana.'
        : 'O vínculo da credencial de modelo da Ana não permaneceu após a atualização.',
      502,
    );
  }
  return { bound: true, changed: true };
}
