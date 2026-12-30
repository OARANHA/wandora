import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY,
  EMPLOYEE_MAILBOX_AGENTMAIL_ONBOARDING_TEST_USER,
  EMPLOYEE_MAILBOX_AGENTMAIL_PAPERCLIP_SECRET_REF_KEY,
  EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_CONTAINER_PATH,
  EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_ENV,
  EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_HOST_ENV,
  EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_HOST_PATH,
  createEmployeeMailboxAgentMailCustodyFromEnv,
  describeAgentMailWiring,
  resolveAgentMailSecretFilePath,
} from '../src/employee-mailbox/agentmail-wiring.js';
import {
  EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE,
  EmployeeMailboxError,
  type EmployeeMailboxAuditEvent,
  type SendApprovalInput,
} from '../src/employee-mailbox/contracts.js';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const EMP_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EMP_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = '2026-12-30T12:00:00.000Z';
const SYNTHETIC_TOKEN = 'am_synthetic_wiring_key_0001';
const INBOX_REF = 'inbox-ana-private-ref-0001';
const NOISE_EMAIL = 'outra.caixa@agentmail.to';
const SECRET_SUBJECT = 'Convite de teste do onboarding';
const SECRET_BODY = 'Mensagem privada do convite de teste.';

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

const isCode = (code: string) => (error: unknown): boolean =>
  error instanceof EmployeeMailboxError && error.code === code;

function ownerApproval(overrides: Partial<SendApprovalInput> & { intentionId: string; payloadHash: string }): SendApprovalInput {
  return {
    approvalId: 'apr-owner-wiring-0001',
    organizationId: ORG_A,
    approverUserId: 'user-owner-wiring-0001',
    approverRole: 'owner',
    payloadVersion: 'v1',
    approvedAt: NOW,
    ...overrides,
  };
}

function wiringEnv(secretFile?: string): Record<string, string> {
  return {
    WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true',
    WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'agentmail',
    WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_ENABLED: 'true',
    WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SEND_ENABLED: 'false',
    ...(secretFile ? { [EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_ENV]: secretFile } : {}),
  };
}

function searchResponse(entries: Array<Record<string, unknown>>) {
  return {
    count: entries.length,
    limit: 10,
    inboxes: entries,
  };
}

function inboxEntry(email: string, overrides: Record<string, unknown> = {}) {
  return {
    pod_id: 'pod-0001',
    inbox_id: INBOX_REF,
    email,
    aliases: [],
    updated_at: NOW,
    created_at: NOW,
    ...overrides,
  };
}

async function withTempSecret<T>(value: string, fn: (path: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-agentmail-wiring-'));
  const file = join(dir, 'agentmail-api-key');
  await writeFile(file, value, { mode: 0o600 });
  try {
    return await fn(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('wiring manifest declares names and identities without any secret value', async () => {
  const manifestPath = new URL('../config/agentmail-wiring-v1.json', import.meta.url);
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
  assert.equal(manifest.schema, 'wandora.agentmail-wiring/v1');
  assert.equal(manifest.provider, 'agentmail');

  const custody = manifest.custody as Record<string, unknown>;
  assert.equal(custody.secretRefKey, EMPLOYEE_MAILBOX_AGENTMAIL_PAPERCLIP_SECRET_REF_KEY);
  assert.equal(custody.secretRefType, 'secret_ref');
  assert.equal(custody.coreSecretFileEnv, EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_ENV);
  assert.equal(custody.coreSecretFileHostEnv, EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_HOST_ENV);
  assert.equal(custody.coreSecretFileHostPath, EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_HOST_PATH);
  assert.equal(custody.coreSecretFileContainerPath, EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_CONTAINER_PATH);
  assert.equal(custody.valuePresent, false);
  assert.equal('value' in custody, false);
  assert.equal('secretValue' in custody, false);
  assert.equal('apiKey' in custody, false);

  const flags = manifest.flags as Record<string, unknown>;
  assert.deepEqual(flags, {
    WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true',
    WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'agentmail',
    WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_ENABLED: 'true',
    WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SEND_ENABLED: 'false',
  });

  const identities = manifest.identities as Record<string, Record<string, unknown>>;
  assert.equal(identities.ana?.address, EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY);
  assert.equal(identities.ana?.role, 'employee-mailbox-identity');
  assert.equal(identities.onboardingTestUser?.address, EMPLOYEE_MAILBOX_AGENTMAIL_ONBOARDING_TEST_USER);
  assert.equal(identities.onboardingTestUser?.role, 'onboarding-invite-recipient');
  assert.equal(identities.onboardingTestUser?.inviteSent, false);

  const activation = manifest.activation as Record<string, unknown>;
  assert.equal(activation.deployAuthorized, false);
  assert.equal(activation.realSendAuthorized, false);
  const paste = activation.awaitingOwnerPaste as Record<string, unknown>;
  assert.equal(paste.hostFilePath, EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_HOST_PATH);
  assert.equal(paste.mountedAt, EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_CONTAINER_PATH);
  assert.equal(paste.mode, '0600');

  const serialized = JSON.stringify(manifest);
  assert.equal(/am_[A-Za-z0-9]/.test(serialized), false);
});

test('config present by name without the key file or value fails closed everywhere with zero network', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-agentmail-missing-'));
  const missingFile = join(dir, 'agentmail-api-key');
  const originalFetch = globalThis.fetch;
  let realFetchCalls = 0;
  globalThis.fetch = (async () => {
    realFetchCalls += 1;
    throw new Error('real network must never be used by wiring tests');
  }) as typeof fetch;

  try {
    const fake = createFakeTransport(() => jsonResponse(200, {}));
    const audit: EmployeeMailboxAuditEvent[] = [];
    const env = wiringEnv(missingFile);
    assert.deepEqual(resolveEmployeeMailboxConfig(env), {
      state: 'configured',
      provider: 'agentmail',
      sendEnabled: false,
    });

    assert.equal(resolveAgentMailSecretFilePath(env), missingFile);
    assert.equal(resolveAgentMailSecretFilePath({}), null);
    assert.equal(resolveAgentMailSecretFilePath({ [EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_ENV]: 'relative/key' }), null);
    assert.equal(
      createEmployeeMailboxAgentMailCustodyFromEnv({ ...env, [EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_ENV]: 'relative/key' }),
      undefined,
    );

    const wiring = await describeAgentMailWiring(env);
    assert.equal(wiring.secretFileEnv, EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_ENV);
    assert.equal(wiring.secretRefKey, EMPLOYEE_MAILBOX_AGENTMAIL_PAPERCLIP_SECRET_REF_KEY);
    assert.equal(wiring.secretFileConfigured, true);
    assert.equal(wiring.secretFileAvailable, false);
    assert.equal(wiring.onboardingInviteState, 'waiting-custody');
    assert.equal(wiring.identities.ana, EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY);
    assert.equal(wiring.identities.onboardingTestUser, EMPLOYEE_MAILBOX_AGENTMAIL_ONBOARDING_TEST_USER);
    assert.equal(JSON.stringify(wiring).includes(SYNTHETIC_TOKEN), false);

    let counter = 0;
    const adapter = createEmployeeMailboxAdapterFromEnv(env, {
      audit: (event) => { audit.push(event); },
      now: () => NOW,
      generateId: () => `id-${String(++counter).padStart(4, '0')}`,
      agentMailTransport: fake.transport,
    });
    await assert.rejects(
      adapter.bindExistingMailbox({
        organizationId: ORG_A,
        employeeId: EMP_A,
        address: EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY,
      }),
      isCode('provider-not-configured'),
    );
    await assert.rejects(
      adapter.provisionManagedMailbox({ organizationId: ORG_A, employeeId: EMP_A, localPart: 'ana' }),
      isCode('provider-not-configured'),
    );
    assert.equal(
      await adapter.getMailbox({ organizationId: ORG_A, employeeId: EMP_A }),
      null,
    );
    assert.deepEqual(adapter.listConfiguredMailboxes(), []);
    assert.equal(fake.captured.length, 0);
    assert.ok(audit.some((event) => (
      event.action === 'mailbox.access-denied' && event.detail?.reason === 'provider-not-configured'
    )));

    for (const invalidValue of ['', '   \n', 'short', 'com espaço interno']) {
      await withTempSecret(invalidValue, async (secretFile) => {
        const invalidAudit: EmployeeMailboxAuditEvent[] = [];
        const invalidAdapter = createEmployeeMailboxAdapterFromEnv(wiringEnv(secretFile), {
          audit: (event) => { invalidAudit.push(event); },
          now: () => NOW,
          agentMailTransport: fake.transport,
        });
        await assert.rejects(
          invalidAdapter.bindExistingMailbox({
            organizationId: ORG_A,
            employeeId: EMP_A,
            address: EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY,
          }),
          isCode('provider-not-configured'),
        );
        const status = await describeAgentMailWiring(wiringEnv(secretFile));
        assert.equal(status.secretFileAvailable, false);
        assert.equal(status.onboardingInviteState, 'waiting-custody');
      });
    }
    assert.equal(fake.captured.length, 0);

    const noFileEnvAudit: EmployeeMailboxAuditEvent[] = [];
    const noFileEnvAdapter = createEmployeeMailboxAdapterFromEnv(wiringEnv(), {
      audit: (event) => { noFileEnvAudit.push(event); },
      now: () => NOW,
      agentMailTransport: fake.transport,
    });
    await assert.rejects(
      noFileEnvAdapter.bindExistingMailbox({
        organizationId: ORG_A,
        employeeId: EMP_A,
        address: EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY,
      }),
      isCode('provider-not-configured'),
    );

    const rawProvider = createAgentMailEmployeeMailboxProvider({
      resolveCredential: () => null,
      sendEnabled: false,
      transport: fake.transport,
    });
    await assert.rejects(
      rawProvider.findMailboxByAddress({ organizationId: ORG_A, address: EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY }),
      isCode('provider-not-configured'),
    );
    assert.equal(fake.captured.length, 0);
    assert.equal(realFetchCalls, 0);
    assert.equal(JSON.stringify(audit).includes(SYNTHETIC_TOKEN), false);
  } finally {
    globalThis.fetch = originalFetch;
    await rm(dir, { recursive: true, force: true });
  }
});

test('custody file supplies the key and binds Ana existing inbox by exact address without creating or leaking', async () => {
  await withTempSecret(`${SYNTHETIC_TOKEN}\n`, async (secretFile) => {
    const fake = createFakeTransport((entry) => {
      if (
        entry.request.method === 'GET'
        && entry.request.url === `${AGENTMAIL_API_BASE_URL}/v0/inboxes/search?q=ana-wandora%40agentmail.to&limit=10`
      ) {
        return jsonResponse(200, searchResponse([
          inboxEntry(NOISE_EMAIL, { inbox_id: 'inbox-noise-ref-0001' }),
          inboxEntry(EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY, { status: 'active' }),
        ]));
      }
      throw new Error(`unexpected request ${entry.request.method} ${entry.request.url}`);
    });
    const audit: EmployeeMailboxAuditEvent[] = [];
    const env = wiringEnv(secretFile);
    const status = await describeAgentMailWiring(env);
    assert.equal(status.secretFileConfigured, true);
    assert.equal(status.secretFileAvailable, true);
    assert.equal(status.onboardingInviteState, 'ready');
    assert.equal(JSON.stringify(status).includes(SYNTHETIC_TOKEN), false);

    let counter = 0;
    const adapter = createEmployeeMailboxAdapterFromEnv(env, {
      audit: (event) => { audit.push(event); },
      now: () => NOW,
      generateId: () => `id-${String(++counter).padStart(4, '0')}`,
      agentMailTransport: fake.transport,
    });

    const bound = await adapter.bindExistingMailbox({
      organizationId: ORG_A,
      employeeId: EMP_A,
      address: EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY,
    });
    assert.equal(bound.reused, false);
    assert.equal(bound.mailbox.address, EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY);
    assert.equal(bound.mailbox.status, 'configured');
    assert.equal(bound.mailbox.organizationId, ORG_A);
    assert.equal(bound.mailbox.employeeId, EMP_A);
    assert.equal(JSON.stringify(bound.mailbox).includes(INBOX_REF), false);
    assert.equal(JSON.stringify(bound.mailbox).includes('providerMailboxRef'), false);
    assert.equal(fake.captured.length, 1);
    assert.equal(fake.captured[0]?.request.headers.authorization, `Bearer ${SYNTHETIC_TOKEN}`);
    assert.equal(fake.captured[0]?.parsedBody, null);

    const replay = await adapter.bindExistingMailbox({
      organizationId: ORG_A,
      employeeId: EMP_A,
      address: EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY.toUpperCase(),
    });
    assert.equal(replay.reused, true);
    assert.equal(replay.mailbox.mailboxId, bound.mailbox.mailboxId);
    assert.equal(fake.captured.length, 1);

    const state = await adapter.getMailbox({ organizationId: ORG_A, employeeId: EMP_A });
    assert.deepEqual(state, bound.mailbox);
    assert.deepEqual(adapter.listSimulatedMailboxes(), []);
    assert.deepEqual(adapter.listConfiguredMailboxes(), [bound.mailbox]);

    await assert.rejects(
      adapter.bindExistingMailbox({
        organizationId: ORG_A,
        employeeId: EMP_A,
        address: 'outra@agentmail.to',
      }),
      isCode('mailbox-already-exists'),
    );
    await assert.rejects(
      adapter.bindExistingMailbox({
        organizationId: ORG_A,
        employeeId: EMP_B,
        address: EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY,
      }),
      isCode('mailbox-already-exists'),
    );
    await assert.rejects(
      adapter.bindExistingMailbox({
        organizationId: ORG_A,
        employeeId: EMP_B,
        address: 'caixa@simulado.wandora.invalid',
      }),
      isCode('invalid-payload'),
    );
    assert.equal(fake.captured.length, 1);

    assert.ok(audit.some((event) => (
      event.action === 'mailbox.bound' && event.detail?.simulated === false && event.detail?.provider === 'agentmail'
    )));
    assert.ok(audit.some((event) => event.action === 'mailbox.bind-reused'));
    const serializedAudit = JSON.stringify(audit);
    for (const forbidden of [SYNTHETIC_TOKEN, INBOX_REF, EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY, NOISE_EMAIL]) {
      assert.equal(serializedAudit.includes(forbidden), false, `audit must not contain ${forbidden}`);
    }
  });
});

test('lookup fails closed on deactivated, ambiguous or invalid inbox search responses', async () => {
  await withTempSecret(SYNTHETIC_TOKEN, async (secretFile) => {
    let scenario: 'deactivated' | 'ambiguous' | 'invalid' = 'deactivated';
    const fake = createFakeTransport(() => {
      if (scenario === 'deactivated') {
        return jsonResponse(200, searchResponse([
          inboxEntry(EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY, { status: 'deactivated' }),
        ]));
      }
      if (scenario === 'ambiguous') {
        return jsonResponse(200, searchResponse([
          inboxEntry(EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY, { inbox_id: 'inbox-a' }),
          inboxEntry(EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY, { inbox_id: 'inbox-b' }),
        ]));
      }
      return jsonResponse(200, { inboxes: 'not-an-array' });
    });
    const adapter = createEmployeeMailboxAdapterFromEnv(wiringEnv(secretFile), {
      audit: () => {},
      now: () => NOW,
      agentMailTransport: fake.transport,
    });
    for (const current of ['deactivated', 'ambiguous', 'invalid'] as const) {
      scenario = current;
      await assert.rejects(
        adapter.bindExistingMailbox({
          organizationId: ORG_A,
          employeeId: EMP_A,
          address: EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY,
        }),
        isCode('provider-operation-failed'),
      );
    }
    assert.equal(fake.captured.length, 3);
  });
});

test('onboarding invite recipient is valid and blocked before dispatch without custody or send switch', async () => {
  await withTempSecret(SYNTHETIC_TOKEN, async (secretFile) => {
    const fake = createFakeTransport((entry) => {
      if (entry.request.method === 'GET' && entry.request.url.includes('/v0/inboxes/search?')) {
        return jsonResponse(200, searchResponse([
          inboxEntry(EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY),
        ]));
      }
      if (entry.request.method === 'POST' && entry.request.url.endsWith('/messages/send')) {
        return jsonResponse(200, { message_id: 'must-not-be-called', thread_id: 'thread-0001' });
      }
      throw new Error(`unexpected request ${entry.request.method} ${entry.request.url}`);
    });
    const audit: EmployeeMailboxAuditEvent[] = [];
    const env = wiringEnv(secretFile);
    const adapter = createEmployeeMailboxAdapterFromEnv(env, {
      audit: (event) => { audit.push(event); },
      now: () => NOW,
      generateId: (() => {
        let counter = 0;
        return () => `id-${String(++counter).padStart(4, '0')}`;
      })(),
      agentMailTransport: fake.transport,
    });

    const mailbox = (await adapter.bindExistingMailbox({
      organizationId: ORG_A,
      employeeId: EMP_A,
      address: EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY,
    })).mailbox;
    const intention = await adapter.createSendIntention({
      organizationId: ORG_A,
      employeeId: EMP_A,
      mailboxId: mailbox.mailboxId,
      to: EMPLOYEE_MAILBOX_AGENTMAIL_ONBOARDING_TEST_USER,
      subject: SECRET_SUBJECT,
      text: SECRET_BODY,
      idempotencyKey: 'idem-onboarding-invite-0001',
    });
    assert.equal(intention.to, EMPLOYEE_MAILBOX_AGENTMAIL_ONBOARDING_TEST_USER);
    assert.equal(intention.text, `${SECRET_BODY}\n\n${EMPLOYEE_MAILBOX_SUPERVISED_SIGNATURE}`);
    const approval = ownerApproval({ intentionId: intention.intentionId, payloadHash: intention.payloadHash });

    await assert.rejects(
      adapter.confirmSend({
        organizationId: ORG_A,
        employeeId: EMP_A,
        intentionId: intention.intentionId,
        approval,
      }),
      isCode('provider-send-disabled'),
    );
    assert.equal(fake.captured.length, 1);
    assert.ok(audit.some((event) => (
      event.action === 'mailbox.send-blocked' && event.detail?.reason === 'provider-send-disabled'
    )));

    const sendEnabledAudit: EmployeeMailboxAuditEvent[] = [];
    let sendCounter = 0;
    const sendEnabledAdapter = createEmployeeMailboxAdapterFromEnv({
      ...env,
      WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SEND_ENABLED: 'true',
    }, {
      audit: (event) => { sendEnabledAudit.push(event); },
      now: () => NOW,
      generateId: () => `send-id-${String(++sendCounter).padStart(4, '0')}`,
      agentMailTransport: fake.transport,
    });
    const sendMailbox = (await sendEnabledAdapter.bindExistingMailbox({
      organizationId: ORG_A,
      employeeId: EMP_A,
      address: EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY,
    })).mailbox;
    const sendIntention = await sendEnabledAdapter.createSendIntention({
      organizationId: ORG_A,
      employeeId: EMP_A,
      mailboxId: sendMailbox.mailboxId,
      to: EMPLOYEE_MAILBOX_AGENTMAIL_ONBOARDING_TEST_USER,
      subject: SECRET_SUBJECT,
      text: SECRET_BODY,
      idempotencyKey: 'idem-onboarding-invite-0002',
    });
    const sendApproval = ownerApproval({
      intentionId: sendIntention.intentionId,
      payloadHash: sendIntention.payloadHash,
    });

    await unlink(secretFile);
    await assert.rejects(
      sendEnabledAdapter.confirmSend({
        organizationId: ORG_A,
        employeeId: EMP_A,
        intentionId: sendIntention.intentionId,
        approval: sendApproval,
      }),
      isCode('provider-not-configured'),
    );
    assert.equal(fake.captured.length, 2);
    assert.ok(sendEnabledAudit.some((event) => (
      event.action === 'mailbox.send-blocked' && event.detail?.reason === 'provider-not-configured'
    )));
    assert.equal(sendEnabledAudit.some((event) => event.detail?.reason === 'delivery-uncertain'), false);
    await writeFile(secretFile, SYNTHETIC_TOKEN, { mode: 0o600 });
    const restoredStatus = await describeAgentMailWiring(wiringEnv(secretFile));
    assert.equal(restoredStatus.secretFileAvailable, true);
    assert.equal(restoredStatus.onboardingInviteState, 'ready');

    const serializedAudit = JSON.stringify([...audit, ...sendEnabledAudit]);
    for (const forbidden of [
      SYNTHETIC_TOKEN,
      INBOX_REF,
      EMPLOYEE_MAILBOX_AGENTMAIL_ONBOARDING_TEST_USER,
      SECRET_SUBJECT,
      SECRET_BODY,
    ]) {
      assert.equal(serializedAudit.includes(forbidden), false, `audit must not contain ${forbidden}`);
    }
    assert.equal(
      audit.find((event) => event.action === 'mailbox.send-intention-created')?.detail?.recipientMasked,
      't***@***',
    );
  });
});
