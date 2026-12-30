/**
 * Wandora-owned employee mailbox contract (ADR 0437, phase 1).
 *
 * Provider-neutral: no provider SDK types, raw provider IDs, credentials or
 * network details cross this boundary. Phase 1 only ships an in-memory
 * simulated provider; a real provider is a later, separately reviewed slice.
 */

export const EMPLOYEE_MAILBOX_PAYLOAD_VERSION = 'v1';
export const EMPLOYEE_MAILBOX_SIMULATED_DOMAIN = 'simulado.wandora.invalid';
/** Fixed declaration appended to every outbound message and frozen in the approved payload. */
export const EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE = '—\nEsta mensagem foi escrita por uma funcionária digital supervisionada. O envio foi aprovado pelo responsável da empresa.';
export const EMPLOYEE_MAILBOX_AGENTMAIL_PROVIDER = 'agentmail';
export const EMPLOYEE_MAILBOX_DEFAULT_READ_LIMIT = 20;
export const EMPLOYEE_MAILBOX_MAX_READ_LIMIT = 50;
export const EMPLOYEE_MAILBOX_MAX_SUBJECT_LENGTH = 998;
export const EMPLOYEE_MAILBOX_MAX_TEXT_LENGTH = 20_000;
export const EMPLOYEE_MAILBOX_MAX_RECIPIENT_LENGTH = 254;
export const EMPLOYEE_MAILBOX_MAX_PREVIEW_LENGTH = 280;
export const EMPLOYEE_MAILBOX_MAX_DOMAIN_LENGTH = 253;

export type EmployeeMailboxErrorCode =
  | 'provider-disabled'
  | 'provider-not-configured'
  | 'provider-operation-failed'
  | 'provider-send-disabled'
  | 'invalid-scope'
  | 'mailbox-already-exists'
  | 'mailbox-not-found'
  | 'mailbox-not-in-scope'
  | 'cross-organization-forbidden'
  | 'invalid-recipient'
  | 'invalid-payload'
  | 'payload-too-large'
  | 'unsupported-feature'
  | 'approval-required'
  | 'owner-approval-required'
  | 'approval-mismatch'
  | 'intention-not-found'
  | 'already-decided'
  | 'idempotency-conflict'
  | 'read-limit-exceeded'
  | 'invalid-cursor'
  | 'delivery-uncertain';

export class EmployeeMailboxError extends Error {
  constructor(
    readonly code: EmployeeMailboxErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'EmployeeMailboxError';
  }
}

export type EmployeeMailboxView = {
  mailboxId: string;
  organizationId: string;
  employeeId: string;
  address: string;
  /** `simulated` is in-memory `.invalid`; `configured` was provisioned at a real provider behind disabled-by-default flags. */
  status: 'simulated' | 'configured';
};

export type MailboxMessageView = {
  messageId: string;
  direction: 'inbound' | 'outbound';
  from: string;
  to: string[];
  subject: string;
  receivedAt: string;
  previewText: string;
};

export type FrozenSendPayload = {
  organizationId: string;
  mailboxId: string;
  to: string;
  subject: string;
  text: string;
  version: typeof EMPLOYEE_MAILBOX_PAYLOAD_VERSION;
  payloadHash: string;
};

export type EmployeeMailboxSendIntentionView = {
  intentionId: string;
  organizationId: string;
  employeeId: string;
  mailboxId: string;
  to: string;
  subject: string;
  /** Exact frozen body; shown to the owner for Ask first approval, never written to audit. */
  text: string;
  version: typeof EMPLOYEE_MAILBOX_PAYLOAD_VERSION;
  payloadHash: string;
  idempotencyKey: string;
  state: 'awaiting-owner-approval';
  createdAt: string;
};

export type SendApprovalInput = {
  approvalId: string;
  organizationId: string;
  approverUserId: string;
  /** Core validates the role; anything other than `owner` is rejected. */
  approverRole: string;
  intentionId: string;
  payloadVersion: string;
  payloadHash: string;
  approvedAt: string;
};

export type SimulatedSendResult = {
  status: 'simulated-not-sent';
  intentionId: string;
  payloadHash: string;
  approvalId: string;
  approvedByRole: 'owner';
  /** Always false for the simulated provider: no provider call leaves the process. */
  realSend: false;
};

export type SentSendResult = {
  status: 'sent';
  intentionId: string;
  payloadHash: string;
  approvalId: string;
  approvedByRole: 'owner';
  /** True only after an owner-approved frozen payload was dispatched to a configured real provider. */
  realSend: true;
};

export type EmployeeMailboxSendResult = SimulatedSendResult | SentSendResult;

export type EmployeeMailboxAuditAction =
  | 'mailbox.provisioned'
  | 'mailbox.provision-reused'
  | 'mailbox.bound'
  | 'mailbox.bind-reused'
  | 'mailbox.read'
  | 'mailbox.access-denied'
  | 'mailbox.send-intention-created'
  | 'mailbox.send-intention-replayed'
  | 'mailbox.send-blocked'
  | 'mailbox.send-simulated'
  | 'mailbox.send-sent';

export type EmployeeMailboxAuditEvent = {
  action: EmployeeMailboxAuditAction;
  outcome: 'allowed' | 'denied' | 'simulated';
  organizationId: string | null;
  employeeId: string | null;
  mailboxId: string | null;
  at: string;
  detail?: Record<string, string | number | boolean | null>;
};

export type EmployeeMailboxAuditSink = (event: EmployeeMailboxAuditEvent) => void | Promise<void>;

export type MailboxProviderProvisionInput = {
  organizationId: string;
  employeeId: string;
  address: string;
  localPart?: string;
  domain?: string;
  displayName?: string;
};

export type MailboxProviderProvisionResult = {
  /** Provider-private reference; never returned by the Wandora adapter. */
  providerMailboxRef: string;
  address: string;
};

export type MailboxProviderLookupInput = {
  organizationId: string;
  address: string;
};

export type MailboxProviderReadInput = {
  organizationId: string;
  providerMailboxRef: string;
  inboxAddress: string;
  limit: number;
  cursor?: string;
};

export type MailboxProviderDeliverInput = {
  organizationId: string;
  providerMailboxRef: string;
  to: string;
  subject: string;
  text: string;
  idempotencyKey: string;
};

/**
 * Replacement boundary. A future real provider (for example AgentMail) must
 * implement this interface in its own module and receive credentials through a
 * call-time resolver backed by Paperclip/secret custody, never from Core env
 * or a persisted Wandora copy.
 */
export interface EmployeeMailboxProvider {
  readonly name: string;
  provisionMailbox(input: MailboxProviderProvisionInput): Promise<MailboxProviderProvisionResult>;
  findMailboxByAddress(input: MailboxProviderLookupInput): Promise<MailboxProviderProvisionResult | null>;
  readMessages(input: MailboxProviderReadInput): Promise<{
    messages: MailboxMessageView[];
    nextCursor: string | null;
  }>;
  deliverMessage(input: MailboxProviderDeliverInput): Promise<{ providerMessageId: string }>;
}
