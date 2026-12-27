// Allowlist redaction for Wandora Mastra observability spans.
// Prompt, response, tool arguments/results, request context and error details
// never leave this module. Only structural fields and bounded safe metadata
// are preserved.

export const REDACTION_POLICY = 'wandora-mastra-redaction-v1';
export const REDACTED = '[REDACTED]';

const SAFE_TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/;
const SAFE_TYPE_RE = /^[a-z][a-z0-9_]{0,63}$/;
const SAFE_ERROR_NAME_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const SAFE_USAGE_KEY_RE = /^[A-Za-z][A-Za-z0-9]{0,39}$/;

const ALLOWED_ATTRIBUTE_KEYS = new Set([
  'usage',
  'model',
  'modelId',
  'provider',
  'providerId',
  'finishReason',
  'stopReason',
  'toolName',
  'operation',
  'success',
  'errorCode',
  'status',
  'risk',
  'decision',
  'outcome',
  'maxSteps',
  'stepCount',
  'maxOutputTokens',
]);

const ALLOWED_METADATA_KEYS = new Set([
  'runId',
  'workflowId',
  'workflowRunId',
  'workflowStepId',
  'stepId',
  'agentId',
  'toolName',
  'model',
  'modelId',
  'provider',
  'providerId',
  'finishReason',
  'stopReason',
  'success',
  'errorCode',
  'status',
  'risk',
  'decision',
  'outcome',
  'environment',
  'serviceName',
  'experimentId',
  'source',
]);

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function safeToken(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return undefined;
  return SAFE_TOKEN_RE.test(trimmed) ? trimmed : undefined;
}

function safeType(value) {
  if (typeof value !== 'string') return 'unknown';
  return SAFE_TYPE_RE.test(value) ? value : 'unknown';
}

function safeDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return undefined;
}

function sanitizeUsage(value) {
  if (!isObject(value)) return undefined;
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!SAFE_USAGE_KEY_RE.test(key)) continue;
    if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < 0 || entry > 1e12) continue;
    out[key] = entry;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function sanitizeAttributes(value) {
  if (!isObject(value)) return undefined;
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!ALLOWED_ATTRIBUTE_KEYS.has(key)) continue;
    if (key === 'usage') {
      const usage = sanitizeUsage(entry);
      if (usage) out.usage = usage;
      continue;
    }
    if (key === 'success') {
      if (typeof entry === 'boolean') out.success = entry;
      continue;
    }
    if (key === 'maxSteps' || key === 'stepCount' || key === 'maxOutputTokens') {
      if (typeof entry === 'number' && Number.isInteger(entry) && entry >= 0 && entry <= 1_000_000) out[key] = entry;
      continue;
    }
    const safe = safeToken(entry);
    if (safe) out[key] = safe;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function sanitizeMetadata(value) {
  if (!isObject(value)) return undefined;
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!ALLOWED_METADATA_KEYS.has(key)) continue;
    if (typeof entry === 'boolean') {
      out[key] = entry;
      continue;
    }
    if (typeof entry === 'number') {
      if (Number.isFinite(entry) && Math.abs(entry) <= 1e12) out[key] = entry;
      continue;
    }
    const safe = safeToken(entry);
    if (safe) out[key] = safe;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeError(value) {
  if (value === undefined || value === null) return undefined;
  const out = { redacted: true };
  if (isObject(value)) {
    const name = typeof value.name === 'string' && SAFE_ERROR_NAME_RE.test(value.name) ? value.name : undefined;
    const code = safeToken(value.code);
    if (name) out.name = name;
    if (code) out.code = code;
  }
  return out;
}

function sanitizedSpanCore(span) {
  if (!isObject(span)) throw new TypeError('span must be an object');
  const type = safeType(span.type);
  const typeSafe = SAFE_TOKEN_RE.test(type) ? type : 'unknown';
  const name = safeToken(span.name) ?? typeSafe;
  const id = safeToken(span.id);
  const traceId = safeToken(span.traceId);
  const parentSpanId = safeToken(span.parentSpanId);
  const externalParentSpanId = safeToken(span.externalParentSpanId);
  const start = safeDate(span.startTime);
  const end = safeDate(span.endTime);
  const out = {
    policy: REDACTION_POLICY,
    ...(id ? { id } : {}),
    ...(traceId ? { traceId } : {}),
    ...(parentSpanId ? { parentSpanId } : {}),
    ...(externalParentSpanId ? { externalParentSpanId } : {}),
    name,
    type: typeSafe,
    ...(start ? { startTime: start.toISOString() } : {}),
    ...(end ? { endTime: end.toISOString() } : {}),
    ...(start && end ? { durationMs: Math.max(0, end.getTime() - start.getTime()) } : {}),
    isRootSpan: span.isRootSpan === true,
    isEvent: span.isEvent === true,
  };
  if (span.input !== undefined) out.input = { redacted: true };
  if (span.output !== undefined) out.output = { redacted: true };
  if (span.requestContext !== undefined) out.requestContext = { redacted: true };
  const attributes = sanitizeAttributes(span.attributes);
  if (attributes) out.attributes = attributes;
  const metadata = sanitizeMetadata(span.metadata);
  if (metadata) out.metadata = metadata;
  const error = sanitizeError(span.errorInfo);
  if (error) out.error = error;
  return out;
}

export function sanitizeExportedSpan(span) {
  return sanitizedSpanCore(span);
}

export class WandoraRedactionProcessor {
  name = REDACTION_POLICY;

  process(span) {
    if (!isObject(span)) return span;
    const safe = sanitizedSpanCore(span);
    span.name = safe.name;
    span.input = span.input !== undefined ? { redacted: true } : undefined;
    span.output = span.output !== undefined ? { redacted: true } : undefined;
    span.requestContext = span.requestContext !== undefined ? { redacted: true } : undefined;
    span.attributes = safe.attributes;
    span.metadata = safe.metadata;
    span.errorInfo = safe.error;
    span.tags = undefined;
    span.entityId = undefined;
    span.entityName = undefined;
    span.entityVersionId = undefined;
    span.parentEntityId = undefined;
    span.parentEntityName = undefined;
    span.parentEntityVersionId = undefined;
    span.rootEntityId = undefined;
    span.rootEntityName = undefined;
    span.rootEntityVersionId = undefined;
    return span;
  }

  async shutdown() {}
}
