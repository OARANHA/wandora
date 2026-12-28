import { createHash, randomUUID } from 'node:crypto';
import {
  EMPLOYEE_MAILBOX_DEFAULT_READ_LIMIT,
  EMPLOYEE_MAILBOX_MAX_PREVIEW_LENGTH,
  EMPLOYEE_MAILBOX_MAX_READ_LIMIT,
  EMPLOYEE_MAILBOX_MAX_RECIPIENT_LENGTH,
  EMPLOYEE_MAILBOX_MAX_SUBJECT_LENGTH,
  EMPLOYEE_MAILBOX_MAX_TEXT_LENGTH,
  EMPLOYEE_MAILBOX_PAYLOAD_VERSION,
  EMPLOYEE_MAILBOX_SIMULATED_DOMAIN,
  EmployeeMailboxError,
  type EmployeeMailboxAuditEvent,
  type EmployeeMailboxAuditSink,
  type EmployeeMailboxProvider,
  type EmployeeMailboxSendIntentionView,
  type EmployeeMailboxView,
  type MailboxMessageView,
  type MailboxProviderDeliverInput,
  type MailboxProviderProvisionInput,
  type MailboxProviderProvisionResult,
  type MailboxProviderReadInput,
  type SendApprovalInput,
  type SimulatedSendResult,
} from './contracts.js';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_LOCAL_PART = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const SAFE_IDEMPOTENCY_KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const EMAIL_ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const FORBIDDEN_SECRET_ENV = /^WANDORA_EMPLOYEE_MAILBOX_.*(_KEY|_TOKEN|_SECRET)$/;
const SEND_INTENTION_INPUT_KEYS = new Set([
  'organizationId',
  'employeeId',
  'mailboxId',
  'to',
  'subject',
  'text',
  'idempotencyKey',
]);

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

const maskEmail = (address: string): string => {
  const at = address.indexOf('@');
  if (at <= 0) return 'destinatário oculto';
  return `${address[0]}***${address.slice(at)}`;
};

export type EmployeeMailboxConfig =
  | { state: 'disabled' }
  | { state: 'configured'; provider: 'simulated' }
  | { state: 'provider-not-configured'; reason: 'missing-provider' | 'provider-unsupported-in-phase-1' };

/**
 * Phase 1 configuration is explicit opt-in. Only `simulated` is accepted;
 * any real provider selector fails closed, and provider credentials are not
 * accepted in Core env at all (custody stays in Paperclip/secret store).
 */
export function resolveEmployeeMailboxConfig(
  env: Record<string, string | undefined> = process.env,
): EmployeeMailboxConfig {
  for (const [key, value] of Object.entries(env)) {
    if (FORBIDDEN_SECRET_ENV.test(key) && typeof value === 'string' && value.trim() !== '') {
      throw new Error('employee_mailbox_secret_in_env_forbidden');
    }
  }

  const enabledRaw = (env.WANDORA_EMPLOYEE_MAILBOX_ENABLED ?? 'false').trim().toLowerCase();
  if (enabledRaw !== 'true' && enabledRaw !== 'false') {
    throw new Error('employee_mailbox_enabled_invalid');
  }
  if (enabledRaw === 'false') return { state: 'disabled' };

  const provider = (env.WANDORA_EMPLOYEE_MAILBOX_PROVIDER ?? '').trim().toLowerCase();
  if (!provider) return { state: 'provider-not-configured', reason: 'missing-provider' };
  if (provider === 'simulated') return { state: 'configured', provider: 'simulated' };
  return { state: 'provider-not-configured', reason: 'provider-unsupported-in-phase-1' };
}

/**
 * In-memory simulated provider. It never opens a socket, never reads a
 * credential and never sends real mail; addresses live under the reserved
 * `.invalid` domain. Messages and outbox state disappear with the process.
 */
export function createSimulatedEmployeeMailboxProvider(
  options: {
    now?: () => string;
    generateId?: () => string;
  } = {},
): EmployeeMailboxProvider {
  const now = options.now ?? (() => new Date().toISOString());
  const generateId = options.generateId ?? (() => randomUUID());
  const mailboxes = new Map<string, {
    address: string;
    messages: MailboxMessageView[];
    sentByIdempotencyKey: Map<string, string>;
  }>();
  const takenAddresses = new Set<string>();

  return {
    name: 'simulated',

    async provisionMailbox(input: MailboxProviderProvisionInput): Promise<MailboxProviderProvisionResult> {
      if (takenAddresses.has(input.address)) {
        throw new EmployeeMailboxError('mailbox-already-exists', 'Simulated address is already taken.');
      }
      const providerMailboxRef = `sim-${generateId()}`;
      takenAddresses.add(input.address);
      mailboxes.set(providerMailboxRef, {
        address: input.address,
        messages: [],
        sentByIdempotencyKey: new Map(),
      });
      return { providerMailboxRef, address: input.address };
    },

    async readMessages(input: MailboxProviderReadInput): Promise<{
      messages: MailboxMessageView[];
      nextCursor: string | null;
    }> {
      if (input.cursor !== undefined) {
        throw new EmployeeMailboxError('invalid-cursor', 'Simulated inbox does not paginate.');
      }
      const mailbox = mailboxes.get(input.providerMailboxRef);
      if (!mailbox) throw new EmployeeMailboxError('mailbox-not-found', 'Simulated mailbox not found.');
      return {
        messages: mailbox.messages.slice(0, input.limit).map((message) => ({ ...message, to: [...message.to] })),
        nextCursor: null,
      };
    },

    async deliverMessage(input: MailboxProviderDeliverInput): Promise<{ providerMessageId: string }> {
      const mailbox = mailboxes.get(input.providerMailboxRef);
      if (!mailbox) throw new EmployeeMailboxError('mailbox-not-found', 'Simulated mailbox not found.');
      const existing = mailbox.sentByIdempotencyKey.get(input.idempotencyKey);
      if (existing) return { providerMessageId: existing };
      const providerMessageId = `sim-msg-${generateId()}`;
      mailbox.sentByIdempotencyKey.set(input.idempotencyKey, providerMessageId);
      mailbox.messages.push({
        messageId: providerMessageId,
        direction: 'outbound',
        from: mailbox.address,
        to: [input.to],
        subject: input.subject,
        receivedAt: now(),
        previewText: input.text.slice(0, EMPLOYEE_MAILBOX_MAX_PREVIEW_LENGTH),
      });
      return { providerMessageId };
    },
  };
}

type StoredMailbox = {
  mailboxId: string;
  organizationId: string;
  employeeId: string;
  address: string;
  providerMailboxRef: string;
};

type StoredIntention = {
  intentionId: string;
  organizationId: string;
  employeeId: string;
  mailboxId: string;
  to: string;
  subject: string;
  text: string;
  version: typeof EMPLOYEE_MAILBOX_PAYLOAD_VERSION;
  payloadHash: string;
  idempotencyKey: string;
  requestHash: string;
  createdAt: string;
};

export type EmployeeMailboxAdapterOptions = {
  audit: EmployeeMailboxAuditSink;
  provider?: EmployeeMailboxProvider | null;
  unavailable?: 'provider-disabled' | 'provider-not-configured';
  now?: () => string;
  generateId?: () => string;
};

export type EmployeeMailboxAdapter = {
  provisionSimulatedMailbox(input: {
    organizationId: string;
    employeeId: string;
    localPart: string;
  }): Promise<{ mailbox: EmployeeMailboxView; reused: boolean }>;
  getMailbox(input: {
    organizationId: string;
    employeeId: string;
  }): Promise<EmployeeMailboxView | null>;
  readMessages(input: {
    organizationId: string;
    employeeId: string;
    mailboxId: string;
    limit?: number;
    cursor?: string;
  }): Promise<{ messages: MailboxMessageView[]; nextCursor: string | null }>;
  createSendIntention(input: {
    organizationId: string;
    employeeId: string;
    mailboxId: string;
    to: string;
    subject: string;
    text: string;
    idempotencyKey: string;
  }): Promise<EmployeeMailboxSendIntentionView>;
  confirmSend(input: {
    organizationId: string;
    employeeId: string;
    intentionId: string;
    approval?: SendApprovalInput | null;
  }): Promise<SimulatedSendResult>;
  /**
   * Read-only projection of simulated mailbox identities for the Office
   * identity sheet. Never exposes provider references, messages or credentials.
   */
  listSimulatedMailboxes(): EmployeeMailboxView[];
};

export function createEmployeeMailboxAdapter(options: EmployeeMailboxAdapterOptions): EmployeeMailboxAdapter {
  const provider = options.provider ?? null;
  const unavailable = options.unavailable ?? 'provider-not-configured';
  const now = options.now ?? (() => new Date().toISOString());
  const generateId = options.generateId ?? (() => randomUUID());

  const mailboxById = new Map<string, StoredMailbox>();
  const mailboxIdByEmployee = new Map<string, string>();
  const mailboxIdByAddress = new Map<string, string>();
  const intentionsById = new Map<string, StoredIntention>();
  const intentionIdByIdempotency = new Map<string, { requestHash: string; intentionId: string }>();
  const decidedIntentions = new Map<string, SimulatedSendResult>();

  const emit = async (
    event: Omit<EmployeeMailboxAuditEvent, 'at'>,
  ): Promise<void> => {
    await options.audit({ ...event, at: now() });
  };

  const assertScope = (organizationId: unknown, employeeId: unknown): void => {
    if (
      typeof organizationId !== 'string' || !SAFE_ID.test(organizationId)
      || typeof employeeId !== 'string' || !SAFE_ID.test(employeeId)
    ) {
      throw new EmployeeMailboxError('invalid-scope', 'Organization and employee scope are required.');
    }
  };

  const assertSafeId = (value: unknown, code: 'invalid-scope' | 'invalid-payload'): string => {
    if (typeof value !== 'string' || !SAFE_ID.test(value)) {
      throw new EmployeeMailboxError(code, 'Identifier is invalid.');
    }
    return value;
  };

  const requireProvider = async (
    operation: string,
    organizationId: string,
    employeeId: string,
    mailboxId: string | null,
  ): Promise<EmployeeMailboxProvider> => {
    if (provider) return provider;
    await emit({
      action: 'mailbox.access-denied',
      outcome: 'denied',
      organizationId,
      employeeId,
      mailboxId,
      detail: { operation, reason: unavailable },
    });
    throw new EmployeeMailboxError(
      unavailable,
      unavailable === 'provider-disabled'
        ? 'Employee mailbox is disabled.'
        : 'Employee mailbox provider is not configured.',
    );
  };

  const resolveMailboxInScope = async (
    operation: string,
    organizationId: string,
    employeeId: string,
    mailboxId: string,
  ): Promise<StoredMailbox> => {
    const mailbox = mailboxById.get(mailboxId);
    if (!mailbox) {
      await emit({
        action: 'mailbox.access-denied',
        outcome: 'denied',
        organizationId,
        employeeId,
        mailboxId,
        detail: { operation, reason: 'mailbox-not-found' },
      });
      throw new EmployeeMailboxError('mailbox-not-found', 'Mailbox was not found.');
    }
    if (mailbox.organizationId !== organizationId) {
      await emit({
        action: 'mailbox.access-denied',
        outcome: 'denied',
        organizationId,
        employeeId,
        mailboxId,
        detail: { operation, reason: 'cross-organization-forbidden' },
      });
      throw new EmployeeMailboxError('cross-organization-forbidden', 'Mailbox belongs to another organization.');
    }
    if (mailbox.employeeId !== employeeId) {
      await emit({
        action: 'mailbox.access-denied',
        outcome: 'denied',
        organizationId,
        employeeId,
        mailboxId,
        detail: { operation, reason: 'mailbox-not-in-scope' },
      });
      throw new EmployeeMailboxError('mailbox-not-in-scope', 'Mailbox does not belong to this employee.');
    }
    return mailbox;
  };

  const toView = (mailbox: StoredMailbox): EmployeeMailboxView => ({
    mailboxId: mailbox.mailboxId,
    organizationId: mailbox.organizationId,
    employeeId: mailbox.employeeId,
    address: mailbox.address,
    status: 'simulated',
  });

  const toIntentionView = (intention: StoredIntention): EmployeeMailboxSendIntentionView => ({
    intentionId: intention.intentionId,
    organizationId: intention.organizationId,
    employeeId: intention.employeeId,
    mailboxId: intention.mailboxId,
    to: intention.to,
    subject: intention.subject,
    text: intention.text,
    version: intention.version,
    payloadHash: intention.payloadHash,
    idempotencyKey: intention.idempotencyKey,
    state: 'awaiting-owner-approval',
    createdAt: intention.createdAt,
  });

  return {
    async provisionSimulatedMailbox(input) {
      assertScope(input.organizationId, input.employeeId);
      const localPart = typeof input.localPart === 'string' ? input.localPart.trim().toLowerCase() : '';
      if (!SAFE_LOCAL_PART.test(localPart)) {
        throw new EmployeeMailboxError('invalid-payload', 'Simulated mailbox local part is invalid.');
      }
      await requireProvider('provision', input.organizationId, input.employeeId, null);
      const address = `${localPart}@${EMPLOYEE_MAILBOX_SIMULATED_DOMAIN}`;

      const employeeKey = `${input.organizationId}:${input.employeeId}`;
      const existingMailboxId = mailboxIdByEmployee.get(employeeKey);
      if (existingMailboxId) {
        const existing = mailboxById.get(existingMailboxId) as StoredMailbox;
        if (existing.address !== address) {
          throw new EmployeeMailboxError('mailbox-already-exists', 'Employee already has a mailbox with another address.');
        }
        await emit({
          action: 'mailbox.provision-reused',
          outcome: 'allowed',
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          mailboxId: existing.mailboxId,
          detail: { simulated: true },
        });
        return { mailbox: toView(existing), reused: true };
      }

      if (mailboxIdByAddress.has(address)) {
        throw new EmployeeMailboxError('mailbox-already-exists', 'Simulated address is already in use.');
      }

      let provisioned: MailboxProviderProvisionResult;
      try {
        provisioned = await (provider as EmployeeMailboxProvider).provisionMailbox({
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          address,
        });
      } catch (error) {
        if (error instanceof EmployeeMailboxError) throw error;
        throw new EmployeeMailboxError('provider-operation-failed', 'Mailbox provisioning failed.');
      }
      if (provisioned.address !== address || typeof provisioned.providerMailboxRef !== 'string' || !provisioned.providerMailboxRef) {
        throw new EmployeeMailboxError('provider-operation-failed', 'Mailbox provider returned an invalid binding.');
      }

      const mailboxId = `mbx-${generateId()}`;
      const stored: StoredMailbox = {
        mailboxId,
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        address,
        providerMailboxRef: provisioned.providerMailboxRef,
      };
      mailboxById.set(mailboxId, stored);
      mailboxIdByEmployee.set(employeeKey, mailboxId);
      mailboxIdByAddress.set(address, mailboxId);
      await emit({
        action: 'mailbox.provisioned',
        outcome: 'allowed',
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        mailboxId,
        detail: { simulated: true },
      });
      return { mailbox: toView(stored), reused: false };
    },

    async getMailbox(input) {
      assertScope(input.organizationId, input.employeeId);
      await requireProvider('get-state', input.organizationId, input.employeeId, null);
      const mailboxId = mailboxIdByEmployee.get(`${input.organizationId}:${input.employeeId}`);
      if (!mailboxId) return null;
      return toView(mailboxById.get(mailboxId) as StoredMailbox);
    },

    async readMessages(input) {
      assertScope(input.organizationId, input.employeeId);
      const mailboxId = assertSafeId(input.mailboxId, 'invalid-scope');
      const rawLimit = input.limit;
      const limit = rawLimit === undefined ? EMPLOYEE_MAILBOX_DEFAULT_READ_LIMIT : rawLimit;
      if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1) {
        throw new EmployeeMailboxError('invalid-payload', 'Read limit must be a positive integer.');
      }
      if (limit > EMPLOYEE_MAILBOX_MAX_READ_LIMIT) {
        await emit({
          action: 'mailbox.access-denied',
          outcome: 'denied',
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          mailboxId,
          detail: { operation: 'read', reason: 'read-limit-exceeded' },
        });
        throw new EmployeeMailboxError('read-limit-exceeded', 'Read limit exceeds the allowed maximum.');
      }
      if (input.cursor !== undefined && (typeof input.cursor !== 'string' || input.cursor.length < 1 || input.cursor.length > 256)) {
        throw new EmployeeMailboxError('invalid-cursor', 'Read cursor is invalid.');
      }

      const activeProvider = await requireProvider('read', input.organizationId, input.employeeId, mailboxId);
      const mailbox = await resolveMailboxInScope('read', input.organizationId, input.employeeId, mailboxId);

      let result: { messages: MailboxMessageView[]; nextCursor: string | null };
      try {
        result = await activeProvider.readMessages({
          providerMailboxRef: mailbox.providerMailboxRef,
          limit,
          ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
        });
      } catch (error) {
        if (error instanceof EmployeeMailboxError) throw error;
        throw new EmployeeMailboxError('provider-operation-failed', 'Mailbox read failed.');
      }
      if (!Array.isArray(result.messages)) {
        throw new EmployeeMailboxError('provider-operation-failed', 'Mailbox provider returned an invalid read result.');
      }
      if (result.nextCursor !== null && (typeof result.nextCursor !== 'string' || result.nextCursor.length > 256)) {
        throw new EmployeeMailboxError('provider-operation-failed', 'Mailbox provider returned an invalid cursor.');
      }

      const messages: MailboxMessageView[] = result.messages.slice(0, limit).map((message) => ({
        messageId: String(message.messageId),
        direction: message.direction === 'inbound' ? 'inbound' : 'outbound',
        from: String(message.from),
        to: Array.isArray(message.to) ? message.to.map(String).slice(0, 10) : [],
        subject: String(message.subject).slice(0, EMPLOYEE_MAILBOX_MAX_SUBJECT_LENGTH),
        receivedAt: String(message.receivedAt),
        previewText: String(message.previewText).slice(0, EMPLOYEE_MAILBOX_MAX_PREVIEW_LENGTH),
      }));
      await emit({
        action: 'mailbox.read',
        outcome: 'allowed',
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        mailboxId,
        detail: { limit, returned: messages.length },
      });
      return { messages, nextCursor: result.nextCursor };
    },

    async createSendIntention(input) {
      assertScope(input.organizationId, input.employeeId);
      const mailboxId = assertSafeId(input.mailboxId, 'invalid-scope');

      for (const key of Object.keys(input as Record<string, unknown>)) {
        if (!SEND_INTENTION_INPUT_KEYS.has(key)) {
          throw new EmployeeMailboxError('unsupported-feature', 'Attachments, copies and additional recipients are out of phase 1.');
        }
      }

      await requireProvider('create-send-intention', input.organizationId, input.employeeId, mailboxId);
      await resolveMailboxInScope('create-send-intention', input.organizationId, input.employeeId, mailboxId);

      const to = input.to;
      if (
        typeof to !== 'string' || to.length > EMPLOYEE_MAILBOX_MAX_RECIPIENT_LENGTH
        || to !== to.trim() || /[\r\n]/.test(to) || !EMAIL_ADDRESS.test(to)
      ) {
        throw new EmployeeMailboxError('invalid-recipient', 'Recipient must be one valid single e-mail address.');
      }
      const subject = input.subject;
      if (
        typeof subject !== 'string' || subject.trim().length === 0
        || /[\r\n]/.test(subject)
      ) {
        throw new EmployeeMailboxError('invalid-payload', 'Subject must be a single non-empty line.');
      }
      if (subject.length > EMPLOYEE_MAILBOX_MAX_SUBJECT_LENGTH) {
        throw new EmployeeMailboxError('payload-too-large', 'Subject exceeds the allowed length.');
      }
      const text = input.text;
      if (typeof text !== 'string' || text.length < 1 || text.includes('\0')) {
        throw new EmployeeMailboxError('invalid-payload', 'Message text is invalid.');
      }
      if (text.length > EMPLOYEE_MAILBOX_MAX_TEXT_LENGTH) {
        throw new EmployeeMailboxError('payload-too-large', 'Message text exceeds the allowed length.');
      }
      const idempotencyKey = input.idempotencyKey;
      if (typeof idempotencyKey !== 'string' || !SAFE_IDEMPOTENCY_KEY.test(idempotencyKey)) {
        throw new EmployeeMailboxError('invalid-payload', 'Idempotency key is invalid.');
      }

      const requestHash = sha256(JSON.stringify({
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        mailboxId,
        to,
        subject,
        text,
      }));
      const idempotencyMapKey = `${input.organizationId}:${idempotencyKey}`;
      const existing = intentionIdByIdempotency.get(idempotencyMapKey);
      if (existing) {
        if (existing.requestHash !== requestHash) {
          await emit({
            action: 'mailbox.send-blocked',
            outcome: 'denied',
            organizationId: input.organizationId,
            employeeId: input.employeeId,
            mailboxId,
            detail: { intentionId: existing.intentionId, reason: 'idempotency-conflict' },
          });
          throw new EmployeeMailboxError('idempotency-conflict', 'Idempotency key was already used with another payload.');
        }
        const stored = intentionsById.get(existing.intentionId) as StoredIntention;
        await emit({
          action: 'mailbox.send-intention-replayed',
          outcome: 'allowed',
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          mailboxId,
          detail: { intentionId: stored.intentionId, payloadHash: stored.payloadHash },
        });
        return toIntentionView(stored);
      }

      const payloadHash = sha256(JSON.stringify([
        EMPLOYEE_MAILBOX_PAYLOAD_VERSION,
        input.organizationId,
        mailboxId,
        to,
        subject,
        text,
      ]));
      const intentionId = `int-${generateId()}`;
      const stored: StoredIntention = {
        intentionId,
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        mailboxId,
        to,
        subject,
        text,
        version: EMPLOYEE_MAILBOX_PAYLOAD_VERSION,
        payloadHash,
        idempotencyKey,
        requestHash,
        createdAt: now(),
      };
      intentionsById.set(intentionId, stored);
      intentionIdByIdempotency.set(idempotencyMapKey, { requestHash, intentionId });
      await emit({
        action: 'mailbox.send-intention-created',
        outcome: 'allowed',
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        mailboxId,
        detail: {
          intentionId,
          payloadHash,
          recipientMasked: maskEmail(to),
        },
      });
      return toIntentionView(stored);
    },

    async confirmSend(input) {
      assertScope(input.organizationId, input.employeeId);
      const intentionId = assertSafeId(input.intentionId, 'invalid-payload');
      const intention = intentionsById.get(intentionId);
      if (!intention) {
        throw new EmployeeMailboxError('intention-not-found', 'Send intention was not found.');
      }
      if (intention.organizationId !== input.organizationId) {
        await emit({
          action: 'mailbox.access-denied',
          outcome: 'denied',
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          mailboxId: intention.mailboxId,
          detail: { operation: 'confirm-send', reason: 'cross-organization-forbidden' },
        });
        throw new EmployeeMailboxError('cross-organization-forbidden', 'Send intention belongs to another organization.');
      }
      if (intention.employeeId !== input.employeeId) {
        await emit({
          action: 'mailbox.access-denied',
          outcome: 'denied',
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          mailboxId: intention.mailboxId,
          detail: { operation: 'confirm-send', reason: 'mailbox-not-in-scope' },
        });
        throw new EmployeeMailboxError('mailbox-not-in-scope', 'Send intention belongs to another employee.');
      }
      const activeProvider = await requireProvider('confirm-send', input.organizationId, input.employeeId, intention.mailboxId);
      const mailbox = await resolveMailboxInScope('confirm-send', input.organizationId, input.employeeId, intention.mailboxId);

      const block = async (reason: string): Promise<never> => {
        await emit({
          action: 'mailbox.send-blocked',
          outcome: 'denied',
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          mailboxId: intention.mailboxId,
          detail: { intentionId, reason },
        });
        throw new EmployeeMailboxError(
          reason as 'approval-required' | 'owner-approval-required' | 'approval-mismatch' | 'already-decided' | 'delivery-uncertain',
          `Send is blocked: ${reason}.`,
        );
      };

      if (decidedIntentions.has(intentionId)) return block('already-decided');
      const approval = input.approval;
      if (!approval) return block('approval-required');
      if (
        typeof approval.approvalId !== 'string' || !SAFE_ID.test(approval.approvalId)
        || typeof approval.approverUserId !== 'string' || !SAFE_ID.test(approval.approverUserId)
        || typeof approval.approvedAt !== 'string' || Number.isNaN(Date.parse(approval.approvedAt))
      ) {
        return block('approval-mismatch');
      }
      if (approval.approverRole !== 'owner') return block('owner-approval-required');
      if (approval.organizationId !== intention.organizationId) {
        await emit({
          action: 'mailbox.send-blocked',
          outcome: 'denied',
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          mailboxId: intention.mailboxId,
          detail: { intentionId, reason: 'cross-organization-approval' },
        });
        throw new EmployeeMailboxError('cross-organization-forbidden', 'Approval belongs to another organization.');
      }
      if (
        approval.intentionId !== intention.intentionId
        || approval.payloadVersion !== intention.version
        || approval.payloadHash !== intention.payloadHash
      ) {
        return block('approval-mismatch');
      }

      let providerMessageId: string;
      try {
        const delivered = await activeProvider.deliverMessage({
          providerMailboxRef: mailbox.providerMailboxRef,
          to: intention.to,
          subject: intention.subject,
          text: intention.text,
          idempotencyKey: `employee-mailbox:${intentionId}`,
        });
        providerMessageId = String(delivered.providerMessageId);
      } catch (error) {
        if (error instanceof EmployeeMailboxError && error.code === 'delivery-uncertain') {
          await emit({
            action: 'mailbox.send-blocked',
            outcome: 'denied',
            organizationId: input.organizationId,
            employeeId: input.employeeId,
            mailboxId: intention.mailboxId,
            detail: { intentionId, reason: 'delivery-uncertain' },
          });
          throw error;
        }
        await emit({
          action: 'mailbox.send-blocked',
          outcome: 'denied',
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          mailboxId: intention.mailboxId,
          detail: { intentionId, reason: 'delivery-uncertain' },
        });
        throw new EmployeeMailboxError('delivery-uncertain', 'Mailbox delivery state is uncertain and must not be retried automatically.');
      }

      const result: SimulatedSendResult = {
        status: 'simulated-not-sent',
        intentionId,
        payloadHash: intention.payloadHash,
        approvalId: approval.approvalId,
        approvedByRole: 'owner',
        realSend: false,
      };
      decidedIntentions.set(intentionId, result);
      await emit({
        action: 'mailbox.send-simulated',
        outcome: 'simulated',
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        mailboxId: intention.mailboxId,
        detail: {
          intentionId,
          payloadHash: intention.payloadHash,
          approvalId: approval.approvalId,
          realSend: false,
          simulatedProviderMessage: providerMessageId.startsWith('sim-msg-'),
        },
      });
      return result;
    },

    listSimulatedMailboxes() {
      if (!provider) return [];
      return [...mailboxById.values()]
        .filter((mailbox) => (
          typeof mailbox.organizationId === 'string'
          && typeof mailbox.employeeId === 'string'
          && typeof mailbox.address === 'string'
          && mailbox.address.endsWith(`@${EMPLOYEE_MAILBOX_SIMULATED_DOMAIN}`)
        ))
        .map((mailbox) => toView(mailbox));
    },
  };
}

/**
 * Production wiring for phase 1. Disabled by default; with the flag on but no
 * supported provider, every operation fails closed. Credentials are rejected
 * from Core env instead of being read here.
 */
export function createEmployeeMailboxAdapterFromEnv(
  env: Record<string, string | undefined>,
  options: {
    audit: EmployeeMailboxAuditSink;
    now?: () => string;
    generateId?: () => string;
  },
): EmployeeMailboxAdapter {
  const config = resolveEmployeeMailboxConfig(env);
  if (config.state === 'disabled') {
    return createEmployeeMailboxAdapter({ audit: options.audit, provider: null, unavailable: 'provider-disabled' });
  }
  if (config.state === 'provider-not-configured') {
    return createEmployeeMailboxAdapter({ audit: options.audit, provider: null, unavailable: 'provider-not-configured' });
  }
  return createEmployeeMailboxAdapter({
    audit: options.audit,
    provider: createSimulatedEmployeeMailboxProvider(options),
  });
}
