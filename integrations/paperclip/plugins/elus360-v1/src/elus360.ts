// ELUS360 connector core for the Wandora Paperclip plugin.
//
// Fixed origin, fixed upstream tool table, no caller-supplied URL/tenant/tool
// name. Read tools mirror the already-qualified ELUS360 read-only adapter.
// Write tools are narrow CRM operations only; financial and outbound-message
// operations are deliberately absent from this catalog.

export const ELUS360_ORIGIN = 'https://elus.wandora.com.br';
export const DEFAULT_TIMEOUT_MS = 10_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_OFFSET_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const CONVERSATION_STATUSES = ['open', 'pending', 'claimed', 'ai_handling', 'closed', 'archived'] as const;
const LEAD_STATUSES = ['open', 'won', 'lost'] as const;
const CASE_STATES = ['abertos', 'fechados'] as const;
const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
const ASSIGN_REASONS = ['transfer', 'release'] as const;

export type ToolRisk = 'read' | 'write' | 'destructive';

export class Elus360AdapterError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'Elus360AdapterError';
    this.code = code;
  }
}

const invalid = (message: string): Elus360AdapterError =>
  new Elus360AdapterError('invalid-input', message);
const badResponse = (): Elus360AdapterError =>
  new Elus360AdapterError('invalid-provider-response', 'ELUS360 response is invalid.');

type JsonObject = Record<string, any>;

function object(value: unknown): JsonObject | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

function text(value: unknown, max?: number): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const trimmed = value.trim();
  return max && trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function optional(value: unknown, key: string): Record<string, unknown> {
  return value === undefined || value === null ? {} : { [key]: value };
}

function tags(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const clean = value.map((entry) => text(entry, 64)).filter(Boolean).slice(0, 20);
  return clean.length ? (clean as string[]) : undefined;
}

function compact(entries: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined));
}

// --- argument validation (adapter ceiling is narrower than upstream) ---

function checkArgs(args: unknown, allowed: readonly string[]): JsonObject {
  const value = object(args);
  if (!value) throw invalid('Tool arguments must be an object.');
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw invalid(`Unknown argument: ${key}.`);
  }
  return value;
}

function enumArg<T extends string>(args: JsonObject, key: string, values: readonly T[]): T | undefined {
  if (args[key] === undefined) return undefined;
  if (typeof args[key] !== 'string' || !values.includes(args[key] as T)) {
    throw invalid(`${key} is invalid.`);
  }
  return args[key] as T;
}

function limitArg(args: JsonObject, max: number, fallback: number): number {
  const value = args.limit ?? fallback;
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw invalid(`limit must be an integer from 1 to ${max}.`);
  }
  return value as number;
}

function uuidArg(args: JsonObject, key: string, required = false): string | undefined {
  if (args[key] === undefined) {
    if (required) throw invalid(`${key} is required.`);
    return undefined;
  }
  if (typeof args[key] !== 'string' || !UUID_RE.test(args[key])) {
    throw invalid(`${key} must be a uuid.`);
  }
  return args[key];
}

function cursorArg(args: JsonObject): string | undefined {
  if (args.cursor === undefined) return undefined;
  if (typeof args.cursor !== 'string' || !args.cursor || args.cursor.length > 512) {
    throw invalid('cursor is invalid.');
  }
  return args.cursor;
}

function boolArg(args: JsonObject, key: string): boolean | undefined {
  if (args[key] === undefined) return undefined;
  if (typeof args[key] !== 'boolean') throw invalid(`${key} must be a boolean.`);
  return args[key] as boolean;
}

function requiredTextArg(args: JsonObject, key: string, min: number, max: number): string {
  if (typeof args[key] !== 'string') throw invalid(`${key} is required.`);
  const value = args[key].trim();
  if (value.length < min || value.length > max) {
    throw invalid(`${key} must be ${min} to ${max} characters.`);
  }
  return value;
}

function optionalTextArg(args: JsonObject, key: string, max: number): string | undefined {
  if (args[key] === undefined) return undefined;
  if (typeof args[key] !== 'string') throw invalid(`${key} must be a string.`);
  const value = args[key].trim();
  if (!value) throw invalid(`${key} cannot be empty.`);
  if (value.length > max) throw invalid(`${key} must be at most ${max} characters.`);
  return value;
}

function tagListArg(args: JsonObject, key: string): string[] | undefined {
  if (args[key] === undefined) return undefined;
  if (!Array.isArray(args[key])) throw invalid(`${key} must be an array of strings.`);
  const values = args[key] as unknown[];
  if (values.length > 20) throw invalid(`${key} accepts at most 20 tags.`);
  return values.map((entry) => {
    if (typeof entry !== 'string' || !entry.trim() || entry.trim().length > 40) {
      throw invalid(`${key} accepts non-empty tags of at most 40 characters.`);
    }
    return entry.trim();
  });
}

// --- DTO projections (allowlist; phone, e-mail, custom fields and signed media never cross) ---

function projectCounts(value: unknown): unknown {
  const source = object(value);
  if (!source) throw badResponse();
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(source)) {
    if (number(entry) !== undefined) {
      out[key] = entry;
    } else if (object(entry)) {
      const inner: Record<string, unknown> = {};
      for (const [innerKey, innerValue] of Object.entries(object(entry)!)) {
        if (number(innerValue) !== undefined) {
          inner[innerKey] = innerValue;
        } else if (object(innerValue)) {
          const leaf: Record<string, unknown> = {};
          for (const [leafKey, leafValue] of Object.entries(object(innerValue)!)) {
            if (number(leafValue) !== undefined) leaf[leafKey] = leafValue;
          }
          if (Object.keys(leaf).length) inner[innerKey] = leaf;
        }
      }
      if (Object.keys(inner).length) out[key] = inner;
    } else if (Array.isArray(entry)) {
      const rows = entry.filter(object).map((row) => {
        const clean: Record<string, unknown> = {};
        for (const [rowKey, rowValue] of Object.entries(row)) {
          if (number(rowValue) !== undefined || text(rowValue, 128)) clean[rowKey] = rowValue;
        }
        return clean;
      });
      if (rows.length) out[key] = rows.slice(0, 50);
    }
  }
  return out;
}

function projectConversation(value: unknown): unknown {
  const c = object(value);
  if (!c || !text(c.id)) throw badResponse();
  return {
    id: c.id,
    ...optional(text(c.channel, 64), 'channel'),
    ...optional(text(c.status, 64), 'status'),
    ...optional(text(c.assignee_kind, 32), 'assignee_kind'),
    ...optional(text(c.assigned_to_user_name, 128), 'assigned_to_user_name'),
    ...optional(tags(c.tags), 'tags'),
    ...optional(number(c.queue_position), 'queue_position'),
    ...optional(text(c.last_message_preview, 160), 'last_message_preview'),
    ...optional(text(c.last_message_at, 64), 'last_message_at'),
    ...optional(number(c.unread_count), 'unread_count'),
    ...(typeof c.is_group === 'boolean' ? { is_group: c.is_group } : {}),
  };
}

function projectMessage(value: unknown): unknown {
  const m = object(value);
  if (!m) throw badResponse();
  return {
    ...optional(text(m.id, 64), 'id'),
    ...optional(text(m.direction, 32), 'direction'),
    ...optional(text(m.type, 64), 'type'),
    ...optional(text(m.body, 1000), 'body'),
    // Media is type/status only; media_url and media_signed_url never cross.
    ...optional(text(m.media_mime, 128), 'media_mime'),
    ...optional(number(m.media_size_bytes), 'media_size_bytes'),
    ...optional(text(m.media_status, 32), 'media_status'),
    ...optional(text(m.sent_via, 64), 'sent_via'),
    ...optional(text(m.sent_by_user_name, 128), 'sent_by_user_name'),
    ...optional(text(m.sent_at, 64), 'sent_at'),
    ...optional(text(m.status, 64), 'status'),
  };
}

function projectLead(value: unknown): unknown {
  const l = object(value);
  if (!l || !text(l.id)) throw badResponse();
  const stage = object(l.stage);
  return {
    id: l.id,
    // contact_id, custom_fields and any field outside this allowlist stay out.
    ...optional(text(l.title, 256) ?? text(l.name, 256), 'title'),
    ...optional(text(l.pipeline_id, 64), 'pipeline_id'),
    ...optional(text(l.stage_id, 64), 'stage_id'),
    ...(stage && text(stage.name, 128) ? { stage_name: text(stage.name, 128) } : {}),
    ...optional(text(l.status, 64), 'status'),
    ...optional(text(l.owner_user_name, 128), 'owner_user_name'),
    ...optional(tags(l.tags), 'tags'),
    ...optional(number(l.value) ?? number(l.amount), 'value'),
    ...optional(text(l.created_at, 64), 'created_at'),
    ...optional(text(l.updated_at, 64), 'updated_at'),
  };
}

function projectCase(value: unknown): unknown {
  const c = object(value);
  if (!c) throw badResponse();
  return {
    ...optional(text(c.id, 64) ?? text(c.case_id, 64), 'id'),
    ...optional(text(c.title, 256), 'title'),
    ...optional(text(c.blocker, 512), 'blocker'),
    ...optional(text(c.status, 64), 'status'),
    ...optional(text(c.conversation_id, 64), 'conversation_id'),
    ...optional(
      text(c.contact_name, 128) ?? text(c.nome_do_contato, 128) ?? text(c.contactName, 128),
      'contact_name',
    ),
    ...optional(text(c.created_at, 64), 'created_at'),
    ...optional(text(c.updated_at, 64), 'updated_at'),
  };
}

function projectCaseDetail(value: unknown): unknown {
  const c = object(value);
  if (!c) throw badResponse();
  const timelineSource = c.timeline ?? c.events ?? c.historico;
  const timeline = Array.isArray(timelineSource)
    ? timelineSource.filter(object).slice(0, 30).map((entry) => ({
        ...optional(text(entry.actor_kind, 64) ?? text(entry.actor, 64), 'actor_kind'),
        ...optional(text(entry.human_action, 128) ?? text(entry.action, 128) ?? text(entry.kind, 128), 'action'),
        ...optional(text(entry.text, 512) ?? text(entry.note, 512) ?? text(entry.body, 512), 'text'),
        ...optional(text(entry.created_at, 64) ?? text(entry.at, 64), 'created_at'),
      }))
    : undefined;
  const continuity = object(c.human_continuity);
  return {
    ...(projectCase(c) as Record<string, unknown>),
    ...(timeline ? { timeline } : {}),
    ...(continuity
      ? {
          human_continuity: {
            ...(typeof continuity.had_human_attendance === 'boolean'
              ? { had_human_attendance: continuity.had_human_attendance }
              : {}),
            ...optional(text(continuity.summary, 1024), 'summary'),
            ...optional(text(continuity.pending_with_customer, 512), 'pending_with_customer'),
            ...(Array.isArray(continuity.decisions)
              ? {
                  decisions: continuity.decisions
                    .map((decision: unknown) => text(decision, 512))
                    .filter(Boolean)
                    .slice(0, 20),
                }
              : {}),
          },
        }
      : {}),
  };
}

function projectPage(value: unknown, listKey: string, project: (entry: unknown) => unknown): unknown {
  const source = object(value);
  if (!source || !Array.isArray(source[listKey])) throw badResponse();
  return {
    [listKey]: source[listKey].map(project),
    cursor: text(source.cursor, 512) ?? null,
    has_more: source.has_more === true,
  };
}

function projectAssignment(value: unknown): unknown {
  const source = object(value);
  if (!source) throw badResponse();
  return {
    assigned: source.assigned === true,
    ...optional(text(source.conversation_id, 64), 'conversation_id'),
    ...optional(text(source.reason, 16), 'reason'),
    idempotent: source.idempotent === true,
  };
}

function projectTask(value: unknown): unknown {
  const envelope = object(value);
  const task = object(envelope?.task ?? value);
  if (!task || !text(task.id)) throw badResponse();
  return {
    id: task.id,
    ...optional(text(task.title, 255), 'title'),
    ...optional(text(task.priority, 16), 'priority'),
    ...optional(text(task.status, 32), 'status'),
    ...optional(text(task.due_date, 64), 'due_date'),
    ...optional(text(task.lead_id, 64), 'lead_id'),
    has_assignee: Boolean(text(task.assigned_to, 64)),
  };
}

// --- exact V1 catalog ---

interface CatalogTool {
  upstream: string;
  title: string;
  description: string;
  risk: ToolRisk;
  properties: Record<string, unknown>;
  required?: string[];
  prepare: (args: unknown) => Record<string, unknown>;
  project: (value: unknown) => unknown;
}

export const TOOL_CATALOG: Readonly<Record<string, CatalogTool>> = Object.freeze({
  elus360_count_conversations: {
    upstream: 'crm_count_conversations',
    title: 'ELUS360 Count Conversations',
    description: 'Count ELUS360 conversations by status. Numbers only.',
    risk: 'read',
    properties: { status: { type: 'string', enum: CONVERSATION_STATUSES } },
    prepare: (args) => {
      const parsed = checkArgs(args, ['status']);
      return compact({ status: enumArg(parsed, 'status', CONVERSATION_STATUSES) });
    },
    project: projectCounts,
  },
  elus360_list_conversations: {
    upstream: 'crm_list_conversations',
    title: 'ELUS360 List Conversations',
    description: 'List recent ELUS360 conversations (bounded, no contact identifiers).',
    risk: 'read',
    properties: {
      status: { type: 'string', enum: CONVERSATION_STATUSES },
      limit: { type: 'integer', minimum: 1, maximum: 20, default: 10 },
      cursor: { type: 'string' },
    },
    prepare: (args) => {
      const parsed = checkArgs(args, ['status', 'limit', 'cursor']);
      return compact({
        status: enumArg(parsed, 'status', CONVERSATION_STATUSES),
        limit: limitArg(parsed, 20, 10),
        cursor: cursorArg(parsed),
      });
    },
    project: (value) => projectPage(value, 'conversations', projectConversation),
  },
  elus360_get_conversation: {
    upstream: 'crm_get_conversation',
    title: 'ELUS360 Get Conversation',
    description: 'Read one ELUS360 conversation state by uuid (no phone or email).',
    risk: 'read',
    properties: { conversation_id: { type: 'string', format: 'uuid' } },
    required: ['conversation_id'],
    prepare: (args) => {
      const parsed = checkArgs(args, ['conversation_id']);
      return { conversation_id: uuidArg(parsed, 'conversation_id', true) };
    },
    project: (value) => {
      const source = object(value);
      if (source && source.permitido === false) return { permitido: false };
      return {
        ...(projectConversation(value) as Record<string, unknown>),
        ...optional(text(source?.last_inbound_at, 64), 'last_inbound_at'),
        ...optional(text(source?.last_outbound_at, 64), 'last_outbound_at'),
        ...optional(text(source?.created_at, 64), 'created_at'),
      };
    },
  },
  elus360_get_conversation_history: {
    upstream: 'crm_get_conversation_history',
    title: 'ELUS360 Conversation History',
    description: 'Read bounded message history of one ELUS360 conversation. Media is type/status only, never a signed URL.',
    risk: 'read',
    properties: {
      conversation_id: { type: 'string', format: 'uuid' },
      limit: { type: 'integer', minimum: 1, maximum: 30, default: 20 },
      cursor: { type: 'string' },
    },
    required: ['conversation_id'],
    prepare: (args) => {
      const parsed = checkArgs(args, ['conversation_id', 'limit', 'cursor']);
      return compact({
        conversation_id: uuidArg(parsed, 'conversation_id', true),
        limit: limitArg(parsed, 30, 20),
        cursor: cursorArg(parsed),
      });
    },
    project: (value) => {
      const source = object(value);
      if (source && source.permitido === false) return { permitido: false };
      return projectPage(value, 'messages', projectMessage);
    },
  },
  elus360_count_leads: {
    upstream: 'crm_count_leads',
    title: 'ELUS360 Count Leads',
    description: 'Count ELUS360 leads by pipeline, stage and status. Numbers only.',
    risk: 'read',
    properties: {
      pipeline_id: { type: 'string', format: 'uuid' },
      stage_id: { type: 'string', format: 'uuid' },
      status: { type: 'string', enum: LEAD_STATUSES },
      por_etapa: { type: 'boolean' },
    },
    prepare: (args) => {
      const parsed = checkArgs(args, ['pipeline_id', 'stage_id', 'status', 'por_etapa']);
      return compact({
        pipeline_id: uuidArg(parsed, 'pipeline_id'),
        stage_id: uuidArg(parsed, 'stage_id'),
        status: enumArg(parsed, 'status', LEAD_STATUSES),
        por_etapa: boolArg(parsed, 'por_etapa'),
      });
    },
    project: projectCounts,
  },
  elus360_list_leads: {
    upstream: 'crm_list_leads',
    title: 'ELUS360 List Leads',
    description: 'List ELUS360 leads (bounded; no contact identifiers or custom fields).',
    risk: 'read',
    properties: {
      pipeline_id: { type: 'string', format: 'uuid' },
      stage_id: { type: 'string', format: 'uuid' },
      status: { type: 'string', enum: LEAD_STATUSES },
      limit: { type: 'integer', minimum: 1, maximum: 20, default: 10 },
      cursor: { type: 'string' },
    },
    prepare: (args) => {
      const parsed = checkArgs(args, ['pipeline_id', 'stage_id', 'status', 'limit', 'cursor']);
      return compact({
        pipeline_id: uuidArg(parsed, 'pipeline_id'),
        stage_id: uuidArg(parsed, 'stage_id'),
        status: enumArg(parsed, 'status', LEAD_STATUSES),
        limit: limitArg(parsed, 20, 10),
        cursor: cursorArg(parsed),
      });
    },
    project: (value) => projectPage(value, 'leads', projectLead),
  },
  elus360_list_human_cases: {
    upstream: 'crm_list_human_cases',
    title: 'ELUS360 List Human Cases',
    description: 'List ELUS360 human cases awaiting a person, with the open total.',
    risk: 'read',
    properties: {
      state: { type: 'string', enum: CASE_STATES, default: 'abertos' },
      limit: { type: 'integer', minimum: 1, maximum: 20, default: 20 },
    },
    prepare: (args) => {
      const parsed = checkArgs(args, ['state', 'limit']);
      return {
        state: enumArg(parsed, 'state', CASE_STATES) ?? 'abertos',
        limit: limitArg(parsed, 20, 20),
      };
    },
    project: (value) => {
      const source = object(value);
      if (!source || !Array.isArray(source.cases)) throw badResponse();
      return {
        cases: source.cases.map(projectCase),
        ...optional(number(source.open_count), 'open_count'),
      };
    },
  },
  elus360_get_human_case: {
    upstream: 'crm_get_human_case',
    title: 'ELUS360 Get Human Case',
    description: 'Read one ELUS360 human case with a bounded timeline and human continuity summary.',
    risk: 'read',
    properties: { case_id: { type: 'string', format: 'uuid' } },
    required: ['case_id'],
    prepare: (args) => {
      const parsed = checkArgs(args, ['case_id']);
      return { case_id: uuidArg(parsed, 'case_id', true) };
    },
    project: (value) => {
      const source = object(value);
      if (source && source.permitido === false) return { permitido: false };
      return projectCaseDetail(value);
    },
  },
  elus360_assign_conversation: {
    upstream: 'crm_assign_conversation',
    title: 'ELUS360 Assign Conversation',
    description: 'Transfer a conversation to a team member or release it back to the queue. Requires owner approval in Paperclip.',
    risk: 'write',
    properties: {
      conversation_id: { type: 'string', format: 'uuid' },
      reason: { type: 'string', enum: ASSIGN_REASONS },
      to_user_id: { type: 'string', format: 'uuid' },
    },
    required: ['conversation_id', 'reason'],
    prepare: (args) => {
      const parsed = checkArgs(args, ['conversation_id', 'reason', 'to_user_id']);
      const reason = enumArg(parsed, 'reason', ASSIGN_REASONS);
      if (!reason) throw invalid('reason is required.');
      const toUserId = uuidArg(parsed, 'to_user_id');
      if (reason === 'release' && toUserId !== undefined) {
        throw invalid('release does not accept to_user_id.');
      }
      if (reason === 'transfer' && toUserId === undefined) {
        throw invalid('transfer requires to_user_id.');
      }
      return {
        conversation_id: uuidArg(parsed, 'conversation_id', true),
        to_user_id: reason === 'release' ? null : toUserId,
        reason,
      };
    },
    project: projectAssignment,
  },
  elus360_create_task: {
    upstream: 'crm_create_task',
    title: 'ELUS360 Create Task',
    description: 'Create an internal CRM task linked to a lead, contact or demand. Requires owner approval in Paperclip; does not send customer messages.',
    risk: 'write',
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 255 },
      description: { type: 'string', maxLength: 5000 },
      due_date: { type: 'string', format: 'date-time' },
      priority: { type: 'string', enum: TASK_PRIORITIES },
      contact_id: { type: 'string', format: 'uuid' },
      lead_id: { type: 'string', format: 'uuid' },
      demanda_id: { type: 'string', format: 'uuid' },
      assigned_to: { type: 'string', format: 'uuid' },
    },
    required: ['title'],
    prepare: (args) => {
      const parsed = checkArgs(args, [
        'title', 'description', 'due_date', 'priority',
        'contact_id', 'lead_id', 'demanda_id', 'assigned_to',
      ]);
      const title = requiredTextArg(parsed, 'title', 1, 255);
      const description = optionalTextArg(parsed, 'description', 5000);
      let dueDate: string | undefined;
      if (parsed.due_date !== undefined) {
        if (typeof parsed.due_date !== 'string' || !DATETIME_OFFSET_RE.test(parsed.due_date)) {
          throw invalid('due_date must include a timezone offset.');
        }
        dueDate = parsed.due_date;
      }
      const priority = enumArg(parsed, 'priority', TASK_PRIORITIES);
      return compact({
        title,
        description,
        due_date: dueDate,
        priority,
        contact_id: uuidArg(parsed, 'contact_id'),
        lead_id: uuidArg(parsed, 'lead_id'),
        demanda_id: uuidArg(parsed, 'demanda_id'),
        assigned_to: uuidArg(parsed, 'assigned_to'),
      });
    },
    project: projectTask,
  },
  elus360_update_lead: {
    upstream: 'crm_update_lead',
    title: 'ELUS360 Update Lead',
    description: 'Update bounded commercial fields of a lead (owner, title, value, tags). Requires owner approval in Paperclip. Does not replace the whole tag list or touch custom fields.',
    risk: 'write',
    properties: {
      lead_id: { type: 'string', format: 'uuid' },
      title: { type: 'string', minLength: 2, maxLength: 200 },
      description: { type: 'string', maxLength: 2000 },
      owner_user_id: { type: 'string', format: 'uuid' },
      expected_close_date: { type: 'string', format: 'date' },
      value_cents: { type: 'integer', minimum: 0, maximum: 1_000_000_000 },
      tags_adicionar: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: 20 },
      tags_remover: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: 20 },
    },
    required: ['lead_id'],
    prepare: (args) => {
      const parsed = checkArgs(args, [
        'lead_id', 'title', 'description', 'owner_user_id', 'expected_close_date',
        'value_cents', 'tags_adicionar', 'tags_remover',
      ]);
      const leadId = uuidArg(parsed, 'lead_id', true);
      let title: string | undefined;
      if (parsed.title !== undefined) {
        if (typeof parsed.title !== 'string') throw invalid('title must be a string.');
        title = parsed.title.trim();
        if (title.length < 2 || title.length > 200) throw invalid('title must be 2 to 200 characters.');
      }
      const description = optionalTextArg(parsed, 'description', 2000);
      const ownerUserId = uuidArg(parsed, 'owner_user_id');
      let expectedCloseDate: string | undefined;
      if (parsed.expected_close_date !== undefined) {
        if (typeof parsed.expected_close_date !== 'string' || !DATE_RE.test(parsed.expected_close_date)) {
          throw invalid('expected_close_date must be YYYY-MM-DD.');
        }
        expectedCloseDate = parsed.expected_close_date;
      }
      let valueCents: number | undefined;
      if (parsed.value_cents !== undefined) {
        if (!Number.isInteger(parsed.value_cents) || parsed.value_cents < 0 || parsed.value_cents > 1_000_000_000) {
          throw invalid('value_cents must be an integer from 0 to 1000000000.');
        }
        valueCents = parsed.value_cents as number;
      }
      const tagsAdd = tagListArg(parsed, 'tags_adicionar');
      const tagsRemove = tagListArg(parsed, 'tags_remover');
      const update = compact({
        title,
        description,
        owner_user_id: ownerUserId,
        expected_close_date: expectedCloseDate,
        value_cents: valueCents,
        tags_adicionar: tagsAdd,
        tags_remover: tagsRemove,
      });
      if (Object.keys(update).length === 0) throw invalid('At least one lead field must be provided.');
      return { lead_id: leadId, ...update };
    },
    project: (value) => {
      const envelope = object(value);
      return projectLead(envelope?.lead ?? value);
    },
  },
  elus360_move_lead_stage: {
    upstream: 'crm_move_lead_stage',
    title: 'ELUS360 Move Lead Stage',
    description: 'Move a lead to another stage in the same pipeline. Requires owner approval in Paperclip; moving stages can trigger configured automations.',
    risk: 'write',
    properties: {
      lead_id: { type: 'string', format: 'uuid' },
      to_stage_id: { type: 'string', format: 'uuid' },
      reason: { type: 'string', maxLength: 500 },
      won_reason: { type: 'string', maxLength: 500 },
      lost_reason: { type: 'string', maxLength: 500 },
    },
    required: ['lead_id', 'to_stage_id'],
    prepare: (args) => {
      const parsed = checkArgs(args, ['lead_id', 'to_stage_id', 'reason', 'won_reason', 'lost_reason']);
      return compact({
        lead_id: uuidArg(parsed, 'lead_id', true),
        to_stage_id: uuidArg(parsed, 'to_stage_id', true),
        reason: optionalTextArg(parsed, 'reason', 500),
        won_reason: optionalTextArg(parsed, 'won_reason', 500),
        lost_reason: optionalTextArg(parsed, 'lost_reason', 500),
      });
    },
    project: (value) => {
      const envelope = object(value);
      return projectLead(envelope?.lead ?? value);
    },
  },
});

export const ELUS360_READ_TOOL_NAMES = Object.entries(TOOL_CATALOG)
  .filter(([, tool]) => tool.risk === 'read')
  .map(([name]) => name);
export const ELUS360_WRITE_TOOL_NAMES = Object.entries(TOOL_CATALOG)
  .filter(([, tool]) => tool.risk === 'write')
  .map(([name]) => name);

export const TOOL_DEFINITIONS = Object.entries(TOOL_CATALOG).map(([name, tool]) => ({
  name,
  displayName: tool.title,
  description: tool.description,
  risk: tool.risk,
  parametersSchema: {
    type: 'object',
    properties: tool.properties,
    ...(tool.required ? { required: tool.required } : {}),
    additionalProperties: false,
  },
}));

// --- ELUS360 MCP client (Streamable HTTP) ---

function parseMcpBody(bodyText: string, contentType: string): unknown {
  if (contentType.includes('text/event-stream')) {
    let parsed: unknown;
    for (const line of bodyText.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      try {
        parsed = JSON.parse(line.slice(5).trim());
      } catch {
        // ignore non-JSON event lines
      }
    }
    if (parsed === undefined) throw badResponse();
    return parsed;
  }
  try {
    return JSON.parse(bodyText);
  } catch {
    throw badResponse();
  }
}

function toolResultValue(rpc: unknown): unknown {
  const envelope = object(rpc);
  if (!envelope || envelope.error || !object(envelope.result)) {
    throw new Elus360AdapterError('provider-error', 'ELUS360 tool call failed.');
  }
  const result = object(envelope.result)!;
  if (result.isError) throw new Elus360AdapterError('provider-error', 'ELUS360 tool call failed.');
  if (object(result.structuredContent) || Array.isArray(result.structuredContent)) {
    const structured = result.structuredContent;
    const wrapper = object(structured);
    return wrapper && 'data' in wrapper && Object.keys(wrapper).length === 1
      ? wrapper.data
      : structured;
  }
  const firstText = Array.isArray(result.content)
    ? result.content.find((entry: unknown) => {
        const item = object(entry);
        return item && item.type === 'text' && typeof item.text === 'string';
      })
    : undefined;
  if (!firstText || typeof firstText.text !== 'string') throw badResponse();
  try {
    return JSON.parse(firstText.text);
  } catch {
    throw badResponse();
  }
}

export type Elus360Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface ExecuteElus360Options {
  token?: string;
  fetch?: Elus360Fetch;
  timeoutMs?: number;
}

export async function executeElus360Tool(
  name: string,
  args: unknown = {},
  options: ExecuteElus360Options = {},
): Promise<unknown> {
  if (!Object.prototype.hasOwnProperty.call(TOOL_CATALOG, name)) {
    throw invalid('Unknown ELUS360 tool.');
  }
  const tool = TOOL_CATALOG[name]!;
  const upstreamArgs = tool.prepare(args ?? {});

  const token = typeof options.token === 'string' ? options.token.trim() : '';
  if (!token || token.length > 4096) {
    throw new Elus360AdapterError('missing-credential', 'ELUS360 bridge token is not configured.');
  }
  const fetchImpl: Elus360Fetch | undefined = options.fetch
    ?? (typeof globalThis.fetch === 'function'
      ? (input, init) => globalThis.fetch(input, init)
      : undefined);
  if (!fetchImpl) {
    throw new Elus360AdapterError('provider-unreachable', 'ELUS360 is unreachable.');
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let response: Response;
  try {
    response = await fetchImpl(`${ELUS360_ORIGIN}/api/mcp`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        // Without this header /api/mcp answers 406.
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: tool.upstream, arguments: upstreamArgs },
      }),
    });
  } catch {
    throw new Elus360AdapterError('provider-unreachable', 'ELUS360 is unreachable.');
  }
  if (!response.ok) {
    throw new Elus360AdapterError(
      response.status === 401 || response.status === 403
        ? 'provider-unauthorized'
        : 'provider-error',
      `ELUS360 request failed with status ${response.status}.`,
    );
  }
  const bodyText = await response.text();
  const rpc = parseMcpBody(bodyText, response.headers?.get?.('content-type') ?? '');
  return tool.project(toolResultValue(rpc));
}
