import { createHash, randomInt, randomUUID } from 'node:crypto';
import {
  OWNER_WHATSAPP_BINDING_CODE_TTL_MS,
  OWNER_WHATSAPP_DECISION_CODE_TTL_MS,
  OWNER_WHATSAPP_FAILURE_WINDOW_MS,
  OWNER_WHATSAPP_MAX_CARD_TEXT_LENGTH,
  OWNER_WHATSAPP_MAX_FAILED_ATTEMPTS,
  OwnerWhatsappChannelError,
  type OwnerApprovalCardView,
  type OwnerApprovalDecisionRequest,
  type OwnerApprovalDecisionResult,
  type OwnerApprovalDecider,
  type OwnerApprovalDeciderOutcome,
  type OwnerBindingCodeCreationResult,
  type OwnerBindingCompletionResult,
  type OwnerBindingRevokeResult,
  type OwnerChannelActorDirectory,
  type OwnerChannelActorSnapshot,
  type OwnerChannelAuditEvent,
  type OwnerChannelAuditSink,
  type OwnerFrozenProposalInput,
  type OwnerInboundMessage,
  type OwnerWhatsappBindingView,
  type OwnerWhatsappChannelErrorCode,
  type OwnerWhatsappRole,
  type OwnerWhatsappServiceMessage,
  type OwnerWhatsappServiceSendResult,
  type OwnerWhatsappTransportProvider,
  type SimulatedOwnerApprovalDecider,
  type SimulatedOwnerChannelDirectory,
  type SimulatedOwnerWhatsappOutboxItem,
  type SimulatedOwnerWhatsappProvider,
} from './contracts.js';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const E164_PHONE = /^\+[1-9]\d{7,14}$/;
const COMMAND_CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const PROPOSAL_VERSION = /^sha256:[0-9a-f]{64}$/;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const FORBIDDEN_SECRET_ENV = /^(WANDORA_OWNER_WHATSAPP|WANDORA_META_WHATSAPP|WANDORA_META|WANDORA_WHATSAPP)_.*(_KEY|_TOKEN|_SECRET)$/;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BIND_COMMAND = /^CONECTAR ([A-Z0-9]{4}-[A-Z0-9]{4})$/;
const DECISION_COMMAND = /^(APROVAR|RECUSAR) ([A-Z0-9]{4}-[A-Z0-9]{4})$/;

const sha256Hex = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');
const hashRef = (value: string): string => `sha256:${sha256Hex(value)}`;

const maskPhone = (phone: string): string => {
  const compact = phone.replace(/[^\d+]/g, '');
  if (compact.length < 8) return 'número oculto';
  const prefix = compact.startsWith('+') ? compact.slice(0, 3) : compact.slice(0, 2);
  return `${prefix} •••• ${compact.slice(-4)}`;
};

const generateCommandCode = (): string => {
  let raw = '';
  for (let index = 0; index < 8; index += 1) {
    const position = randomInt(0, CODE_ALPHABET.length);
    raw += CODE_ALPHABET[position] ?? 'A';
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
};

const isValidId = (value: unknown): value is string => typeof value === 'string' && SAFE_ID.test(value);

export type OwnerWhatsappChannelConfig =
  | { state: 'disabled' }
  | { state: 'configured'; provider: 'simulated' }
  | { state: 'provider-not-configured'; reason: 'missing-provider' | 'provider-unsupported-in-phase-1' };

/**
 * Phase 1 configuration is explicit opt-in. Only `simulated` is accepted;
 * any real provider (Meta Cloud API included) fails closed, and credentials
 * are rejected from Core env instead of being read here.
 */
export function resolveOwnerWhatsappChannelConfig(
  env: Record<string, string | undefined> = process.env,
): OwnerWhatsappChannelConfig {
  for (const [key, value] of Object.entries(env)) {
    if (FORBIDDEN_SECRET_ENV.test(key) && typeof value === 'string' && value.trim() !== '') {
      throw new Error('owner_whatsapp_secret_in_env_forbidden');
    }
  }

  const enabledRaw = (env.WANDORA_OWNER_WHATSAPP_ENABLED ?? 'false').trim().toLowerCase();
  if (enabledRaw !== 'true' && enabledRaw !== 'false') {
    throw new Error('owner_whatsapp_enabled_invalid');
  }
  if (enabledRaw === 'false') return { state: 'disabled' };

  const provider = (env.WANDORA_OWNER_WHATSAPP_PROVIDER ?? '').trim().toLowerCase();
  if (!provider) return { state: 'provider-not-configured', reason: 'missing-provider' };
  if (provider === 'simulated') return { state: 'configured', provider: 'simulated' };
  return { state: 'provider-not-configured', reason: 'provider-unsupported-in-phase-1' };
}

export function createSimulatedOwnerChannelDirectory(): SimulatedOwnerChannelDirectory {
  const users = new Map<string, boolean>();
  const organizations = new Map<string, boolean>();
  const memberships = new Map<string, { role: OwnerWhatsappRole; active: boolean }>();

  return {
    setUserActive(userId: string, active: boolean): void {
      users.set(userId, active);
    },
    setOrganizationActive(organizationId: string, active: boolean): void {
      organizations.set(organizationId, active);
    },
    setMembership(input): void {
      memberships.set(`${input.organizationId}\u0000${input.userId}`, {
        role: input.role,
        active: input.active,
      });
    },
    async getActor({ organizationId, userId }): Promise<OwnerChannelActorSnapshot> {
      const membership = memberships.get(`${organizationId}\u0000${userId}`);
      return {
        userActive: users.get(userId) === true,
        organizationActive: organizations.get(organizationId) === true,
        membershipActive: membership?.active === true,
        role: membership?.role ?? null,
      };
    },
  };
}

/**
 * In-memory simulated canonical decider. It never opens a socket, never reads
 * a credential, never writes a database and never triggers a real send; it
 * only freezes the decision for the phase 1 tests. A future real decider
 * delegates to `HumanSendProposalService` with the existing proposal version
 * and hash.
 */
export function createSimulatedOwnerApprovalDecider(): SimulatedOwnerApprovalDecider {
  const decisions = new Map<string, OwnerApprovalDeciderOutcome>();

  const decide = (
    request: OwnerApprovalDecisionRequest,
    decision: 'approved' | 'rejected',
  ): OwnerApprovalDeciderOutcome => {
    if (request.actorRole !== 'owner') {
      throw new OwnerWhatsappChannelError('owner-role-required', 'Only an owner can decide a frozen proposal.');
    }
    const key = `${request.organizationId}\u0000${request.proposalId}`;
    const existing = decisions.get(key);
    if (existing) {
      if (
        existing.proposalVersion !== request.proposalVersion
        || existing.payloadHash !== request.payloadHash
        || existing.exactText !== request.exactText
      ) {
        throw new OwnerWhatsappChannelError(
          'approval-not-current',
          'Frozen proposal version or hash does not match the recorded decision.',
        );
      }
      return { ...existing, alreadyDecided: true, realSend: false };
    }
    const outcome: OwnerApprovalDeciderOutcome = {
      status: decision === 'approved' ? 'simulated-approved-not-sent' : 'simulated-rejected-not-sent',
      decision,
      proposalId: request.proposalId,
      organizationId: request.organizationId,
      proposalVersion: request.proposalVersion,
      payloadHash: request.payloadHash,
      exactText: request.exactText,
      alreadyDecided: false,
      realSend: false,
    };
    decisions.set(key, outcome);
    return { ...outcome };
  };

  return {
    async approve(request) {
      return decide(request, 'approved');
    },
    async reject(request) {
      return decide(request, 'rejected');
    },
    readDecision({ organizationId, proposalId }) {
      const existing = decisions.get(`${organizationId}\u0000${proposalId}`);
      return existing ? { ...existing } : null;
    },
  };
}

/**
 * In-memory simulated transport. It records service messages in a local
 * outbox and never performs network I/O or holds a Meta credential.
 */
export function createSimulatedOwnerWhatsappProvider(
  options: { now?: () => string; generateId?: () => string } = {},
): SimulatedOwnerWhatsappProvider {
  const now = options.now ?? (() => new Date().toISOString());
  const generateId = options.generateId ?? (() => randomUUID());
  const outbox: SimulatedOwnerWhatsappOutboxItem[] = [];
  const idByKey = new Map<string, string>();

  return {
    name: 'simulated',
    readOutbox(): ReadonlyArray<SimulatedOwnerWhatsappOutboxItem> {
      return outbox.map((item) => ({ ...item }));
    },
    async sendServiceMessage(input: OwnerWhatsappServiceMessage): Promise<OwnerWhatsappServiceSendResult> {
      const existing = idByKey.get(input.idempotencyKey);
      if (existing) return { providerMessageId: existing, simulated: true };
      const providerMessageId = `sim-owner-msg-${generateId()}`;
      idByKey.set(input.idempotencyKey, providerMessageId);
      outbox.push({
        toPhone: input.toPhone,
        text: input.text,
        idempotencyKey: input.idempotencyKey,
        at: now(),
      });
      return { providerMessageId, simulated: true };
    },
  };
}

type StoredBinding = {
  bindingId: string;
  organizationId: string;
  userId: string;
  phone: string;
  phoneMasked: string;
  phoneHash: string;
  status: 'active' | 'revoked';
  createdAt: string;
  revokedAt: string | null;
};

type StoredBindingCode = {
  codeId: string;
  codeHash: string;
  organizationId: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
  state: 'pending' | 'used';
  usedAt: string | null;
  usedByBindingId: string | null;
};

type StoredApprovalCode = {
  codeId: string;
  codeHash: string;
  organizationId: string;
  bindingId: string;
  workItemId: string;
  proposalId: string;
  proposalVersion: string;
  payloadHash: string;
  exactText: string;
  recipientMasked: string;
  createdAt: string;
  expiresAt: string;
  state: 'pending' | 'used' | 'superseded' | 'uncertain';
  usedAt: string | null;
  usedByMessageId: string | null;
};

type ProcessedMessage =
  | { kind: 'binding'; fingerprint: string; result: OwnerBindingCompletionResult }
  | { kind: 'decision'; fingerprint: string; result: OwnerApprovalDecisionResult };

export type OwnerWhatsappChannelAdapterOptions = {
  audit: OwnerChannelAuditSink;
  provider?: OwnerWhatsappTransportProvider | null;
  unavailable?: 'provider-disabled' | 'provider-not-configured';
  decider: OwnerApprovalDecider;
  directory: OwnerChannelActorDirectory;
  now?: () => string;
  generateId?: () => string;
  generateCode?: () => string;
};

export type OwnerWhatsappChannelAdapter = {
  createBindingCode(input: {
    organizationId: string;
    userId: string;
  }): Promise<OwnerBindingCodeCreationResult>;
  bindFromMessage(message: OwnerInboundMessage): Promise<OwnerBindingCompletionResult>;
  revokeBinding(input: {
    organizationId: string;
    bindingId: string;
    actorUserId: string;
  }): Promise<OwnerBindingRevokeResult>;
  createApprovalCard(input: {
    organizationId: string;
    bindingId: string;
    proposal: OwnerFrozenProposalInput;
  }): Promise<OwnerApprovalCardView>;
  decideFromMessage(message: OwnerInboundMessage): Promise<OwnerApprovalDecisionResult>;
  /**
   * Read-only projection for the Office identity sheet: organization ids that
   * currently hold an active simulated binding. Never exposes phone numbers,
   * hashes, user ids, binding ids or credentials.
   */
  listActiveSimulatedOrganizationIds(): string[];
};

export function createOwnerWhatsappChannelAdapter(
  options: OwnerWhatsappChannelAdapterOptions,
): OwnerWhatsappChannelAdapter {
  const provider = options.provider ?? null;
  const unavailable = options.unavailable ?? 'provider-not-configured';
  const now = options.now ?? (() => new Date().toISOString());
  const generateId = options.generateId ?? (() => randomUUID());
  const generateCode = options.generateCode ?? generateCommandCode;

  const bindingsById = new Map<string, StoredBinding>();
  const activeBindingIdByPhoneHash = new Map<string, string>();
  const latestBindingIdByPhoneHash = new Map<string, string>();
  const activeBindingIdByUser = new Map<string, string>();
  const bindingCodesByHash = new Map<string, StoredBindingCode>();
  const approvalCodesByHash = new Map<string, StoredApprovalCode>();
  const processedMessages = new Map<string, ProcessedMessage>();
  const failuresByPhoneHash = new Map<string, number[]>();

  const nowMs = (): number => {
    const parsed = Date.parse(now());
    if (Number.isNaN(parsed)) throw new Error('owner_whatsapp_clock_invalid');
    return parsed;
  };

  const emit = async (event: Omit<OwnerChannelAuditEvent, 'at'>): Promise<void> => {
    await options.audit({ ...event, at: now() });
  };

  const viewBinding = (binding: StoredBinding): OwnerWhatsappBindingView => ({
    bindingId: binding.bindingId,
    organizationId: binding.organizationId,
    userId: binding.userId,
    phoneMasked: binding.phoneMasked,
    phoneHash: binding.phoneHash,
    status: binding.status,
    createdAt: binding.createdAt,
    revokedAt: binding.revokedAt,
  });

  const requireProvider = async (
    operation: string,
    context: { organizationId?: string | null; userId?: string | null; bindingId?: string | null } = {},
  ): Promise<OwnerWhatsappTransportProvider> => {
    if (provider) return provider;
    await emit({
      action: 'owner-channel.access-denied',
      outcome: 'denied',
      organizationId: context.organizationId ?? null,
      userId: context.userId ?? null,
      bindingId: context.bindingId ?? null,
      detail: { operation, reason: unavailable },
    });
    throw new OwnerWhatsappChannelError(
      unavailable,
      unavailable === 'provider-disabled'
        ? 'Owner WhatsApp channel is disabled.'
        : 'Owner WhatsApp provider is not configured.',
    );
  };

  const requireOwnerActor = async (
    organizationId: string,
    userId: string,
  ): Promise<OwnerChannelActorSnapshot> => {
    const actor = await options.directory.getActor({ organizationId, userId });
    if (!actor.userActive) {
      throw new OwnerWhatsappChannelError('user-not-active', 'User is not active.');
    }
    if (!actor.organizationActive) {
      throw new OwnerWhatsappChannelError('organization-not-active', 'Organization is not active.');
    }
    if (!actor.membershipActive || actor.role !== 'owner') {
      throw new OwnerWhatsappChannelError('owner-role-required', 'Only an active owner can use the owner channel.');
    }
    return actor;
  };

  const failureTimestamps = (phoneHash: string): number[] => {
    const cutoff = nowMs() - OWNER_WHATSAPP_FAILURE_WINDOW_MS;
    const current = (failuresByPhoneHash.get(phoneHash) ?? []).filter((timestamp) => timestamp > cutoff);
    failuresByPhoneHash.set(phoneHash, current);
    return current;
  };

  const isRateLimited = (phoneHash: string): boolean =>
    failureTimestamps(phoneHash).length >= OWNER_WHATSAPP_MAX_FAILED_ATTEMPTS;

  const noteFailure = (phoneHash: string): void => {
    if (isRateLimited(phoneHash)) return;
    const current = failureTimestamps(phoneHash);
    current.push(nowMs());
    failuresByPhoneHash.set(phoneHash, current);
  };

  const nextCode = (existing: (codeHash: string) => boolean): { code: string; codeHash: string } => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = generateCode();
      if (typeof code !== 'string' || !COMMAND_CODE.test(code)) {
        throw new OwnerWhatsappChannelError('invalid-payload', 'Generated command code format is invalid.');
      }
      const codeHash = sha256Hex(code);
      if (!existing(codeHash)) return { code, codeHash };
    }
    throw new OwnerWhatsappChannelError('invalid-payload', 'Could not allocate a unique command code.');
  };

  const messageFingerprint = (message: OwnerInboundMessage): string =>
    sha256Hex(`${message.fromPhone}\n${message.kind}\n${message.text ?? ''}`);

  return {
    async createBindingCode(input): Promise<OwnerBindingCodeCreationResult> {
      const organizationId = isValidId(input.organizationId) ? input.organizationId : null;
      const userId = isValidId(input.userId) ? input.userId : null;
      await requireProvider('create-binding-code', { organizationId, userId });
      if (!organizationId || !userId) {
        await emit({
          action: 'owner-channel.binding-denied',
          outcome: 'denied',
          organizationId,
          userId,
          bindingId: null,
          detail: { operation: 'create-binding-code', reason: 'invalid-scope' },
        });
        throw new OwnerWhatsappChannelError('invalid-scope', 'Organization and user scope are required.');
      }

      try {
        await requireOwnerActor(organizationId, userId);
      } catch (error) {
        const reason = error instanceof OwnerWhatsappChannelError ? error.code : 'owner-role-required';
        await emit({
          action: 'owner-channel.binding-denied',
          outcome: 'denied',
          organizationId,
          userId,
          bindingId: null,
          detail: { operation: 'create-binding-code', reason },
        });
        throw error;
      }

      const createdAtMs = nowMs();
      const createdAt = new Date(createdAtMs).toISOString();
      const expiresAt = new Date(createdAtMs + OWNER_WHATSAPP_BINDING_CODE_TTL_MS).toISOString();
      const { code, codeHash } = nextCode((candidate) => bindingCodesByHash.has(candidate));
      const codeId = `bcode-${generateId()}`;
      bindingCodesByHash.set(codeHash, {
        codeId,
        codeHash,
        organizationId,
        userId,
        createdAt,
        expiresAt,
        state: 'pending',
        usedAt: null,
        usedByBindingId: null,
      });
      await emit({
        action: 'owner-channel.binding-code-created',
        outcome: 'allowed',
        organizationId,
        userId,
        bindingId: null,
        detail: { codeId, expiresAt },
      });
      return { code, expiresAt, organizationId };
    },

    async bindFromMessage(message): Promise<OwnerBindingCompletionResult> {
      await requireProvider('bind-message');
      const messageId = isValidId(message?.messageId) ? message.messageId : null;
      const phone = typeof message?.fromPhone === 'string' && E164_PHONE.test(message.fromPhone)
        ? message.fromPhone
        : null;
      const phoneHash = phone ? hashRef(phone) : null;
      const phoneMasked = phone ? maskPhone(phone) : 'número oculto';

      const deny = async (
        reason: OwnerWhatsappChannelErrorCode,
        context: {
          organizationId?: string | null;
          userId?: string | null;
          bindingId?: string | null;
          detail?: Record<string, string | number | boolean | null>;
        } = {},
      ): Promise<never> => {
        if (phoneHash && reason !== 'unsupported-message-kind' && reason !== 'group-not-allowed' && reason !== 'rate-limited') {
          noteFailure(phoneHash);
        }
        await emit({
          action: 'owner-channel.binding-denied',
          outcome: 'denied',
          organizationId: context.organizationId ?? null,
          userId: context.userId ?? null,
          bindingId: context.bindingId ?? null,
          detail: {
            operation: 'bind-message',
            reason,
            inboundMessageId: messageId,
            phoneMasked,
            phoneHash,
            ...(context.detail ?? {}),
          },
        });
        throw new OwnerWhatsappChannelError(reason, `Binding is blocked: ${reason}.`);
      };

      if (!messageId) return deny('invalid-message');
      if (!phone || !phoneHash) return deny('invalid-phone');
      if (message.isGroup === true) return deny('group-not-allowed');
      if (message.kind !== 'text' || typeof message.text !== 'string') {
        return deny('unsupported-message-kind');
      }
      const fingerprint = messageFingerprint(message);
      const processedKey = `${phoneHash}\u0000${messageId}`;
      const processed = processedMessages.get(processedKey);
      if (processed) {
        if (processed.kind !== 'binding' || processed.fingerprint !== fingerprint) {
          return deny('idempotency-conflict', { detail: { inboundMessageId: messageId } });
        }
        await emit({
          action: 'owner-channel.command-replayed',
          outcome: 'replayed',
          organizationId: processed.result.binding.organizationId,
          userId: processed.result.binding.userId,
          bindingId: processed.result.binding.bindingId,
          detail: { operation: 'bind-message', inboundMessageId: messageId },
        });
        return { ...processed.result, replayed: true };
      }
      if (isRateLimited(phoneHash)) return deny('rate-limited');

      const match = BIND_COMMAND.exec(message.text);
      if (!match) return deny('invalid-command');
      const code = match[1] as string;
      const codeHash = sha256Hex(code);
      const stored = bindingCodesByHash.get(codeHash);
      if (!stored) return deny('binding-code-invalid');

      if (stored.state === 'used') {
        return deny('binding-code-already-used', {
          organizationId: stored.organizationId,
          userId: stored.userId,
          detail: { codeId: stored.codeId },
        });
      }
      if (nowMs() >= Date.parse(stored.expiresAt)) {
        return deny('binding-code-expired', {
          organizationId: stored.organizationId,
          userId: stored.userId,
          detail: { codeId: stored.codeId, expiresAt: stored.expiresAt },
        });
      }

      try {
        await requireOwnerActor(stored.organizationId, stored.userId);
      } catch (error) {
        const reason = error instanceof OwnerWhatsappChannelError ? error.code : 'owner-role-required';
        return deny(reason, {
          organizationId: stored.organizationId,
          userId: stored.userId,
          detail: { codeId: stored.codeId },
        });
      }

      if (activeBindingIdByPhoneHash.has(phoneHash)) {
        return deny('number-already-bound', { detail: { codeId: stored.codeId } });
      }
      if (activeBindingIdByUser.has(stored.userId)) {
        return deny('user-already-bound', {
          organizationId: stored.organizationId,
          userId: stored.userId,
          detail: { codeId: stored.codeId },
        });
      }

      const bindingId = `obind-${generateId()}`;
      const createdAt = new Date(nowMs()).toISOString();
      const binding: StoredBinding = {
        bindingId,
        organizationId: stored.organizationId,
        userId: stored.userId,
        phone,
        phoneMasked,
        phoneHash,
        status: 'active',
        createdAt,
        revokedAt: null,
      };
      stored.state = 'used';
      stored.usedAt = createdAt;
      stored.usedByBindingId = bindingId;
      bindingsById.set(bindingId, binding);
      activeBindingIdByPhoneHash.set(phoneHash, bindingId);
      latestBindingIdByPhoneHash.set(phoneHash, bindingId);
      activeBindingIdByUser.set(stored.userId, bindingId);

      let replySimulated = false;
      try {
        await provider!.sendServiceMessage({
          toPhone: phone,
          text: 'WhatsApp conectado à sua conta como dono(a) da empresa.',
          idempotencyKey: `owner-channel:binding:${bindingId}`,
        });
        replySimulated = true;
      } catch {
        replySimulated = false;
      }

      await emit({
        action: 'owner-channel.binding-created',
        outcome: 'allowed',
        organizationId: binding.organizationId,
        userId: binding.userId,
        bindingId: binding.bindingId,
        detail: {
          phoneMasked,
          phoneHash,
          codeId: stored.codeId,
          replySimulated,
        },
      });

      const result: OwnerBindingCompletionResult = {
        status: 'bound',
        binding: viewBinding(binding),
        replayed: false,
      };
      processedMessages.set(processedKey, { kind: 'binding', fingerprint, result });
      return result;
    },

    async revokeBinding(input): Promise<OwnerBindingRevokeResult> {
      const organizationId = isValidId(input.organizationId) ? input.organizationId : null;
      const bindingId = isValidId(input.bindingId) ? input.bindingId : null;
      const actorUserId = isValidId(input.actorUserId) ? input.actorUserId : null;
      await requireProvider('revoke-binding', { organizationId, userId: actorUserId, bindingId });
      if (!organizationId || !bindingId || !actorUserId) {
        await emit({
          action: 'owner-channel.binding-denied',
          outcome: 'denied',
          organizationId,
          userId: actorUserId,
          bindingId,
          detail: { operation: 'revoke-binding', reason: 'invalid-scope' },
        });
        throw new OwnerWhatsappChannelError('invalid-scope', 'Organization, binding and actor are required.');
      }

      const deny = async (reason: OwnerWhatsappChannelErrorCode): Promise<never> => {
        await emit({
          action: 'owner-channel.binding-denied',
          outcome: 'denied',
          organizationId,
          userId: actorUserId,
          bindingId,
          detail: { operation: 'revoke-binding', reason },
        });
        throw new OwnerWhatsappChannelError(reason, `Revocation is blocked: ${reason}.`);
      };

      try {
        await requireOwnerActor(organizationId, actorUserId);
      } catch (error) {
        return deny(error instanceof OwnerWhatsappChannelError ? error.code : 'owner-role-required');
      }

      const binding = bindingsById.get(bindingId);
      if (!binding) return deny('binding-not-found');
      if (binding.organizationId !== organizationId) return deny('cross-organization-forbidden');
      if (binding.status === 'revoked') {
        return { binding: viewBinding(binding), alreadyRevoked: true };
      }

      const revokedAt = new Date(nowMs()).toISOString();
      binding.status = 'revoked';
      binding.revokedAt = revokedAt;
      if (activeBindingIdByPhoneHash.get(binding.phoneHash) === bindingId) {
        activeBindingIdByPhoneHash.delete(binding.phoneHash);
      }
      if (activeBindingIdByUser.get(binding.userId) === bindingId) {
        activeBindingIdByUser.delete(binding.userId);
      }
      await emit({
        action: 'owner-channel.binding-revoked',
        outcome: 'allowed',
        organizationId,
        userId: actorUserId,
        bindingId,
        detail: { phoneMasked: binding.phoneMasked, phoneHash: binding.phoneHash },
      });
      return { binding: viewBinding(binding), alreadyRevoked: false };
    },

    async createApprovalCard(input): Promise<OwnerApprovalCardView> {
      const organizationId = isValidId(input.organizationId) ? input.organizationId : null;
      const bindingId = isValidId(input.bindingId) ? input.bindingId : null;
      await requireProvider('create-approval-card', { organizationId, bindingId });
      if (!organizationId || !bindingId) {
        await emit({
          action: 'owner-channel.command-denied',
          outcome: 'denied',
          organizationId,
          userId: null,
          bindingId,
          detail: { operation: 'create-approval-card', reason: 'invalid-scope' },
        });
        throw new OwnerWhatsappChannelError('invalid-scope', 'Organization and binding are required.');
      }

      const binding = bindingsById.get(bindingId);
      if (!binding) {
        await emit({
          action: 'owner-channel.command-denied',
          outcome: 'denied',
          organizationId,
          userId: null,
          bindingId,
          detail: { operation: 'create-approval-card', reason: 'binding-not-found' },
        });
        throw new OwnerWhatsappChannelError('binding-not-found', 'Binding was not found.');
      }
      if (binding.organizationId !== organizationId) {
        await emit({
          action: 'owner-channel.command-denied',
          outcome: 'denied',
          organizationId,
          userId: binding.userId,
          bindingId,
          detail: { operation: 'create-approval-card', reason: 'cross-organization-forbidden' },
        });
        throw new OwnerWhatsappChannelError('cross-organization-forbidden', 'Binding belongs to another organization.');
      }
      if (binding.status !== 'active') {
        await emit({
          action: 'owner-channel.command-denied',
          outcome: 'denied',
          organizationId,
          userId: binding.userId,
          bindingId,
          detail: { operation: 'create-approval-card', reason: 'binding-revoked' },
        });
        throw new OwnerWhatsappChannelError('binding-revoked', 'Binding is revoked.');
      }

      const proposal = input.proposal;
      const validProposal = typeof proposal === 'object' && proposal !== null
        && isValidId(proposal.workItemId)
        && isValidId(proposal.proposalId)
        && typeof proposal.proposalVersion === 'string'
        && PROPOSAL_VERSION.test(proposal.proposalVersion)
        && typeof proposal.exactText === 'string'
        && proposal.exactText.length > 0
        && !CONTROL_CHARS.test(proposal.exactText)
        && typeof proposal.recipientMasked === 'string'
        && proposal.recipientMasked.length > 0
        && proposal.recipientMasked.length <= 120;
      if (!validProposal) {
        await emit({
          action: 'owner-channel.command-denied',
          outcome: 'denied',
          organizationId,
          userId: binding.userId,
          bindingId,
          detail: { operation: 'create-approval-card', reason: 'invalid-payload' },
        });
        throw new OwnerWhatsappChannelError('invalid-payload', 'Frozen proposal payload is invalid.');
      }
      const characterCount = Array.from(proposal.exactText).length;
      if (characterCount > OWNER_WHATSAPP_MAX_CARD_TEXT_LENGTH) {
        await emit({
          action: 'owner-channel.command-denied',
          outcome: 'denied',
          organizationId,
          userId: binding.userId,
          bindingId,
          detail: {
            operation: 'create-approval-card',
            reason: 'text-too-long',
            proposalId: proposal.proposalId,
            characterCount,
          },
        });
        throw new OwnerWhatsappChannelError(
          'text-too-long',
          'Text is too long for a WhatsApp approval card; decide in the app.',
        );
      }

      const payloadHash = hashRef(proposal.exactText);
      const createdAtMs = nowMs();
      const createdAt = new Date(createdAtMs).toISOString();
      const expiresAt = new Date(createdAtMs + OWNER_WHATSAPP_DECISION_CODE_TTL_MS).toISOString();

      for (const previous of approvalCodesByHash.values()) {
        if (
          previous.organizationId === organizationId
          && previous.proposalId === proposal.proposalId
          && previous.state === 'pending'
        ) {
          previous.state = 'superseded';
          await emit({
            action: 'owner-channel.approval-card-superseded',
            outcome: 'denied',
            organizationId,
            userId: binding.userId,
            bindingId: previous.bindingId,
            detail: { proposalId: previous.proposalId, codeId: previous.codeId, payloadHash: previous.payloadHash },
          });
        }
      }

      const { code, codeHash } = nextCode((candidate) => approvalCodesByHash.has(candidate));
      const codeId = `acode-${generateId()}`;
      approvalCodesByHash.set(codeHash, {
        codeId,
        codeHash,
        organizationId,
        bindingId,
        workItemId: proposal.workItemId,
        proposalId: proposal.proposalId,
        proposalVersion: proposal.proposalVersion,
        payloadHash,
        exactText: proposal.exactText,
        recipientMasked: proposal.recipientMasked,
        createdAt,
        expiresAt,
        state: 'pending',
        usedAt: null,
        usedByMessageId: null,
      });

      await emit({
        action: 'owner-channel.approval-card-created',
        outcome: 'allowed',
        organizationId,
        userId: binding.userId,
        bindingId,
        detail: {
          codeId,
          proposalId: proposal.proposalId,
          proposalVersion: proposal.proposalVersion,
          payloadHash,
          characterCount,
          recipientMasked: proposal.recipientMasked,
          expiresAt,
        },
      });

      return {
        cardId: `ocard-${generateId()}`,
        organizationId,
        bindingId,
        workItemId: proposal.workItemId,
        proposalId: proposal.proposalId,
        proposalVersion: proposal.proposalVersion,
        payloadHash,
        exactText: proposal.exactText,
        characterCount,
        recipientMasked: proposal.recipientMasked,
        commandCode: code,
        expiresAt,
      };
    },

    async decideFromMessage(message): Promise<OwnerApprovalDecisionResult> {
      await requireProvider('decide-message');
      const messageId = isValidId(message?.messageId) ? message.messageId : null;
      const phone = typeof message?.fromPhone === 'string' && E164_PHONE.test(message.fromPhone)
        ? message.fromPhone
        : null;
      const phoneHash = phone ? hashRef(phone) : null;
      const phoneMasked = phone ? maskPhone(phone) : 'número oculto';

      const deny = async (
        reason: OwnerWhatsappChannelErrorCode,
        context: {
          organizationId?: string | null;
          userId?: string | null;
          bindingId?: string | null;
          detail?: Record<string, string | number | boolean | null>;
        } = {},
      ): Promise<never> => {
        if (phoneHash && reason !== 'unsupported-message-kind' && reason !== 'group-not-allowed' && reason !== 'rate-limited') {
          noteFailure(phoneHash);
        }
        await emit({
          action: 'owner-channel.command-denied',
          outcome: 'denied',
          organizationId: context.organizationId ?? null,
          userId: context.userId ?? null,
          bindingId: context.bindingId ?? null,
          detail: {
            operation: 'decide-message',
            reason,
            inboundMessageId: messageId,
            phoneMasked,
            phoneHash,
            ...(context.detail ?? {}),
          },
        });
        throw new OwnerWhatsappChannelError(reason, `Approval command is blocked: ${reason}.`);
      };

      if (!messageId) return deny('invalid-message');
      if (!phone || !phoneHash) return deny('invalid-phone');
      if (message.isGroup === true) return deny('group-not-allowed');
      if (message.kind !== 'text' || typeof message.text !== 'string') {
        return deny('unsupported-message-kind');
      }

      const fingerprint = messageFingerprint(message);
      const processedKey = `${phoneHash}\u0000${messageId}`;
      const processed = processedMessages.get(processedKey);
      if (processed) {
        if (processed.kind !== 'decision' || processed.fingerprint !== fingerprint) {
          return deny('idempotency-conflict');
        }
        await emit({
          action: 'owner-channel.command-replayed',
          outcome: 'replayed',
          organizationId: processed.result.organizationId,
          userId: null,
          bindingId: processed.result.channelBindingId,
          detail: {
            operation: 'decide-message',
            inboundMessageId: messageId,
            proposalId: processed.result.proposalId,
            decision: processed.result.decision,
            realSend: false,
          },
        });
        return { ...processed.result, replayed: true };
      }
      if (isRateLimited(phoneHash)) return deny('rate-limited');

      const match = DECISION_COMMAND.exec(message.text);
      if (!match) return deny('invalid-command');
      const action = match[1] === 'APROVAR' ? 'approve' : 'reject';
      const code = match[2] as string;

      const activeBindingId = activeBindingIdByPhoneHash.get(phoneHash);
      const binding = activeBindingId
        ? bindingsById.get(activeBindingId)
        : (() => {
            const latestId = latestBindingIdByPhoneHash.get(phoneHash);
            return latestId ? bindingsById.get(latestId) : undefined;
          })();
      if (!binding) {
        return deny('unbound-number');
      }
      if (binding.status !== 'active') {
        return deny('binding-revoked', {
          organizationId: binding.organizationId,
          userId: binding.userId,
          bindingId: binding.bindingId,
        });
      }

      try {
        await requireOwnerActor(binding.organizationId, binding.userId);
      } catch (error) {
        const reason = error instanceof OwnerWhatsappChannelError ? error.code : 'owner-role-required';
        return deny(reason, {
          organizationId: binding.organizationId,
          userId: binding.userId,
          bindingId: binding.bindingId,
        });
      }

      const codeHash = sha256Hex(code);
      const stored = approvalCodesByHash.get(codeHash);
      if (!stored) {
        return deny('approval-code-invalid', {
          organizationId: binding.organizationId,
          userId: binding.userId,
          bindingId: binding.bindingId,
        });
      }
      if (stored.organizationId !== binding.organizationId) {
        return deny('cross-organization-forbidden', {
          organizationId: binding.organizationId,
          userId: binding.userId,
          bindingId: binding.bindingId,
          detail: { codeId: stored.codeId, proposalId: stored.proposalId },
        });
      }
      if (stored.bindingId !== binding.bindingId) {
        return deny('approval-not-current', {
          organizationId: binding.organizationId,
          userId: binding.userId,
          bindingId: binding.bindingId,
          detail: { codeId: stored.codeId, proposalId: stored.proposalId },
        });
      }
      if (stored.state === 'used') {
        return deny('approval-code-already-used', {
          organizationId: binding.organizationId,
          userId: binding.userId,
          bindingId: binding.bindingId,
          detail: { codeId: stored.codeId, proposalId: stored.proposalId },
        });
      }
      if (stored.state === 'superseded') {
        return deny('approval-code-superseded', {
          organizationId: binding.organizationId,
          userId: binding.userId,
          bindingId: binding.bindingId,
          detail: { codeId: stored.codeId, proposalId: stored.proposalId },
        });
      }
      if (stored.state === 'uncertain') {
        return deny('decision-uncertain', {
          organizationId: binding.organizationId,
          userId: binding.userId,
          bindingId: binding.bindingId,
          detail: { codeId: stored.codeId, proposalId: stored.proposalId },
        });
      }
      if (nowMs() >= Date.parse(stored.expiresAt)) {
        return deny('approval-code-expired', {
          organizationId: binding.organizationId,
          userId: binding.userId,
          bindingId: binding.bindingId,
          detail: { codeId: stored.codeId, proposalId: stored.proposalId, expiresAt: stored.expiresAt },
        });
      }

      // All identity, isolation, role, expiry and reuse checks passed. Consume
      // the single-use code synchronously before awaiting the decider so a
      // concurrent replay cannot call the canonical decider twice.
      stored.state = 'used';
      stored.usedAt = new Date(nowMs()).toISOString();
      stored.usedByMessageId = messageId;

      const request: OwnerApprovalDecisionRequest = {
        organizationId: binding.organizationId,
        workItemId: stored.workItemId,
        proposalId: stored.proposalId,
        proposalVersion: stored.proposalVersion,
        payloadHash: stored.payloadHash,
        exactText: stored.exactText,
        actorUserId: binding.userId,
        actorRole: 'owner',
        channelBindingId: binding.bindingId,
        inboundMessageId: messageId,
        decidedAt: stored.usedAt,
      };

      let outcome: OwnerApprovalDeciderOutcome;
      try {
        outcome = action === 'approve'
          ? await options.decider.approve(request)
          : await options.decider.reject(request);
      } catch (error) {
        stored.state = 'uncertain';
        const reason = error instanceof OwnerWhatsappChannelError ? error.code : 'decision-uncertain';
        await emit({
          action: 'owner-channel.command-denied',
          outcome: 'denied',
          organizationId: binding.organizationId,
          userId: binding.userId,
          bindingId: binding.bindingId,
          detail: {
            operation: 'decide-message',
            reason,
            inboundMessageId: messageId,
            phoneMasked,
            phoneHash,
            codeId: stored.codeId,
            proposalId: stored.proposalId,
            payloadHash: stored.payloadHash,
          },
        });
        if (error instanceof OwnerWhatsappChannelError) throw error;
        throw new OwnerWhatsappChannelError(
          'decision-uncertain',
          'Approval decision state is uncertain and must not be retried automatically.',
        );
      }

      if (
        outcome.organizationId !== stored.organizationId
        || outcome.proposalId !== stored.proposalId
        || outcome.proposalVersion !== stored.proposalVersion
        || outcome.payloadHash !== stored.payloadHash
      ) {
        stored.state = 'uncertain';
        await emit({
          action: 'owner-channel.command-denied',
          outcome: 'denied',
          organizationId: binding.organizationId,
          userId: binding.userId,
          bindingId: binding.bindingId,
          detail: {
            operation: 'decide-message',
            reason: 'approval-not-current',
            inboundMessageId: messageId,
            proposalId: stored.proposalId,
            payloadHash: stored.payloadHash,
          },
        });
        throw new OwnerWhatsappChannelError('approval-not-current', 'Decision outcome does not match the frozen proposal.');
      }

      const alreadyDecided = outcome.alreadyDecided;
      const status: OwnerApprovalDecisionResult['status'] = alreadyDecided
        ? 'already-decided'
        : outcome.status;
      const result: OwnerApprovalDecisionResult = {
        status,
        decision: outcome.decision,
        organizationId: binding.organizationId,
        proposalId: stored.proposalId,
        proposalVersion: stored.proposalVersion,
        payloadHash: stored.payloadHash,
        exactText: stored.exactText,
        channelBindingId: binding.bindingId,
        realSend: false,
        alreadyDecided,
        replayed: false,
      };

      if (alreadyDecided) {
        await emit({
          action: 'owner-channel.decision-blocked',
          outcome: 'denied',
          organizationId: binding.organizationId,
          userId: binding.userId,
          bindingId: binding.bindingId,
          detail: {
            proposalId: stored.proposalId,
            payloadHash: stored.payloadHash,
            decision: outcome.decision,
            reason: 'already-decided',
            realSend: false,
          },
        });
        processedMessages.set(processedKey, { kind: 'decision', fingerprint, result });
        return result;
      }

      let replySimulated = false;
      try {
        await provider!.sendServiceMessage({
          toPhone: binding.phone,
          text: outcome.decision === 'approved'
            ? 'Decisão registrada em modo simulado. Nenhum envio real foi feito.'
            : 'Proposta recusada em modo simulado. Nenhum envio foi feito.',
          idempotencyKey: `owner-channel:decision:${stored.organizationId}:${stored.proposalId}:${messageId}`,
        });
        replySimulated = true;
      } catch {
        replySimulated = false;
      }

      await emit({
        action: 'owner-channel.decision-simulated',
        outcome: 'simulated',
        organizationId: binding.organizationId,
        userId: binding.userId,
        bindingId: binding.bindingId,
        detail: {
          codeId: stored.codeId,
          proposalId: stored.proposalId,
          proposalVersion: stored.proposalVersion,
          payloadHash: stored.payloadHash,
          decision: outcome.decision,
          characterCount: Array.from(stored.exactText).length,
          realSend: false,
          replySimulated,
        },
      });
      processedMessages.set(processedKey, { kind: 'decision', fingerprint, result });
      return result;
    },

    listActiveSimulatedOrganizationIds() {
      if (!provider) return [];
      const organizations = new Set<string>();
      for (const binding of bindingsById.values()) {
        if (binding.status === 'active' && isValidId(binding.organizationId)) {
          organizations.add(binding.organizationId);
        }
      }
      return [...organizations].sort();
    },
  };
}

/**
 * Production wiring for phase 1. Disabled by default; with the flag on but no
 * supported provider, every operation fails closed. Only the simulated
 * provider/decider/directory can be wired here; Meta credentials are rejected
 * from Core env instead of being read.
 */
export function createOwnerWhatsappChannelAdapterFromEnv(
  env: Record<string, string | undefined>,
  options: {
    audit: OwnerChannelAuditSink;
    decider?: OwnerApprovalDecider;
    directory?: OwnerChannelActorDirectory;
    provider?: OwnerWhatsappTransportProvider;
    now?: () => string;
    generateId?: () => string;
    generateCode?: () => string;
  },
): OwnerWhatsappChannelAdapter {
  const config = resolveOwnerWhatsappChannelConfig(env);
  const decider = options.decider ?? createSimulatedOwnerApprovalDecider();
  const directory = options.directory ?? createSimulatedOwnerChannelDirectory();
  const common = {
    audit: options.audit,
    decider,
    directory,
    ...(options.now ? { now: options.now } : {}),
    ...(options.generateId ? { generateId: options.generateId } : {}),
    ...(options.generateCode ? { generateCode: options.generateCode } : {}),
  };
  if (config.state === 'disabled') {
    return createOwnerWhatsappChannelAdapter({
      ...common,
      provider: null,
      unavailable: 'provider-disabled',
    });
  }
  if (config.state === 'provider-not-configured') {
    return createOwnerWhatsappChannelAdapter({
      ...common,
      provider: null,
      unavailable: 'provider-not-configured',
    });
  }
  return createOwnerWhatsappChannelAdapter({
    ...common,
    provider: options.provider ?? createSimulatedOwnerWhatsappProvider({
      ...(options.now ? { now: options.now } : {}),
      ...(options.generateId ? { generateId: options.generateId } : {}),
    }),
  });
}
