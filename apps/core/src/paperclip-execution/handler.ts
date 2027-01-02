import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { AssignedTask, RuntimeSkillInstruction } from '../agent-runtime/task-runtime.js';
import { ModelCredentialUnavailableError } from '../agent-runtime/task-runtime.js';
import {
  parseModelSelectionInput,
  type ModelSelectionInput,
} from '../agent-runtime/model-catalog.js';
import { PaperclipExecutionBindingError, type PaperclipExecutionService } from './service.js';
import { FastReadIntentError } from '../semantic-routing/fast-read-intent.js';
import type { PaperclipFastReadExecutionService } from './fast-read.js';
import { PaperclipToolGatewayReadBridgeError } from './tool-gateway-read-bridge.js';
import {
  PaperclipRunIdentityError,
  type PaperclipRunIdentity,
} from './paperclip-run-identity.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNATURE_RE = /^sha256=([a-f0-9]{64})$/;
const MAX_CLOCK_SKEW_SECONDS = 300;
const MAX_RUNTIME_SKILLS = 12;
const MAX_SKILL_CONTENT_CHARS = 24000;
const MAX_RUNTIME_SKILL_CONTENT_CHARS = 64000;
const SKILL_RUNTIME_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const SKILL_HASH_RE = /^[a-f0-9]{64}$/;

export type PaperclipExecutionRequest = {
  rawBody: string;
  timestamp: string | undefined;
  signature: string | undefined;
  runToken: string | undefined;
};

export type PaperclipExecutionResponse = {
  status: number;
  body: Record<string, unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  if (!normalized || normalized.length > max) return null;
  return normalized;
}

function parseSkills(
  value: unknown,
  companyId: string,
): { ok: true; skills: RuntimeSkillInstruction[] } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, skills: [] };
  if (!Array.isArray(value) || value.length > MAX_RUNTIME_SKILLS) {
    return { ok: false, error: 'invalid-execution-request' };
  }
  const skills: RuntimeSkillInstruction[] = [];
  const keys = new Set<string>();
  let totalChars = 0;
  for (const raw of value) {
    if (!isRecord(raw)) return { ok: false, error: 'invalid-execution-request' };
    const key = typeof raw.key === 'string' ? raw.key.trim() : '';
    const runtimeName = typeof raw.runtimeName === 'string' ? raw.runtimeName.trim() : '';
    const versionId = raw.versionId === null || raw.versionId === undefined
      ? null
      : typeof raw.versionId === 'string' && UUID_RE.test(raw.versionId.trim())
        ? raw.versionId.trim().toLowerCase()
        : undefined;
    const sha256 = typeof raw.sha256 === 'string' ? raw.sha256.trim().toLowerCase() : '';
    const content = typeof raw.content === 'string' ? raw.content : '';
    const prefix = `company/${companyId}/`;
    const slug = key.startsWith(prefix) ? key.slice(prefix.length) : '';
    if (
      !key
      || !slug
      || !/^[a-z0-9][a-z0-9._-]{0,80}$/.test(slug)
      || keys.has(key)
      || !runtimeName
      || !SKILL_RUNTIME_NAME_RE.test(runtimeName)
      || versionId === undefined
      || !content.trim()
      || content.length > MAX_SKILL_CONTENT_CHARS
      || content.includes('\u0000')
    ) {
      return { ok: false, error: 'invalid-execution-request' };
    }
    totalChars += content.length;
    if (totalChars > MAX_RUNTIME_SKILL_CONTENT_CHARS) {
      return { ok: false, error: 'invalid-execution-request' };
    }
    if (!SKILL_HASH_RE.test(sha256)) return { ok: false, error: 'invalid-skill-integrity' };
    const computed = createHash('sha256').update(content, 'utf8').digest('hex');
    if (computed !== sha256) return { ok: false, error: 'invalid-skill-integrity' };
    keys.add(key);
    skills.push({ key, runtimeName, versionId, sha256, content });
  }
  skills.sort((left, right) => left.key.localeCompare(right.key));
  return { ok: true, skills };
}

type ParsedExecutionBody = {
  paperclipAgentId: string;
  paperclipCompanyId: string;
  paperclipRunId: string;
  workId: string | null;
  task: AssignedTask;
  fastRead: { intentToken: string; correlationId: string } | null;
  modelApiKey: string | null;
  model: ModelSelectionInput | null;
  skills: RuntimeSkillInstruction[];
};

function parseBody(rawBody: string): { ok: true; value: ParsedExecutionBody } | { ok: false; error: string } {
  let value: unknown;
  try { value = JSON.parse(rawBody); } catch { return { ok: false, error: 'invalid-execution-request' }; }
  if (!isRecord(value) || !isRecord(value.task)) return { ok: false, error: 'invalid-execution-request' };

  const paperclipAgentId = String(value.paperclipAgentId ?? '');
  const paperclipCompanyId = String(value.paperclipCompanyId ?? '');
  const paperclipRunId = String(value.paperclipRunId ?? '');
  if (!UUID_RE.test(paperclipAgentId) || !UUID_RE.test(paperclipCompanyId) || !UUID_RE.test(paperclipRunId)) {
    return { ok: false, error: 'invalid-execution-request' };
  }

  const title = optionalText(value.task.title, 12_000);
  const description = optionalText(value.task.description, 12_000);
  const suppliedWorkId = value.task.workId;
  const workId = suppliedWorkId === null || suppliedWorkId === undefined
    ? null
    : String(suppliedWorkId).trim().toLowerCase();
  if (!title && !description) return { ok: false, error: 'invalid-execution-request' };
  if (workId !== null && !UUID_RE.test(workId)) return { ok: false, error: 'invalid-execution-request' };

  let fastRead: { intentToken: string; correlationId: string } | null = null;
  if (value.fastRead !== undefined && value.fastRead !== null) {
    if (!isRecord(value.fastRead) || workId !== null) return { ok: false, error: 'invalid-execution-request' };
    const intentToken = optionalText(value.fastRead.intentToken, 8192);
    const correlationId = optionalText(value.fastRead.correlationId, 64);
    if (!intentToken || !correlationId || !UUID_RE.test(correlationId) || description !== null) {
      return { ok: false, error: 'invalid-execution-request' };
    }
    fastRead = { intentToken, correlationId: correlationId.toLowerCase() };
  }

  let modelApiKey: string | null = null;
  if (value.modelApiKey !== undefined && value.modelApiKey !== null) {
    if (typeof value.modelApiKey !== 'string') return { ok: false, error: 'invalid-execution-request' };
    const normalized = value.modelApiKey.trim();
    if (normalized.length < 20 || normalized.length > 4096 || /\s/.test(normalized)) {
      return { ok: false, error: 'invalid-execution-request' };
    }
    modelApiKey = normalized;
  }

  let model: ModelSelectionInput | null = null;
  if (value.model !== undefined && value.model !== null) {
    model = parseModelSelectionInput(value.model);
    if (!model) return { ok: false, error: 'invalid-execution-request' };
  }

  const skills = parseSkills(value.skills, paperclipCompanyId);
  if (!skills.ok) return skills;

  return {
    ok: true,
    value: {
      paperclipAgentId,
      paperclipCompanyId,
      paperclipRunId,
      workId,
      task: { title: title ?? description!, description },
      fastRead,
      modelApiKey,
      model,
      skills: skills.skills,
    },
  };
}

export function signPaperclipExecutionRequest(secret: string, timestamp: string, rawBody: string): string {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return `sha256=${digest}`;
}

function authorized(secret: string, request: PaperclipExecutionRequest, now: number): boolean {
  if (!request.timestamp || !request.signature) return false;
  if (!/^\d{10}$/.test(request.timestamp)) return false;
  const seconds = Number(request.timestamp);
  if (!Number.isSafeInteger(seconds)) return false;
  if (Math.abs(Math.floor(now / 1000) - seconds) > MAX_CLOCK_SKEW_SECONDS) return false;
  const match = SIGNATURE_RE.exec(request.signature);
  if (!match?.[1]) return false;
  const supplied = Buffer.from(match[1], 'hex');
  const expected = Buffer.from(
    signPaperclipExecutionRequest(secret, request.timestamp, request.rawBody).slice(7),
    'hex',
  );
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function createPaperclipExecutionHandler(deps: {
  secret: string;
  verifyRunIdentity: (input: {
    runToken: string;
    paperclipRunId: string;
    paperclipAgentId: string;
    paperclipCompanyId: string;
  }) => Promise<PaperclipRunIdentity>;
  service: Pick<PaperclipExecutionService, 'execute'>;
  fastReadService?: Pick<PaperclipFastReadExecutionService, 'execute'>;
  now?: () => number;
}) {
  const now = deps.now ?? (() => Date.now());
  return async (request: PaperclipExecutionRequest): Promise<PaperclipExecutionResponse> => {
    if (!authorized(deps.secret, request, now())) {
      return { status: 401, body: { error: 'unauthorized' } };
    }
    const runToken = request.runToken?.trim();
    if (!runToken || runToken.length > 16_384) {
      return { status: 401, body: { error: 'unauthorized' } };
    }
    const parsedBody = parseBody(request.rawBody);
    if (!parsedBody.ok) return { status: 400, body: { error: parsedBody.error } };
    const parsed = parsedBody.value;

    try {
      const identity = await deps.verifyRunIdentity({
        runToken,
        paperclipRunId: parsed.paperclipRunId,
        paperclipAgentId: parsed.paperclipAgentId,
        paperclipCompanyId: parsed.paperclipCompanyId,
      });
      if (parsed.fastRead) {
        if (!deps.fastReadService) {
          return { status: 409, body: { error: 'fast-read-unavailable' } };
        }
        const result = await deps.fastReadService.execute({
          identity,
          runToken,
          paperclipRunId: parsed.paperclipRunId,
          intentToken: parsed.fastRead.intentToken,
          correlationId: parsed.fastRead.correlationId,
          request: parsed.task.title,
          nowMs: now(),
        });
        return { status: 200, body: result };
      }
      const result = await deps.service.execute({
        identity,
        runToken,
        paperclipRunId: parsed.paperclipRunId,
        workId: parsed.workId,
        task: parsed.task,
        ...(parsed.modelApiKey ? { modelApiKey: parsed.modelApiKey } : {}),
        ...(parsed.model ? { model: parsed.model } : {}),
        ...(parsed.skills.length > 0 ? { skills: parsed.skills } : {}),
      });
      return { status: 200, body: result };
    } catch (error) {
      if (error instanceof ModelCredentialUnavailableError) {
        return { status: 409, body: { error: 'model-credential-unavailable' } };
      }
      if (error instanceof PaperclipRunIdentityError) {
        return {
          status: error.code === 'invalid' ? 401 : 503,
          body: { error: error.code === 'invalid' ? 'unauthorized' : 'paperclip-identity-unavailable' },
        };
      }
      if (error instanceof FastReadIntentError) {
        return { status: 401, body: { error: 'fast-read-intent-invalid' } };
      }
      if (error instanceof PaperclipExecutionBindingError) {
        return { status: 409, body: { error: 'employee-execution-unavailable' } };
      }
      if (error instanceof Error && error.message === 'fast_read_capability_unavailable') {
        return { status: 409, body: { error: 'fast-read-capability-unavailable' } };
      }
      if (error instanceof PaperclipToolGatewayReadBridgeError && error.code === 'tool-failed') {
        return { status: 422, body: { error: 'read-tool-failed' } };
      }
      return { status: 500, body: { error: 'internal-error' } };
    }
  };
}
