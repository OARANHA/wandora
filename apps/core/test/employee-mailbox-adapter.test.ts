import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createEmployeeMailboxAdapter,
  createEmployeeMailboxAdapterFromEnv,
  createSimulatedEmployeeMailboxProvider,
  resolveEmployeeMailboxConfig,
} from '../src/employee-mailbox/adapter.js';
import {
  EMPLOYEE_MAILBOX_MAX_PREVIEW_LENGTH,
  EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE,
  EmployeeMailboxError,
  type EmployeeMailboxAuditEvent,
  type EmployeeMailboxProvider,
  type MailboxMessageView,
  type SendApprovalInput,
} from '../src/employee-mailbox/contracts.js';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const EMP_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EMP_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = '2026-12-28T10:40:00.000Z';
const OVERSIZE_PREVIEW_LENGTH = 300;

function createHarness(options: {
  env?: Record<string, string | undefined>;
  provider?: EmployeeMailboxProvider;
} = {}) {
  let counter = 0;
  const generateId = (): string => `id-${String(++counter).padStart(4, '0')}`;
  const now = (): string => NOW;
  const audit: EmployeeMailboxAuditEvent[] = [];
  const sink = (event: EmployeeMailboxAuditEvent): void => {
    audit.push(event);
  };
  const adapter = options.provider
    ? createEmployeeMailboxAdapter({ audit: sink, provider: options.provider, now, generateId })
    : createEmployeeMailboxAdapterFromEnv(options.env ?? {
      WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true',
      WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'simulated',
    }, { audit: sink, now, generateId });
  return { adapter, audit, generateId };
}

function ownerApproval(overrides: Partial<SendApprovalInput> & { intentionId: string; payloadHash: string }): SendApprovalInput {
  return {
    approvalId: 'apr-owner-0001',
    organizationId: ORG_A,
    approverUserId: 'user-owner-0001',
    approverRole: 'owner',
    payloadVersion: 'v1',
    approvedAt: NOW,
    ...overrides,
  };
}

const isCode = (code: string) => (error: unknown): boolean =>
  error instanceof EmployeeMailboxError && error.code === code;

test('phase 1 config is opt-in, rejects credentials in Core env and fails closed for any real provider', async () => {
  assert.deepEqual(resolveEmployeeMailboxConfig({}), { state: 'disabled' });
  assert.deepEqual(
    resolveEmployeeMailboxConfig({ WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'false' }),
    { state: 'disabled' },
  );
  assert.deepEqual(
    resolveEmployeeMailboxConfig({ WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true' }),
    { state: 'provider-not-configured', reason: 'missing-provider' },
  );
  assert.deepEqual(
    resolveEmployeeMailboxConfig({
      WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true',
      WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'agentmail',
    }),
    { state: 'provider-not-configured', reason: 'agentmail-disabled' },
  );
  assert.throws(
    () => resolveEmployeeMailboxConfig({ WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'yes' }),
    /employee_mailbox_enabled_invalid/,
  );
  assert.throws(
    () => resolveEmployeeMailboxConfig({
      WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true',
      WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'simulated',
      WANDORA_EMPLOYEE_MAILBOX_API_KEY: 'synthetic-value-must-be-rejected',
    }),
    /employee_mailbox_secret_in_env_forbidden/,
  );

  for (const env of [
    {},
    { WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true' },
    { WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true', WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'agentmail' },
  ]) {
    const { adapter, audit } = createHarness({ env });
    await assert.rejects(
      adapter.provisionSimulatedMailbox({ organizationId: ORG_A, employeeId: EMP_A, localPart: 'ana' }),
      isCode(env.WANDORA_EMPLOYEE_MAILBOX_ENABLED === 'true' ? 'provider-not-configured' : 'provider-disabled'),
    );
    await assert.rejects(
      adapter.getMailbox({ organizationId: ORG_A, employeeId: EMP_A }),
      isCode(env.WANDORA_EMPLOYEE_MAILBOX_ENABLED === 'true' ? 'provider-not-configured' : 'provider-disabled'),
    );
    await assert.rejects(
      adapter.readMessages({ organizationId: ORG_A, employeeId: EMP_A, mailboxId: 'mbx-any' }),
      isCode(env.WANDORA_EMPLOYEE_MAILBOX_ENABLED === 'true' ? 'provider-not-configured' : 'provider-disabled'),
    );
    assert.equal(audit.length, 3);
    assert.ok(audit.every((event) => event.action === 'mailbox.access-denied' && event.outcome === 'denied'));
  }
});

test('simulated provisioning returns a provider-neutral mailbox under the reserved .invalid domain and is idempotent', async () => {
  const { adapter, audit } = createHarness();
  const first = await adapter.provisionSimulatedMailbox({
    organizationId: ORG_A,
    employeeId: EMP_A,
    localPart: 'Ana',
  });
  assert.equal(first.reused, false);
  assert.equal(first.mailbox.address, 'ana@simulado.wandora.invalid');
  assert.equal(first.mailbox.status, 'simulated');
  assert.equal(first.mailbox.organizationId, ORG_A);
  assert.equal(first.mailbox.employeeId, EMP_A);
  assert.equal(JSON.stringify(first.mailbox).includes('sim-'), false);
  assert.equal(JSON.stringify(first.mailbox).includes('providerMailboxRef'), false);

  const second = await adapter.provisionSimulatedMailbox({
    organizationId: ORG_A,
    employeeId: EMP_A,
    localPart: 'ana',
  });
  assert.equal(second.reused, true);
  assert.equal(second.mailbox.mailboxId, first.mailbox.mailboxId);

  await assert.rejects(
    adapter.provisionSimulatedMailbox({ organizationId: ORG_A, employeeId: EMP_A, localPart: 'outra' }),
    isCode('mailbox-already-exists'),
  );
  await assert.rejects(
    adapter.provisionSimulatedMailbox({ organizationId: ORG_B, employeeId: EMP_B, localPart: 'ana' }),
    isCode('mailbox-already-exists'),
  );
  await assert.rejects(
    adapter.provisionSimulatedMailbox({ organizationId: ORG_A, employeeId: EMP_A, localPart: '../fora' }),
    isCode('invalid-payload'),
  );

  const state = await adapter.getMailbox({ organizationId: ORG_A, employeeId: EMP_A });
  assert.deepEqual(state, first.mailbox);
  assert.equal(await adapter.getMailbox({ organizationId: ORG_A, employeeId: EMP_B }), null);
  assert.deepEqual(
    audit.map((event) => event.action),
    ['mailbox.provisioned', 'mailbox.provision-reused'],
  );
  await assert.rejects(
    adapter.readMessages({
      organizationId: ORG_A,
      employeeId: EMP_A,
      mailboxId: first.mailbox.mailboxId,
      cursor: 'cursor-que-simulado-nao-pagina',
    }),
    isCode('invalid-cursor'),
  );
  const emptyRead = await adapter.readMessages({
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: first.mailbox.mailboxId,
  });
  assert.deepEqual(emptyRead, { messages: [], nextCursor: null });
  assert.equal(audit.at(-1)?.action, 'mailbox.read');
});

test('isolation holds between organizations and between employees in the same organization', async () => {
  const { adapter, audit } = createHarness();
  const orgAMailbox = (await adapter.provisionSimulatedMailbox({
    organizationId: ORG_A,
    employeeId: EMP_A,
    localPart: 'ana',
  })).mailbox;
  await adapter.provisionSimulatedMailbox({
    organizationId: ORG_B,
    employeeId: EMP_B,
    localPart: 'bia',
  });

  await assert.rejects(
    adapter.readMessages({ organizationId: ORG_B, employeeId: EMP_B, mailboxId: orgAMailbox.mailboxId }),
    isCode('cross-organization-forbidden'),
  );
  await assert.rejects(
    adapter.readMessages({ organizationId: ORG_A, employeeId: EMP_B, mailboxId: orgAMailbox.mailboxId }),
    isCode('mailbox-not-in-scope'),
  );
  await assert.rejects(
    adapter.readMessages({ organizationId: ORG_A, employeeId: EMP_A, mailboxId: 'mbx-desconhecida' }),
    isCode('mailbox-not-found'),
  );

  const intention = await adapter.createSendIntention({
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: orgAMailbox.mailboxId,
    to: 'cliente@example.invalid',
    subject: 'Retorno',
    text: 'Mensagem congelada para aprovação.',
    idempotencyKey: 'idem-isolation-0001',
  });
  await assert.rejects(
    adapter.confirmSend({
      organizationId: ORG_B,
      employeeId: EMP_B,
      intentionId: intention.intentionId,
      approval: ownerApproval({ intentionId: intention.intentionId, payloadHash: intention.payloadHash }),
    }),
    isCode('cross-organization-forbidden'),
  );
  await assert.rejects(
    adapter.confirmSend({
      organizationId: ORG_A,
      employeeId: EMP_A,
      intentionId: intention.intentionId,
      approval: ownerApproval({
        intentionId: intention.intentionId,
        payloadHash: intention.payloadHash,
        organizationId: ORG_B,
      }),
    }),
    isCode('cross-organization-forbidden'),
  );

  const denied = audit.filter((event) => event.action === 'mailbox.access-denied');
  assert.ok(denied.some((event) => event.detail?.reason === 'cross-organization-forbidden'));
  assert.ok(audit.every((event) => event.detail?.reason !== 'synthetic-secret'));
});

test('reading forwards limits to a replaceable provider, caps results, audits and bounds previews', async () => {
  const messages: MailboxMessageView[] = Array.from({ length: 30 }, (_, index) => ({
    messageId: `m-${index}`,
    direction: index % 2 === 0 ? 'inbound' : 'outbound',
    from: 'cliente@example.invalid',
    to: ['ana@simulado.wandora.invalid'],
    subject: `Assunto ${index}`,
    receivedAt: NOW,
    previewText: 'x'.repeat(OVERSIZE_PREVIEW_LENGTH),
  }));
  let readCalls = 0;
  let lastCursor: string | undefined;
  const provider: EmployeeMailboxProvider = {
    name: 'custom-test-provider',
    async provisionMailbox(input) {
      return { providerMailboxRef: `custom-${input.address}`, address: input.address };
    },
    async findMailboxByAddress() {
      return null;
    },
    async readMessages(input) {
      readCalls += 1;
      lastCursor = input.cursor;
      assert.equal(input.providerMailboxRef, 'custom-ana@simulado.wandora.invalid');
      return { messages: messages.slice(0, input.limit), nextCursor: 'next-page-0001' };
    },
    async deliverMessage() {
      throw new Error('not used in read test');
    },
  };
  const { adapter, audit } = createHarness({ provider });
  const mailbox = (await adapter.provisionSimulatedMailbox({
    organizationId: ORG_A,
    employeeId: EMP_A,
    localPart: 'ana',
  })).mailbox;

  const defaultRead = await adapter.readMessages({
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: mailbox.mailboxId,
  });
  assert.equal(defaultRead.messages.length, 20);
  assert.equal(defaultRead.nextCursor, 'next-page-0001');
  assert.equal(defaultRead.messages[0]?.previewText.length, EMPLOYEE_MAILBOX_MAX_PREVIEW_LENGTH);

  const cappedRead = await adapter.readMessages({
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: mailbox.mailboxId,
    limit: 50,
  });
  assert.equal(cappedRead.messages.length, 30);
  assert.equal(readCalls, 2);

  const pagedRead = await adapter.readMessages({
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: mailbox.mailboxId,
    limit: 5,
    cursor: 'page-0002',
  });
  assert.equal(pagedRead.messages.length, 5);
  assert.equal(lastCursor, 'page-0002');
  assert.equal(readCalls, 3);

  await assert.rejects(
    adapter.readMessages({ organizationId: ORG_A, employeeId: EMP_A, mailboxId: mailbox.mailboxId, limit: 51 }),
    isCode('read-limit-exceeded'),
  );
  await assert.rejects(
    adapter.readMessages({ organizationId: ORG_A, employeeId: EMP_A, mailboxId: mailbox.mailboxId, limit: 0 }),
    isCode('invalid-payload'),
  );
  assert.equal(readCalls, 3);

  const reads = audit.filter((event) => event.action === 'mailbox.read');
  assert.equal(reads.length, 3);
  assert.deepEqual(reads[0]?.detail, { limit: 20, returned: 20 });
  assert.deepEqual(reads[1]?.detail, { limit: 50, returned: 30 });
  assert.deepEqual(reads[2]?.detail, { limit: 5, returned: 5 });
  const denied = audit.filter((event) => event.action === 'mailbox.access-denied');
  assert.ok(denied.some((event) => event.detail?.reason === 'read-limit-exceeded'));
});

test('send intention is frozen and never leaves without owner approval matching exact version and hash', async () => {
  let deliverCalls = 0;
  let deliveredIdempotencyKey = '';
  const provider: EmployeeMailboxProvider = {
    name: 'custom-provider',
    async provisionMailbox(input) {
      return { providerMailboxRef: 'custom-ref-0001', address: input.address };
    },
    async findMailboxByAddress() {
      return null;
    },
    async readMessages() {
      return { messages: [], nextCursor: null };
    },
    async deliverMessage(input) {
      deliverCalls += 1;
      deliveredIdempotencyKey = input.idempotencyKey;
      assert.equal(input.to, 'cliente@example.invalid');
      assert.equal(input.subject, 'Proposta revisada');
      assert.equal(
        input.text,
        `Texto exato que o dono aprovou.\n\n${EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE}`,
      );
      return { providerMessageId: 'provider-msg-0001' };
    },
  };
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('real network must not be used in phase 1');
  }) as typeof fetch;

  try {
    const { adapter, audit } = createHarness({ provider });
    const mailbox = (await adapter.provisionSimulatedMailbox({
      organizationId: ORG_A,
      employeeId: EMP_A,
      localPart: 'ana',
    })).mailbox;

    const intention = await adapter.createSendIntention({
      organizationId: ORG_A,
      employeeId: EMP_A,
      mailboxId: mailbox.mailboxId,
      to: 'cliente@example.invalid',
      subject: 'Proposta revisada',
      text: 'Texto exato que o dono aprovou.',
      idempotencyKey: 'idem-send-0001',
    });
    assert.equal(intention.state, 'awaiting-owner-approval');
    assert.equal(intention.version, 'v1');
    assert.equal(
      intention.text,
      `Texto exato que o dono aprovou.\n\n${EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE}`,
    );
    assert.equal(intention.text.split(EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE).length - 1, 1);
    assert.match(intention.payloadHash, /^[0-9a-f]{64}$/);
    assert.equal(deliverCalls, 0);

    await assert.rejects(
      adapter.confirmSend({ organizationId: ORG_A, employeeId: EMP_A, intentionId: intention.intentionId }),
      isCode('approval-required'),
    );
    await assert.rejects(
      adapter.confirmSend({
        organizationId: ORG_A,
        employeeId: EMP_A,
        intentionId: intention.intentionId,
        approval: ownerApproval({
          intentionId: intention.intentionId,
          payloadHash: intention.payloadHash,
          approverRole: 'admin',
        }),
      }),
      isCode('owner-approval-required'),
    );
    await assert.rejects(
      adapter.confirmSend({
        organizationId: ORG_A,
        employeeId: EMP_A,
        intentionId: intention.intentionId,
        approval: ownerApproval({ intentionId: intention.intentionId, payloadHash: 'f'.repeat(64) }),
      }),
      isCode('approval-mismatch'),
    );
    await assert.rejects(
      adapter.confirmSend({
        organizationId: ORG_A,
        employeeId: EMP_A,
        intentionId: intention.intentionId,
        approval: ownerApproval({
          intentionId: intention.intentionId,
          payloadHash: intention.payloadHash,
          payloadVersion: 'v2',
        }),
      }),
      isCode('approval-mismatch'),
    );
    await assert.rejects(
      adapter.confirmSend({
        organizationId: ORG_A,
        employeeId: EMP_A,
        intentionId: intention.intentionId,
        approval: ownerApproval({
          intentionId: 'int-outra-0001',
          payloadHash: intention.payloadHash,
        }),
      }),
      isCode('approval-mismatch'),
    );
    assert.equal(deliverCalls, 0);

    const result = await adapter.confirmSend({
      organizationId: ORG_A,
      employeeId: EMP_A,
      intentionId: intention.intentionId,
      approval: ownerApproval({ intentionId: intention.intentionId, payloadHash: intention.payloadHash }),
    });
    assert.deepEqual(result, {
      status: 'simulated-not-sent',
      intentionId: intention.intentionId,
      payloadHash: intention.payloadHash,
      approvalId: 'apr-owner-0001',
      approvedByRole: 'owner',
      realSend: false,
    });
    assert.equal(deliverCalls, 1);
    assert.equal(deliveredIdempotencyKey, `employee-mailbox:${intention.intentionId}`);
    assert.equal(fetchCalls, 0);

    await assert.rejects(
      adapter.confirmSend({
        organizationId: ORG_A,
        employeeId: EMP_A,
        intentionId: intention.intentionId,
        approval: ownerApproval({ intentionId: intention.intentionId, payloadHash: intention.payloadHash }),
      }),
      isCode('already-decided'),
    );
    assert.equal(deliverCalls, 1);

    const created = audit.find((event) => event.action === 'mailbox.send-intention-created');
    assert.equal(created?.detail?.payloadHash, intention.payloadHash);
    assert.equal(created?.detail?.recipientMasked, 'c***@***');
    const simulated = audit.find((event) => event.action === 'mailbox.send-simulated');
    assert.equal(simulated?.outcome, 'simulated');
    assert.equal(simulated?.detail?.realSend, false);
    const serializedAudit = JSON.stringify(audit);
    assert.equal(serializedAudit.includes('Texto exato que o dono aprovou'), false);
    assert.equal(serializedAudit.includes('Proposta revisada'), false);
    assert.equal(serializedAudit.includes('custom-ref-0001'), false);
    const blockedReasons = audit
      .filter((event) => event.action === 'mailbox.send-blocked')
      .map((event) => event.detail?.reason);
    assert.deepEqual(blockedReasons, [
      'approval-required',
      'owner-approval-required',
      'approval-mismatch',
      'approval-mismatch',
      'approval-mismatch',
      'already-decided',
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('idempotency reuses the same intention for the same payload and conflicts for a different payload', async () => {
  const { adapter, audit } = createHarness();
  const mailbox = (await adapter.provisionSimulatedMailbox({
    organizationId: ORG_A,
    employeeId: EMP_A,
    localPart: 'ana',
  })).mailbox;
  const base = {
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: mailbox.mailboxId,
    to: 'cliente@example.invalid',
    subject: 'Assunto',
    text: 'Corpo da mensagem.',
    idempotencyKey: 'idem-repeat-0001',
  };
  const first = await adapter.createSendIntention(base);
  const replay = await adapter.createSendIntention(base);
  assert.equal(replay.intentionId, first.intentionId);
  assert.equal(replay.payloadHash, first.payloadHash);

  await assert.rejects(
    adapter.createSendIntention({ ...base, text: 'Outro corpo da mensagem.' }),
    isCode('idempotency-conflict'),
  );
  const differentKey = await adapter.createSendIntention({ ...base, idempotencyKey: 'idem-repeat-0002' });
  assert.notEqual(differentKey.intentionId, first.intentionId);

  assert.deepEqual(
    audit.filter((event) => event.action.startsWith('mailbox.send-intention')).map((event) => event.action),
    ['mailbox.send-intention-created', 'mailbox.send-intention-replayed', 'mailbox.send-intention-created'],
  );
  assert.ok(audit.some((event) => event.action === 'mailbox.send-blocked' && event.detail?.reason === 'idempotency-conflict'));
});

test('negatives reject malformed recipients, unsupported fields, oversized payloads and invalid approvals', async () => {
  const { adapter } = createHarness();
  const mailbox = (await adapter.provisionSimulatedMailbox({
    organizationId: ORG_A,
    employeeId: EMP_A,
    localPart: 'ana',
  })).mailbox;
  const base = {
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: mailbox.mailboxId,
    to: 'cliente@example.invalid',
    subject: 'Assunto',
    text: 'Corpo da mensagem.',
    idempotencyKey: 'idem-negative-0001',
  };

  const invalidRecipients = [
    'sem-arroba',
    'cliente@example.invalid\r\nBcc: outro@example.invalid',
    'a@example.invalid, b@example.invalid',
    ' cliente@example.invalid',
    `${'a'.repeat(250)}@example.invalid`,
  ];
  for (const to of invalidRecipients) {
    await assert.rejects(adapter.createSendIntention({ ...base, to }), isCode('invalid-recipient'));
  }
  const invalidSubjects = ['', '   ', 'Assunto\ncom quebra', 'x'.repeat(999)];
  for (const subject of invalidSubjects) {
    await assert.rejects(
      adapter.createSendIntention({ ...base, subject }),
      (error: unknown) => isCode('invalid-payload')(error) || isCode('payload-too-large')(error),
    );
  }
  await assert.rejects(adapter.createSendIntention({ ...base, text: '' }), isCode('invalid-payload'));
  await assert.rejects(adapter.createSendIntention({ ...base, text: 'com\u0000nulo' }), isCode('invalid-payload'));
  await assert.rejects(
    adapter.createSendIntention({ ...base, text: 'x'.repeat(20_001) }),
    isCode('payload-too-large'),
  );
  await assert.rejects(
    adapter.createSendIntention({ ...base, idempotencyKey: 'chave com espaço' }),
    isCode('invalid-payload'),
  );

  const withAttachments = { ...base, attachments: ['arquivo.pdf'] };
  await assert.rejects(adapter.createSendIntention(withAttachments), isCode('unsupported-feature'));
  const withCc = { ...base, cc: ['outro@example.invalid'] };
  await assert.rejects(adapter.createSendIntention(withCc), isCode('unsupported-feature'));

  await assert.rejects(
    adapter.createSendIntention({ ...base, organizationId: 'inválido' }),
    isCode('invalid-scope'),
  );
  const intention = await adapter.createSendIntention(base);
  await assert.rejects(
    adapter.confirmSend({
      organizationId: ORG_A,
      employeeId: EMP_A,
      intentionId: 'int-desconhecida',
      approval: ownerApproval({ intentionId: 'int-desconhecida', payloadHash: intention.payloadHash }),
    }),
    isCode('intention-not-found'),
  );
  await assert.rejects(
    adapter.confirmSend({
      organizationId: ORG_A,
      employeeId: EMP_A,
      intentionId: intention.intentionId,
      approval: ownerApproval({
        intentionId: intention.intentionId,
        payloadHash: intention.payloadHash,
        approvedAt: 'não-é-data',
      }),
    }),
    isCode('approval-mismatch'),
  );
});

test('simulated provider keeps outbound state in memory and never exposes provider refs through the adapter view', async () => {
  const provider = createSimulatedEmployeeMailboxProvider({
    now: () => NOW,
    generateId: (() => {
      let index = 0;
      return () => `p-${String(++index)}`;
    })(),
  });
  const { adapter, audit } = createHarness({ provider });
  const mailbox = (await adapter.provisionSimulatedMailbox({
    organizationId: ORG_A,
    employeeId: EMP_A,
    localPart: 'ana',
  })).mailbox;
  const intention = await adapter.createSendIntention({
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: mailbox.mailboxId,
    to: 'cliente@example.invalid',
    subject: 'Teste simulado',
    text: 'Nada sai de verdade.',
    idempotencyKey: 'idem-simulated-0001',
  });
  const result = await adapter.confirmSend({
    organizationId: ORG_A,
    employeeId: EMP_A,
    intentionId: intention.intentionId,
    approval: ownerApproval({ intentionId: intention.intentionId, payloadHash: intention.payloadHash }),
  });
  assert.equal(result.realSend, false);

  const read = await adapter.readMessages({
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: mailbox.mailboxId,
  });
  assert.equal(read.messages.length, 1);
  assert.equal(read.messages[0]?.direction, 'outbound');
  assert.equal(read.messages[0]?.subject, 'Teste simulado');
  assert.equal(
    read.messages[0]?.previewText,
    `Nada sai de verdade.\n\n${EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE}`,
  );
  assert.equal(JSON.stringify(read).includes('providerMailboxRef'), false);
  assert.ok(audit.some((event) => event.action === 'mailbox.send-simulated'));
});
