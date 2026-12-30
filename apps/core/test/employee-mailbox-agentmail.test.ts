import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createEmployeeMailboxAdapterFromEnv,
  resolveEmployeeMailboxConfig,
} from '../src/employee-mailbox/adapter.js';
import {
  AGENTMAIL_API_BASE_URL,
  createAgentMailEmployeeMailboxProvider,
  type AgentMailTransport,
  type AgentMailTransportRequest,
  type AgentMailTransportResponse,
} from '../src/employee-mailbox/agentmail-provider.js';
import {
  EMPLOYEE_MAILBOX_MAX_PREVIEW_LENGTH,
  EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE,
  EmployeeMailboxError,
  type EmployeeMailboxAuditEvent,
  type SendApprovalInput,
} from '../src/employee-mailbox/contracts.js';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const EMP_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EMP_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = '2026-12-30T04:04:00.000Z';
const SYNTHETIC_TOKEN = 'am_synthetic_test_token_not_real_0001';
const INBOX_REF = 'inbox-private-ref-0001';
const INBOX_ADDRESS = 'ana@agentmail.to';
const CLIENT_EMAIL = 'cliente.secreto@example.invalid';
const SECRET_SUBJECT = 'Assunto confidencial do cliente';
const SECRET_BODY = 'Corpo privado que nunca deve entrar na auditoria.';

type CapturedRequest = {
  request: AgentMailTransportRequest;
  parsedBody: Record<string, unknown> | null;
};

const jsonResponse = (status: number, body: unknown): AgentMailTransportResponse => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
});

function createFakeTransport(handler: (captured: CapturedRequest) => AgentMailTransportResponse | Promise<AgentMailTransportResponse>) {
  const captured: CapturedRequest[] = [];
  const transport: AgentMailTransport = async (request) => {
    let parsedBody: Record<string, unknown> | null = null;
    if (request.body !== null) parsedBody = JSON.parse(request.body) as Record<string, unknown>;
    const entry: CapturedRequest = { request, parsedBody };
    captured.push(entry);
    return handler(entry);
  };
  return { transport, captured };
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

const baseEnv: Record<string, string> = {
  WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true',
  WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'agentmail',
  WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_ENABLED: 'true',
};

function createAgentMailHarness(options: {
  env?: Record<string, string | undefined>;
  sendEnabled?: boolean;
  transport: AgentMailTransport;
  credential?: (organizationId: string) => string | null | Promise<string | null>;
  withCredential?: boolean;
}) {
  let counter = 0;
  const generateId = (): string => `id-${String(++counter).padStart(4, '0')}`;
  const audit: EmployeeMailboxAuditEvent[] = [];
  const sink = (event: EmployeeMailboxAuditEvent): void => {
    audit.push(event);
  };
  const env = options.env ?? {
    ...baseEnv,
    WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SEND_ENABLED: options.sendEnabled ? 'true' : 'false',
  };
  const adapter = createEmployeeMailboxAdapterFromEnv(env, {
    audit: sink,
    now: () => NOW,
    generateId,
    ...(options.withCredential === false
      ? {}
      : {
          resolveAgentMailCredential: (scope) => (options.credential ?? (() => SYNTHETIC_TOKEN))(scope.organizationId),
        }),
    agentMailTransport: options.transport,
  });
  return { adapter, audit };
}

test('agentmail configuration is disabled by default, fail-closed and rejects credentials in Core env', async () => {
  assert.deepEqual(resolveEmployeeMailboxConfig({}), { state: 'disabled' });
  assert.deepEqual(
    resolveEmployeeMailboxConfig({
      WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true',
      WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'agentmail',
    }),
    { state: 'provider-not-configured', reason: 'agentmail-disabled' },
  );
  assert.deepEqual(
    resolveEmployeeMailboxConfig({
      WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true',
      WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'agentmail',
      WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_ENABLED: 'true',
    }),
    { state: 'configured', provider: 'agentmail', sendEnabled: false },
  );
  assert.deepEqual(
    resolveEmployeeMailboxConfig({
      ...baseEnv,
      WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SEND_ENABLED: 'true',
    }),
    { state: 'configured', provider: 'agentmail', sendEnabled: true },
  );
  assert.deepEqual(
    resolveEmployeeMailboxConfig({
      WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true',
      WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'outro',
    }),
    { state: 'provider-not-configured', reason: 'provider-unsupported' },
  );
  assert.throws(
    () => resolveEmployeeMailboxConfig({
      ...baseEnv,
      WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SEND_ENABLED: 'sim',
    }),
    /employee_mailbox_agentmail_send_enabled_invalid/,
  );
  for (const env of [
    { ...baseEnv, AGENTMAIL_API_KEY: 'synthetic-must-be-rejected' },
    { ...baseEnv, WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_TOKEN: 'synthetic-must-be-rejected' },
  ]) {
    assert.throws(
      () => resolveEmployeeMailboxConfig(env),
      /employee_mailbox_secret_in_env_forbidden/,
    );
  }

  const originalFetch = globalThis.fetch;
  let realFetchCalls = 0;
  globalThis.fetch = (async () => {
    realFetchCalls += 1;
    throw new Error('real network must never be used by agentmail tests');
  }) as typeof fetch;

  try {
    const fake = createFakeTransport(() => jsonResponse(200, {}));
    const { adapter, audit } = createAgentMailHarness({ env: {}, transport: fake.transport });
    await assert.rejects(
      adapter.provisionManagedMailbox({ organizationId: ORG_A, employeeId: EMP_A, localPart: 'ana' }),
      isCode('provider-disabled'),
    );
    assert.equal(fake.captured.length, 0);
    assert.equal(audit.at(-1)?.action, 'mailbox.access-denied');

    const raw = createAgentMailHarness({ env: baseEnv, transport: fake.transport, withCredential: false });
    await assert.rejects(
      raw.adapter.provisionManagedMailbox({ organizationId: ORG_A, employeeId: EMP_A, localPart: 'ana' }),
      isCode('provider-not-configured'),
    );
    assert.equal(fake.captured.length, 0);

    const noCredential = createAgentMailHarness({
      env: baseEnv,
      transport: fake.transport,
      credential: () => null,
    });
    await assert.rejects(
      noCredential.adapter.provisionManagedMailbox({ organizationId: ORG_A, employeeId: EMP_A, localPart: 'ana' }),
      isCode('provider-not-configured'),
    );
    assert.equal(fake.captured.length, 0);
    assert.ok(noCredential.audit.some((event) => (
      event.action === 'mailbox.access-denied' && event.detail?.reason === 'provider-not-configured'
    )));
    assert.equal(realFetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provisioning and reading use AgentMail REST behind injected custody and keep audit free of PII', async () => {
  let inboxPosts = 0;
  let readCalls = 0;
  const { transport, captured } = createFakeTransport((entry) => {
    if (entry.request.method === 'POST' && entry.request.url === `${AGENTMAIL_API_BASE_URL}/v0/inboxes`) {
      inboxPosts += 1;
      return jsonResponse(200, {
        pod_id: 'pod-0001',
        inbox_id: INBOX_REF,
        email: INBOX_ADDRESS,
        aliases: [],
        updated_at: NOW,
        created_at: NOW,
        status: 'active',
        signature: { text: EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE },
      });
    }
    if (entry.request.method === 'GET' && entry.request.url.includes(`/v0/inboxes/${INBOX_REF}/messages`)) {
      readCalls += 1;
      return jsonResponse(200, {
        count: 2,
        limit: 2,
        next_page_token: 'page-token-next-0001',
        messages: [
          {
            inbox_id: INBOX_REF,
            thread_id: 'thread-out-0001',
            message_id: 'provider-message-out-0001',
            labels: ['sent'],
            timestamp: NOW,
            from: `Ana Assistente <${INBOX_ADDRESS}>`,
            to: [`Cliente Secreto <${CLIENT_EMAIL}>`],
            subject: SECRET_SUBJECT,
            preview: 'x'.repeat(400),
            size: 100,
            updated_at: NOW,
            created_at: NOW,
          },
          {
            inbox_id: INBOX_REF,
            thread_id: 'thread-in-0001',
            message_id: 'provider-message-in-0001',
            labels: ['received'],
            timestamp: NOW,
            from: `Cliente Secreto <${CLIENT_EMAIL}>`,
            to: [INBOX_ADDRESS],
            subject: 'Resposta do cliente',
            preview: 'Prévia recebida.',
            size: 80,
            updated_at: NOW,
            created_at: NOW,
          },
        ],
      });
    }
    throw new Error(`unexpected request ${entry.request.method} ${entry.request.url}`);
  });

  const { adapter, audit } = createAgentMailHarness({ sendEnabled: false, transport });
  const first = await adapter.provisionManagedMailbox({
    organizationId: ORG_A,
    employeeId: EMP_A,
    localPart: 'Ana',
    displayName: 'Ana Assistente',
  });
  assert.equal(first.reused, false);
  assert.equal(first.mailbox.address, INBOX_ADDRESS);
  assert.equal(first.mailbox.status, 'configured');
  assert.equal(first.mailbox.organizationId, ORG_A);
  assert.equal(first.mailbox.employeeId, EMP_A);
  assert.equal(JSON.stringify(first.mailbox).includes(INBOX_REF), false);
  assert.equal(JSON.stringify(first.mailbox).includes('providerMailboxRef'), false);
  assert.equal(inboxPosts, 1);

  const provisionRequest = captured[0]?.request;
  assert.equal(provisionRequest?.url, `${AGENTMAIL_API_BASE_URL}/v0/inboxes`);
  assert.equal(provisionRequest?.headers.authorization, `Bearer ${SYNTHETIC_TOKEN}`);
  assert.equal(provisionRequest?.headers.accept, 'application/json');
  const provisionBody = captured[0]?.parsedBody ?? {};
  assert.equal(provisionBody.username, 'ana');
  assert.equal(provisionBody.display_name, 'Ana Assistente');
  assert.equal('domain' in provisionBody, false);
  assert.match(String(provisionBody.client_id), /^wandora-employee-[0-9a-f]{40}$/);
  assert.deepEqual(provisionBody.signature, { text: EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE });
  assert.equal(JSON.stringify(provisionBody).includes('organizationId'), false);
  assert.equal(JSON.stringify(provisionBody).includes('employeeId'), false);

  const replay = await adapter.provisionManagedMailbox({
    organizationId: ORG_A,
    employeeId: EMP_A,
    localPart: 'ana',
    displayName: 'Ana Assistente',
  });
  assert.equal(replay.reused, true);
  assert.equal(replay.mailbox.mailboxId, first.mailbox.mailboxId);
  assert.equal(inboxPosts, 1);
  await assert.rejects(
    adapter.provisionManagedMailbox({ organizationId: ORG_A, employeeId: EMP_A, localPart: 'outra' }),
    isCode('mailbox-already-exists'),
  );
  assert.equal(inboxPosts, 1);

  const state = await adapter.getMailbox({ organizationId: ORG_A, employeeId: EMP_A });
  assert.deepEqual(state, first.mailbox);
  assert.deepEqual(adapter.listSimulatedMailboxes(), []);

  const read = await adapter.readMessages({
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: first.mailbox.mailboxId,
    limit: 2,
    cursor: 'page-token-0001',
  });
  assert.equal(read.messages.length, 2);
  assert.equal(read.nextCursor, 'page-token-next-0001');
  assert.equal(read.messages[0]?.direction, 'outbound');
  assert.equal(read.messages[0]?.messageId, 'provider-message-out-0001');
  assert.equal(read.messages[1]?.direction, 'inbound');
  assert.equal(read.messages[0]?.previewText.length, EMPLOYEE_MAILBOX_MAX_PREVIEW_LENGTH);
  assert.equal(JSON.stringify(read).includes(INBOX_REF), false);

  const readRequest = captured[1]?.request;
  assert.equal(
    readRequest?.url,
    `${AGENTMAIL_API_BASE_URL}/v0/inboxes/${INBOX_REF}/messages?limit=2&page_token=page-token-0001`,
  );
  assert.equal(readRequest?.headers.authorization, `Bearer ${SYNTHETIC_TOKEN}`);
  assert.equal(readCalls, 1);

  const intention = await adapter.createSendIntention({
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: first.mailbox.mailboxId,
    to: CLIENT_EMAIL,
    subject: SECRET_SUBJECT,
    text: SECRET_BODY,
    idempotencyKey: 'idem-agentmail-disabled-0001',
  });
  assert.equal(intention.text, `${SECRET_BODY}\n\n${EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE}`);
  await assert.rejects(
    adapter.confirmSend({
      organizationId: ORG_A,
      employeeId: EMP_A,
      intentionId: intention.intentionId,
      approval: ownerApproval({ intentionId: intention.intentionId, payloadHash: intention.payloadHash }),
    }),
    isCode('provider-send-disabled'),
  );
  assert.equal(captured.length, 2);
  assert.ok(audit.some((event) => (
    event.action === 'mailbox.send-blocked' && event.detail?.reason === 'provider-send-disabled'
  )));

  const serializedAudit = JSON.stringify(audit);
  for (const forbidden of [
    SYNTHETIC_TOKEN,
    INBOX_REF,
    CLIENT_EMAIL,
    'Cliente Secreto',
    SECRET_SUBJECT,
    SECRET_BODY,
    'Prévia recebida',
    'provider-message-in-0001',
  ]) {
    assert.equal(serializedAudit.includes(forbidden), false, `audit must not contain ${forbidden}`);
  }
  assert.equal(audit.find((event) => event.action === 'mailbox.send-intention-created')?.detail?.recipientMasked, 'c***@***');

  await assert.rejects(
    adapter.provisionManagedMailbox({ organizationId: ORG_B, employeeId: EMP_B, localPart: 'bia' }),
    isCode('mailbox-already-exists'),
  );
  assert.equal(inboxPosts, 2);
  const crossOrgAudit = JSON.stringify(audit);
  for (const forbidden of [SYNTHETIC_TOKEN, INBOX_REF, CLIENT_EMAIL, 'bia@agentmail.to']) {
    assert.equal(crossOrgAudit.includes(forbidden), false, `audit must not contain ${forbidden}`);
  }
});

test('approved send calls AgentMail once with the supervised signature and never leaks PII into audit', async () => {
  const { transport, captured } = createFakeTransport((entry) => {
    if (entry.request.method === 'POST' && entry.request.url === `${AGENTMAIL_API_BASE_URL}/v0/inboxes`) {
      return jsonResponse(200, {
        inbox_id: INBOX_REF,
        email: INBOX_ADDRESS,
        aliases: [],
        updated_at: NOW,
        created_at: NOW,
        status: 'active',
      });
    }
    if (entry.request.method === 'POST' && entry.request.url === `${AGENTMAIL_API_BASE_URL}/v0/inboxes/${INBOX_REF}/messages/send`) {
      return jsonResponse(200, {
        message_id: 'provider-sent-message-0001',
        thread_id: 'provider-thread-0001',
      });
    }
    throw new Error(`unexpected request ${entry.request.method} ${entry.request.url}`);
  });

  const { adapter, audit } = createAgentMailHarness({ sendEnabled: true, transport });
  const mailbox = (await adapter.provisionManagedMailbox({
    organizationId: ORG_A,
    employeeId: EMP_A,
    localPart: 'ana',
  })).mailbox;
  const intention = await adapter.createSendIntention({
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: mailbox.mailboxId,
    to: CLIENT_EMAIL,
    subject: SECRET_SUBJECT,
    text: SECRET_BODY,
    idempotencyKey: 'idem-agentmail-send-0001',
  });
  assert.equal(intention.text, `${SECRET_BODY}\n\n${EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE}`);
  assert.equal(intention.text.split(EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE).length - 1, 1);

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
      approval: ownerApproval({ intentionId: intention.intentionId, payloadHash: '0'.repeat(64) }),
    }),
    isCode('approval-mismatch'),
  );
  assert.equal(captured.length, 1);

  const approval = ownerApproval({ intentionId: intention.intentionId, payloadHash: intention.payloadHash });
  const result = await adapter.confirmSend({
    organizationId: ORG_A,
    employeeId: EMP_A,
    intentionId: intention.intentionId,
    approval,
  });
  assert.deepEqual(result, {
    status: 'sent',
    intentionId: intention.intentionId,
    payloadHash: intention.payloadHash,
    approvalId: 'apr-owner-0001',
    approvedByRole: 'owner',
    realSend: true,
  });
  assert.equal(JSON.stringify(result).includes('provider-sent-message-0001'), false);
  assert.equal(captured.length, 2);

  const sendRequest = captured[1]?.request;
  assert.equal(
    sendRequest?.url,
    `${AGENTMAIL_API_BASE_URL}/v0/inboxes/${INBOX_REF}/messages/send`,
  );
  assert.equal(sendRequest?.method, 'POST');
  assert.equal(sendRequest?.headers.authorization, `Bearer ${SYNTHETIC_TOKEN}`);
  assert.equal(sendRequest?.headers['content-type'], 'application/json');
  assert.deepEqual(captured[1]?.parsedBody, {
    to: CLIENT_EMAIL,
    subject: SECRET_SUBJECT,
    text: `${SECRET_BODY}\n\n${EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE}`,
  });

  await assert.rejects(
    adapter.confirmSend({
      organizationId: ORG_A,
      employeeId: EMP_A,
      intentionId: intention.intentionId,
      approval,
    }),
    isCode('already-decided'),
  );
  assert.equal(captured.length, 2);

  const sentEvents = audit.filter((event) => event.action === 'mailbox.send-sent');
  assert.equal(sentEvents.length, 1);
  assert.equal(sentEvents[0]?.outcome, 'allowed');
  assert.deepEqual(sentEvents[0]?.detail, {
    intentionId: intention.intentionId,
    payloadHash: intention.payloadHash,
    approvalId: 'apr-owner-0001',
    realSend: true,
  });
  assert.equal(audit.some((event) => event.action === 'mailbox.send-simulated'), false);
  const serializedAudit = JSON.stringify(audit);
  for (const forbidden of [
    SYNTHETIC_TOKEN,
    INBOX_REF,
    CLIENT_EMAIL,
    SECRET_SUBJECT,
    SECRET_BODY,
    'provider-sent-message-0001',
    'provider-thread-0001',
  ]) {
    assert.equal(serializedAudit.includes(forbidden), false, `audit must not contain ${forbidden}`);
  }
});

test('uncertain delivery blocks retry and provider failures never expose upstream body, token or recipient', async () => {
  let sendCalls = 0;
  const { transport, captured } = createFakeTransport((entry) => {
    if (entry.request.method === 'POST' && entry.request.url === `${AGENTMAIL_API_BASE_URL}/v0/inboxes`) {
      return jsonResponse(200, { inbox_id: INBOX_REF, email: INBOX_ADDRESS, aliases: [], updated_at: NOW, created_at: NOW });
    }
    if (entry.request.method === 'POST' && entry.request.url.endsWith('/messages/send')) {
      sendCalls += 1;
      throw new Error(`socket reset token=${SYNTHETIC_TOKEN} to=${CLIENT_EMAIL}`);
    }
    throw new Error('unexpected request');
  });

  const { adapter, audit } = createAgentMailHarness({ sendEnabled: true, transport });
  const mailbox = (await adapter.provisionManagedMailbox({
    organizationId: ORG_A,
    employeeId: EMP_A,
    localPart: 'ana',
  })).mailbox;
  const intention = await adapter.createSendIntention({
    organizationId: ORG_A,
    employeeId: EMP_A,
    mailboxId: mailbox.mailboxId,
    to: CLIENT_EMAIL,
    subject: SECRET_SUBJECT,
    text: SECRET_BODY,
    idempotencyKey: 'idem-agentmail-uncertain-0001',
  });
  const approval = ownerApproval({ intentionId: intention.intentionId, payloadHash: intention.payloadHash });

  await assert.rejects(
    adapter.confirmSend({
      organizationId: ORG_A,
      employeeId: EMP_A,
      intentionId: intention.intentionId,
      approval,
    }),
    (error: unknown) => {
      assert.ok(isCode('delivery-uncertain')(error));
      assert.equal((error as Error).message.includes(SYNTHETIC_TOKEN), false);
      assert.equal((error as Error).message.includes(CLIENT_EMAIL), false);
      return true;
    },
  );
  assert.equal(sendCalls, 1);
  await assert.rejects(
    adapter.confirmSend({
      organizationId: ORG_A,
      employeeId: EMP_A,
      intentionId: intention.intentionId,
      approval,
    }),
    isCode('delivery-uncertain'),
  );
  assert.equal(sendCalls, 1);

  const failed = createFakeTransport(() => jsonResponse(500, {
    error: `upstream leak ${SYNTHETIC_TOKEN} ${CLIENT_EMAIL}`,
  }));
  const failing = createAgentMailHarness({ sendEnabled: false, transport: failed.transport });
  await assert.rejects(
    failing.adapter.provisionManagedMailbox({ organizationId: ORG_A, employeeId: EMP_A, localPart: 'ana' }),
    (error: unknown) => {
      assert.ok(isCode('provider-operation-failed')(error));
      assert.equal((error as Error).message.includes(SYNTHETIC_TOKEN), false);
      assert.equal((error as Error).message.includes(CLIENT_EMAIL), false);
      return true;
    },
  );

  const serializedAudit = JSON.stringify(audit);
  for (const forbidden of [SYNTHETIC_TOKEN, CLIENT_EMAIL, SECRET_SUBJECT, SECRET_BODY, 'socket reset']) {
    assert.equal(serializedAudit.includes(forbidden), false, `audit must not contain ${forbidden}`);
  }
  assert.equal(JSON.stringify(failing.audit).includes('upstream leak'), false);
  assert.equal(JSON.stringify(failing.audit).includes(SYNTHETIC_TOKEN), false);
  assert.equal(failing.audit.some((event) => (
    event.action === 'mailbox.access-denied' && event.detail?.reason === 'provider-operation-failed'
  )), true);
  assert.equal(captured.length, 2);
});

test('provider boundary requires the supervised signature and send switch before any transport call', async () => {
  const { transport, captured } = createFakeTransport(() => jsonResponse(200, { message_id: 'should-not-happen' }));
  const unsigned = createAgentMailEmployeeMailboxProvider({
    resolveCredential: () => SYNTHETIC_TOKEN,
    sendEnabled: true,
    transport,
  });
  await assert.rejects(
    unsigned.deliverMessage({
      organizationId: ORG_A,
      providerMailboxRef: INBOX_REF,
      to: CLIENT_EMAIL,
      subject: SECRET_SUBJECT,
      text: SECRET_BODY,
      idempotencyKey: 'idem-boundary-0001',
    }),
    isCode('invalid-payload'),
  );
  assert.equal(captured.length, 0);

  const disabled = createAgentMailEmployeeMailboxProvider({
    resolveCredential: () => SYNTHETIC_TOKEN,
    sendEnabled: false,
    transport,
  });
  await assert.rejects(
    disabled.deliverMessage({
      organizationId: ORG_A,
      providerMailboxRef: INBOX_REF,
      to: CLIENT_EMAIL,
      subject: SECRET_SUBJECT,
      text: `${SECRET_BODY}\n\n${EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE}`,
      idempotencyKey: 'idem-boundary-0002',
    }),
    isCode('provider-send-disabled'),
  );
  assert.equal(captured.length, 0);
});
