import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { HumanTokenVerifier } from '../human-auth/es256-jwks.js';
import type { PrivateGatewayClient } from '../messaging/private-gateway.js';
import { HumanAccessError, HumanNotFoundError } from './human-read.js';

const RECIPIENT_RE = /^\+?[1-9]\d{7,14}$/;

export type HumanSendProposalConflictCode = 'proposal-not-current' | 'send-unavailable' | 'confirmation-stale' | 'already-decided';

export class HumanSendProposalConflictError extends Error {
  constructor(readonly code: HumanSendProposalConflictCode, message: string) {
    super(message);
    this.name = 'HumanSendProposalConflictError';
  }
}

export class HumanSendProposalDeliveryUncertainError extends Error {
  constructor(message = 'Delivery state is uncertain and must not be retried automatically.') {
    super(message);
    this.name = 'HumanSendProposalDeliveryUncertainError';
  }
}

export type HumanSendProposalResult = {
  status: 'sent';
  proposalId: string;
  conversationId: string;
};

export type HumanSendConfirmation = {
  recipientMasked: string;
  text: string;
  version: string;
};

export type HumanApprovalQueueItem = {
  proposalId: string;
  workItemId: string;
  conversationId: string;
  employeeName: string;
  contactLabel: string;
  channel: string;
  recipientMasked: string;
  text: string;
  rationale: string;
  createdAt: string;
  sendAction: HumanProposalSendAction;
};

export type HumanProposalRejectionResult = {
  status: 'rejected';
  proposalId: string;
  conversationId: string;
  alreadyDecided: boolean;
};

export type HumanProposalSendAction =
  | { state: 'ready'; confirmation: HumanSendConfirmation }
  | {
      state: 'unavailable';
      reason: 'role-required' | 'channel-unavailable' | 'proposal-not-current' | 'already-sent';
    }
  | { state: 'delivery-uncertain' };

type ConfirmationContextRow = {
  proposal_id: string;
  proposal_kind: 'send-text';
  proposal_text: string;
  proposal_commitment: 'none';
  proposal_source_event_id: string;
  latest_proposal_id: string;
  work_item_id: string;
  work_status: 'in-progress' | 'waiting-approval' | 'waiting-customer' | 'attention-required' | 'completed';
  employee_id: string;
  employee_status: 'active' | 'paused';
  employee_autonomy_mode: 'supervised';
  conversation_id: string;
  conversation_status: 'open' | 'closed';
  connection_id: string;
  connection_status: 'active' | 'disabled';
  connection_channel: 'whatsapp';
  recipient: string;
  latest_message_direction: 'inbound' | 'outbound' | null;
  latest_message_source_event_id: string | null;
};

type ProposalContextRow = ConfirmationContextRow;

type ActionStateRow = ConfirmationContextRow & {
  attempt_status: 'planned' | 'sending' | 'succeeded' | 'uncertain' | null;
};

type ApprovalQueueRow = {
  proposal_id: string;
  proposal_kind: 'send-text';
  proposal_text: string;
  proposal_commitment: 'none';
  proposal_source_event_id: string;
  proposal_rationale: string;
  proposal_created_at: Date;
  latest_proposal_id: string;
  work_item_id: string;
  work_status: 'in-progress' | 'waiting-approval' | 'waiting-customer' | 'attention-required' | 'completed';
  employee_id: string;
  employee_name: string;
  employee_status: 'active' | 'paused';
  employee_autonomy_mode: 'supervised';
  conversation_id: string;
  conversation_status: 'open' | 'closed';
  connection_id: string | null;
  connection_status: 'active' | 'disabled' | null;
  connection_channel: 'whatsapp' | null;
  recipient: string | null;
  contact_label: string;
  latest_message_direction: 'inbound' | 'outbound' | null;
  latest_message_source_event_id: string | null;
  attempt_status: 'planned' | 'sending' | 'succeeded' | 'uncertain' | null;
};

type AttemptRow = {
  proposal_id: string | null;
  requested_by_user_id: string | null;
  employee_id: string;
  work_item_id: string;
  conversation_id: string;
  source_event_id: string;
  idempotency_key: string;
  body: string;
  status: 'planned' | 'sending' | 'succeeded' | 'uncertain';
  gateway_request_id: string | null;
};

type PreparedSend = {
  kind: 'ready';
  organizationId: string;
  proposalId: string;
  actorUserId: string;
  employeeId: string;
  workItemId: string;
  conversationId: string;
  sourceEventId: string;
  connectionId: string;
  recipient: string;
  text: string;
  idempotencyKey: string;
};

type ExistingSuccess = {
  kind: 'succeeded';
  result: HumanSendProposalResult;
};

type Preparation = PreparedSend | ExistingSuccess;

const proposalIdempotencyKey = (proposalId: string): string => `proposal-send:${proposalId}`;

const maskRecipient = (recipient: string): string => {
  const compact = recipient.replace(/[\s()-]/g, '');
  if (!/^\+?\d{8,15}$/.test(compact)) return 'Canal autorizado';
  const prefixLength = compact.startsWith('+') ? Math.min(5, compact.length - 4) : Math.min(4, compact.length - 4);
  if (prefixLength <= 0) return 'Canal autorizado';
  return `${compact.slice(0, prefixLength)}${'•'.repeat(compact.length - prefixLength - 4)}${compact.slice(-4)}`;
};

const confirmationVersion = (
  organizationId: string,
  actorUserId: string,
  context: ConfirmationContextRow,
): string => {
  const canonical = [
    'human-send-confirmation-v2',
    organizationId,
    actorUserId,
    context.proposal_id,
    context.proposal_kind,
    context.proposal_text,
    context.proposal_commitment,
    context.proposal_source_event_id,
    context.latest_proposal_id,
    context.work_item_id,
    context.work_status,
    context.employee_id,
    context.employee_status,
    context.employee_autonomy_mode,
    context.conversation_id,
    context.conversation_status,
    context.connection_id,
    context.connection_status,
    context.connection_channel,
    context.recipient,
    context.latest_message_direction,
    context.latest_message_source_event_id,
  ];
  return `sha256:${createHash('sha256').update(JSON.stringify(canonical)).digest('hex')}`;
};

export class HumanSendProposalService {
  private readonly now: () => string;

  constructor(
    private readonly pool: Pool,
    private readonly verifier: HumanTokenVerifier,
    private readonly gateway: PrivateGatewayClient | undefined,
    private readonly outboundConnectionId: string | undefined,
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

  private async requireOwnerOrAdmin(
    client: PoolClient,
    organizationId: string,
    userId: string,
  ): Promise<void> {
    const role = await this.requireActiveMembershipRole(client, organizationId, userId);
    if (role !== 'owner' && role !== 'admin') {
      throw new HumanAccessError('forbidden', 'Human actor cannot send supervised proposals for this organization.');
    }
  }

  async listPendingApprovals(args: {
    authorization: string | undefined;
    organizationId: string;
  }): Promise<HumanApprovalQueueItem[]> {
    const actorUserId = await this.authenticateUser(args.authorization);

    return this.scopedRead(args.organizationId, async (client) => {
      const role = await this.requireActiveMembershipRole(client, args.organizationId, actorUserId);
      if (role !== 'owner' && role !== 'admin') {
        throw new HumanAccessError('forbidden', 'Human actor cannot review approvals for this organization.');
      }
      const result = await client.query<ApprovalQueueRow>(
        `SELECT p.id::text AS proposal_id,
                p.kind::text AS proposal_kind,
                p.proposed_text AS proposal_text,
                p.commitment::text AS proposal_commitment,
                p.source_event_id AS proposal_source_event_id,
                p.rationale AS proposal_rationale,
                p.created_at AS proposal_created_at,
                lp.id::text AS latest_proposal_id,
                wi.id::text AS work_item_id,
                wi.status::text AS work_status,
                de.id::text AS employee_id,
                de.display_name AS employee_name,
                de.status::text AS employee_status,
                de.autonomy_mode::text AS employee_autonomy_mode,
                cv.id::text AS conversation_id,
                cv.status::text AS conversation_status,
                mc.id::text AS connection_id,
                mc.status::text AS connection_status,
                mc.channel::text AS connection_channel,
                ct.channel_address AS recipient,
                COALESCE(NULLIF(BTRIM(ct.display_name), ''), ct.channel_address, 'Contato') AS contact_label,
                lm.direction::text AS latest_message_direction,
                lm.source_event_id AS latest_message_source_event_id,
                oa.status::text AS attempt_status
           FROM wandora.work_items wi
           JOIN wandora.work_proposals p
             ON p.organization_id = wi.organization_id AND p.work_item_id = wi.id
           JOIN wandora.digital_employees de
             ON de.organization_id = wi.organization_id AND de.id = wi.employee_id
           JOIN wandora.conversations cv
             ON cv.organization_id = wi.organization_id AND cv.id = wi.conversation_id
           LEFT JOIN wandora.messaging_connections mc
             ON mc.organization_id = cv.organization_id AND mc.id = cv.messaging_connection_id
           LEFT JOIN wandora.contacts ct
             ON ct.organization_id = cv.organization_id AND ct.id = cv.contact_id
           JOIN LATERAL (
             SELECT p2.id
               FROM wandora.work_proposals p2
              WHERE p2.organization_id = wi.organization_id
                AND p2.work_item_id = wi.id
              ORDER BY p2.created_at DESC, p2.id DESC
              LIMIT 1
           ) lp ON lp.id = p.id
           LEFT JOIN LATERAL (
             SELECT m.direction, m.source_event_id
               FROM wandora.messages m
              WHERE m.organization_id = cv.organization_id
                AND m.conversation_id = cv.id
              ORDER BY m.occurred_at DESC, m.created_at DESC, m.id DESC
              LIMIT 1
           ) lm ON true
           LEFT JOIN wandora_private.outbound_attempts oa
             ON oa.organization_id = p.organization_id AND oa.proposal_id = p.id
          WHERE wi.organization_id = $1
            AND wi.status = 'attention-required'
            AND p.kind = 'send-text'
            AND p.commitment = 'none'
          ORDER BY p.created_at DESC, p.id DESC
          LIMIT 100`,
        [args.organizationId],
      );

      return result.rows.map((row) => {
        const proposalCurrent = row.work_status === 'attention-required'
          && row.proposal_kind === 'send-text'
          && row.proposal_commitment === 'none'
          && row.latest_proposal_id === row.proposal_id
          && row.latest_message_direction === 'inbound'
          && row.latest_message_source_event_id === row.proposal_source_event_id;
        const channelAvailable = Boolean(this.outboundConnectionId)
          && row.employee_status === 'active'
          && row.employee_autonomy_mode === 'supervised'
          && row.conversation_status === 'open'
          && row.connection_status === 'active'
          && row.connection_channel === 'whatsapp'
          && row.connection_id === this.outboundConnectionId
          && row.recipient !== null
          && RECIPIENT_RE.test(row.recipient);

        let sendAction: HumanProposalSendAction;
        if (row.attempt_status === 'succeeded') {
          sendAction = { state: 'unavailable', reason: 'already-sent' };
        } else if (row.attempt_status) {
          sendAction = { state: 'delivery-uncertain' };
        } else if (!proposalCurrent) {
          sendAction = { state: 'unavailable', reason: 'proposal-not-current' };
        } else if (channelAvailable && row.recipient && row.connection_id && row.connection_status && row.connection_channel) {
          const context: ConfirmationContextRow = {
            proposal_id: row.proposal_id,
            proposal_kind: row.proposal_kind,
            proposal_text: row.proposal_text,
            proposal_commitment: row.proposal_commitment,
            proposal_source_event_id: row.proposal_source_event_id,
            latest_proposal_id: row.latest_proposal_id,
            work_item_id: row.work_item_id,
            work_status: row.work_status,
            employee_id: row.employee_id,
            employee_status: row.employee_status,
            employee_autonomy_mode: row.employee_autonomy_mode,
            conversation_id: row.conversation_id,
            conversation_status: row.conversation_status,
            connection_id: row.connection_id,
            connection_status: row.connection_status,
            connection_channel: row.connection_channel,
            recipient: row.recipient,
            latest_message_direction: row.latest_message_direction,
            latest_message_source_event_id: row.latest_message_source_event_id,
          };
          sendAction = {
            state: 'ready',
            confirmation: {
              recipientMasked: maskRecipient(row.recipient),
              text: row.proposal_text,
              version: confirmationVersion(args.organizationId, actorUserId, context),
            },
          };
        } else {
          sendAction = { state: 'unavailable', reason: 'channel-unavailable' };
        }

        return {
          proposalId: row.proposal_id,
          workItemId: row.work_item_id,
          conversationId: row.conversation_id,
          employeeName: row.employee_name,
          contactLabel: row.contact_label,
          channel: row.connection_channel ?? 'canal indisponível',
          recipientMasked: maskRecipient(row.recipient ?? ''),
          text: row.proposal_text,
          rationale: row.proposal_rationale,
          createdAt: row.proposal_created_at.toISOString(),
          sendAction,
        };
      });
    });
  }

  async rejectProposal(args: {
    authorization: string | undefined;
    organizationId: string;
    workItemId: string;
    proposalId: string;
  }): Promise<HumanProposalRejectionResult> {
    const actorUserId = await this.authenticateUser(args.authorization);
    const rejectedAt = this.now();
    const idempotencyKey = proposalIdempotencyKey(args.proposalId);

    return this.scopedWrite(args.organizationId, async (client) => {
      await this.requireOwnerOrAdmin(client, args.organizationId, actorUserId);
      const contextResult = await client.query<ConfirmationContextRow>(
        `SELECT p.id::text AS proposal_id,
                p.kind::text AS proposal_kind,
                p.proposed_text AS proposal_text,
                p.commitment::text AS proposal_commitment,
                p.source_event_id AS proposal_source_event_id,
                lp.id::text AS latest_proposal_id,
                wi.id::text AS work_item_id,
                wi.status::text AS work_status,
                de.id::text AS employee_id,
                de.status::text AS employee_status,
                de.autonomy_mode::text AS employee_autonomy_mode,
                cv.id::text AS conversation_id,
                cv.status::text AS conversation_status,
                mc.id::text AS connection_id,
                mc.status::text AS connection_status,
                mc.channel::text AS connection_channel,
                ct.channel_address AS recipient,
                lm.direction::text AS latest_message_direction,
                lm.source_event_id AS latest_message_source_event_id
           FROM wandora.work_proposals p
           JOIN wandora.work_items wi
             ON wi.organization_id = p.organization_id AND wi.id = p.work_item_id
           JOIN wandora.digital_employees de
             ON de.organization_id = wi.organization_id AND de.id = wi.employee_id
           JOIN wandora.conversations cv
             ON cv.organization_id = wi.organization_id AND cv.id = wi.conversation_id
           JOIN wandora.messaging_connections mc
             ON mc.organization_id = cv.organization_id AND mc.id = cv.messaging_connection_id
           JOIN wandora.contacts ct
             ON ct.organization_id = cv.organization_id AND ct.id = cv.contact_id
           JOIN LATERAL (
             SELECT p2.id
               FROM wandora.work_proposals p2
              WHERE p2.organization_id = wi.organization_id
                AND p2.work_item_id = wi.id
              ORDER BY p2.created_at DESC, p2.id DESC
              LIMIT 1
           ) lp ON true
           LEFT JOIN LATERAL (
             SELECT m.direction, m.source_event_id
               FROM wandora.messages m
              WHERE m.organization_id = cv.organization_id
                AND m.conversation_id = cv.id
              ORDER BY m.occurred_at DESC, m.created_at DESC, m.id DESC
              LIMIT 1
           ) lm ON true
          WHERE p.organization_id = $1
            AND p.id = $2
            AND wi.id = $3
          FOR UPDATE OF wi`,
        [args.organizationId, args.proposalId, args.workItemId],
      );
      const context = contextResult.rows[0];
      if (!context) throw new HumanNotFoundError();

      const attemptResult = await client.query<{ status: string }>(
        `SELECT status::text AS status
           FROM wandora_private.outbound_attempts
          WHERE organization_id = $1
            AND (proposal_id = $2 OR idempotency_key = $3)
          LIMIT 1`,
        [args.organizationId, args.proposalId, idempotencyKey],
      );
      if (attemptResult.rows[0]) {
        throw new HumanSendProposalConflictError(
          'already-decided',
          'This proposal already has a recorded send attempt and cannot be rejected.',
        );
      }

      const proposalMatches = context.proposal_kind === 'send-text'
        && context.proposal_commitment === 'none'
        && context.latest_proposal_id === args.proposalId;
      if (context.work_status === 'completed' && proposalMatches) {
        return {
          status: 'rejected',
          proposalId: args.proposalId,
          conversationId: context.conversation_id,
          alreadyDecided: true,
        };
      }
      const proposalCurrent = context.work_status === 'attention-required'
        && proposalMatches
        && context.latest_message_direction === 'inbound'
        && context.latest_message_source_event_id === context.proposal_source_event_id;
      if (!proposalCurrent) {
        throw new HumanSendProposalConflictError(
          'proposal-not-current',
          'The proposal is no longer the current response for this work item.',
        );
      }

      const updated = await client.query(
        `UPDATE wandora.work_items
            SET status = 'completed'
          WHERE organization_id = $1 AND id = $2 AND status = 'attention-required'`,
        [args.organizationId, args.workItemId],
      );
      if (updated.rowCount !== 1) {
        throw new HumanSendProposalConflictError(
          'proposal-not-current',
          'The proposal could not be closed for rejection.',
        );
      }
      await client.query(
        `SELECT wandora.append_core_audit(
           $1, 'human'::wandora.audit_actor_type, $2,
           'approval-decided'::wandora.audit_action, 'work-proposal', $3, $4, $5
         )`,
        [args.organizationId, actorUserId, args.proposalId, `proposal-reject:${args.proposalId}`, rejectedAt],
      );
      return {
        status: 'rejected',
        proposalId: args.proposalId,
        conversationId: context.conversation_id,
        alreadyDecided: false,
      };
    });
  }

  async getAttentionActionStates(args: {
    authorization: string | undefined;
    organizationId: string;
    proposalIds: string[];
  }): Promise<Map<string, HumanProposalSendAction>> {
    if (args.proposalIds.length === 0) return new Map();
    const actorUserId = await this.authenticateUser(args.authorization);

    return this.scopedRead(args.organizationId, async (client) => {
      const role = await this.requireActiveMembershipRole(client, args.organizationId, actorUserId);
      const result = await client.query<ActionStateRow>(
        `SELECT p.id::text AS proposal_id,
                p.kind::text AS proposal_kind,
                p.proposed_text AS proposal_text,
                p.commitment::text AS proposal_commitment,
                p.source_event_id AS proposal_source_event_id,
                lp.id::text AS latest_proposal_id,
                wi.id::text AS work_item_id,
                wi.status::text AS work_status,
                de.id::text AS employee_id,
                de.status::text AS employee_status,
                de.autonomy_mode::text AS employee_autonomy_mode,
                cv.id::text AS conversation_id,
                cv.status::text AS conversation_status,
                mc.id::text AS connection_id,
                mc.status::text AS connection_status,
                mc.channel::text AS connection_channel,
                ct.channel_address AS recipient,
                lm.direction::text AS latest_message_direction,
                lm.source_event_id AS latest_message_source_event_id,
                oa.status::text AS attempt_status
           FROM wandora.work_proposals p
           JOIN wandora.work_items wi
             ON wi.organization_id = p.organization_id AND wi.id = p.work_item_id
           JOIN wandora.digital_employees de
             ON de.organization_id = wi.organization_id AND de.id = wi.employee_id
           JOIN wandora.conversations cv
             ON cv.organization_id = wi.organization_id AND cv.id = wi.conversation_id
           JOIN wandora.messaging_connections mc
             ON mc.organization_id = cv.organization_id AND mc.id = cv.messaging_connection_id
           JOIN wandora.contacts ct
             ON ct.organization_id = cv.organization_id AND ct.id = cv.contact_id
           JOIN LATERAL (
             SELECT p2.id
               FROM wandora.work_proposals p2
              WHERE p2.organization_id = wi.organization_id
                AND p2.work_item_id = wi.id
              ORDER BY p2.created_at DESC, p2.id DESC
              LIMIT 1
           ) lp ON true
           LEFT JOIN LATERAL (
             SELECT m.direction, m.source_event_id
               FROM wandora.messages m
              WHERE m.organization_id = cv.organization_id
                AND m.conversation_id = cv.id
              ORDER BY m.occurred_at DESC, m.created_at DESC, m.id DESC
              LIMIT 1
           ) lm ON true
           LEFT JOIN wandora_private.outbound_attempts oa
             ON oa.organization_id = p.organization_id AND oa.proposal_id = p.id
          WHERE p.organization_id = $1
            AND p.id = ANY($2::uuid[])`,
        [args.organizationId, args.proposalIds],
      );

      const states = new Map<string, HumanProposalSendAction>();
      for (const row of result.rows) {
        if (role !== 'owner' && role !== 'admin') {
          states.set(row.proposal_id, { state: 'unavailable', reason: 'role-required' });
          continue;
        }
        if (row.attempt_status === 'succeeded') {
          states.set(row.proposal_id, { state: 'unavailable', reason: 'already-sent' });
          continue;
        }
        if (row.attempt_status) {
          states.set(row.proposal_id, { state: 'delivery-uncertain' });
          continue;
        }

        const proposalCurrent = row.work_status === 'attention-required'
          && row.proposal_kind === 'send-text'
          && row.proposal_commitment === 'none'
          && row.latest_proposal_id === row.proposal_id
          && row.latest_message_direction === 'inbound'
          && row.latest_message_source_event_id === row.proposal_source_event_id;
        if (!proposalCurrent) {
          states.set(row.proposal_id, { state: 'unavailable', reason: 'proposal-not-current' });
          continue;
        }

        const channelAvailable = Boolean(this.outboundConnectionId)
          && row.employee_status === 'active'
          && row.employee_autonomy_mode === 'supervised'
          && row.conversation_status === 'open'
          && row.connection_status === 'active'
          && row.connection_channel === 'whatsapp'
          && row.connection_id === this.outboundConnectionId
          && RECIPIENT_RE.test(row.recipient);
        states.set(
          row.proposal_id,
          channelAvailable
            ? {
                state: 'ready',
                confirmation: {
                  recipientMasked: maskRecipient(row.recipient),
                  text: row.proposal_text,
                  version: confirmationVersion(args.organizationId, actorUserId, row),
                },
              }
            : { state: 'unavailable', reason: 'channel-unavailable' },
        );
      }

      for (const proposalId of args.proposalIds) {
        if (!states.has(proposalId)) {
          states.set(proposalId, { state: 'unavailable', reason: 'proposal-not-current' });
        }
      }
      return states;
    });
  }

  private async prepare(
    organizationId: string,
    workItemId: string,
    proposalId: string,
    actorUserId: string,
    expectedConfirmationVersion: string,
  ): Promise<Preparation> {
    const idempotencyKey = proposalIdempotencyKey(proposalId);
    const requestedAt = this.now();

    return this.scopedWrite(organizationId, async (client) => {
      await this.requireOwnerOrAdmin(client, organizationId, actorUserId);

      const contextResult = await client.query<ProposalContextRow>(
        `SELECT p.id::text AS proposal_id,
                p.kind::text AS proposal_kind,
                p.proposed_text AS proposal_text,
                p.commitment::text AS proposal_commitment,
                p.source_event_id AS proposal_source_event_id,
                lp.id::text AS latest_proposal_id,
                wi.id::text AS work_item_id,
                wi.status::text AS work_status,
                de.id::text AS employee_id,
                de.status::text AS employee_status,
                de.autonomy_mode::text AS employee_autonomy_mode,
                cv.id::text AS conversation_id,
                cv.status::text AS conversation_status,
                mc.id::text AS connection_id,
                mc.status::text AS connection_status,
                mc.channel::text AS connection_channel,
                ct.channel_address AS recipient,
                lm.direction::text AS latest_message_direction,
                lm.source_event_id AS latest_message_source_event_id
           FROM wandora.work_proposals p
           JOIN wandora.work_items wi
             ON wi.organization_id = p.organization_id AND wi.id = p.work_item_id
           JOIN wandora.digital_employees de
             ON de.organization_id = wi.organization_id AND de.id = wi.employee_id
           JOIN wandora.conversations cv
             ON cv.organization_id = wi.organization_id AND cv.id = wi.conversation_id
           JOIN wandora.messaging_connections mc
             ON mc.organization_id = cv.organization_id AND mc.id = cv.messaging_connection_id
           JOIN wandora.contacts ct
             ON ct.organization_id = cv.organization_id AND ct.id = cv.contact_id
           JOIN LATERAL (
             SELECT p2.id
               FROM wandora.work_proposals p2
              WHERE p2.organization_id = wi.organization_id
                AND p2.work_item_id = wi.id
              ORDER BY p2.created_at DESC, p2.id DESC
              LIMIT 1
           ) lp ON true
           LEFT JOIN LATERAL (
             SELECT m.direction, m.source_event_id
               FROM wandora.messages m
              WHERE m.organization_id = cv.organization_id
                AND m.conversation_id = cv.id
              ORDER BY m.occurred_at DESC, m.created_at DESC, m.id DESC
              LIMIT 1
           ) lm ON true
          WHERE p.organization_id = $1
            AND p.id = $2
            AND wi.id = $3
          FOR UPDATE OF wi`,
        [organizationId, proposalId, workItemId],
      );
      const context = contextResult.rows[0];
      if (!context) throw new HumanNotFoundError();

      const attemptResult = await client.query<AttemptRow>(
        `SELECT proposal_id::text AS proposal_id,
                requested_by_user_id::text AS requested_by_user_id,
                employee_id::text AS employee_id,
                work_item_id::text AS work_item_id,
                conversation_id::text AS conversation_id,
                source_event_id,
                idempotency_key,
                body,
                status::text AS status,
                gateway_request_id
           FROM wandora_private.outbound_attempts
          WHERE organization_id = $1
            AND (proposal_id = $2 OR idempotency_key = $3)
          FOR UPDATE`,
        [organizationId, proposalId, idempotencyKey],
      );
      const attempt = attemptResult.rows[0];
      if (attempt) {
        const matches = attempt.proposal_id === proposalId
          && attempt.employee_id === context.employee_id
          && attempt.work_item_id === context.work_item_id
          && attempt.conversation_id === context.conversation_id
          && attempt.source_event_id === context.proposal_source_event_id
          && attempt.idempotency_key === idempotencyKey
          && attempt.body === context.proposal_text;
        if (!matches) throw new Error('Human proposal outbound attempt context is inconsistent.');

        if (attempt.status === 'succeeded' && attempt.gateway_request_id) {
          return {
            kind: 'succeeded',
            result: {
              status: 'sent',
              proposalId,
              conversationId: context.conversation_id,
            },
          };
        }
        throw new HumanSendProposalDeliveryUncertainError();
      }

      const proposalCurrent = context.work_status === 'attention-required'
        && context.proposal_kind === 'send-text'
        && context.proposal_commitment === 'none'
        && context.latest_proposal_id === proposalId
        && context.latest_message_direction === 'inbound'
        && context.latest_message_source_event_id === context.proposal_source_event_id;
      if (!proposalCurrent) {
        throw new HumanSendProposalConflictError(
          'proposal-not-current',
          'The proposal is no longer the current response for this work item.',
        );
      }

      const channelAvailable = context.employee_status === 'active'
        && context.employee_autonomy_mode === 'supervised'
        && context.conversation_status === 'open'
        && context.connection_status === 'active'
        && context.connection_channel === 'whatsapp'
        && context.connection_id === this.outboundConnectionId
        && RECIPIENT_RE.test(context.recipient);
      if (!channelAvailable) {
        throw new HumanSendProposalConflictError(
          'send-unavailable',
          'The canonical messaging channel is not available for supervised send.',
        );
      }

      const currentConfirmationVersion = confirmationVersion(organizationId, actorUserId, context);
      if (expectedConfirmationVersion !== currentConfirmationVersion) {
        throw new HumanSendProposalConflictError(
          'confirmation-stale',
          'The reviewed confirmation no longer matches the canonical send effect.',
        );
      }

      await client.query(
        `INSERT INTO wandora_private.outbound_attempts
           (organization_id, employee_id, work_item_id, conversation_id,
            source_event_id, idempotency_key, body, status, proposal_id, requested_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'sending', $8, $9)`,
        [organizationId, context.employee_id, context.work_item_id, context.conversation_id,
         context.proposal_source_event_id, idempotencyKey, context.proposal_text, proposalId, actorUserId],
      );

      await client.query(
        `SELECT wandora.append_core_audit(
           $1, 'human'::wandora.audit_actor_type, $2,
           'approval-decided'::wandora.audit_action, 'work-proposal', $3, $4, $5
         )`,
        [organizationId, actorUserId, proposalId, `proposal-approve:${proposalId}`, requestedAt],
      );
      await client.query(
        `SELECT wandora.append_core_audit(
           $1, 'human'::wandora.audit_actor_type, $2,
           'proposal-send-requested'::wandora.audit_action, 'work-proposal', $3, $4, $5
         )`,
        [organizationId, actorUserId, proposalId, idempotencyKey, requestedAt],
      );

      return {
        kind: 'ready',
        organizationId,
        proposalId,
        actorUserId,
        employeeId: context.employee_id,
        workItemId: context.work_item_id,
        conversationId: context.conversation_id,
        sourceEventId: context.proposal_source_event_id,
        connectionId: context.connection_id,
        recipient: context.recipient,
        text: context.proposal_text,
        idempotencyKey,
      };
    });
  }

  private async completeSuccess(prepared: PreparedSend, gatewayRequestId: string): Promise<HumanSendProposalResult> {
    const occurredAt = this.now();
    return this.scopedWrite(prepared.organizationId, async (client) => {
      const attemptResult = await client.query<AttemptRow>(
        `SELECT proposal_id::text AS proposal_id,
                requested_by_user_id::text AS requested_by_user_id,
                employee_id::text AS employee_id,
                work_item_id::text AS work_item_id,
                conversation_id::text AS conversation_id,
                source_event_id,
                idempotency_key,
                body,
                status::text AS status,
                gateway_request_id
           FROM wandora_private.outbound_attempts
          WHERE organization_id = $1 AND idempotency_key = $2
          FOR UPDATE`,
        [prepared.organizationId, prepared.idempotencyKey],
      );
      const attempt = attemptResult.rows[0];
      if (!attempt) throw new Error('Human proposal outbound attempt is missing during completion.');
      if (attempt.status === 'succeeded') {
        return {
          status: 'sent',
          proposalId: prepared.proposalId,
          conversationId: prepared.conversationId,
        };
      }
      if (attempt.status !== 'sending') throw new HumanSendProposalDeliveryUncertainError();

      const currentResult = await client.query<{
        work_status: string;
        latest_proposal_id: string | null;
        latest_inbound_source_event_id: string | null;
      }>(
        `SELECT wi.status::text AS work_status,
                lp.id::text AS latest_proposal_id,
                lm.source_event_id AS latest_inbound_source_event_id
           FROM wandora.work_items wi
           LEFT JOIN LATERAL (
             SELECT p.id
               FROM wandora.work_proposals p
              WHERE p.organization_id = wi.organization_id
                AND p.work_item_id = wi.id
              ORDER BY p.created_at DESC, p.id DESC
              LIMIT 1
           ) lp ON true
           LEFT JOIN LATERAL (
             SELECT m.source_event_id
               FROM wandora.messages m
              WHERE m.organization_id = wi.organization_id
                AND m.conversation_id = wi.conversation_id
                AND m.direction = 'inbound'
              ORDER BY m.occurred_at DESC, m.created_at DESC, m.id DESC
              LIMIT 1
           ) lm ON true
          WHERE wi.organization_id = $1 AND wi.id = $2
          FOR UPDATE OF wi`,
        [prepared.organizationId, prepared.workItemId],
      );
      const current = currentResult.rows[0];
      if (!current) throw new Error('Human proposal work item is missing during completion.');

      const updated = await client.query(
        `UPDATE wandora_private.outbound_attempts
            SET status = 'succeeded', gateway_request_id = $3
          WHERE organization_id = $1 AND idempotency_key = $2 AND status = 'sending'`,
        [prepared.organizationId, prepared.idempotencyKey, gatewayRequestId],
      );
      if (updated.rowCount !== 1) throw new HumanSendProposalDeliveryUncertainError();

      await client.query(
        `INSERT INTO wandora.messages
           (organization_id, conversation_id, direction, body, source_event_id, occurred_at)
         VALUES ($1, $2, 'outbound', $3, $4, $5)
         ON CONFLICT (organization_id, source_event_id) WHERE direction = 'outbound'
         DO NOTHING`,
        [prepared.organizationId, prepared.conversationId, prepared.text, prepared.idempotencyKey, occurredAt],
      );

      const sameSupervisionContext = current.work_status === 'attention-required'
        && current.latest_proposal_id === prepared.proposalId
        && current.latest_inbound_source_event_id === prepared.sourceEventId;
      if (sameSupervisionContext) {
        await client.query(
          `UPDATE wandora.work_items SET status = 'waiting-customer'
            WHERE organization_id = $1 AND id = $2 AND status = 'attention-required'`,
          [prepared.organizationId, prepared.workItemId],
        );
      }

      await client.query(
        `SELECT wandora.append_core_audit(
           $1, 'system'::wandora.audit_actor_type, 'wandora-core',
           'outbound-sent'::wandora.audit_action, 'conversation', $2, $3, $4
         )`,
        [prepared.organizationId, prepared.conversationId, prepared.idempotencyKey, occurredAt],
      );

      return {
        status: 'sent',
        proposalId: prepared.proposalId,
        conversationId: prepared.conversationId,
      };
    });
  }

  private async completeUncertain(prepared: PreparedSend): Promise<void> {
    const occurredAt = this.now();
    await this.scopedWrite(prepared.organizationId, async (client) => {
      const updated = await client.query(
        `UPDATE wandora_private.outbound_attempts
            SET status = 'uncertain'
          WHERE organization_id = $1 AND idempotency_key = $2
            AND status IN ('planned', 'sending', 'uncertain')`,
        [prepared.organizationId, prepared.idempotencyKey],
      );
      if (updated.rowCount !== 1) {
        const existing = await client.query<{ status: string }>(
          `SELECT status::text AS status
             FROM wandora_private.outbound_attempts
            WHERE organization_id = $1 AND idempotency_key = $2`,
          [prepared.organizationId, prepared.idempotencyKey],
        );
        if (existing.rows[0]?.status !== 'succeeded') {
          throw new Error('Human proposal outbound attempt cannot be marked uncertain.');
        }
        return;
      }

      await client.query(
        `SELECT wandora.append_core_audit(
           $1, 'system'::wandora.audit_actor_type, 'wandora-core',
           'outbound-uncertain'::wandora.audit_action, 'conversation', $2, $3, $4
         )`,
        [prepared.organizationId, prepared.conversationId, prepared.idempotencyKey, occurredAt],
      );
    });
  }

  async sendProposal(args: {
    authorization: string | undefined;
    organizationId: string;
    workItemId: string;
    proposalId: string;
    confirmationVersion: string;
  }): Promise<HumanSendProposalResult> {
    const actorUserId = await this.authenticateUser(args.authorization);
    if (!this.gateway || !this.outboundConnectionId) {
      throw new HumanSendProposalConflictError(
        'send-unavailable',
        'Supervised send is disabled in this environment.',
      );
    }
    const preparation = await this.prepare(
      args.organizationId,
      args.workItemId,
      args.proposalId,
      actorUserId,
      args.confirmationVersion,
    );
    if (preparation.kind === 'succeeded') return preparation.result;

    let gatewayRequestId: string;
    try {
      const gatewayResult = await this.gateway.sendText({
        connectionId: preparation.connectionId,
        recipient: preparation.recipient,
        text: preparation.text,
        idempotencyKey: preparation.idempotencyKey,
      });
      gatewayRequestId = gatewayResult.requestId;
    } catch {
      await this.completeUncertain(preparation).catch(() => undefined);
      throw new HumanSendProposalDeliveryUncertainError();
    }

    try {
      return await this.completeSuccess(preparation, gatewayRequestId);
    } catch {
      try {
        return await this.completeSuccess(preparation, gatewayRequestId);
      } catch {
        await this.completeUncertain(preparation).catch(() => undefined);
        throw new HumanSendProposalDeliveryUncertainError();
      }
    }
  }
}
