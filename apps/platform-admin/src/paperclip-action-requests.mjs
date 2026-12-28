const IDENTITY = /^[A-Za-z0-9._-]{1,80}$/;
const MAX_FIELD = 600;

export const ACTION_REQUEST_TOOLS = Object.freeze({
  elus360_assign_conversation: {
    label: 'Transferir ou devolver conversa no CRM',
    action: 'transferir ou devolver uma conversa',
  },
  elus360_create_task: {
    label: 'Criar tarefa no CRM',
    action: 'criar uma tarefa',
  },
  elus360_update_lead: {
    label: 'Atualizar lead no CRM',
    action: 'atualizar um lead',
  },
  elus360_move_lead_stage: {
    label: 'Mover etapa de lead no CRM',
    action: 'mover a etapa de um lead',
  },
});

export const ALLOWED_ACTION_TOOLS = new Set(Object.keys(ACTION_REQUEST_TOOLS));

export const ACTION_REQUEST_APPROVAL_TYPE = 'tool_gateway_action_request';

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

const nonEmptyString = (value, max = 4000) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
};

const formatValue = (value) => {
  if (typeof value === 'string') {
    if (!value.trim()) return null;
    return value.slice(0, MAX_FIELD);
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (Array.isArray(value)) {
    const items = value
      .map((item) => (typeof item === 'string' ? item.trim() : null))
      .filter(Boolean);
    return items.length ? items.join(', ').slice(0, MAX_FIELD) : null;
  }
  return null;
};

const formatBrlCents = (value) => {
  const cents = Math.max(0, Math.trunc(value));
  const whole = Math.floor(cents / 100);
  const fraction = String(cents % 100).padStart(2, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${grouped},${fraction}`;
};

const pushField = (fields, label, value) => {
  const formatted = formatValue(value);
  if (formatted !== null) fields.push({ label, value: formatted });
};

export function parseCanonicalArguments(value) {
  let source = value;
  if (isRecord(source) && 'summary' in source) source = source.summary;
  if (typeof source === 'string') {
    if (source.length > 20_000) return null;
    try {
      source = JSON.parse(source);
    } catch {
      return null;
    }
  }
  return isRecord(source) ? source : null;
}

export function actionFields(toolName, args) {
  const fields = [];
  if (!ALLOWED_ACTION_TOOLS.has(toolName) || !isRecord(args)) return fields;
  if (toolName === 'elus360_assign_conversation') {
    pushField(fields, 'Conversa (ID)', args.conversation_id);
    if (args.reason === 'transfer') {
      fields.push({ label: 'Ação', value: 'Transferir a conversa para outro atendente' });
    } else if (args.reason === 'release') {
      fields.push({ label: 'Ação', value: 'Devolver a conversa para a fila de atendimento' });
    } else {
      pushField(fields, 'Ação', args.reason);
    }
    pushField(fields, 'Atendente de destino (ID)', args.to_user_id);
  } else if (toolName === 'elus360_create_task') {
    pushField(fields, 'Título da tarefa', args.title);
    pushField(fields, 'Descrição', args.description);
    pushField(fields, 'Prazo', args.due_date);
    pushField(fields, 'Prioridade', args.priority);
    pushField(fields, 'Contato (ID)', args.contact_id);
    pushField(fields, 'Lead (ID)', args.lead_id);
    pushField(fields, 'Solicitação (ID)', args.demanda_id);
    pushField(fields, 'Responsável (ID)', args.assigned_to);
  } else if (toolName === 'elus360_update_lead') {
    pushField(fields, 'Lead (ID)', args.lead_id);
    pushField(fields, 'Título do lead', args.title);
    pushField(fields, 'Descrição', args.description);
    pushField(fields, 'Responsável (ID)', args.owner_user_id);
    pushField(fields, 'Previsão de fechamento', args.expected_close_date);
    if (typeof args.value_cents === 'number' && Number.isFinite(args.value_cents)) {
      fields.push({
        label: 'Valor do lead',
        value: `${formatBrlCents(args.value_cents)} (${Math.trunc(args.value_cents)} centavos)`,
      });
    }
    pushField(fields, 'Adicionar etiquetas', args.tags_adicionar);
    pushField(fields, 'Remover etiquetas', args.tags_remover);
  } else {
    pushField(fields, 'Lead (ID)', args.lead_id);
    pushField(fields, 'Nova etapa (ID)', args.to_stage_id);
    pushField(fields, 'Motivo', args.reason);
    pushField(fields, 'Motivo de ganho', args.won_reason);
    pushField(fields, 'Motivo de perda', args.lost_reason);
  }
  return fields;
}

export function actionSummary(toolName, args) {
  const fields = actionFields(toolName, args);
  if (fields.length === 0) return null;
  const text = fields.map((field) => `${field.label}: ${field.value}`).join(' · ');
  return text.length > 560 ? `${text.slice(0, 557)}...` : text;
}

export function parseActionAuditEvents(events) {
  const map = new Map();
  if (!Array.isArray(events)) return map;
  for (const event of events) {
    if (!isRecord(event) || !isRecord(event.details)) continue;
    if (event.action !== 'tool_gateway.approval_requested') continue;
    const details = event.details;
    const actionRequestId = typeof details.actionRequestId === 'string' && IDENTITY.test(details.actionRequestId)
      ? details.actionRequestId
      : null;
    if (!actionRequestId) continue;
    let approvalId = null;
    if (details.approvalId !== null && details.approvalId !== undefined && details.approvalId !== '') {
      if (typeof details.approvalId !== 'string' || !IDENTITY.test(details.approvalId)) continue;
      approvalId = details.approvalId;
    }
    const upstreamToolName = nonEmptyString(details.upstreamToolName, 200);
    const employeeName = nonEmptyString(event.agentDisplayName, 120);
    const parsed = {
      actionRequestId,
      approvalId,
      upstreamToolName,
      argumentsSummary: details.argumentsSummary ?? null,
      employeeName,
    };
    const existing = map.get(actionRequestId);
    if (existing) {
      if (existing.approvalId !== parsed.approvalId || existing.upstreamToolName !== parsed.upstreamToolName) {
        map.set(actionRequestId, { ...existing, upstreamToolName: null });
      }
      continue;
    }
    map.set(actionRequestId, parsed);
  }
  return map;
}

export function parsePendingActionRequestItem(value, expectedCompanyId) {
  if (!isRecord(value) || !isRecord(value.request)) return null;
  const request = value.request;
  if (typeof request.id !== 'string' || !IDENTITY.test(request.id)) return null;
  if (request.companyId !== expectedCompanyId) return null;
  if (request.status !== 'pending') return null;
  if (request.approvalId !== null && request.approvalId !== undefined) return null;
  if (value.riskLevel !== 'write') return null;
  const createdAt = typeof request.createdAt === 'string' && !Number.isNaN(Date.parse(request.createdAt))
    ? request.createdAt
    : null;
  if (!createdAt) return null;
  const requestedByAgentId = typeof request.requestedByAgentId === 'string' && IDENTITY.test(request.requestedByAgentId)
    ? request.requestedByAgentId
    : null;
  return {
    id: request.id,
    companyId: request.companyId,
    status: 'pending',
    approvalId: null,
    riskLevel: 'write',
    createdAt,
    requestedByAgentId,
    canonicalArgumentsSummary: request.canonicalArgumentsSummary,
  };
}

export function resolveActionToolFromAudit(auditMap, actionRequestId) {
  const audit = auditMap.get(actionRequestId);
  if (!audit || audit.approvalId !== null) return null;
  if (!audit.upstreamToolName || !ALLOWED_ACTION_TOOLS.has(audit.upstreamToolName)) return null;
  return { toolName: audit.upstreamToolName, audit };
}
