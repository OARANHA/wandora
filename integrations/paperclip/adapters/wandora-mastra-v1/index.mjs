import { createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

const TYPE = 'wandora_mastra';
const CANONICAL_BRIDGE_URL = 'http://wandora-core:8788/internal/v1/paperclip/execution';
const MAX_SECRET_LENGTH = 8192;
const MAX_TASK_TEXT = 12000;
const DEFAULT_BRIDGE_TIMEOUT_MS = 60000;
const MIN_BRIDGE_TIMEOUT_MS = 10000;
const MAX_BRIDGE_TIMEOUT_MS = 120000;
const ISSUE_COMPLETION_TIMEOUT_MS = 5000;
const READ_TOOL_FAILURE_UNBLOCK_ACTION =
  'Resolve the read-tool failure, then create a fresh explicitly authorized Wandora customer work if another read is required.';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APPROVED_MODEL_SELECTIONS = new Set([
  'deepinfra\u0000deepseek-ai/DeepSeek-V4.1-Flash-1017',
  'deepinfra\u0000deepseek-ai/DeepSeek-V4.1-Flash-1214',
  'mistral\u0000mistral-small-2603',
]);
const MODEL_PROVIDER_RE = /^[a-z][a-z0-9_-]{1,40}$/;
const MODEL_ID_RE = /^[A-Za-z0-9._/-]{1,160}$/;
const SKILL_KEY_PREFIX = 'company/';
const SKILL_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,80}$/;
const SKILL_RUNTIME_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const MAX_RUNTIME_SKILLS = 12;
const MAX_SKILL_CONTENT_CHARS = 24000;
const MAX_RUNTIME_SKILL_CONTENT_CHARS = 64000;

function requiredString(value, code, max = 4096) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized || normalized.length > max) throw new Error(code);
  return normalized;
}

function optionalString(value, max = MAX_TASK_TEXT) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  if (!normalized) return null;
  return normalized.slice(0, max);
}

function executionModelApiKey(config) {
  const env = isRecord(config?.env) ? config.env : null;
  if (!env || env.WANDORA_MODEL_API_KEY === undefined || env.WANDORA_MODEL_API_KEY === null) {
    return null;
  }
  const value = requiredString(env.WANDORA_MODEL_API_KEY, 'wandora_model_api_key_invalid', 4096);
  if (value.length < 20 || /\s/.test(value)) throw new Error('wandora_model_api_key_invalid');
  return value;
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function skillSyncPreference(config) {
  const sync = isRecord(config?.paperclipSkillSync) ? config.paperclipSkillSync : null;
  if (!sync || !Object.prototype.hasOwnProperty.call(sync, 'desiredSkills')) {
    return { explicit: false, entries: [] };
  }
  const raw = Array.isArray(sync.desiredSkills) ? sync.desiredSkills : [];
  const entries = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const key = item.trim();
      if (key) entries.push({ key, versionId: null });
    } else if (isRecord(item) && typeof item.key === 'string') {
      const key = item.key.trim();
      if (!key) continue;
      const versionId = typeof item.versionId === 'string' && item.versionId.trim() ? item.versionId.trim() : null;
      entries.push({ key, versionId });
    }
  }
  const deduped = [];
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.key)) continue;
    seen.add(entry.key);
    deduped.push(entry);
  }
  return { explicit: true, entries: deduped };
}

function configuredRuntimeSkills(config) {
  const raw = config?.paperclipRuntimeSkills;
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error('wandora_skills_invalid');
  return raw.map((value) => {
    if (!isRecord(value)) throw new Error('wandora_skills_invalid');
    const key = typeof value.key === 'string' ? value.key.trim() : '';
    const runtimeName = typeof value.runtimeName === 'string' ? value.runtimeName.trim() : '';
    const source = typeof value.source === 'string' ? value.source.trim() : '';
    const versionId = typeof value.versionId === 'string' && value.versionId.trim() ? value.versionId.trim() : null;
    const sourceStatus = value.sourceStatus === 'missing' ? 'missing' : 'available';
    if (!key || !runtimeName || !source) throw new Error('wandora_skills_invalid');
    return { key, runtimeName, source, versionId, sourceStatus };
  });
}

function isCompanySkillKey(key, companyId) {
  const prefix = `company/${companyId}/`;
  if (!key.startsWith(prefix)) return false;
  return SKILL_SLUG_RE.test(key.slice(prefix.length));
}

function desiredCompanySkills(config, companyId) {
  const runtimeEntries = configuredRuntimeSkills(config);
  if (runtimeEntries.length === 0) return [];
  const preference = skillSyncPreference(config);
  // Direct execution requires the explicit assignment preference written by
  // Paperclip. Without it, a stale runtime entry must never become a skill.
  if (!preference.explicit) throw new Error('wandora_skill_assignment_required');
  const byKey = new Map(runtimeEntries.map((entry) => [entry.key, entry]));
  for (const entry of runtimeEntries) {
    if (entry.key.startsWith(SKILL_KEY_PREFIX) && !isCompanySkillKey(entry.key, companyId)) {
      throw new Error('wandora_skill_scope_invalid');
    }
  }
  const selected = [];
  for (const desired of preference.entries) {
    // Paperclip bundled operational/feedback skills are not company skills and
    // this remote adapter does not expose Paperclip's local tools to Ana.
    if (!desired.key.startsWith(SKILL_KEY_PREFIX)) continue;
    if (!isCompanySkillKey(desired.key, companyId)) throw new Error('wandora_skill_scope_invalid');
    const entry = byKey.get(desired.key);
    if (!entry || entry.sourceStatus === 'missing') throw new Error('wandora_skill_unavailable');
    selected.push(entry);
  }
  if (selected.length > MAX_RUNTIME_SKILLS) throw new Error('wandora_skills_too_many');
  return selected;
}

async function runtimeSkillsPayload(config, companyId) {
  const selected = desiredCompanySkills(config, companyId);
  const skills = [];
  let totalChars = 0;
  for (const entry of selected) {
    if (!SKILL_RUNTIME_NAME_RE.test(entry.runtimeName)) throw new Error('wandora_skill_invalid');
    if (entry.versionId !== null && !UUID_RE.test(entry.versionId)) throw new Error('wandora_skill_invalid');
    let content;
    try {
      content = await readFile(join(entry.source, 'SKILL.md'), 'utf8');
    } catch {
      throw new Error('wandora_skill_unavailable');
    }
    if (content.length > MAX_SKILL_CONTENT_CHARS) throw new Error('wandora_skill_too_large');
    if (!content.trim() || content.includes('\u0000')) throw new Error('wandora_skill_invalid');
    totalChars += content.length;
    if (totalChars > MAX_RUNTIME_SKILL_CONTENT_CHARS) throw new Error('wandora_skills_too_large');
    const sha256 = createHash('sha256').update(content, 'utf8').digest('hex');
    skills.push({
      key: entry.key,
      runtimeName: entry.runtimeName,
      versionId: entry.versionId,
      sha256,
      content,
    });
  }
  skills.sort((left, right) => left.key.localeCompare(right.key));
  return skills;
}

function runtimeSkillSnapshot({ adapterType, companyId, config, desiredOverride = null }) {
  const rawEntries = Array.isArray(config?.paperclipRuntimeSkills) ? config.paperclipRuntimeSkills : [];
  const preference = skillSyncPreference(config);
  const overrideKeys = Array.isArray(desiredOverride)
    ? desiredOverride.map((value) => (
      typeof value === 'string'
        ? value.trim()
        : isRecord(value) && typeof value.key === 'string'
          ? value.key.trim()
          : ''
    )).filter(Boolean)
    : null;
  const desiredKeys = overrideKeys
    ?? (preference.explicit
      ? preference.entries.map((entry) => entry.key)
      : rawEntries.flatMap((entry) => (
        isRecord(entry) && typeof entry.key === 'string' && entry.key.trim() ? [entry.key.trim()] : []
      )));
  const desiredSet = new Set(desiredKeys);
  const entries = [];
  const warnings = [];
  const availableByKey = new Map();

  for (const value of rawEntries) {
    if (!isRecord(value)) continue;
    const key = typeof value.key === 'string' ? value.key.trim() : '';
    const runtimeName = typeof value.runtimeName === 'string' ? value.runtimeName.trim() : '';
    const source = typeof value.source === 'string' ? value.source.trim() : '';
    if (!key || !runtimeName || !source) continue;
    const missing = value.sourceStatus === 'missing';
    const versionId = typeof value.versionId === 'string' && value.versionId.trim() ? value.versionId.trim() : null;
    const currentVersionId = typeof value.currentVersionId === 'string' && value.currentVersionId.trim()
      ? value.currentVersionId.trim()
      : versionId;
    const desired = desiredSet.has(key);
    const scoped = key.startsWith(SKILL_KEY_PREFIX) && isCompanySkillKey(key, companyId);
    availableByKey.set(key, { key, versionId });
    entries.push({
      key,
      runtimeName,
      versionId,
      currentVersionId,
      desired,
      managed: true,
      state: missing ? 'missing' : desired && scoped ? 'configured' : 'available',
      origin: scoped ? 'company_managed' : 'external_unknown',
      originLabel: scoped ? 'Wandora company skill' : 'Paperclip runtime skill',
      locationLabel: desired && scoped ? 'Runtime da Ana (próxima execução)' : null,
      readOnly: true,
      sourcePath: missing ? null : source,
      targetPath: null,
      detail: missing
        ? 'Conteúdo da skill ausente no snapshot do Paperclip; a execução falha fechado.'
        : desired && scoped
          ? 'Será materializada na próxima execução da Ana pelo bridge assinado; não há instalação local persistente.'
          : null,
    });
  }

  for (const key of desiredSet) {
    if (availableByKey.has(key)) continue;
    warnings.push(`Desired skill "${key}" is not available from the Paperclip runtime snapshot.`);
    entries.push({
      key,
      runtimeName: null,
      versionId: null,
      desired: true,
      managed: true,
      state: 'missing',
      origin: 'external_unknown',
      originLabel: 'External or unavailable',
      readOnly: true,
      sourcePath: null,
      targetPath: null,
      detail: 'Skill desejada sem entrada disponível no snapshot do Paperclip; a execução falha fechado.',
    });
  }

  entries.sort((left, right) => left.key.localeCompare(right.key));
  return {
    adapterType,
    supported: true,
    mode: 'ephemeral',
    desiredSkills: Array.from(desiredSet),
    desiredSkillEntries: Array.from(desiredSet).map((key) => ({
      key,
      versionId: availableByKey.get(key)?.versionId ?? null,
    })),
    entries,
    warnings,
  };
}

function executionModelSelection(config) {
  const raw = isRecord(config) ? config.model : undefined;
  if (raw === undefined || raw === null) return null;
  if (!isRecord(raw)) throw new Error('wandora_model_selection_invalid');
  const keys = Object.keys(raw);
  if (keys.length !== 2 || !keys.includes('providerId') || !keys.includes('modelId')) {
    throw new Error('wandora_model_selection_invalid');
  }
  const providerId = raw.providerId;
  const modelId = raw.modelId;
  if (
    typeof providerId !== 'string'
    || typeof modelId !== 'string'
    || !MODEL_PROVIDER_RE.test(providerId)
    || !MODEL_ID_RE.test(modelId)
    || !APPROVED_MODEL_SELECTIONS.has(`${providerId}\u0000${modelId}`)
  ) {
    throw new Error('wandora_model_selection_invalid');
  }
  return { providerId, modelId };
}

function nonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

const WORK_MARKER_RE =
  /^<!-- wandora-work-v1:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}) -->\r?\n?/i;

const FAST_READ_PROMPT_PREFIX = 'WANDORA_FAST_READ_V1 ';

function fastReadWake(context) {
  const wake = isRecord(context?.paperclipWake) ? context.paperclipWake : null;
  const message = wake && isRecord(wake.agentMessage) ? wake.agentMessage : null;
  if (!message || message.source !== 'plugin_invoke' || message.pluginKey !== 'wandora.organization-adapter-v1') {
    return null;
  }
  if (context?.paperclipIssue) throw new Error('wandora_fast_read_issue_not_allowed');

  const text = requiredString(message.text, 'wandora_fast_read_message_required', 24000);
  if (!text.startsWith(FAST_READ_PROMPT_PREFIX)) return null;

  let value;
  try {
    value = JSON.parse(Buffer.from(text.slice(FAST_READ_PROMPT_PREFIX.length), 'base64url').toString('utf8'));
  } catch {
    throw new Error('wandora_fast_read_wake_invalid');
  }
  if (!isRecord(value) || value.version !== 1) throw new Error('wandora_fast_read_wake_invalid');

  const correlationId = requiredString(value.correlationId, 'wandora_fast_read_correlation_required', 64).toLowerCase();
  if (!UUID_RE.test(correlationId)) throw new Error('wandora_fast_read_correlation_invalid');
  const intentToken = requiredString(value.intentToken, 'wandora_fast_read_intent_required', 8192);
  const request = requiredString(value.request, 'wandora_fast_read_request_required', MAX_TASK_TEXT);
  return { correlationId, intentToken, request };
}

function reviewedTask(context) {
  const issue = context?.paperclipIssue && typeof context.paperclipIssue === 'object'
    ? context.paperclipIssue
    : {};
  const rawDescription = optionalString(issue.description);
  const match = rawDescription ? WORK_MARKER_RE.exec(rawDescription) : null;
  const workId = match?.[1]?.toLowerCase() ?? null;
  const description = rawDescription && match
    ? optionalString(rawDescription.slice(match[0].length))
    : rawDescription;
  return {
    workId,
    issueId: optionalString(issue.id, 255),
    identifier: optionalString(issue.identifier, 255),
    title: optionalString(issue.title),
    description,
    workMode: optionalString(issue.workMode, 128),
    wakeReason: optionalString(context?.wakeReason, 255),
    wakeCommentId: optionalString(context?.wakeCommentId ?? context?.commentId, 255),
  };
}

async function bridgeSecret(env = process.env) {
  const path = requiredString(
    env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_SECRET_FILE,
    'wandora_bridge_secret_file_required',
    4096,
  );
  if (!isAbsolute(path)) throw new Error('wandora_bridge_secret_file_must_be_absolute');
  const secret = (await readFile(path, 'utf8')).trim();
  if (secret.length < 32 || secret.length > MAX_SECRET_LENGTH) {
    throw new Error('wandora_bridge_secret_invalid');
  }
  return secret;
}

function bridgeUrl(env = process.env) {
  const value = requiredString(
    env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_URL,
    'wandora_bridge_url_required',
    2048,
  );
  const url = new URL(value);
  if (url.toString() !== CANONICAL_BRIDGE_URL) {
    throw new Error('wandora_bridge_url_not_canonical');
  }
  return url;
}

function bridgeTimeoutMs(env = process.env) {
  const value = Number(env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_TIMEOUT_MS ?? DEFAULT_BRIDGE_TIMEOUT_MS);
  if (
    !Number.isInteger(value)
    || value < MIN_BRIDGE_TIMEOUT_MS
    || value > MAX_BRIDGE_TIMEOUT_MS
  ) {
    throw new Error('wandora_bridge_timeout_invalid');
  }
  return value;
}

function paperclipIssueUrl(issueId, env = process.env) {
  if (!UUID_RE.test(issueId)) throw new Error('paperclip_work_issue_id_invalid');

  const listenHost = requiredString(
    env.PAPERCLIP_LISTEN_HOST,
    'paperclip_listen_host_required',
    255,
  );
  const listenPort = Number(
    requiredString(
      env.PAPERCLIP_LISTEN_PORT,
      'paperclip_listen_port_required',
      16,
    ),
  );
  if (!Number.isInteger(listenPort) || listenPort < 1 || listenPort > 65535) {
    throw new Error('paperclip_listen_port_invalid');
  }

  // Mirror Paperclip's own buildPaperclipEnv resolveHostForUrl rule:
  // wildcard listeners are reached through localhost for same-process API calls.
  const localHost = listenHost === '0.0.0.0' || listenHost === '::'
    ? 'localhost'
    : listenHost;

  const urlHost = localHost.includes(':') && !localHost.startsWith('[')
    ? `[${localHost}]`
    : localHost;
  return new URL(`http://${urlHost}:${listenPort}/api/issues/${issueId}`);
}

function sign(secret, timestamp, rawBody) {
  return createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
}

function normalizedUsage(value) {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) throw new Error('wandora_execution_invalid_usage');

  const inputTokens = nonNegativeInteger(value.inputTokens);
  const outputTokens = nonNegativeInteger(value.outputTokens);
  const cachedInputTokens = value.cachedInputTokens === null || value.cachedInputTokens === undefined
    ? 0
    : nonNegativeInteger(value.cachedInputTokens);

  if (
    value.inputTokens === null
    && value.outputTokens === null
    && (value.cachedInputTokens === null || value.cachedInputTokens === undefined)
  ) {
    return null;
  }
  if (inputTokens === null || outputTokens === null || cachedInputTokens === null) {
    throw new Error('wandora_execution_invalid_usage');
  }
  return { inputTokens, outputTokens, cachedInputTokens };
}

function successPayload(value) {
  if (!isRecord(value)) {
    throw new Error('wandora_execution_invalid_success');
  }
  const executionId = requiredString(value.executionId, 'wandora_execution_id_missing', 255);
  const model = typeof value.model === 'string' && value.model.trim() ? value.model.trim() : null;
  const summary = typeof value.summary === 'string' && value.summary.trim()
    ? value.summary.trim().slice(0, 12000)
    : 'Wandora execution accepted';
  const usage = normalizedUsage(value.usage);
  return { executionId, model, summary, usage };
}

async function readIssueStatus(url, runToken, paperclipRunId) {
  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${runToken}`,
        'x-paperclip-run-id': paperclipRunId,
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(ISSUE_COMPLETION_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  const value = await response.json().catch(() => null);
  if (!isRecord(value) || typeof value.status !== 'string') return null;
  return value.status;
}

async function patchIssueDoneOnce(url, issueId, runToken, paperclipRunId) {
  let response;
  try {
    response = await fetch(url, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${runToken}`,
        'x-paperclip-run-id': paperclipRunId,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ status: 'done' }),
      signal: AbortSignal.timeout(ISSUE_COMPLETION_TIMEOUT_MS),
    });
  } catch {
    return 'ambiguous';
  }

  if (!response.ok) {
    if (response.status >= 400 && response.status < 500) {
      throw new Error(`paperclip_issue_completion_failed_${response.status}`);
    }
    return 'ambiguous';
  }

  const value = await response.json().catch(() => null);
  if (isRecord(value) && value.id === issueId && value.status === 'done') {
    return 'done';
  }
  return 'ambiguous';
}

async function completeCustomerWorkIssue(issueId, runToken, paperclipRunId) {
  const url = paperclipIssueUrl(issueId);
  const first = await patchIssueDoneOnce(url, issueId, runToken, paperclipRunId);
  if (first === 'done') return;

  const status = await readIssueStatus(url, runToken, paperclipRunId);
  if (status === 'done') return;
  if (status !== 'todo' && status !== 'in_progress') {
    throw new Error('paperclip_issue_completion_uncertain');
  }

  const second = await patchIssueDoneOnce(url, issueId, runToken, paperclipRunId);
  if (second === 'done') return;

  const confirmed = await readIssueStatus(url, runToken, paperclipRunId);
  if (confirmed !== 'done') {
    throw new Error('paperclip_issue_completion_uncertain');
  }
}

async function patchIssueBlockedOnce(url, issueId, paperclipAgentId, runToken, paperclipRunId) {
  let response;
  try {
    response = await fetch(url, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${runToken}`,
        'x-paperclip-run-id': paperclipRunId,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        status: 'blocked',
        unblockDescriptor: {
          owner: { agentId: paperclipAgentId },
          action: READ_TOOL_FAILURE_UNBLOCK_ACTION,
        },
      }),
      signal: AbortSignal.timeout(ISSUE_COMPLETION_TIMEOUT_MS),
    });
  } catch {
    return 'ambiguous';
  }

  if (!response.ok) {
    if (response.status >= 400 && response.status < 500) {
      throw new Error(`paperclip_issue_block_failed_${response.status}`);
    }
    return 'ambiguous';
  }

  const value = await response.json().catch(() => null);
  if (isRecord(value) && value.id === issueId && value.status === 'blocked') {
    return 'blocked';
  }
  return 'ambiguous';
}

async function blockCustomerWorkIssueAfterReadToolFailure(
  issueId,
  paperclipAgentId,
  runToken,
  paperclipRunId,
) {
  const url = paperclipIssueUrl(issueId);
  const first = await patchIssueBlockedOnce(
    url,
    issueId,
    paperclipAgentId,
    runToken,
    paperclipRunId,
  );
  if (first === 'blocked') return;

  const status = await readIssueStatus(url, runToken, paperclipRunId);
  if (status === 'blocked') return;
  if (status !== 'todo' && status !== 'in_progress') {
    throw new Error('paperclip_issue_block_uncertain');
  }

  const second = await patchIssueBlockedOnce(
    url,
    issueId,
    paperclipAgentId,
    runToken,
    paperclipRunId,
  );
  if (second === 'blocked') return;

  const confirmed = await readIssueStatus(url, runToken, paperclipRunId);
  if (confirmed !== 'blocked') {
    throw new Error('paperclip_issue_block_uncertain');
  }
}

export function createServerAdapter() {
  return {
    type: TYPE,
    supportsLocalAgentJwt: true,
    models: [],
    agentConfigurationDoc:
      'Wandora-managed adapter. Endpoint and HMAC custody are operator-owned and are not configured per agent.',
    async listSkills(ctx) {
      const companyId = requiredString(ctx?.companyId, 'paperclip_company_id_required', 255);
      return runtimeSkillSnapshot({
        adapterType: TYPE,
        companyId,
        config: isRecord(ctx?.config) ? ctx.config : {},
      });
    },
    async syncSkills(ctx, desiredSkills) {
      const companyId = requiredString(ctx?.companyId, 'paperclip_company_id_required', 255);
      return runtimeSkillSnapshot({
        adapterType: TYPE,
        companyId,
        config: isRecord(ctx?.config) ? ctx.config : {},
        desiredOverride: Array.isArray(desiredSkills) ? desiredSkills : null,
      });
    },
    async testEnvironment() {
      try {
        bridgeUrl();
        bridgeTimeoutMs();
        paperclipIssueUrl('00000000-0000-4000-8000-000000000001');
        await bridgeSecret();
        return {
          adapterType: TYPE,
          status: 'pass',
          checks: [{ code: 'wandora-bridge-config', level: 'info', message: 'Private Wandora bridge configuration is valid.' }],
          testedAt: new Date().toISOString(),
        };
      } catch (error) {
        return {
          adapterType: TYPE,
          status: 'fail',
          checks: [{ code: 'wandora-bridge-config', level: 'error', message: error instanceof Error ? error.message : String(error) }],
          testedAt: new Date().toISOString(),
        };
      }
    },
    async execute(ctx) {
      const endpoint = bridgeUrl();
      const secret = await bridgeSecret();
      const runToken = requiredString(ctx.authToken, 'paperclip_run_token_required', 16384);
      const paperclipAgentId = requiredString(ctx.agent?.id, 'paperclip_agent_id_required', 255);
      const paperclipCompanyId = requiredString(ctx.agent?.companyId, 'paperclip_company_id_required', 255);
      const paperclipRunId = requiredString(ctx.runId, 'paperclip_run_id_required', 255);
      const modelApiKey = executionModelApiKey(ctx.config);
      const model = executionModelSelection(ctx.config);
      const skills = await runtimeSkillsPayload(ctx.config, paperclipCompanyId);
      const fastRead = fastReadWake(ctx.context);
      const task = fastRead
        ? {
            workId: null,
            issueId: null,
            identifier: null,
            title: fastRead.request,
            description: null,
            workMode: null,
            wakeReason: optionalString(ctx.context?.wakeReason, 24_000),
            wakeCommentId: null,
          }
        : reviewedTask(ctx.context);
      const timestamp = String(Math.floor(Date.now() / 1000));
      const rawBody = JSON.stringify({
        paperclipAgentId,
        paperclipCompanyId,
        paperclipRunId,
        task,
        ...(model ? { model } : {}),
        ...(modelApiKey ? { modelApiKey } : {}),
        ...(skills.length > 0 ? { skills } : {}),
        ...(fastRead ? {
          fastRead: {
            intentToken: fastRead.intentToken,
            correlationId: fastRead.correlationId,
          },
        } : {}),
      });
      const signature = sign(secret, timestamp, rawBody);

      let response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-wandora-paperclip-timestamp': timestamp,
            'x-wandora-paperclip-signature': `sha256=${signature}`,
            'x-wandora-paperclip-run-token': runToken,
          },
          body: rawBody,
          signal: AbortSignal.timeout(bridgeTimeoutMs()),
        });
      } catch {
        throw new Error('wandora_execution_unavailable');
      }
      if (!response.ok) {
        if (response.status === 422 && task.workId) {
          const failure = await response.json().catch(() => null);
          if (isRecord(failure) && failure.error === 'read-tool-failed') {
            const issueId = requiredString(task.issueId, 'paperclip_work_issue_id_required', 255);
            await blockCustomerWorkIssueAfterReadToolFailure(
              issueId,
              paperclipAgentId,
              runToken,
              paperclipRunId,
            );
          }
        }
        throw new Error(`wandora_execution_failed_${response.status}`);
      }

      const result = successPayload(await response.json());
      if (task.workId) {
        const issueId = requiredString(task.issueId, 'paperclip_work_issue_id_required', 255);
        await completeCustomerWorkIssue(issueId, runToken, paperclipRunId);
      }

      return {
        exitCode: 0,
        signal: null,
        timedOut: false,
        provider: 'wandora',
        model: result.model,
        summary: result.summary,
        ...(result.usage ? { usage: result.usage, usageBasis: 'per_run' } : {}),
        resultJson: {
          executionId: result.executionId,
          ...(result.model ? { model: result.model } : {}),
          summary: result.summary,
        },
      };
    },
  };
}
