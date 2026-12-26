import readline from 'node:readline';

// Ponte Ana (Wandora) <-> ELUS360, etapa 1: somente leitura.
// Espelha o trilho qualificado do mcp-vendaerp-readonly-v1 (local_stdio,
// allowlist fixa, DTOs limitados, secret em custodia do Paperclip).
// Especificacao: ~/workspace/wandora/MCP-ELUS360-READONLY-V1-SPEC.md
//
// Seguranca:
// - origem fixa; URL nunca e argumento de tool;
// - unico secret: env.ELUS360_BRIDGE_TOKEN (dsk_ proprio por tenant,
//   escopo mcp:read, papel agent; nunca o token admin);
// - nenhuma tool de escrita/config/agente e alcancavel: o nome upstream
//   sai desta tabela fixa, nunca do chamador;
// - projecao por allowlist de campos: telefone/e-mail/custom_fields/
//   media_url/media_signed_url nao atravessam, mesmo se o upstream
//   devolver (pela API o historico inclui link assinado de midia).

export const ELUS360_ORIGIN = 'https://elus.wandora.com.br';
export const DEFAULT_TIMEOUT_MS = 10000;
const TOKEN_ENV = 'ELUS360_BRIDGE_TOKEN';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONVERSATION_STATUSES = ['open', 'pending', 'claimed', 'ai_handling', 'closed', 'archived'];
const LEAD_STATUSES = ['open', 'won', 'lost'];
const CASE_STATES = ['abertos', 'fechados'];

export class Elus360AdapterError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'Elus360AdapterError';
    this.code = code;
  }
}

const invalid = (message) => new Elus360AdapterError('invalid-input', message);
const badResponse = () =>
  new Elus360AdapterError('invalid-provider-response', 'ELUS360 response is invalid.');

function object(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value
    : undefined;
}
function text(value, max) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const trimmed = value.trim();
  return max && trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}
function number(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function optional(value, key) {
  return value === undefined || value === null ? {} : { [key]: value };
}
function tags(value) {
  if (!Array.isArray(value)) return undefined;
  const clean = value.map((t) => text(t, 64)).filter(Boolean).slice(0, 20);
  return clean.length ? clean : undefined;
}

// --- validacao de argumentos (teto do adapter, mais estreito que upstream) ---
function checkArgs(args, allowed) {
  if (!object(args)) throw invalid('Tool arguments must be an object.');
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) throw invalid(`Unknown argument: ${key}.`);
  }
}
function enumArg(args, key, values) {
  if (args[key] === undefined) return undefined;
  if (!values.includes(args[key])) throw invalid(`${key} is invalid.`);
  return args[key];
}
function limitArg(args, max, fallback) {
  const value = args.limit ?? fallback;
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw invalid(`limit must be an integer from 1 to ${max}.`);
  }
  return value;
}
function uuidArg(args, key, required = false) {
  if (args[key] === undefined) {
    if (required) throw invalid(`${key} is required.`);
    return undefined;
  }
  if (typeof args[key] !== 'string' || !UUID_RE.test(args[key])) {
    throw invalid(`${key} must be a uuid.`);
  }
  return args[key];
}
function cursorArg(args) {
  if (args.cursor === undefined) return undefined;
  if (typeof args.cursor !== 'string' || !args.cursor || args.cursor.length > 512) {
    throw invalid('cursor is invalid.');
  }
  return args.cursor;
}
function boolArg(args, key) {
  if (args[key] === undefined) return undefined;
  if (typeof args[key] !== 'boolean') throw invalid(`${key} must be a boolean.`);
  return args[key];
}
function compact(entries) {
  return Object.fromEntries(Object.entries(entries).filter(([, v]) => v !== undefined));
}

// --- projecoes DTO (allowlist; o resto nao atravessa) ---
function projectCounts(value) {
  const source = object(value);
  if (!source) throw badResponse();
  const out = {};
  for (const [key, v] of Object.entries(source)) {
    if (number(v) !== undefined) out[key] = v;
    else if (object(v)) {
      const inner = {};
      for (const [k2, v2] of Object.entries(v)) {
        if (number(v2) !== undefined) inner[k2] = v2;
        else if (object(v2)) {
          // por_etapa: { stage_id: total } ou { stage_id: { total } }
          const leaf = {};
          for (const [k3, v3] of Object.entries(v2)) {
            if (number(v3) !== undefined) leaf[k3] = v3;
          }
          if (Object.keys(leaf).length) inner[k2] = leaf;
        }
      }
      if (Object.keys(inner).length) out[key] = inner;
    } else if (Array.isArray(v)) {
      const rows = v.filter(object).map((row) => {
        const clean = {};
        for (const [k2, v2] of Object.entries(row)) {
          if (number(v2) !== undefined || text(v2, 128)) clean[k2] = v2;
        }
        return clean;
      });
      if (rows.length) out[key] = rows.slice(0, 50);
    }
  }
  return out;
}
function projectConversation(c) {
  if (!object(c) || !text(c.id)) throw badResponse();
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
function projectMessage(m) {
  if (!object(m)) throw badResponse();
  return {
    ...optional(text(m.id, 64), 'id'),
    ...optional(text(m.direction, 32), 'direction'),
    ...optional(text(m.type, 64), 'type'),
    ...optional(text(m.body, 1000), 'body'),
    // midia: so tipo/estado; media_url e media_signed_url NUNCA atravessam.
    ...optional(text(m.media_mime, 128), 'media_mime'),
    ...optional(number(m.media_size_bytes), 'media_size_bytes'),
    ...optional(text(m.media_status, 32), 'media_status'),
    ...optional(text(m.sent_via, 64), 'sent_via'),
    ...optional(text(m.sent_by_user_name, 128), 'sent_by_user_name'),
    ...optional(text(m.sent_at, 64), 'sent_at'),
    ...optional(text(m.status, 64), 'status'),
  };
}
function projectLead(l) {
  if (!object(l) || !text(l.id)) throw badResponse();
  const stage = object(l.stage);
  return {
    id: l.id,
    // custom_fields, contact_id e qualquer campo fora desta lista ficam fora:
    // via token (sem turno) o upstream devolve a ficha inteira.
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
function projectCase(c) {
  if (!object(c)) throw badResponse();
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
function projectCaseDetail(c) {
  if (!object(c)) throw badResponse();
  const timelineSource = c.timeline ?? c.events ?? c.historico;
  const timeline = Array.isArray(timelineSource)
    ? timelineSource.filter(object).slice(0, 30).map((e) => ({
        ...optional(text(e.actor_kind, 64) ?? text(e.actor, 64), 'actor_kind'),
        ...optional(text(e.human_action, 128) ?? text(e.action, 128) ?? text(e.kind, 128), 'action'),
        ...optional(text(e.text, 512) ?? text(e.note, 512) ?? text(e.body, 512), 'text'),
        ...optional(text(e.created_at, 64) ?? text(e.at, 64), 'created_at'),
      }))
    : undefined;
  const continuity = object(c.human_continuity);
  return {
    ...projectCase(c),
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
                    .map((d) => text(d, 512))
                    .filter(Boolean)
                    .slice(0, 20),
                }
              : {}),
          },
        }
      : {}),
  };
}
function projectPage(value, listKey, project) {
  const source = object(value);
  if (!source || !Array.isArray(source[listKey])) throw badResponse();
  return {
    [listKey]: source[listKey].map(project),
    cursor: text(source.cursor, 512) ?? null,
    has_more: source.has_more === true,
  };
}

// --- catalogo exato v1: nome da Ana -> tool upstream + contrato ---
const TOOLS = Object.freeze({
  elus360_count_conversations: {
    upstream: 'crm_count_conversations',
    title: 'ELUS360 Count Conversations',
    description: 'Count ELUS360 conversations by status. Numbers only.',
    properties: { status: { type: 'string', enum: CONVERSATION_STATUSES } },
    prepare: (args) => {
      checkArgs(args, ['status']);
      return compact({ status: enumArg(args, 'status', CONVERSATION_STATUSES) });
    },
    project: projectCounts,
  },
  elus360_list_conversations: {
    upstream: 'crm_list_conversations',
    title: 'ELUS360 List Conversations',
    description: 'List recent ELUS360 conversations (bounded, no contact identifiers).',
    properties: {
      status: { type: 'string', enum: CONVERSATION_STATUSES },
      limit: { type: 'integer', minimum: 1, maximum: 20, default: 10 },
      cursor: { type: 'string' },
    },
    prepare: (args) => {
      checkArgs(args, ['status', 'limit', 'cursor']);
      return compact({
        status: enumArg(args, 'status', CONVERSATION_STATUSES),
        limit: limitArg(args, 20, 10),
        cursor: cursorArg(args),
      });
    },
    project: (v) => projectPage(v, 'conversations', projectConversation),
  },
  elus360_get_conversation: {
    upstream: 'crm_get_conversation',
    title: 'ELUS360 Get Conversation',
    description: 'Read one ELUS360 conversation state by uuid (no phone or email).',
    properties: { conversation_id: { type: 'string', format: 'uuid' } },
    required: ['conversation_id'],
    prepare: (args) => {
      checkArgs(args, ['conversation_id']);
      return { conversation_id: uuidArg(args, 'conversation_id', true) };
    },
    project: (v) => {
      if (object(v) && v.permitido === false) return { permitido: false };
      return {
        ...projectConversation(v),
        ...optional(text(v.last_inbound_at, 64), 'last_inbound_at'),
        ...optional(text(v.last_outbound_at, 64), 'last_outbound_at'),
        ...optional(text(v.created_at, 64), 'created_at'),
      };
    },
  },
  elus360_get_conversation_history: {
    upstream: 'crm_get_conversation_history',
    title: 'ELUS360 Conversation History',
    description: 'Read bounded message history of one ELUS360 conversation. Media is type/status only, never a signed URL.',
    properties: {
      conversation_id: { type: 'string', format: 'uuid' },
      limit: { type: 'integer', minimum: 1, maximum: 30, default: 20 },
      cursor: { type: 'string' },
    },
    required: ['conversation_id'],
    prepare: (args) => {
      checkArgs(args, ['conversation_id', 'limit', 'cursor']);
      return compact({
        conversation_id: uuidArg(args, 'conversation_id', true),
        limit: limitArg(args, 30, 20),
        cursor: cursorArg(args),
      });
    },
    project: (v) => {
      if (object(v) && v.permitido === false) return { permitido: false };
      return projectPage(v, 'messages', projectMessage);
    },
  },
  elus360_count_leads: {
    upstream: 'crm_count_leads',
    title: 'ELUS360 Count Leads',
    description: 'Count ELUS360 leads by pipeline, stage and status. Numbers only.',
    properties: {
      pipeline_id: { type: 'string', format: 'uuid' },
      stage_id: { type: 'string', format: 'uuid' },
      status: { type: 'string', enum: LEAD_STATUSES },
      por_etapa: { type: 'boolean' },
    },
    prepare: (args) => {
      checkArgs(args, ['pipeline_id', 'stage_id', 'status', 'por_etapa']);
      return compact({
        pipeline_id: uuidArg(args, 'pipeline_id'),
        stage_id: uuidArg(args, 'stage_id'),
        status: enumArg(args, 'status', LEAD_STATUSES),
        por_etapa: boolArg(args, 'por_etapa'),
      });
    },
    project: projectCounts,
  },
  elus360_list_leads: {
    upstream: 'crm_list_leads',
    title: 'ELUS360 List Leads',
    description: 'List ELUS360 leads (bounded; no contact identifiers or custom fields).',
    properties: {
      pipeline_id: { type: 'string', format: 'uuid' },
      stage_id: { type: 'string', format: 'uuid' },
      status: { type: 'string', enum: LEAD_STATUSES },
      limit: { type: 'integer', minimum: 1, maximum: 20, default: 10 },
      cursor: { type: 'string' },
    },
    prepare: (args) => {
      checkArgs(args, ['pipeline_id', 'stage_id', 'status', 'limit', 'cursor']);
      return compact({
        pipeline_id: uuidArg(args, 'pipeline_id'),
        stage_id: uuidArg(args, 'stage_id'),
        status: enumArg(args, 'status', LEAD_STATUSES),
        limit: limitArg(args, 20, 10),
        cursor: cursorArg(args),
      });
    },
    project: (v) => projectPage(v, 'leads', projectLead),
  },
  elus360_list_human_cases: {
    upstream: 'crm_list_human_cases',
    title: 'ELUS360 List Human Cases',
    description: 'List ELUS360 human cases awaiting a person, with the open total.',
    properties: {
      state: { type: 'string', enum: CASE_STATES, default: 'abertos' },
      limit: { type: 'integer', minimum: 1, maximum: 20, default: 20 },
    },
    prepare: (args) => {
      checkArgs(args, ['state', 'limit']);
      return {
        state: enumArg(args, 'state', CASE_STATES) ?? 'abertos',
        limit: limitArg(args, 20, 20),
      };
    },
    project: (v) => {
      const source = object(v);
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
    properties: { case_id: { type: 'string', format: 'uuid' } },
    required: ['case_id'],
    prepare: (args) => {
      checkArgs(args, ['case_id']);
      return { case_id: uuidArg(args, 'case_id', true) };
    },
    project: (v) => {
      if (object(v) && v.permitido === false) return { permitido: false };
      return projectCaseDetail(v);
    },
  },
});

export const TOOL_DEFINITIONS = Object.freeze(
  Object.entries(TOOLS).map(([name, tool]) =>
    Object.freeze({
      name,
      title: tool.title,
      description: tool.description,
      inputSchema: {
        type: 'object',
        properties: tool.properties,
        ...(tool.required ? { required: tool.required } : {}),
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    }),
  ),
);

// --- cliente MCP do ELUS360 (Streamable HTTP) ---
function parseMcpBody(bodyText, contentType) {
  if (contentType.includes('text/event-stream')) {
    // Ultimo evento data: com JSON-RPC e a resposta (o servidor e stateless).
    let parsed;
    for (const line of bodyText.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      try {
        parsed = JSON.parse(line.slice(5).trim());
      } catch {
        /* evento nao-JSON: ignora */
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

function toolResultValue(rpc) {
  if (!object(rpc) || rpc.error || !object(rpc.result)) {
    throw new Elus360AdapterError('provider-error', 'ELUS360 tool call failed.');
  }
  const result = rpc.result;
  if (result.isError) {
    throw new Elus360AdapterError('provider-error', 'ELUS360 tool call failed.');
  }
  if (object(result.structuredContent) || Array.isArray(result.structuredContent)) {
    // Alguns servidores embrulham em { data: ... }.
    const sc = result.structuredContent;
    return object(sc) && 'data' in sc && Object.keys(sc).length === 1 ? sc.data : sc;
  }
  const firstText = Array.isArray(result.content)
    ? result.content.find((c) => object(c) && c.type === 'text' && typeof c.text === 'string')
    : undefined;
  if (!firstText) throw badResponse();
  try {
    return JSON.parse(firstText.text);
  } catch {
    throw badResponse();
  }
}

export async function executeElus360Tool(name, args = {}, options = {}) {
  const tool = TOOLS[name];
  if (!tool) throw invalid('Unknown ELUS360 tool.');
  const upstreamArgs = tool.prepare(args ?? {});

  const env = options.env ?? process.env;
  const token = typeof env[TOKEN_ENV] === 'string' ? env[TOKEN_ENV].trim() : '';
  if (!token || token.length > 4096) {
    throw new Elus360AdapterError('missing-credential', 'ELUS360 bridge token is not configured.');
  }
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const origin = options.origin ?? ELUS360_ORIGIN;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let response;
  try {
    response = await fetchImpl(`${origin}/api/mcp`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        // Sem este header o /api/mcp responde 406 (provado ao vivo 2026-12-26).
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
    // Status sim, corpo nao: erro normalizado sem vazar payload/credencial.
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

// --- servidor MCP stdio (mesmo formato do modulo VendaERP) ---
function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}
function rpcError(id, error) {
  const safe = error instanceof Elus360AdapterError
    ? { code: error.code, message: error.message }
    : { code: 'internal-error', message: 'ELUS360 tool failed.' };
  return { jsonrpc: '2.0', id, error: { code: -32000, message: safe.message, data: { code: safe.code } } };
}

export async function handleMessage(message, options = {}) {
  const id = message?.id;
  if (message?.method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'wandora-elus360-readonly', version: '1.0.0' },
    });
  }
  if (message?.method === 'notifications/initialized') return null;
  if (message?.method === 'tools/list') {
    return rpcResult(id, { tools: TOOL_DEFINITIONS });
  }
  if (message?.method === 'tools/call') {
    const name = text(message?.params?.name);
    if (!name) return rpcError(id, invalid('Tool name is required.'));
    try {
      const result = await executeElus360Tool(name, message?.params?.arguments ?? {}, options);
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: { data: result },
      });
    } catch (error) {
      const code = error instanceof Elus360AdapterError ? error.code : 'internal-error';
      console.error(JSON.stringify({ event: 'wandora.elus360-readonly.tool-error', tool: name, code }));
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify({ error: code }) }],
        structuredContent: { error: { code } },
        isError: true,
      });
    }
  }
  return rpcError(id, invalid('Unsupported MCP method.'));
}

export async function runStdio(options = {}) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch {
      process.stdout.write(`${JSON.stringify(rpcError(null, invalid('Invalid JSON-RPC payload.')))}\n`);
      continue;
    }
    const response = await handleMessage(message, options);
    if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
  }
}

const invokedAsScript =
  process.argv[1] &&
  new URL(import.meta.url).pathname === new URL(`file://${process.argv[1]}`).pathname;

if (invokedAsScript) {
  runStdio().catch(() => {
    process.exitCode = 1;
  });
}
