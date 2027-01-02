import assert from 'node:assert/strict';
import test from 'node:test';
import {
  OfficeWhatsappError,
  type Elus360WhatsappSession,
  type OfficeWhatsappProvider,
} from '../src/elus360-whatsapp/client.js';
import { HumanAccessError, type HumanSupervisionReadService } from '../src/supervision/human-read.js';
import {
  OfficeWhatsappConnectionService,
  OfficeWhatsappServiceError,
  parseOfficeWhatsappStartRequest,
  type OfficeWhatsappBinding,
  type OfficeWhatsappMembershipRole,
  type OfficeWhatsappStore,
} from '../src/supervision/human-office-whatsapp.js';

const ORG = '00000000-0000-4000-8000-0000000000a1';
const ORG_OTHER = '00000000-0000-4000-8000-0000000000b1';
const USER = '10000000-0000-4000-8000-0000000000a1';
const CHANNEL = '20000000-0000-4000-8000-0000000000a1';

function humanRead(included = true): HumanSupervisionReadService {
  return {
    async getSessionContext() {
      return {
        user: { id: USER, name: 'Dona' },
        organizations: included
          ? [{ id: ORG, slug: 'empresa-a', name: 'Empresa A', role: 'owner' as const }]
          : [],
      };
    },
  } as unknown as HumanSupervisionReadService;
}

type StoreState = {
  role: OfficeWhatsappMembershipRole | null;
  binding: OfficeWhatsappBinding | null;
  audits: Array<{ riskVersion: string; correlationId: string; occurredAt: string; actorUserId: string }>;
  records: Array<{ providerChannelRef: string | null; correlationId: string; actorUserId: string }>;
  revocations: Array<{ reason: string; correlationId: string; actorUserId: string }>;
  failRecord?: boolean;
  failAudit?: boolean;
};

function createStore(role: OfficeWhatsappMembershipRole | null = 'owner'): {
  store: OfficeWhatsappStore;
  state: StoreState;
} {
  const state: StoreState = {
    role,
    binding: null,
    audits: [],
    records: [],
    revocations: [],
  };
  const store: OfficeWhatsappStore = {
    async getActiveMembershipRole() {
      return state.role;
    },
    async getBinding() {
      if (!state.binding) return null;
      return { ...state.binding };
    },
    async auditConnectRequested(input) {
      if (state.failAudit) throw new OfficeWhatsappServiceError('store-unavailable', 'audit failed');
      state.audits.push({
        riskVersion: input.riskVersion,
        correlationId: input.correlationId,
        occurredAt: input.occurredAt,
        actorUserId: input.actorUserId,
      });
    },
    async recordBinding(input) {
      if (state.failRecord) throw new OfficeWhatsappServiceError('store-unavailable', 'record failed');
      state.records.push({
        providerChannelRef: input.providerChannelRef,
        correlationId: input.correlationId,
        actorUserId: input.actorUserId,
      });
      if (state.binding && state.binding.revokedAt === null) {
        return { binding: { ...state.binding }, inserted: false };
      }
      state.binding = {
        providerChannelRef: input.providerChannelRef,
        connectedAt: input.occurredAt,
        connectedByUserId: input.actorUserId,
        revokedAt: null,
        revokeReason: null,
      };
      return { binding: { ...state.binding }, inserted: true };
    },
    async revokeBinding(input) {
      state.revocations.push({
        reason: input.reason,
        correlationId: input.correlationId,
        actorUserId: input.actorUserId,
      });
      if (!state.binding || state.binding.revokedAt !== null) return false;
      state.binding = {
        ...state.binding,
        revokedAt: input.occurredAt,
        revokeReason: input.reason,
      };
      return true;
    },
  };
  return { store, state };
}

function createProvider(overrides: Partial<OfficeWhatsappProvider> = {}): {
  provider: OfficeWhatsappProvider;
  calls: string[];
} {
  const calls: string[] = [];
  const defaultStatus = async (): Promise<Elus360WhatsappSession> => ({
    status: 'NOT_STARTED',
    channelSessionId: null,
  });
  const provider: OfficeWhatsappProvider = {
    configured: true,
    async status(organizationId) {
      calls.push(`status:${organizationId}`);
      return defaultStatus();
    },
    async start(organizationId) {
      calls.push(`start:${organizationId}`);
      return { status: 'SCAN_QR_CODE', channelSessionId: null };
    },
    async qrImage(organizationId) {
      calls.push(`qr:${organizationId}`);
      return { imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
    },
    async disconnect(organizationId) {
      calls.push(`disconnect:${organizationId}`);
      return { providerConfirmed: true };
    },
    ...overrides,
  };
  return { provider, calls };
}

test('start request parser requires explicit risk acknowledgment and the current version', () => {
  assert.deepEqual(
    parseOfficeWhatsappStartRequest(JSON.stringify({ riskAcknowledged: true, riskVersion: 'qr-ban-risk-v1' })),
    { ok: true, riskVersion: 'qr-ban-risk-v1' },
  );
  for (const raw of [undefined, '', 'null', '[]', '{}', '{"riskAcknowledged":"true","riskVersion":"qr-ban-risk-v1"}', '{"riskAcknowledged":true,"riskVersion":"qr-ban-risk-v1","extra":1}']) {
    assert.deepEqual(parseOfficeWhatsappStartRequest(raw), { ok: false, code: 'invalid-request' });
  }
  assert.deepEqual(
    parseOfficeWhatsappStartRequest(JSON.stringify({ riskAcknowledged: false, riskVersion: 'qr-ban-risk-v1' })),
    { ok: false, code: 'risk-not-acknowledged' },
  );
  assert.deepEqual(
    parseOfficeWhatsappStartRequest(JSON.stringify({ riskAcknowledged: true, riskVersion: 'other-v1' })),
    { ok: false, code: 'risk-not-acknowledged' },
  );
});

test('without a confirmed connection status is not connected and office state does not advance', async () => {
  for (const status of ['NOT_STARTED', 'STOPPED', 'FAILED', 'SCAN_QR_CODE', 'STARTING'] as const) {
    const { store } = createStore('owner');
    const { provider } = createProvider({
      async status() {
        return { status, channelSessionId: null };
      },
    });
    const service = new OfficeWhatsappConnectionService(humanRead(), store, provider);
    const view = await service.getStatus('Bearer ok', ORG);
    assert.notEqual(view.state, 'connected');
    assert.equal(view.binding, null);
    assert.equal(view.realAvailable, true);
    assert.equal(view.qrAvailable, status === 'SCAN_QR_CODE');
    assert.equal(await service.getOfficeState(ORG), 'not-configured');
    assert.equal(JSON.stringify(view).includes('token'), false);
  }
});

test('ELUS360 connected confirmation records the binding and unlocks connected state', async () => {
  const { store, state } = createStore('owner');
  const { provider, calls } = createProvider({
    async status() {
      calls.push('status');
      return { status: 'WORKING', channelSessionId: CHANNEL };
    },
  });
  const service = new OfficeWhatsappConnectionService(humanRead(), store, provider);
  const view = await service.getStatus('Bearer ok', ORG);
  assert.equal(view.state, 'connected');
  assert.equal(view.realAvailable, true);
  assert.equal(view.providerStatus, 'WORKING');
  assert.equal(view.qrAvailable, false);
  assert.ok(view.binding);
  assert.equal(view.binding?.connectedByUserId, USER);
  assert.equal(state.binding?.providerChannelRef, CHANNEL);
  assert.equal(state.records.length, 1);
  assert.equal(state.audits.length, 0);
  assert.equal(await service.getOfficeState(ORG), 'connected');
  // Re-reading while already active does not create a second binding write.
  const again = await service.getStatus('Bearer ok', ORG);
  assert.equal(again.state, 'connected');
  assert.equal(state.records.length, 2);
  assert.equal(state.binding?.connectedAt, view.binding?.connectedAt);
});

test('a disconnected ELUS360 session revokes the binding and fails closed again', async () => {
  const { store, state } = createStore('owner');
  let providerStatus: Elus360WhatsappSession['status'] = 'WORKING';
  const { provider } = createProvider({
    async status() {
      return { status: providerStatus, channelSessionId: CHANNEL };
    },
  });
  const service = new OfficeWhatsappConnectionService(humanRead(), store, provider);
  assert.equal((await service.getStatus('Bearer ok', ORG)).state, 'connected');
  assert.equal(state.binding?.revokedAt, null);

  providerStatus = 'STOPPED';
  const disconnected = await service.getStatus('Bearer ok', ORG);
  assert.equal(disconnected.state, 'disconnected');
  assert.equal(disconnected.binding, null);
  assert.equal(disconnected.providerStatus, 'STOPPED');
  assert.ok(state.binding?.revokedAt);
  assert.equal(state.binding?.revokeReason, 'provider-disconnected');
  assert.equal(state.revocations.length, 1);
  assert.equal(state.revocations[0]?.reason, 'provider-disconnected');
  assert.equal(await service.getOfficeState(ORG), 'not-configured');
});

test('ELUS360 error or timeout never releases connected state', async () => {
  for (const error of [
    new OfficeWhatsappError('provider-unavailable', 'down'),
    new OfficeWhatsappError('provider-timeout', 'slow'),
    new OfficeWhatsappError('invalid-provider-response', 'bad'),
  ]) {
    const { store, state } = createStore('owner');
    const { provider, calls } = createProvider({
      async status() {
        calls.push('status');
        throw error;
      },
      async start() {
        calls.push('start');
        throw error;
      },
    });
    const service = new OfficeWhatsappConnectionService(humanRead(), store, provider);
    const view = await service.getStatus('Bearer ok', ORG);
    assert.equal(view.state, 'unavailable');
    assert.equal(view.realAvailable, true);
    assert.equal(view.binding, null);
    assert.equal(view.qrAvailable, false);
    assert.equal(state.binding, null);
    assert.equal(state.records.length, 0);
    assert.equal(await service.getOfficeState(ORG), 'unavailable');

    await assert.rejects(
      service.start('Bearer ok', ORG, { ok: true, riskVersion: 'qr-ban-risk-v1' }),
      (thrown: unknown) => thrown instanceof OfficeWhatsappServiceError
        && thrown.code === 'provider-unavailable',
    );
    assert.equal(state.binding, null);
    assert.equal(state.records.length, 0);
  }
});

test('credential missing or rejected fails closed as unavailable', async () => {
  for (const code of ['credential-missing', 'credential-rejected'] as const) {
    const { store, state } = createStore('owner');
    const { provider } = createProvider({
      async status() {
        throw new OfficeWhatsappError(code, 'no credential');
      },
    });
    const service = new OfficeWhatsappConnectionService(humanRead(), store, provider);
    await assert.rejects(
      service.getStatus('Bearer ok', ORG),
      (thrown: unknown) => thrown instanceof OfficeWhatsappServiceError
        && thrown.code === 'credential-unavailable',
    );
    assert.equal(state.binding, null);
    assert.equal(await service.getOfficeState(ORG), 'unavailable');
  }
});

test('starting QR requires acknowledgment, audits the request and only binds after WORKING', async () => {
  const { store, state } = createStore('owner');
  let startResult: Elus360WhatsappSession = { status: 'SCAN_QR_CODE', channelSessionId: null };
  let startRisk: { riskVersion: string; acknowledgedBy: { userId: string; role: string } } | undefined;
  const { provider, calls } = createProvider({
    async start(_organizationId, risk) {
      startRisk = risk;
      calls.push('start');
      return startResult;
    },
  });
  const service = new OfficeWhatsappConnectionService(humanRead(), store, provider);

  await assert.rejects(
    service.start('Bearer ok', ORG, { ok: false, code: 'risk-not-acknowledged' }),
    (thrown: unknown) => thrown instanceof OfficeWhatsappServiceError
      && thrown.code === 'risk-not-acknowledged',
  );
  assert.equal(state.audits.length, 0);
  assert.equal(calls.length, 0);

  const pending = await service.start('Bearer ok', ORG, { ok: true, riskVersion: 'qr-ban-risk-v1' });
  assert.deepEqual(startRisk, {
    riskVersion: 'qr-ban-risk-v1',
    acknowledgedBy: { userId: USER, role: 'owner' },
  });
  assert.equal(pending.state, 'pending');
  assert.equal(pending.qrAvailable, true);
  assert.equal(pending.binding, null);
  assert.equal(state.audits.length, 1);
  assert.equal(state.audits[0]?.riskVersion, 'qr-ban-risk-v1');
  assert.equal(state.audits[0]?.actorUserId, USER);
  assert.match(state.audits[0]?.correlationId ?? '', /^whatsapp-connect:qr-ban-risk-v1:/);
  assert.equal(state.binding, null);
  assert.equal(state.records.length, 0);

  startResult = { status: 'WORKING', channelSessionId: CHANNEL };
  const connected = await service.start('Bearer ok', ORG, { ok: true, riskVersion: 'qr-ban-risk-v1' });
  assert.equal(connected.state, 'connected');
  assert.ok(connected.binding);
  assert.equal((state.binding as OfficeWhatsappBinding | null)?.providerChannelRef, CHANNEL);
  assert.equal(state.records.length, 1);
});

test('start fails closed when audit or binding persistence fails', async () => {
  const failingAudit = createStore('owner');
  failingAudit.state.failAudit = true;
  const { provider, calls } = createProvider();
  const serviceAudit = new OfficeWhatsappConnectionService(humanRead(), failingAudit.store, provider);
  await assert.rejects(
    serviceAudit.start('Bearer ok', ORG, { ok: true, riskVersion: 'qr-ban-risk-v1' }),
    (thrown: unknown) => thrown instanceof OfficeWhatsappServiceError
      && thrown.code === 'store-unavailable',
  );
  assert.equal(calls.length, 0);

  const failingRecord = createStore('owner');
  failingRecord.state.failRecord = true;
  const working = createProvider({
    async start() {
      return { status: 'WORKING', channelSessionId: CHANNEL };
    },
  });
  const serviceRecord = new OfficeWhatsappConnectionService(humanRead(), failingRecord.store, working.provider);
  await assert.rejects(
    serviceRecord.start('Bearer ok', ORG, { ok: true, riskVersion: 'qr-ban-risk-v1' }),
    (thrown: unknown) => thrown instanceof OfficeWhatsappServiceError
      && thrown.code === 'store-unavailable',
  );
  assert.equal(failingRecord.state.binding, null);
});

test('QR image is returned only as a bounded PNG data URL and provider errors stay closed', async () => {
  const { store } = createStore('owner');
  const { provider } = createProvider();
  const service = new OfficeWhatsappConnectionService(humanRead(), store, provider);
  const result = await service.qrImage('Bearer ok', ORG);
  assert.equal(result.organizationId, ORG);
  assert.match(result.imageDataUrl, /^data:image\/png;base64,[A-Za-z0-9+/=]+$/);

  const notReady = new OfficeWhatsappConnectionService(humanRead(), store, createProvider({
    async qrImage() {
      throw new OfficeWhatsappError('qr-not-ready', 'missing');
    },
  }).provider);
  await assert.rejects(
    notReady.qrImage('Bearer ok', ORG),
    (thrown: unknown) => thrown instanceof OfficeWhatsappServiceError
      && thrown.code === 'qr-not-ready',
  );

  const invalidImage = new OfficeWhatsappConnectionService(humanRead(), store, createProvider({
    async qrImage() {
      return { imageDataUrl: 'data:text/html;base64,PHNjcmlwdD4=' };
    },
  }).provider);
  await assert.rejects(
    invalidImage.qrImage('Bearer ok', ORG),
    (thrown: unknown) => thrown instanceof OfficeWhatsappServiceError
      && thrown.code === 'provider-unavailable',
  );
});

test('revoke disconnects, clears the binding and reports provider confirmation honestly', async () => {
  const { store, state } = createStore('owner');
  const { provider, calls } = createProvider({
    async status() {
      return { status: 'WORKING', channelSessionId: CHANNEL };
    },
  });
  const service = new OfficeWhatsappConnectionService(humanRead(), store, provider);
  await service.getStatus('Bearer ok', ORG);
  assert.equal(state.binding?.revokedAt, null);

  const revoked = await service.revoke('Bearer ok', ORG);
  assert.deepEqual(revoked, { organizationId: ORG, state: 'disconnected', providerConfirmed: true });
  assert.equal(state.binding?.revokedAt !== null, true);
  assert.equal(state.binding?.revokeReason, 'owner');
  assert.equal(calls.includes(`disconnect:${ORG}`), true);
  assert.equal(state.revocations.length, 1);
  assert.equal(state.revocations[0]?.reason, 'owner');

  await assert.rejects(
    service.revoke('Bearer ok', ORG_OTHER),
    (thrown: unknown) => thrown instanceof HumanAccessError && thrown.code === 'forbidden',
  );

  const failingProvider = new OfficeWhatsappConnectionService(humanRead(), store, createProvider({
    async status() {
      return { status: 'WORKING', channelSessionId: CHANNEL };
    },
    async disconnect() {
      throw new OfficeWhatsappError('provider-unavailable', 'down');
    },
  }).provider);
  await failingProvider.getStatus('Bearer ok', ORG);
  const uncertain = await failingProvider.revoke('Bearer ok', ORG);
  assert.equal(uncertain.state, 'disconnected');
  assert.equal(uncertain.providerConfirmed, false);
  assert.equal(state.binding?.revokeReason, 'owner');
});

test('member, foreign company and unconfigured provider fail closed', async () => {
  const member = createStore('member');
  const { provider } = createProvider({
    async status() {
      return { status: 'WORKING', channelSessionId: CHANNEL };
    },
  });
  const serviceMember = new OfficeWhatsappConnectionService(humanRead(), member.store, provider);
  for (const action of [
    () => serviceMember.getStatus('Bearer ok', ORG),
    () => serviceMember.start('Bearer ok', ORG, { ok: true, riskVersion: 'qr-ban-risk-v1' }),
    () => serviceMember.qrImage('Bearer ok', ORG),
    () => serviceMember.revoke('Bearer ok', ORG),
  ]) {
    await assert.rejects(
      action(),
      (thrown: unknown) => thrown instanceof OfficeWhatsappServiceError && thrown.code === 'forbidden',
    );
  }
  assert.equal(member.state.binding, null);

  const foreign = new OfficeWhatsappConnectionService(humanRead(false), createStore('owner').store, provider);
  await assert.rejects(
    foreign.getStatus('Bearer ok', ORG),
    (thrown: unknown) => thrown instanceof HumanAccessError && thrown.code === 'forbidden',
  );

  const unconfiguredStore = createStore('owner');
  const unconfigured = new OfficeWhatsappConnectionService(humanRead(), unconfiguredStore.store, undefined);
  const view = await unconfigured.getStatus('Bearer ok', ORG);
  assert.deepEqual(view, {
    organizationId: ORG,
    realAvailable: false,
    state: 'not-configured',
    providerStatus: null,
    qrAvailable: false,
    binding: null,
  });
  assert.equal(await unconfigured.getOfficeState(ORG), null);
  await assert.rejects(
    unconfigured.start('Bearer ok', ORG, { ok: true, riskVersion: 'qr-ban-risk-v1' }),
    (thrown: unknown) => thrown instanceof OfficeWhatsappServiceError && thrown.code === 'not-configured',
  );
  await assert.rejects(
    unconfigured.qrImage('Bearer ok', ORG),
    (thrown: unknown) => thrown instanceof OfficeWhatsappServiceError && thrown.code === 'not-configured',
  );
});

test('owner revoke is not auto-rebound by polling while the provider still reports WORKING', async () => {
  const { store, state } = createStore('owner');
  const { provider } = createProvider({
    async status() {
      return { status: 'WORKING', channelSessionId: CHANNEL };
    },
    async start() {
      return { status: 'WORKING', channelSessionId: CHANNEL };
    },
  });
  const service = new OfficeWhatsappConnectionService(humanRead(), store, provider);
  assert.equal((await service.getStatus('Bearer ok', ORG)).state, 'connected');
  const revoked = await service.revoke('Bearer ok', ORG);
  assert.equal(revoked.state, 'disconnected');
  assert.equal(state.binding?.revokeReason, 'owner');
  assert.equal(state.records.length, 1);

  const afterRevoke = await service.getStatus('Bearer ok', ORG);
  assert.equal(afterRevoke.state, 'disconnected');
  assert.equal(afterRevoke.providerStatus, 'WORKING');
  assert.equal(afterRevoke.binding, null);
  assert.equal(state.binding?.revokeReason, 'owner');
  assert.equal(state.records.length, 1);

  const explicitRestart = await service.start('Bearer ok', ORG, { ok: true, riskVersion: 'qr-ban-risk-v1' });
  assert.equal(explicitRestart.state, 'connected');
  assert.equal(state.binding?.revokedAt, null);
  assert.equal(state.records.length, 2);
});
