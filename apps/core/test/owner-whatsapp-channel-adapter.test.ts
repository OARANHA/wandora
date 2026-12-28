import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import {
  createOwnerWhatsappChannelAdapter,
  createOwnerWhatsappChannelAdapterFromEnv,
  createSimulatedOwnerApprovalDecider,
  createSimulatedOwnerChannelDirectory,
  createSimulatedOwnerWhatsappProvider,
  resolveOwnerWhatsappChannelConfig,
} from '../src/owner-whatsapp-channel/adapter.js';
import {
  OWNER_WHATSAPP_BINDING_CODE_TTL_MS,
  OWNER_WHATSAPP_DECISION_CODE_TTL_MS,
  OWNER_WHATSAPP_FAILURE_WINDOW_MS,
  OWNER_WHATSAPP_MAX_CARD_TEXT_LENGTH,
  OwnerWhatsappChannelError,
  type OwnerApprovalDeciderOutcome,
  type OwnerApprovalDecisionRequest,
  type OwnerApprovalDecider,
  type OwnerChannelAuditEvent,
  type OwnerWhatsappTransportProvider,
  type SimulatedOwnerApprovalDecider,
  type SimulatedOwnerChannelDirectory,
  type SimulatedOwnerWhatsappProvider,
} from '../src/owner-whatsapp-channel/contracts.js';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const USER_OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_ADMIN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_B = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const PHONE_A = '+5511900000001';
const PHONE_B = '+5511900000002';
const PHONE_NEW = '+5511900000003';
const WORK_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PROPOSAL_1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const PROPOSAL_2 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const VERSION_1 = `sha256:${'a'.repeat(64)}`;
const VERSION_2 = `sha256:${'b'.repeat(64)}`;
const NOW = '2026-12-28T11:30:00.000Z';
const EXACT_TEXT = 'Olá, Maria!\nSeu pedido foi separado e sai hoje. 😊\nAssinado: Ana';
const EXACT_TEXT_2 = 'Olá, Maria!\nTexto atualizado da versão 2.';

const isCode = (code: string) => (error: unknown): boolean =>
  error instanceof OwnerWhatsappChannelError && error.code === code;

function setupOwner(
  directory: SimulatedOwnerChannelDirectory,
  organizationId: string,
  userId: string,
  role: 'owner' | 'admin' | 'member' = 'owner',
): void {
  directory.setUserActive(userId, true);
  directory.setOrganizationActive(organizationId, true);
  directory.setMembership({ organizationId, userId, role, active: true });
}

type HarnessOptions = {
  env?: Record<string, string | undefined>;
  provider?: OwnerWhatsappTransportProvider;
};

function createHarness(options: HarnessOptions = {}) {
  let currentNow = NOW;
  const now = (): string => currentNow;
  let idCounter = 0;
  const generateId = (): string => `id-${String(++idCounter).padStart(4, '0')}`;
  let codeCounter = 0;
  const generateCode = (): string => `C${String(++codeCounter).padStart(3, '0')}-0000`;
  const directory = createSimulatedOwnerChannelDirectory();
  setupOwner(directory, ORG_A, USER_OWNER);
  const simulatedProvider = options.provider ? null : createSimulatedOwnerWhatsappProvider({ now, generateId });
  const provider = options.provider ?? simulatedProvider!;
  const decider: SimulatedOwnerApprovalDecider = createSimulatedOwnerApprovalDecider();
  const audit: OwnerChannelAuditEvent[] = [];
  const adapter = createOwnerWhatsappChannelAdapterFromEnv(
    options.env ?? {
      WANDORA_OWNER_WHATSAPP_ENABLED: 'true',
      WANDORA_OWNER_WHATSAPP_PROVIDER: 'simulated',
    },
    {
      audit: (event) => { audit.push(event); },
      decider,
      directory,
      provider,
      now,
      generateId,
      generateCode,
    },
  );
  return {
    adapter,
    audit,
    directory,
    provider,
    simulatedProvider,
    decider,
    now,
    advance(ms: number): void {
      currentNow = new Date(Date.parse(currentNow) + ms).toISOString();
    },
    generateCode,
  };
}

async function bindOwner(
  harness: ReturnType<typeof createHarness>,
  input: { organizationId: string; userId: string; phone: string; messageId: string },
) {
  const code = await harness.adapter.createBindingCode({
    organizationId: input.organizationId,
    userId: input.userId,
  });
  return harness.adapter.bindFromMessage({
    messageId: input.messageId,
    fromPhone: input.phone,
    kind: 'text',
    text: `CONECTAR ${code.code}`,
  });
}

function proposal(overrides: Partial<{
  workItemId: string;
  proposalId: string;
  proposalVersion: string;
  exactText: string;
  recipientMasked: string;
}> = {}) {
  return {
    workItemId: WORK_ID,
    proposalId: PROPOSAL_1,
    proposalVersion: VERSION_1,
    exactText: EXACT_TEXT,
    recipientMasked: '+55 •••• 0001',
    ...overrides,
  };
}

function approvalRequest(overrides: Partial<OwnerApprovalDecisionRequest> = {}): OwnerApprovalDecisionRequest {
  return {
    organizationId: ORG_A,
    workItemId: WORK_ID,
    proposalId: PROPOSAL_1,
    proposalVersion: VERSION_1,
    payloadHash: `sha256:${createHash('sha256').update(EXACT_TEXT, 'utf8').digest('hex')}`,
    exactText: EXACT_TEXT,
    actorUserId: USER_OWNER,
    actorRole: 'owner',
    channelBindingId: 'obind-ext-0001',
    inboundMessageId: 'msg-ext-0001',
    decidedAt: NOW,
    ...overrides,
  };
}

function assertNoLeak(audit: OwnerChannelAuditEvent[], secrets: string[]): void {
  const serialized = JSON.stringify(audit);
  for (const secret of secrets) {
    assert.equal(serialized.includes(secret), false, `audit leaked forbidden value: ${secret}`);
  }
}

test('phase 1 config is opt-in, rejects Meta/provider credentials in Core env and fails closed everywhere', async () => {
  assert.deepEqual(resolveOwnerWhatsappChannelConfig({}), { state: 'disabled' });
  assert.deepEqual(
    resolveOwnerWhatsappChannelConfig({ WANDORA_OWNER_WHATSAPP_ENABLED: 'false' }),
    { state: 'disabled' },
  );
  assert.deepEqual(
    resolveOwnerWhatsappChannelConfig({ WANDORA_OWNER_WHATSAPP_ENABLED: 'true' }),
    { state: 'provider-not-configured', reason: 'missing-provider' },
  );
  assert.deepEqual(
    resolveOwnerWhatsappChannelConfig({
      WANDORA_OWNER_WHATSAPP_ENABLED: 'true',
      WANDORA_OWNER_WHATSAPP_PROVIDER: 'meta_cloud',
    }),
    { state: 'provider-not-configured', reason: 'provider-unsupported-in-phase-1' },
  );
  assert.throws(
    () => resolveOwnerWhatsappChannelConfig({ WANDORA_OWNER_WHATSAPP_ENABLED: 'yes' }),
    /owner_whatsapp_enabled_invalid/,
  );
  for (const env of [
    {
      WANDORA_OWNER_WHATSAPP_ENABLED: 'true',
      WANDORA_OWNER_WHATSAPP_PROVIDER: 'simulated',
      WANDORA_OWNER_WHATSAPP_ACCESS_TOKEN: 'synthetic-must-be-rejected',
    },
    {
      WANDORA_OWNER_WHATSAPP_ENABLED: 'true',
      WANDORA_OWNER_WHATSAPP_PROVIDER: 'simulated',
      WANDORA_META_ACCESS_TOKEN: 'synthetic-must-be-rejected',
    },
  ]) {
    assert.throws(() => resolveOwnerWhatsappChannelConfig(env), /owner_whatsapp_secret_in_env_forbidden/);
  }

  for (const env of [
    {},
    { WANDORA_OWNER_WHATSAPP_ENABLED: 'true' },
    { WANDORA_OWNER_WHATSAPP_ENABLED: 'true', WANDORA_OWNER_WHATSAPP_PROVIDER: 'meta_cloud' },
  ]) {
    const harness = createHarness({ env });
    const expected = env.WANDORA_OWNER_WHATSAPP_ENABLED === 'true'
      ? 'provider-not-configured'
      : 'provider-disabled';

    await assert.rejects(
      harness.adapter.createBindingCode({ organizationId: ORG_A, userId: USER_OWNER }),
      isCode(expected),
    );
    await assert.rejects(
      harness.adapter.bindFromMessage({
        messageId: 'msg-fail-1',
        fromPhone: PHONE_A,
        kind: 'text',
        text: 'CONECTAR C001-0000',
      }),
      isCode(expected),
    );
    await assert.rejects(
      harness.adapter.createApprovalCard({
        organizationId: ORG_A,
        bindingId: 'obind-any',
        proposal: proposal(),
      }),
      isCode(expected),
    );
    await assert.rejects(
      harness.adapter.decideFromMessage({
        messageId: 'msg-fail-2',
        fromPhone: PHONE_A,
        kind: 'text',
        text: 'APROVAR C001-0000',
      }),
      isCode(expected),
    );
    await assert.rejects(
      harness.adapter.revokeBinding({ organizationId: ORG_A, bindingId: 'obind-any', actorUserId: USER_OWNER }),
      isCode(expected),
    );
    assert.equal(harness.audit.length, 5);
    assert.ok(harness.audit.every((event) => event.action === 'owner-channel.access-denied' && event.outcome === 'denied'));
    assert.equal(harness.simulatedProvider?.readOutbox().length ?? 0, 0);
  }
});

test('binding uses a single-use hashed code, masks the number in views/audit and replays webhooks idempotently', async () => {
  const harness = createHarness();
  const created = await harness.adapter.createBindingCode({ organizationId: ORG_A, userId: USER_OWNER });
  assert.match(created.code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(created.organizationId, ORG_A);
  assert.equal(Date.parse(created.expiresAt) - Date.parse(NOW), OWNER_WHATSAPP_BINDING_CODE_TTL_MS);
  assert.equal(harness.audit.at(-1)?.action, 'owner-channel.binding-code-created');
  assertNoLeak(harness.audit, [created.code, harness.generateCode()]);

  const bindMessage = {
    messageId: 'msg-bind-0001',
    fromPhone: PHONE_A,
    kind: 'text' as const,
    text: `CONECTAR ${created.code}`,
  };
  const bound = await harness.adapter.bindFromMessage(bindMessage);
  assert.equal(bound.status, 'bound');
  assert.equal(bound.replayed, false);
  assert.equal(bound.binding.status, 'active');
  assert.equal(bound.binding.organizationId, ORG_A);
  assert.equal(bound.binding.userId, USER_OWNER);
  assert.equal(bound.binding.phoneMasked, '+55 •••• 0001');
  assert.match(bound.binding.phoneHash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(bound).includes(PHONE_A), false);
  assert.equal(JSON.stringify(bound).includes('sim-owner-msg'), false);
  assert.equal(JSON.stringify(bound).includes('providerMessageId'), false);

  const outbox = harness.simulatedProvider!.readOutbox();
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0]?.toPhone, PHONE_A);
  assert.equal(harness.audit.at(-1)?.action, 'owner-channel.binding-created');
  assertNoLeak(harness.audit, [PHONE_A, created.code]);

  const replay = await harness.adapter.bindFromMessage(bindMessage);
  assert.equal(replay.replayed, true);
  assert.equal(replay.binding.bindingId, bound.binding.bindingId);
  assert.equal(harness.simulatedProvider!.readOutbox().length, 1);
  assert.equal(harness.audit.at(-1)?.action, 'owner-channel.command-replayed');

  await assert.rejects(
    harness.adapter.bindFromMessage({ ...bindMessage, messageId: 'msg-bind-0002' }),
    isCode('binding-code-already-used'),
  );
  await assert.rejects(
    harness.adapter.bindFromMessage({ ...bindMessage, text: 'CONECTAR C999-9999' }),
    isCode('idempotency-conflict'),
  );
});

test('binding fails closed on expiry, invalid/reused codes, groups, non-text, inactive actors and duplicate number/user', async () => {
  const harness = createHarness();
  setupOwner(harness.directory, ORG_A, USER_ADMIN, 'admin');
  setupOwner(harness.directory, ORG_B, USER_B);
  setupOwner(harness.directory, ORG_B, USER_OWNER);

  await assert.rejects(
    harness.adapter.createBindingCode({ organizationId: ORG_A, userId: USER_ADMIN }),
    isCode('owner-role-required'),
  );
  await assert.rejects(
    harness.adapter.createBindingCode({ organizationId: '../fora', userId: USER_OWNER }),
    isCode('invalid-scope'),
  );

  const expired = await harness.adapter.createBindingCode({ organizationId: ORG_A, userId: USER_OWNER });
  harness.advance(OWNER_WHATSAPP_BINDING_CODE_TTL_MS + 1);
  await assert.rejects(
    harness.adapter.bindFromMessage({
      messageId: 'msg-bind-expired',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `CONECTAR ${expired.code}`,
    }),
    isCode('binding-code-expired'),
  );

  const code = await harness.adapter.createBindingCode({ organizationId: ORG_A, userId: USER_OWNER });
  await assert.rejects(
    harness.adapter.bindFromMessage({
      messageId: 'msg-bind-wrong-1',
      fromPhone: PHONE_A,
      kind: 'text',
      text: 'CONECTAR C999-9999',
    }),
    isCode('binding-code-invalid'),
  );
  await assert.rejects(
    harness.adapter.bindFromMessage({
      messageId: 'msg-bind-wrong-2',
      fromPhone: PHONE_A,
      kind: 'text',
      text: 'conectar ' + code.code,
    }),
    isCode('invalid-command'),
  );
  await assert.rejects(
    harness.adapter.bindFromMessage({
      messageId: 'msg-bind-group',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `CONECTAR ${code.code}`,
      isGroup: true,
    }),
    isCode('group-not-allowed'),
  );
  await assert.rejects(
    harness.adapter.bindFromMessage({
      messageId: 'msg-bind-audio',
      fromPhone: PHONE_A,
      kind: 'audio',
      text: `CONECTAR ${code.code}`,
    }),
    isCode('unsupported-message-kind'),
  );

  harness.directory.setMembership({ organizationId: ORG_A, userId: USER_OWNER, role: 'owner', active: false });
  await assert.rejects(
    harness.adapter.bindFromMessage({
      messageId: 'msg-bind-inactive',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `CONECTAR ${code.code}`,
    }),
    isCode('owner-role-required'),
  );
  harness.directory.setMembership({ organizationId: ORG_A, userId: USER_OWNER, role: 'owner', active: true });

  const bound = await harness.adapter.bindFromMessage({
    messageId: 'msg-bind-ok',
    fromPhone: PHONE_A,
    kind: 'text',
    text: `CONECTAR ${code.code}`,
  });
  assert.equal(bound.status, 'bound');

  const otherPhoneCode = await harness.adapter.createBindingCode({ organizationId: ORG_B, userId: USER_B });
  await assert.rejects(
    harness.adapter.bindFromMessage({
      messageId: 'msg-bind-duplicate-phone',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `CONECTAR ${otherPhoneCode.code}`,
    }),
    isCode('number-already-bound'),
  );
  harness.directory.setMembership({ organizationId: ORG_B, userId: USER_B, role: 'owner', active: false });
  harness.directory.setUserActive(USER_B, false);
  await assert.rejects(
    harness.adapter.bindFromMessage({
      messageId: 'msg-bind-user-inactive',
      fromPhone: PHONE_B,
      kind: 'text',
      text: `CONECTAR ${otherPhoneCode.code}`,
    }),
    isCode('user-not-active'),
  );
  harness.directory.setUserActive(USER_B, true);
  harness.directory.setMembership({ organizationId: ORG_B, userId: USER_B, role: 'owner', active: true });
  const secondBinding = await harness.adapter.bindFromMessage({
    messageId: 'msg-bind-second',
    fromPhone: PHONE_B,
    kind: 'text',
    text: `CONECTAR ${otherPhoneCode.code}`,
  });
  assert.equal(secondBinding.binding.organizationId, ORG_B);

  const sameUserCode = await harness.adapter.createBindingCode({ organizationId: ORG_B, userId: USER_OWNER });
  await assert.rejects(
    harness.adapter.bindFromMessage({
      messageId: 'msg-bind-duplicate-user',
      fromPhone: PHONE_NEW,
      kind: 'text',
      text: `CONECTAR ${sameUserCode.code}`,
    }),
    isCode('user-already-bound'),
  );

  assertNoLeak(harness.audit, [PHONE_A, PHONE_B, PHONE_NEW, expired.code, code.code, otherPhoneCode.code, sameUserCode.code]);
});

test('brute force and repeated failures are rate limited per sender without consuming the pending code', async () => {
  const harness = createHarness();
  const bindingCode = await harness.adapter.createBindingCode({ organizationId: ORG_A, userId: USER_OWNER });

  for (let index = 0; index < 5; index += 1) {
    await assert.rejects(
      harness.adapter.bindFromMessage({
        messageId: `msg-brute-bind-${index}`,
        fromPhone: PHONE_A,
        kind: 'text',
        text: `CONECTAR Z${String(index).padStart(3, '0')}-9999`,
      }),
      isCode('binding-code-invalid'),
    );
  }
  await assert.rejects(
    harness.adapter.bindFromMessage({
      messageId: 'msg-brute-bind-valid',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `CONECTAR ${bindingCode.code}`,
    }),
    isCode('rate-limited'),
  );
  assert.equal(harness.audit.at(-1)?.detail?.reason, 'rate-limited');

  harness.advance(OWNER_WHATSAPP_FAILURE_WINDOW_MS + 1);
  const freshBindingCode = await harness.adapter.createBindingCode({
    organizationId: ORG_A,
    userId: USER_OWNER,
  });
  const bound = await harness.adapter.bindFromMessage({
    messageId: 'msg-brute-bind-valid',
    fromPhone: PHONE_A,
    kind: 'text',
    text: `CONECTAR ${freshBindingCode.code}`,
  });
  assert.equal(bound.status, 'bound');

  const card = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bound.binding.bindingId,
    proposal: proposal(),
  });
  for (let index = 0; index < 5; index += 1) {
    await assert.rejects(
      harness.adapter.decideFromMessage({
        messageId: `msg-brute-decide-${index}`,
        fromPhone: PHONE_A,
        kind: 'text',
        text: `APROVAR Z${String(index).padStart(3, '0')}-9999`,
      }),
      isCode('approval-code-invalid'),
    );
  }
  await assert.rejects(
    harness.adapter.decideFromMessage({
      messageId: 'msg-brute-decide-valid',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `APROVAR ${card.commandCode}`,
    }),
    isCode('rate-limited'),
  );
  assert.equal(harness.decider.readDecision({ organizationId: ORG_A, proposalId: PROPOSAL_1 }), null);

  harness.advance(OWNER_WHATSAPP_FAILURE_WINDOW_MS + 1);
  const decided = await harness.adapter.decideFromMessage({
    messageId: 'msg-brute-decide-valid',
    fromPhone: PHONE_A,
    kind: 'text',
    text: `APROVAR ${card.commandCode}`,
  });
  assert.equal(decided.status, 'simulated-approved-not-sent');
  assertNoLeak(harness.audit, [PHONE_A, bindingCode.code, card.commandCode]);
});

test('isolation by company, owner role, cross-company code and revocation fail closed before any decision write', async () => {
  const harness = createHarness();
  setupOwner(harness.directory, ORG_B, USER_B);
  setupOwner(harness.directory, ORG_A, USER_ADMIN, 'admin');

  const bindingA = (await bindOwner(harness, {
    organizationId: ORG_A,
    userId: USER_OWNER,
    phone: PHONE_A,
    messageId: 'msg-iso-bind-a',
  })).binding;
  const bindingB = (await bindOwner(harness, {
    organizationId: ORG_B,
    userId: USER_B,
    phone: PHONE_B,
    messageId: 'msg-iso-bind-b',
  })).binding;

  await assert.rejects(
    harness.adapter.createApprovalCard({
      organizationId: ORG_A,
      bindingId: bindingB.bindingId,
      proposal: proposal(),
    }),
    isCode('cross-organization-forbidden'),
  );

  const cardA = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bindingA.bindingId,
    proposal: proposal(),
  });

  await assert.rejects(
    harness.adapter.decideFromMessage({
      messageId: 'msg-iso-cross',
      fromPhone: PHONE_B,
      kind: 'text',
      text: `APROVAR ${cardA.commandCode}`,
    }),
    isCode('cross-organization-forbidden'),
  );
  assert.equal(harness.decider.readDecision({ organizationId: ORG_A, proposalId: PROPOSAL_1 }), null);

  harness.directory.setMembership({ organizationId: ORG_A, userId: USER_OWNER, role: 'admin', active: true });
  await assert.rejects(
    harness.adapter.decideFromMessage({
      messageId: 'msg-iso-downgraded',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `APROVAR ${cardA.commandCode}`,
    }),
    isCode('owner-role-required'),
  );
  assert.equal(harness.decider.readDecision({ organizationId: ORG_A, proposalId: PROPOSAL_1 }), null);
  harness.directory.setMembership({ organizationId: ORG_A, userId: USER_OWNER, role: 'owner', active: true });

  const approved = await harness.adapter.decideFromMessage({
    messageId: 'msg-iso-owner-restored',
    fromPhone: PHONE_A,
    kind: 'text',
    text: `APROVAR ${cardA.commandCode}`,
  });
  assert.equal(approved.status, 'simulated-approved-not-sent');

  const cardA2 = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bindingA.bindingId,
    proposal: proposal({ proposalId: PROPOSAL_2, exactText: EXACT_TEXT_2 }),
  });

  await assert.rejects(
    harness.adapter.revokeBinding({
      organizationId: ORG_B,
      bindingId: bindingA.bindingId,
      actorUserId: USER_B,
    }),
    isCode('cross-organization-forbidden'),
  );
  await assert.rejects(
    harness.adapter.revokeBinding({
      organizationId: ORG_A,
      bindingId: bindingA.bindingId,
      actorUserId: USER_ADMIN,
    }),
    isCode('owner-role-required'),
  );

  const revoked = await harness.adapter.revokeBinding({
    organizationId: ORG_A,
    bindingId: bindingA.bindingId,
    actorUserId: USER_OWNER,
  });
  assert.equal(revoked.binding.status, 'revoked');
  assert.equal(revoked.binding.revokedAt, NOW);
  assert.equal(revoked.alreadyRevoked, false);
  const revokedAgain = await harness.adapter.revokeBinding({
    organizationId: ORG_A,
    bindingId: bindingA.bindingId,
    actorUserId: USER_OWNER,
  });
  assert.equal(revokedAgain.alreadyRevoked, true);

  await assert.rejects(
    harness.adapter.decideFromMessage({
      messageId: 'msg-iso-revoked',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `APROVAR ${cardA2.commandCode}`,
    }),
    isCode('binding-revoked'),
  );
  assert.equal(harness.decider.readDecision({ organizationId: ORG_A, proposalId: PROPOSAL_2 }), null);
  await assert.rejects(
    harness.adapter.createApprovalCard({
      organizationId: ORG_A,
      bindingId: bindingA.bindingId,
      proposal: proposal({ proposalId: PROPOSAL_2 }),
    }),
    isCode('binding-revoked'),
  );

  harness.directory.setUserActive(USER_B, false);
  await assert.rejects(
    harness.adapter.decideFromMessage({
      messageId: 'msg-iso-user-inactive',
      fromPhone: PHONE_B,
      kind: 'text',
      text: 'APROVAR C999-9999',
    }),
    isCode('user-not-active'),
  );
  assertNoLeak(harness.audit, [PHONE_A, PHONE_B, cardA.commandCode, cardA2.commandCode]);
});

test('simulated approval preserves exact UTF-8 text, makes no network call and audits without text/code/full phone', async () => {
  const harness = createHarness();
  const bound = await bindOwner(harness, {
    organizationId: ORG_A,
    userId: USER_OWNER,
    phone: PHONE_A,
    messageId: 'msg-approve-bind',
  });
  const card = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bound.binding.bindingId,
    proposal: proposal(),
  });
  const expectedHash = `sha256:${createHash('sha256').update(EXACT_TEXT, 'utf8').digest('hex')}`;
  assert.equal(card.exactText, EXACT_TEXT);
  assert.equal(card.payloadHash, expectedHash);
  assert.equal(card.characterCount, Array.from(EXACT_TEXT).length);
  assert.equal(Date.parse(card.expiresAt) - Date.parse(NOW), OWNER_WHATSAPP_DECISION_CODE_TTL_MS);
  assert.match(card.commandCode, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  const outboxBefore = harness.simulatedProvider!.readOutbox().length;
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('network must not be used in phase 1');
  }) as typeof fetch;
  try {
    const result = await harness.adapter.decideFromMessage({
      messageId: 'msg-approve-0001',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `APROVAR ${card.commandCode}`,
    });
    assert.equal(result.status, 'simulated-approved-not-sent');
    assert.equal(result.decision, 'approved');
    assert.equal(result.realSend, false);
    assert.equal(result.alreadyDecided, false);
    assert.equal(result.replayed, false);
    assert.equal(result.exactText, EXACT_TEXT);
    assert.equal(result.payloadHash, expectedHash);
    assert.equal(fetchCalls, 0);
    assert.equal(JSON.stringify(result).includes('providerMessageId'), false);
    assert.equal(JSON.stringify(result).includes('sim-owner-msg'), false);

    const decision = harness.decider.readDecision({ organizationId: ORG_A, proposalId: PROPOSAL_1 });
    assert.equal(decision?.decision, 'approved');
    assert.equal(decision?.realSend, false);
    assert.equal(decision?.exactText, EXACT_TEXT);
    assert.equal(harness.simulatedProvider!.readOutbox().length, outboxBefore + 1);

    const auditEvent = harness.audit.at(-1);
    assert.equal(auditEvent?.action, 'owner-channel.decision-simulated');
    assert.equal(auditEvent?.outcome, 'simulated');
    assert.equal(auditEvent?.detail?.realSend, false);
    assert.equal(auditEvent?.detail?.payloadHash, expectedHash);
    assert.equal(auditEvent?.detail?.characterCount, Array.from(EXACT_TEXT).length);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assertNoLeak(harness.audit, [PHONE_A, card.commandCode, EXACT_TEXT, 'Seu pedido foi separado']);
});

test('simulated rejection never sends, and already-decided proposals return idempotent already-decided', async () => {
  const harness = createHarness();
  const bound = await bindOwner(harness, {
    organizationId: ORG_A,
    userId: USER_OWNER,
    phone: PHONE_A,
    messageId: 'msg-reject-bind',
  });

  const card1 = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bound.binding.bindingId,
    proposal: proposal(),
  });
  const rejected = await harness.adapter.decideFromMessage({
    messageId: 'msg-reject-0001',
    fromPhone: PHONE_A,
    kind: 'text',
    text: `RECUSAR ${card1.commandCode}`,
  });
  assert.equal(rejected.status, 'simulated-rejected-not-sent');
  assert.equal(rejected.decision, 'rejected');
  assert.equal(rejected.realSend, false);
  assert.equal(rejected.exactText, EXACT_TEXT);
  assert.equal(harness.decider.readDecision({ organizationId: ORG_A, proposalId: PROPOSAL_1 })?.decision, 'rejected');

  const outboxAfterReject = harness.simulatedProvider!.readOutbox().length;
  const card2 = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bound.binding.bindingId,
    proposal: proposal(),
  });
  const approveAfterReject = await harness.adapter.decideFromMessage({
    messageId: 'msg-reject-0002',
    fromPhone: PHONE_A,
    kind: 'text',
    text: `APROVAR ${card2.commandCode}`,
  });
  assert.equal(approveAfterReject.status, 'already-decided');
  assert.equal(approveAfterReject.decision, 'rejected');
  assert.equal(approveAfterReject.alreadyDecided, true);
  assert.equal(approveAfterReject.realSend, false);
  assert.equal(harness.decider.readDecision({ organizationId: ORG_A, proposalId: PROPOSAL_1 })?.decision, 'rejected');
  assert.equal(harness.simulatedProvider!.readOutbox().length, outboxAfterReject);
  assert.equal(harness.audit.at(-1)?.action, 'owner-channel.decision-blocked');
  assert.equal(harness.audit.at(-1)?.detail?.reason, 'already-decided');

  const card3 = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bound.binding.bindingId,
    proposal: proposal({ proposalId: PROPOSAL_2, exactText: EXACT_TEXT_2 }),
  });
  const external = await harness.decider.approve(approvalRequest({
    proposalId: PROPOSAL_2,
    payloadHash: card3.payloadHash,
    exactText: EXACT_TEXT_2,
    channelBindingId: bound.binding.bindingId,
    inboundMessageId: 'app-decision-0001',
  }));
  assert.equal(external.alreadyDecided, false);
  const outboxAfterExternal = harness.simulatedProvider!.readOutbox().length;
  const appWins = await harness.adapter.decideFromMessage({
    messageId: 'msg-app-wins',
    fromPhone: PHONE_A,
    kind: 'text',
    text: `RECUSAR ${card3.commandCode}`,
  });
  assert.equal(appWins.status, 'already-decided');
  assert.equal(appWins.decision, 'approved');
  assert.equal(appWins.alreadyDecided, true);
  assert.equal(appWins.exactText, EXACT_TEXT_2);
  assert.equal(harness.simulatedProvider!.readOutbox().length, outboxAfterExternal);
  assertNoLeak(harness.audit, [PHONE_A, card1.commandCode, card2.commandCode, card3.commandCode, EXACT_TEXT, EXACT_TEXT_2]);
});

test('replay is idempotent while code reuse, expiry and a newer proposal version fail closed', async () => {
  const harness = createHarness();
  const bound = await bindOwner(harness, {
    organizationId: ORG_A,
    userId: USER_OWNER,
    phone: PHONE_A,
    messageId: 'msg-idem-bind',
  });

  const card1 = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bound.binding.bindingId,
    proposal: proposal(),
  });
  const firstMessage = {
    messageId: 'msg-idem-0001',
    fromPhone: PHONE_A,
    kind: 'text' as const,
    text: `APROVAR ${card1.commandCode}`,
  };
  const first = await harness.adapter.decideFromMessage(firstMessage);
  assert.equal(first.status, 'simulated-approved-not-sent');
  assert.equal(first.replayed, false);
  const outboxAfterFirst = harness.simulatedProvider!.readOutbox().length;

  const replay = await harness.adapter.decideFromMessage(firstMessage);
  assert.equal(replay.status, 'simulated-approved-not-sent');
  assert.equal(replay.replayed, true);
  assert.equal(replay.exactText, EXACT_TEXT);
  assert.equal(harness.simulatedProvider!.readOutbox().length, outboxAfterFirst);
  assert.equal(harness.audit.at(-1)?.action, 'owner-channel.command-replayed');

  await assert.rejects(
    harness.adapter.decideFromMessage({ ...firstMessage, messageId: 'msg-idem-0002' }),
    isCode('approval-code-already-used'),
  );

  const card2 = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bound.binding.bindingId,
    proposal: proposal({ proposalId: PROPOSAL_2 }),
  });
  harness.advance(OWNER_WHATSAPP_DECISION_CODE_TTL_MS + 1);
  await assert.rejects(
    harness.adapter.decideFromMessage({
      messageId: 'msg-idem-expired',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `APROVAR ${card2.commandCode}`,
    }),
    isCode('approval-code-expired'),
  );
  assert.equal(harness.decider.readDecision({ organizationId: ORG_A, proposalId: PROPOSAL_2 }), null);

  const card3 = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bound.binding.bindingId,
    proposal: proposal({ proposalId: PROPOSAL_2, proposalVersion: VERSION_1, exactText: EXACT_TEXT }),
  });
  const card4 = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bound.binding.bindingId,
    proposal: proposal({ proposalId: PROPOSAL_2, proposalVersion: VERSION_2, exactText: EXACT_TEXT_2 }),
  });
  assert.equal(harness.audit.some((event) => event.action === 'owner-channel.approval-card-superseded'), true);
  await assert.rejects(
    harness.adapter.decideFromMessage({
      messageId: 'msg-idem-superseded',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `APROVAR ${card3.commandCode}`,
    }),
    isCode('approval-code-superseded'),
  );
  const current = await harness.adapter.decideFromMessage({
    messageId: 'msg-idem-current',
    fromPhone: PHONE_A,
    kind: 'text',
    text: `APROVAR ${card4.commandCode}`,
  });
  assert.equal(current.status, 'simulated-approved-not-sent');
  assert.equal(current.exactText, EXACT_TEXT_2);
  assert.equal(harness.decider.readDecision({ organizationId: ORG_A, proposalId: PROPOSAL_2 })?.exactText, EXACT_TEXT_2);
  assertNoLeak(harness.audit, [
    PHONE_A,
    card1.commandCode,
    card2.commandCode,
    card3.commandCode,
    card4.commandCode,
    EXACT_TEXT,
    EXACT_TEXT_2,
  ]);
});

test('negatives reject malformed commands, non-text/reaction/group messages, unbound numbers and invalid card payloads', async () => {
  const harness = createHarness();
  const bound = await bindOwner(harness, {
    organizationId: ORG_A,
    userId: USER_OWNER,
    phone: PHONE_A,
    messageId: 'msg-neg-bind',
  });
  const card = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bound.binding.bindingId,
    proposal: proposal(),
  });
  const outboxBefore = harness.simulatedProvider!.readOutbox().length;

  const invalidMessages: Array<{
    message: Parameters<typeof harness.adapter.decideFromMessage>[0];
    code: string;
  }> = [
    { message: { messageId: 'bad id', fromPhone: PHONE_A, kind: 'text', text: `APROVAR ${card.commandCode}` }, code: 'invalid-message' },
    { message: { messageId: 'msg-neg-phone', fromPhone: '5511900000001', kind: 'text', text: `APROVAR ${card.commandCode}` }, code: 'invalid-phone' },
    { message: { messageId: 'msg-neg-group', fromPhone: PHONE_A, kind: 'text', text: `APROVAR ${card.commandCode}`, isGroup: true }, code: 'group-not-allowed' },
    { message: { messageId: 'msg-neg-audio', fromPhone: PHONE_A, kind: 'audio', text: `APROVAR ${card.commandCode}` }, code: 'unsupported-message-kind' },
    { message: { messageId: 'msg-neg-reaction', fromPhone: PHONE_A, kind: 'reaction', text: '👍' }, code: 'unsupported-message-kind' },
  ];
  for (const item of invalidMessages) {
    await assert.rejects(harness.adapter.decideFromMessage(item.message), isCode(item.code));
  }

  const commandTexts = [
    'Ok',
    'pode',
    '👍',
    `aprovar ${card.commandCode}`,
    `APROVAR  ${card.commandCode}`,
    `APROVAR ${card.commandCode} extra`,
    `APROVAR ${card.commandCode.toLowerCase()}`,
    'APROVAR C999-9999',
  ];
  for (let index = 0; index < commandTexts.length; index += 1) {
    const fromPhone = `+55119000001${String(index).padStart(2, '0')}`;
    const expected = commandTexts[index] === 'APROVAR C999-9999' ? 'unbound-number' : 'invalid-command';
    await assert.rejects(
      harness.adapter.decideFromMessage({
        messageId: `msg-neg-command-${index}`,
        fromPhone,
        kind: 'text',
        text: commandTexts[index] as string,
      }),
      isCode(expected),
    );
  }

  await assert.rejects(
    harness.adapter.decideFromMessage({
      messageId: 'msg-neg-unknown-code',
      fromPhone: PHONE_A,
      kind: 'text',
      text: 'APROVAR C999-9999',
    }),
    isCode('approval-code-invalid'),
  );

  const tooLong = 'x'.repeat(OWNER_WHATSAPP_MAX_CARD_TEXT_LENGTH + 1);
  const invalidCards: Array<{ proposal: Parameters<typeof harness.adapter.createApprovalCard>[0]['proposal']; code: string }> = [
    { proposal: proposal({ exactText: tooLong }), code: 'text-too-long' },
    { proposal: proposal({ exactText: '' }), code: 'invalid-payload' },
    { proposal: proposal({ exactText: 'texto\u0000nulo' }), code: 'invalid-payload' },
    { proposal: proposal({ proposalVersion: 'v1' }), code: 'invalid-payload' },
    { proposal: proposal({ recipientMasked: '' }), code: 'invalid-payload' },
    { proposal: proposal({ proposalId: '../fora' }), code: 'invalid-payload' },
  ];
  for (const item of invalidCards) {
    await assert.rejects(
      harness.adapter.createApprovalCard({
        organizationId: ORG_A,
        bindingId: bound.binding.bindingId,
        proposal: item.proposal,
      }),
      isCode(item.code),
    );
  }
  await assert.rejects(
    harness.adapter.createApprovalCard({
      organizationId: ORG_A,
      bindingId: 'obind-desconhecido',
      proposal: proposal(),
    }),
    isCode('binding-not-found'),
  );
  await assert.rejects(
    harness.adapter.revokeBinding({ organizationId: ORG_A, bindingId: 'obind-desconhecido', actorUserId: USER_OWNER }),
    isCode('binding-not-found'),
  );

  assert.equal(harness.decider.readDecision({ organizationId: ORG_A, proposalId: PROPOSAL_1 }), null);
  assert.equal(harness.simulatedProvider!.readOutbox().length, outboxBefore);
  assertNoLeak(harness.audit, [PHONE_A, card.commandCode, EXACT_TEXT, tooLong]);
});

test('decider uncertainty fails closed without automatic retry and keeps the code unusable', async () => {
  const directory = createSimulatedOwnerChannelDirectory();
  setupOwner(directory, ORG_A, USER_OWNER);
  let currentNow = NOW;
  let idCounter = 0;
  let codeCounter = 0;
  const provider = createSimulatedOwnerWhatsappProvider({ now: () => currentNow });
  const audit: OwnerChannelAuditEvent[] = [];
  let approveCalls = 0;
  const failingDecider: OwnerApprovalDecider = {
    async approve() {
      approveCalls += 1;
      throw new Error('simulated canonical decider outage');
    },
    async reject(): Promise<OwnerApprovalDeciderOutcome> {
      throw new Error('not used');
    },
  };
  const adapter = createOwnerWhatsappChannelAdapter({
    audit: (event) => { audit.push(event); },
    provider,
    decider: failingDecider,
    directory,
    now: () => currentNow,
    generateId: () => `fail-${String(++idCounter).padStart(4, '0')}`,
    generateCode: () => `F${String(++codeCounter).padStart(3, '0')}-0000`,
  });
  const bindingCode = await adapter.createBindingCode({ organizationId: ORG_A, userId: USER_OWNER });
  const bound = await adapter.bindFromMessage({
    messageId: 'msg-fail-decider-bind',
    fromPhone: PHONE_A,
    kind: 'text',
    text: `CONECTAR ${bindingCode.code}`,
  });
  const card = await adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bound.binding.bindingId,
    proposal: proposal(),
  });
  const outboxBefore = provider.readOutbox().length;
  await assert.rejects(
    adapter.decideFromMessage({
      messageId: 'msg-fail-decider-1',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `APROVAR ${card.commandCode}`,
    }),
    isCode('decision-uncertain'),
  );
  assert.equal(approveCalls, 1);
  assert.equal(provider.readOutbox().length, outboxBefore);
  assert.equal(audit.at(-1)?.action, 'owner-channel.command-denied');
  assert.equal(audit.at(-1)?.detail?.reason, 'decision-uncertain');

  await assert.rejects(
    adapter.decideFromMessage({
      messageId: 'msg-fail-decider-2',
      fromPhone: PHONE_A,
      kind: 'text',
      text: `APROVAR ${card.commandCode}`,
    }),
    isCode('decision-uncertain'),
  );
  assert.equal(approveCalls, 1);
  assertNoLeak(audit, [PHONE_A, bindingCode.code, card.commandCode, EXACT_TEXT]);
  currentNow = new Date(Date.parse(currentNow) + 1).toISOString();
});

test('transport provider is replaceable, idempotent by key and never exposed through adapter views', async () => {
  const sent: Array<{ toPhone: string; text: string; idempotencyKey: string }> = [];
  const provider: OwnerWhatsappTransportProvider = {
    name: 'custom-test-provider',
    async sendServiceMessage(input) {
      sent.push({ toPhone: input.toPhone, text: input.text, idempotencyKey: input.idempotencyKey });
      return { providerMessageId: `custom-ref-${sent.length}`, simulated: true };
    },
  };
  const harness = createHarness({ provider });
  const bound = await bindOwner(harness, {
    organizationId: ORG_A,
    userId: USER_OWNER,
    phone: PHONE_A,
    messageId: 'msg-custom-bind',
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.idempotencyKey, `owner-channel:binding:${bound.binding.bindingId}`);
  assert.equal(JSON.stringify(bound).includes('custom-ref'), false);

  const card = await harness.adapter.createApprovalCard({
    organizationId: ORG_A,
    bindingId: bound.binding.bindingId,
    proposal: proposal(),
  });
  const result = await harness.adapter.decideFromMessage({
    messageId: 'msg-custom-decide',
    fromPhone: PHONE_A,
    kind: 'text',
    text: `APROVAR ${card.commandCode}`,
  });
  assert.equal(result.realSend, false);
  assert.equal(sent.length, 2);
  assert.equal(JSON.stringify(result).includes('custom-ref'), false);
  assertNoLeak(harness.audit, [PHONE_A, card.commandCode, EXACT_TEXT, 'custom-ref']);
});
