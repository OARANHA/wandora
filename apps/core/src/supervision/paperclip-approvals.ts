import type { Pool, PoolClient } from 'pg';
import type { HumanTokenVerifier } from '../human-auth/es256-jwks.js';
import { HumanAccessError } from './human-read.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECONCILIATION_MAX_FIELD = 5_000;

export const PAPERCLIP_APPROVAL_TOOLS = [
  'elus360_assign_conversation',
  'elus360_create_task',
  'elus360_update_lead',
  'elus360_move_lead_stage',
] as const;

export type PaperclipApprovalToolName = typeof PAPERCLIP_APPROVAL_TOOLS[number];

const ALLOWED_TOOLS = new Set<string>(PAPERCLIP_APPROVAL_TOOLS);

const TOOL_LABELS: Record<PaperclipApprovalToolName, string> = {
  elus360_assign_conversation: 'Transferir ou devolver conversa no CRM',
  elus360_create_task: 'Criar tarefa no CRM',
  elus360_update_lead: 'Atualizar lead no CRM',
  elus360_move_lead_stage: 'Mover etapa de lead no CRM',
};

const TOOL_ACTIONS: Record<PaperclipApprovalToolName, string> = {
  elus360_assign_conversation: 'transferir ou devolver uma conversa',
  elus360_create_task: 'criar uma tarefa',
  elus360_update_lead: 'atualizar um lead',
  elus360_move_lead_stage: 'mover a etapa de um lead',
};

export type PaperclipApprovalField = {
  label: string;
  value: string;
};

export type PaperclipApprovalQueueItem = {
  source: 'paperclip';
  approvalId: string;
  actionRequestId: string;
  toolName: PaperclipApprovalToolName;
  toolLabel: string;
  title: string;
  summary: string;
  employeeName: string;
  fields: PaperclipApprovalField[];
  createdAt: string;
  detailsAvailable: boolean;
};

export type PaperclipApprovalDecisionResult = {
  status: 'approved' | 'rejected';
  approvalId: string;
  actionRequestId: string;
  toolName: PaperclipApprovalToolName;
  alreadyDecided: boolean;
  executionStatus?: 'executed' | 'failed' | 'pending';
};

export type PaperclipApprovalErrorCode =
  | 'not-found'
  | 'already-decided'
  | 'details-unavailable'
  | 'approval-not-pending'
  | 'paperclip-unavailable'
  | 'paperclip-conflict'
  | 'binding-unavailable';

export class PaperclipApprovalError extends Error {
  constructor(
    readonly code: PaperclipApprovalErrorCode,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'PaperclipApprovalError';
  }
}

export type PaperclipApprovalsClientErrorCode =
  | 'unavailable'
  | 'auth-failed'
  | 'not-found'
  | 'conflict'
  | 'invalid-response';

export class PaperclipApprovalsClientError extends Error {
  constructor(
    readonly code: PaperclipApprovalsClientErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PaperclipApprovalsClientError';
  }
}

export type PaperclipApprovalActionResponse = {
  status: string;
};

export interface PaperclipApprovalsClient {
  listPendingApprovals(companyId: string): Promise<unknown[]>;
  listApprovalAudit(companyId: string): Promise<unknown[]>;
  getApproval(approvalId: string): Promise<unknown>;
  approveApproval(approvalId: string): Promise<unknown>;
  rejectApproval(approvalId: string): Promise<unknown>;
  approveActionRequest(companyId: string, actionRequestId: string): Promise<PaperclipApprovalActionResponse>;
  declineActionRequest(companyId: string, actionRequestId: string): Promise<PaperclipApprovalActionResponse>;
}

type ParsedApproval = {
  id: string;
  companyId: string;
  status: string;
  toolName: PaperclipApprovalToolName;
  actionRequestId: string;
  createdAt: string;
};

type ParsedAuditDetails = {
  approvalId: string;
  actionRequestId: string;
  toolName: string;
  argumentsSummary: unknown;
  employeeName: string | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const nonEmptyString = (value: unknown, max = 4_000): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
};

const isoDate = (value: unknown): string | null => {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return null;
  return new Date(value).toISOString();
};

const parseApproval = (value: unknown, expectedCompanyId: string): ParsedApproval | null => {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' && UUID_RE.test(value.id) ? value.id : null;
  const companyId = typeof value.companyId === 'string' && value.companyId === expectedCompanyId
    ? value.companyId
    : null;
  const status = nonEmptyString(value.status, 40);
  const createdAt = isoDate(value.createdAt);
  if (!id || !companyId || !status || !createdAt) return null;
  if (value.type !== 'request_board_approval') return null;
  const payload = value.payload;
  if (!isRecord(payload)) return null;
  if (payload.source !== 'tool_gateway') return null;
  const toolName = typeof payload.tool === 'string' ? payload.tool : '';
  if (!ALLOWED_TOOLS.has(toolName)) return null;
  const actionRequestId = typeof payload.actionRequestId === 'string' && UUID_RE.test(payload.actionRequestId)
    ? payload.actionRequestId
    : null;
  if (!actionRequestId) return null;
  return {
    id,
    companyId,
    status,
    toolName: toolName as PaperclipApprovalToolName,
    actionRequestId,
    createdAt,
  };
};

const parseAuditEvent = (value: unknown): ParsedAuditDetails | null => {
  if (!isRecord(value) || !isRecord(value.details)) return null;
  const details = value.details;
  const approvalId = typeof details.approvalId === 'string' && UUID_RE.test(details.approvalId)
    ? details.approvalId
    : null;
  const actionRequestId = typeof details.actionRequestId === 'string' && UUID_RE.test(details.actionRequestId)
    ? details.actionRequestId
    : null;
  const toolName = typeof details.tool === 'string'
    ? details.tool
    : typeof details.toolName === 'string'
      ? details.toolName
      : '';
  if (!approvalId || !actionRequestId || !ALLOWED_TOOLS.has(toolName)) return null;
  const employeeName = nonEmptyString(value.agentDisplayName, 120);
  return {
    approvalId,
    actionRequestId,
    toolName,
    argumentsSummary: details.argumentsSummary,
    employeeName,
  };
};

const parseArguments = (value: unknown): Record<string, unknown> | null => {
  let source = value;
  if (isRecord(source) && 'summary' in source) source = source.summary;
  if (typeof source === 'string') {
    if (source.length > 20_000) return null;
    try {
      source = JSON.parse(source) as unknown;
    } catch {
      return null;
    }
  }
  return isRecord(source) ? source : null;
};

const formatValue = (value: unknown): string | null => {
  if (typeof value === 'string') {
    if (!value.trim()) return null;
    return value.slice(0, RECONCILIATION_MAX_FIELD);
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (Array.isArray(value)) {
    const items = value
      .map((item) => (typeof item === 'string' ? item.trim() : null))
      .filter((item): item is string => Boolean(item));
    return items.length ? items.join(', ').slice(0, RECONCILIATION_MAX_FIELD) : null;
  }
  return null;
};

const formatBrlCents = (value: number): string => {
  const cents = Math.max(0, Math.trunc(value));
  const whole = Math.floor(cents / 100);
  const fraction = String(cents % 100).padStart(2, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${grouped},${fraction}`;
};

const pushField = (fields: PaperclipApprovalField[], label: string, value: unknown): void => {
  const formatted = formatValue(value);
  if (formatted !== null) fields.push({ label, value: formatted });
};

const toolFields = (toolName: PaperclipApprovalToolName, args: Record<string, unknown>): PaperclipApprovalField[] => {
  const fields: PaperclipApprovalField[] = [];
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
};

const queueItemFromApproval = (
  approval: ParsedApproval,
  details: ParsedAuditDetails | undefined,
): PaperclipApprovalQueueItem => {
  const args = details ? parseArguments(details.argumentsSummary) : null;
  const fields = args ? toolFields(approval.toolName, args) : [];
  const detailsAvailable = fields.length > 0;
  return {
    source: 'paperclip',
    approvalId: approval.id,
    actionRequestId: approval.actionRequestId,
    toolName: approval.toolName,
    toolLabel: TOOL_LABELS[approval.toolName],
    title: TOOL_LABELS[approval.toolName],
    summary: `A funcionária digital pediu autorização para ${TOOL_ACTIONS[approval.toolName]} no CRM ELUS360.`,
    employeeName: details?.employeeName ?? 'Funcionária digital',
    fields,
    createdAt: approval.createdAt,
    detailsAvailable,
  };
};

const mapClientError = (error: unknown): PaperclipApprovalError => {
  if (error instanceof PaperclipApprovalError) return error;
  if (error instanceof PaperclipApprovalsClientError) {
    if (error.code === 'not-found') return new PaperclipApprovalError('not-found', 404, 'Aprovação não encontrada.');
    if (error.code === 'conflict') {
      return new PaperclipApprovalError('already-decided', 409, 'Esta aprovação já foi decidida no Paperclip.');
    }
    return new PaperclipApprovalError('paperclip-unavailable', 502, 'Paperclip não respondeu de forma segura.');
  }
  return new PaperclipApprovalError('paperclip-unavailable', 502, 'Paperclip não respondeu de forma segura.');
};

export function createPaperclipApprovalsClient(deps: {
  apiBase: string;
  operatorToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): PaperclipApprovalsClient {
  const apiBase = deps.apiBase.replace(/\/+$/, '');
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 10_000;

  const request = async (method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetchImpl(`${apiBase}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${deps.operatorToken}`,
          accept: 'application/json',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new PaperclipApprovalsClientError('unavailable', 'Paperclip request failed.');
    }
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new PaperclipApprovalsClientError('auth-failed', 'Paperclip rejected the operator identity.');
      }
      if (response.status === 404) throw new PaperclipApprovalsClientError('not-found', 'Paperclip resource not found.');
      if (response.status === 409 || response.status === 422) {
        throw new PaperclipApprovalsClientError('conflict', 'Paperclip rejected the decision state.');
      }
      throw new PaperclipApprovalsClientError('unavailable', `Paperclip returned HTTP ${response.status}.`);
    }
    return payload;
  };

  const encoded = encodeURIComponent;
  return {
    async listPendingApprovals(companyId) {
      const payload = await request('GET', `/api/companies/${encoded(companyId)}/approvals?status=pending`);
      if (!Array.isArray(payload)) {
        throw new PaperclipApprovalsClientError('invalid-response', 'Paperclip approvals list is invalid.');
      }
      return payload;
    },
    async listApprovalAudit(companyId) {
      const payload = await request(
        'GET',
        `/api/tool-gateway/audit?companyId=${encoded(companyId)}&outcome=asked_first&limit=100&window=all`,
      );
      if (!isRecord(payload) || !Array.isArray(payload.events)) {
        throw new PaperclipApprovalsClientError('invalid-response', 'Paperclip approval audit is invalid.');
      }
      return payload.events;
    },
    async getApproval(approvalId) {
      return request('GET', `/api/approvals/${encoded(approvalId)}`);
    },
    async approveApproval(approvalId) {
      return request('POST', `/api/approvals/${encoded(approvalId)}/approve`, {});
    },
    async rejectApproval(approvalId) {
      return request('POST', `/api/approvals/${encoded(approvalId)}/reject`, {});
    },
    async approveActionRequest(companyId, actionRequestId) {
      const payload = await request(
        'POST',
        `/api/tool-gateway/action-requests/${encoded(actionRequestId)}/approve`,
        { companyId },
      );
      if (!isRecord(payload) || typeof payload.status !== 'string') {
        throw new PaperclipApprovalsClientError('invalid-response', 'Paperclip action resolution is invalid.');
      }
      return { status: payload.status };
    },
    async declineActionRequest(companyId, actionRequestId) {
      const payload = await request(
        'POST',
        `/api/tool-gateway/action-requests/${encoded(actionRequestId)}/decline`,
        { companyId },
      );
      if (!isRecord(payload) || typeof payload.status !== 'string') {
        throw new PaperclipApprovalsClientError('invalid-response', 'Paperclip action resolution is invalid.');
      }
      return { status: payload.status };
    },
  };
}

export class PaperclipApprovalService {
  private readonly now: () => string;

  constructor(
    private readonly pool: Pool,
    private readonly verifier: HumanTokenVerifier,
    private readonly client: PaperclipApprovalsClient,
    now?: () => string,
  ) {
    this.now = now ?? (() => new Date().toISOString());
  }

  private async resolveUserId(subject: string): Promise<string | undefined> {
    const result = await this.pool.query<{ user_id: string | null }>(
      `SELECT wandora.resolve_core_user_id('supabase', $1)::text AS user_id`,
      [subject],
    );
    return result.rows[0]?.user_id ?? undefined;
  }

  private async authenticateUser(authorization: string | undefined): Promise<string> {
    const identity = await this.verifier.verifyAuthorization(authorization);
    const userId = await this.resolveUserId(identity.subject);
    if (!userId) {
      throw new HumanAccessError('identity-unlinked', 'Authenticated identity is not linked to Wandora.');
    }
    return userId;
  }

  private async scopedRead<T>(organizationId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await client.query(`SELECT set_config('wandora.organization_id', $1, true)`, [organizationId]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async scopedWrite<T>(organizationId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('wandora.organization_id', $1, true)`, [organizationId]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async requireActiveMembershipRole(
    client: PoolClient,
    organizationId: string,
    userId: string,
  ): Promise<'owner' | 'admin' | 'member'> {
    const membership = await client.query<{ role: 'owner' | 'admin' | 'member' }>(
      `SELECT m.role::text AS role
         FROM wandora.memberships m
         JOIN wandora.organizations o ON o.id = m.organization_id
        WHERE m.organization_id = $1
          AND m.user_id = $2
          AND m.status = 'active'
          AND o.status = 'active'
        LIMIT 1`,
      [organizationId, userId],
    );
    const role = membership.rows[0]?.role;
    if (!role) {
      throw new HumanAccessError('forbidden', 'Organization access is not allowed.');
    }
    return role;
  }

  private async requireOwnerOrAdmin(client: PoolClient, organizationId: string, userId: string): Promise<void> {
    const role = await this.requireActiveMembershipRole(client, organizationId, userId);
    if (role !== 'owner' && role !== 'admin') {
      throw new HumanAccessError('forbidden', 'Human actor cannot review approvals for this organization.');
    }
  }

  private async resolveCompanyRef(client: PoolClient, organizationId: string): Promise<string | undefined> {
    const result = await client.query<{ provider_company_ref: string }>(
      `SELECT provider_company_ref
         FROM wandora_private.control_plane_provider_bindings
        WHERE organization_id = $1
          AND provider = 'paperclip'
        LIMIT 2`,
      [organizationId],
    );
    if (result.rowCount && result.rowCount > 1) {
      throw new PaperclipApprovalError('binding-unavailable', 503, 'Vínculo da empresa com o Paperclip está ambíguo.');
    }
    const companyRef = result.rows[0]?.provider_company_ref;
    if (!companyRef) return undefined;
    if (!UUID_RE.test(companyRef)) {
      throw new PaperclipApprovalError('binding-unavailable', 503, 'Vínculo da empresa com o Paperclip é inválido.');
    }
    return companyRef;
  }

  private async readApprovalDetails(
    companyRef: string,
    approvals: ParsedApproval[],
  ): Promise<Map<string, ParsedAuditDetails>> {
    const map = new Map<string, ParsedAuditDetails>();
    if (approvals.length === 0) return map;
    let events: unknown[];
    try {
      events = await this.client.listApprovalAudit(companyRef);
    } catch (error) {
      if (error instanceof PaperclipApprovalsClientError && error.code === 'unavailable') return map;
      throw mapClientError(error);
    }
    const expected = new Map(approvals.map((approval) => [approval.id, approval]));
    for (const event of events) {
      const parsed = parseAuditEvent(event);
      if (!parsed) continue;
      const approval = expected.get(parsed.approvalId);
      if (!approval || approval.actionRequestId !== parsed.actionRequestId || approval.toolName !== parsed.toolName) continue;
      if (!map.has(parsed.approvalId)) map.set(parsed.approvalId, parsed);
    }
    return map;
  }

  async listPendingApprovals(args: {
    authorization: string | undefined;
    organizationId: string;
  }): Promise<PaperclipApprovalQueueItem[]> {
    const actorUserId = await this.authenticateUser(args.authorization);
    const companyRef = await this.scopedRead(args.organizationId, async (client) => {
      await this.requireOwnerOrAdmin(client, args.organizationId, actorUserId);
      return this.resolveCompanyRef(client, args.organizationId);
    });
    if (!companyRef) return [];

    let raw: unknown[];
    try {
      raw = await this.client.listPendingApprovals(companyRef);
    } catch (error) {
      throw mapClientError(error);
    }
    const approvals = raw
      .map((value) => parseApproval(value, companyRef))
      .filter((value): value is ParsedApproval => Boolean(value))
      .filter((approval) => approval.status === 'pending');
    const details = await this.readApprovalDetails(companyRef, approvals);
    return approvals
      .map((approval) => queueItemFromApproval(approval, details.get(approval.id)))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  private async loadEligibleApproval(companyRef: string, approvalId: string): Promise<ParsedApproval> {
    if (!UUID_RE.test(approvalId)) throw new PaperclipApprovalError('not-found', 404, 'Aprovação não encontrada.');
    let raw: unknown;
    try {
      raw = await this.client.getApproval(approvalId);
    } catch (error) {
      throw mapClientError(error);
    }
    const approval = parseApproval(raw, companyRef);
    if (!approval) throw new PaperclipApprovalError('not-found', 404, 'Aprovação não encontrada.');
    return approval;
  }

  private async auditDecision(args: {
    organizationId: string;
    actorUserId: string;
    toolName: PaperclipApprovalToolName;
    approvalId: string;
    decision: 'approve' | 'reject';
    occurredAt: string;
  }): Promise<void> {
    await this.scopedWrite(args.organizationId, async (client) => {
      await this.requireOwnerOrAdmin(client, args.organizationId, args.actorUserId);
      const companyRef = await this.resolveCompanyRef(client, args.organizationId);
      if (!companyRef) throw new PaperclipApprovalError('not-found', 404, 'Aprovação não encontrada.');
      await client.query(
        `SELECT wandora.append_core_audit(
           $1, 'human'::wandora.audit_actor_type, $2,
           'approval-decided'::wandora.audit_action, $3, $4, $5, $6
         )`,
        [
          args.organizationId,
          args.actorUserId,
          `paperclip-approval:${args.toolName}`,
          args.approvalId,
          `paperclip-${args.decision}:${args.approvalId}`,
          args.occurredAt,
        ],
      );
    });
  }

  async approveApproval(args: {
    authorization: string | undefined;
    organizationId: string;
    approvalId: string;
  }): Promise<PaperclipApprovalDecisionResult> {
    const actorUserId = await this.authenticateUser(args.authorization);
    const companyRef = await this.scopedRead(args.organizationId, async (client) => {
      await this.requireOwnerOrAdmin(client, args.organizationId, actorUserId);
      const ref = await this.resolveCompanyRef(client, args.organizationId);
      if (!ref) throw new PaperclipApprovalError('not-found', 404, 'Aprovação não encontrada.');
      return ref;
    });

    const approval = await this.loadEligibleApproval(companyRef, args.approvalId);
    if (approval.status === 'rejected' || approval.status === 'cancelled') {
      throw new PaperclipApprovalError('already-decided', 409, 'Esta aprovação já foi recusada.');
    }
    if (approval.status !== 'pending' && approval.status !== 'approved') {
      throw new PaperclipApprovalError('approval-not-pending', 409, 'Esta aprovação não está mais pendente.');
    }
    const details = await this.readApprovalDetails(companyRef, [approval]);
    const detail = details.get(approval.id);
    const argsPresent = detail ? queueItemFromApproval(approval, detail).detailsAvailable : false;
    if (!argsPresent) {
      throw new PaperclipApprovalError(
        'details-unavailable',
        409,
        'Não foi possível carregar o que será gravado; atualize a fila antes de aprovar.',
      );
    }

    const alreadyDecided = approval.status === 'approved';
    let executionStatus: 'executed' | 'failed' | 'pending' = 'pending';
    try {
      if (!alreadyDecided) await this.client.approveApproval(approval.id);
      const action = await this.client.approveActionRequest(companyRef, approval.actionRequestId);
      if (action.status === 'executed') executionStatus = 'executed';
      else if (action.status === 'failed') executionStatus = 'failed';
      else if (action.status === 'rejected' || action.status === 'denied') {
        throw new PaperclipApprovalsClientError('conflict', 'Paperclip action was already declined.');
      } else {
        executionStatus = 'pending';
      }
    } catch (error) {
      throw mapClientError(error);
    }

    await this.auditDecision({
      organizationId: args.organizationId,
      actorUserId,
      toolName: approval.toolName,
      approvalId: approval.id,
      decision: 'approve',
      occurredAt: this.now(),
    });
    return {
      status: 'approved',
      approvalId: approval.id,
      actionRequestId: approval.actionRequestId,
      toolName: approval.toolName,
      alreadyDecided,
      executionStatus,
    };
  }

  async rejectApproval(args: {
    authorization: string | undefined;
    organizationId: string;
    approvalId: string;
  }): Promise<PaperclipApprovalDecisionResult> {
    const actorUserId = await this.authenticateUser(args.authorization);
    const companyRef = await this.scopedRead(args.organizationId, async (client) => {
      await this.requireOwnerOrAdmin(client, args.organizationId, actorUserId);
      const ref = await this.resolveCompanyRef(client, args.organizationId);
      if (!ref) throw new PaperclipApprovalError('not-found', 404, 'Aprovação não encontrada.');
      return ref;
    });

    const approval = await this.loadEligibleApproval(companyRef, args.approvalId);
    if (approval.status === 'approved') {
      throw new PaperclipApprovalError('already-decided', 409, 'Esta aprovação já foi aprovada e não pode ser recusada.');
    }
    if (approval.status === 'cancelled') {
      throw new PaperclipApprovalError('already-decided', 409, 'Esta aprovação foi retirada.');
    }
    if (approval.status !== 'pending' && approval.status !== 'revision_requested' && approval.status !== 'rejected') {
      throw new PaperclipApprovalError('approval-not-pending', 409, 'Esta aprovação não está mais pendente.');
    }

    const alreadyDecided = approval.status === 'rejected';
    try {
      const action = await this.client.declineActionRequest(companyRef, approval.actionRequestId);
      if (action.status === 'approved' || action.status === 'executing' || action.status === 'executed') {
        throw new PaperclipApprovalsClientError('conflict', 'Paperclip action was already approved.');
      }
      if (!alreadyDecided) await this.client.rejectApproval(approval.id);
    } catch (error) {
      throw mapClientError(error);
    }

    await this.auditDecision({
      organizationId: args.organizationId,
      actorUserId,
      toolName: approval.toolName,
      approvalId: approval.id,
      decision: 'reject',
      occurredAt: this.now(),
    });
    return {
      status: 'rejected',
      approvalId: approval.id,
      actionRequestId: approval.actionRequestId,
      toolName: approval.toolName,
      alreadyDecided,
    };
  }
}
