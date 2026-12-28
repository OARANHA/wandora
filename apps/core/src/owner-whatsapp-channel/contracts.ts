/**
 * Wandora-owned owner WhatsApp channel contract (ADR 0438, phase 1).
 *
 * Provider-neutral and phase 1 simulated-only: no Meta Cloud API SDK, no
 * provider IDs, no phone numbers in audit and no real outbound send cross
 * this boundary. Binding and approval decision state live in Core; the
 * existing canonical proposal (`work_proposals` + confirmation version/hash)
 * remains the single source of truth for approvals.
 */

export const OWNER_WHATSAPP_BINDING_CODE_TTL_MS = 10 * 60_000;
export const OWNER_WHATSAPP_DECISION_CODE_TTL_MS = 30 * 60_000;
export const OWNER_WHATSAPP_FAILURE_WINDOW_MS = 10 * 60_000;
export const OWNER_WHATSAPP_MAX_FAILED_ATTEMPTS = 5;
export const OWNER_WHATSAPP_MAX_CARD_TEXT_LENGTH = 4_096;

export type OwnerWhatsappChannelErrorCode =
  | 'provider-disabled'
  | 'provider-not-configured'
  | 'invalid-scope'
  | 'invalid-payload'
  | 'invalid-phone'
  | 'invalid-message'
  | 'invalid-command'
  | 'idempotency-conflict'
  | 'group-not-allowed'
  | 'unsupported-message-kind'
  | 'rate-limited'
  | 'binding-code-invalid'
  | 'binding-code-expired'
  | 'binding-code-already-used'
  | 'binding-not-found'
  | 'binding-revoked'
  | 'number-already-bound'
  | 'user-already-bound'
  | 'unbound-number'
  | 'user-not-active'
  | 'organization-not-active'
  | 'owner-role-required'
  | 'cross-organization-forbidden'
  | 'approval-code-invalid'
  | 'approval-code-expired'
  | 'approval-code-already-used'
  | 'approval-code-superseded'
  | 'approval-not-current'
  | 'already-decided'
  | 'text-too-long'
  | 'decision-uncertain';

export class OwnerWhatsappChannelError extends Error {
  constructor(
    readonly code: OwnerWhatsappChannelErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'OwnerWhatsappChannelError';
  }
}

export type OwnerWhatsappRole = 'owner' | 'admin' | 'member';

export type OwnerChannelAuditAction =
  | 'owner-channel.access-denied'
  | 'owner-channel.binding-code-created'
  | 'owner-channel.binding-created'
  | 'owner-channel.binding-revoked'
  | 'owner-channel.binding-denied'
  | 'owner-channel.approval-card-created'
  | 'owner-channel.approval-card-superseded'
  | 'owner-channel.decision-simulated'
  | 'owner-channel.decision-blocked'
  | 'owner-channel.command-denied'
  | 'owner-channel.command-replayed';

export type OwnerChannelAuditEvent = {
  action: OwnerChannelAuditAction;
  outcome: 'allowed' | 'denied' | 'simulated' | 'replayed';
  organizationId: string | null;
  userId: string | null;
  bindingId: string | null;
  at: string;
  detail?: Record<string, string | number | boolean | null>;
};

export type OwnerChannelAuditSink = (event: OwnerChannelAuditEvent) => void | Promise<void>;

export type OwnerWhatsappBindingView = {
  bindingId: string;
  organizationId: string;
  userId: string;
  /** Masked display form. The full phone never leaves the adapter state. */
  phoneMasked: string;
  phoneHash: string;
  status: 'active' | 'revoked';
  createdAt: string;
  revokedAt: string | null;
};

export type OwnerBindingCodeCreationResult = {
  code: string;
  expiresAt: string;
  organizationId: string;
};

export type OwnerBindingCompletionResult = {
  status: 'bound';
  binding: OwnerWhatsappBindingView;
  replayed: boolean;
};

export type OwnerBindingRevokeResult = {
  binding: OwnerWhatsappBindingView;
  alreadyRevoked: boolean;
};

export type OwnerChannelActorSnapshot = {
  userActive: boolean;
  organizationActive: boolean;
  membershipActive: boolean;
  role: OwnerWhatsappRole | null;
};

export type OwnerChannelActorDirectory = {
  getActor(input: { organizationId: string; userId: string }): Promise<OwnerChannelActorSnapshot>;
};

export type SimulatedOwnerChannelDirectory = OwnerChannelActorDirectory & {
  setUserActive(userId: string, active: boolean): void;
  setOrganizationActive(organizationId: string, active: boolean): void;
  setMembership(input: {
    organizationId: string;
    userId: string;
    role: OwnerWhatsappRole;
    active: boolean;
  }): void;
};

export type OwnerFrozenProposalInput = {
  workItemId: string;
  proposalId: string;
  /** Existing canonical confirmation version, e.g. `sha256:<64 hex>`. */
  proposalVersion: string;
  /** Exact frozen payload text in UTF-8; never truncated or normalized. */
  exactText: string;
  recipientMasked: string;
};

export type OwnerApprovalCardView = {
  cardId: string;
  organizationId: string;
  bindingId: string;
  workItemId: string;
  proposalId: string;
  proposalVersion: string;
  payloadHash: string;
  /** Exact frozen text shown to the owner, preserved byte-for-byte. */
  exactText: string;
  characterCount: number;
  recipientMasked: string;
  /** Single-use command code returned once to compose the WhatsApp card. */
  commandCode: string;
  expiresAt: string;
};

export type OwnerInboundMessageKind =
  | 'text'
  | 'audio'
  | 'image'
  | 'video'
  | 'document'
  | 'reaction'
  | 'unknown';

export type OwnerInboundMessage = {
  messageId: string;
  /** E.164 sender asserted by the transport; never logged in full. */
  fromPhone: string;
  kind: OwnerInboundMessageKind;
  text?: string | null;
  isGroup?: boolean;
};

export type OwnerApprovalDecisionRequest = {
  organizationId: string;
  workItemId: string;
  proposalId: string;
  proposalVersion: string;
  payloadHash: string;
  exactText: string;
  actorUserId: string;
  actorRole: 'owner';
  channelBindingId: string;
  inboundMessageId: string;
  decidedAt: string;
};

export type OwnerApprovalDecisionStatus =
  | 'simulated-approved-not-sent'
  | 'simulated-rejected-not-sent';

export type OwnerApprovalDeciderOutcome = {
  status: OwnerApprovalDecisionStatus;
  decision: 'approved' | 'rejected';
  proposalId: string;
  organizationId: string;
  proposalVersion: string;
  payloadHash: string;
  exactText: string;
  alreadyDecided: boolean;
  /** Always false in phase 1: the decider never triggers a real send. */
  realSend: false;
};

export type OwnerApprovalDecisionResult = {
  status: OwnerApprovalDecisionStatus | 'already-decided';
  decision: 'approved' | 'rejected';
  organizationId: string;
  proposalId: string;
  proposalVersion: string;
  payloadHash: string;
  exactText: string;
  channelBindingId: string;
  realSend: false;
  alreadyDecided: boolean;
  replayed: boolean;
};

/**
 * Replacement boundary for the canonical approval queue. In a later slice the
 * real implementation delegates `approve`/`reject` to the existing
 * `HumanSendProposalService` (frozen proposal version/hash, single use,
 * `proposal-send:<id>` idempotency). Phase 1 ships only an in-memory
 * simulated decider that records decisions without network or DB writes.
 */
export interface OwnerApprovalDecider {
  approve(input: OwnerApprovalDecisionRequest): Promise<OwnerApprovalDeciderOutcome>;
  reject(input: OwnerApprovalDecisionRequest): Promise<OwnerApprovalDeciderOutcome>;
}

export type SimulatedOwnerApprovalDecider = OwnerApprovalDecider & {
  readDecision(input: { organizationId: string; proposalId: string }): OwnerApprovalDeciderOutcome | null;
};

export type OwnerWhatsappServiceMessage = {
  toPhone: string;
  text: string;
  idempotencyKey: string;
};

export type OwnerWhatsappServiceSendResult = {
  providerMessageId: string;
  simulated: true;
};

export interface OwnerWhatsappTransportProvider {
  readonly name: string;
  sendServiceMessage(input: OwnerWhatsappServiceMessage): Promise<OwnerWhatsappServiceSendResult>;
}

export type SimulatedOwnerWhatsappOutboxItem = {
  toPhone: string;
  text: string;
  idempotencyKey: string;
  at: string;
};

export type SimulatedOwnerWhatsappProvider = OwnerWhatsappTransportProvider & {
  readOutbox(): ReadonlyArray<SimulatedOwnerWhatsappOutboxItem>;
};
