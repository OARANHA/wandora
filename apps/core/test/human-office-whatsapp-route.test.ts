import assert from 'node:assert/strict';
import test from 'node:test';
import type { HumanSupervisionReadService } from '../src/supervision/human-read.js';
import {
  OfficeWhatsappServiceError,
  type OfficeWhatsappConnectionService,
  type OfficeWhatsappStartRequest,
  type OfficeWhatsappStatusView,
} from '../src/supervision/human-office-whatsapp.js';
import { createHumanSupervisionHandler } from '../src/runtime/human-supervision.js';

const ORG = '00000000-0000-4000-8000-0000000000a1';
const USER = '10000000-0000-4000-8000-0000000000a1';

function baseService(): HumanSupervisionReadService {
  return {
    async getSessionContext() {
      return { user: { id: USER, name: 'Dona' }, organizations: [] };
    },
    async listAttentionRequired() { return []; },
    async listConversations() { return []; },
    async getConversationDetail() { throw new Error('not used'); },
  } as unknown as HumanSupervisionReadService;
}

function handlerWith(service?: OfficeWhatsappConnectionService) {
  return createHumanSupervisionHandler(
    baseService(),
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, service,
  );
}

function connectedView(): OfficeWhatsappStatusView {
  return {
    organizationId: ORG,
    realAvailable: true,
    state: 'connected',
    providerStatus: 'WORKING',
    qrAvailable: false,
    binding: {
      connectedAt: '2027-01-02T12:00:00.000Z',
      connectedByUserId: USER,
    },
  };
}

test('WhatsApp routes are authenticated, scoped, method-checked and never expose secrets', async () => {
  const calls: Array<{ action: string; input: unknown }> = [];
  const service = {
    async getStatus(_authorization: string | undefined, organizationId: string) {
      calls.push({ action: 'status', input: organizationId });
      if (organizationId !== ORG) throw new Error('wrong org');
      return connectedView();
    },
    async start(_authorization: string | undefined, organizationId: string, request: OfficeWhatsappStartRequest) {
      calls.push({ action: 'start', input: { organizationId, request } });
      if (organizationId !== ORG) throw new Error('wrong org');
      if (!request.ok) {
        throw new OfficeWhatsappServiceError(
          request.code === 'risk-not-acknowledged' ? 'risk-not-acknowledged' : 'invalid-request',
          'invalid',
        );
      }
      return {
        organizationId: ORG,
        realAvailable: true,
        state: 'pending',
        providerStatus: 'SCAN_QR_CODE',
        qrAvailable: true,
        binding: null,
      };
    },
    async qrImage(_authorization: string | undefined, organizationId: string) {
      calls.push({ action: 'qr', input: organizationId });
      if (organizationId !== ORG) throw new Error('wrong org');
      return { organizationId: ORG, imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
    },
    async revoke(_authorization: string | undefined, organizationId: string) {
      calls.push({ action: 'revoke', input: organizationId });
      if (organizationId !== ORG) throw new Error('wrong org');
      return { organizationId: ORG, state: 'disconnected' as const, providerConfirmed: true };
    },
  } as unknown as OfficeWhatsappConnectionService;
  const handler = handlerWith(service);

  const status = await handler({
    method: 'GET',
    pathname: `/api/v1/organizations/${ORG}/office-connections/whatsapp/status`,
    authorization: 'Bearer fixture',
  });
  assert.equal(status.status, 200);
  assert.deepEqual(status.body, connectedView());
  const encoded = JSON.stringify(status.body);
  for (const forbidden of ['token', 'secret', 'oauth', 'stripe', 'providerUrl']) {
    assert.equal(encoded.includes(forbidden), false);
  }

  const connect = await handler({
    method: 'POST',
    pathname: `/api/v1/organizations/${ORG}/office-connections/whatsapp/connect`,
    authorization: 'Bearer fixture',
    rawBody: JSON.stringify({ riskAcknowledged: true, riskVersion: 'qr-ban-risk-v1' }),
  });
  assert.equal(connect.status, 200);
  assert.equal((connect.body as { state?: string }).state, 'pending');
  const startCall = calls.find((entry) => entry.action === 'start');
  assert.deepEqual(startCall?.input, {
    organizationId: ORG,
    request: { ok: true, riskVersion: 'qr-ban-risk-v1' },
  });

  const riskMissing = await handler({
    method: 'POST',
    pathname: `/api/v1/organizations/${ORG}/office-connections/whatsapp/connect`,
    authorization: 'Bearer fixture',
    rawBody: JSON.stringify({ riskAcknowledged: false, riskVersion: 'qr-ban-risk-v1' }),
  });
  assert.equal(riskMissing.status, 400);
  assert.deepEqual(riskMissing.body, { error: 'whatsapp-risk-not-acknowledged' });

  const invalidBody = await handler({
    method: 'POST',
    pathname: `/api/v1/organizations/${ORG}/office-connections/whatsapp/connect`,
    authorization: 'Bearer fixture',
    rawBody: '{broken',
  });
  assert.equal(invalidBody.status, 400);
  assert.deepEqual(invalidBody.body, { error: 'invalid-whatsapp-request' });

  const qr = await handler({
    method: 'GET',
    pathname: `/api/v1/organizations/${ORG}/office-connections/whatsapp/qr`,
    authorization: 'Bearer fixture',
  });
  assert.equal(qr.status, 200);
  assert.match(String(qr.body.imageDataUrl), /^data:image\/png;base64,/);

  const revoke = await handler({
    method: 'POST',
    pathname: `/api/v1/organizations/${ORG}/office-connections/whatsapp/revoke`,
    authorization: 'Bearer fixture',
  });
  assert.equal(revoke.status, 200);
  assert.deepEqual(revoke.body, { organizationId: ORG, state: 'disconnected', providerConfirmed: true });

  for (const [method, path] of [
    ['POST', 'status'],
    ['GET', 'connect'],
    ['POST', 'qr'],
    ['GET', 'revoke'],
  ] as const) {
    const rejected = await handler({
      method,
      pathname: `/api/v1/organizations/${ORG}/office-connections/whatsapp/${path}`,
      authorization: 'Bearer fixture',
    });
    assert.equal(rejected.status, 405);
  }

  for (const path of ['status', 'connect', 'qr', 'revoke']) {
    const invalid = await handler({
      method: path === 'status' || path === 'qr' ? 'GET' : 'POST',
      pathname: `/api/v1/organizations/not-a-uuid/office-connections/whatsapp/${path}`,
      authorization: 'Bearer fixture',
    });
    assert.equal(invalid.status, 404);
  }

  const missing = handlerWith(undefined);
  const closed = await missing({
    method: 'GET',
    pathname: `/api/v1/organizations/${ORG}/office-connections/whatsapp/status`,
    authorization: 'Bearer fixture',
  });
  assert.equal(closed.status, 404);
});

test('WhatsApp route maps service failures fail-closed with named errors', async () => {
  const cases: Array<{
    code: OfficeWhatsappServiceError['code'];
    status: number;
    error: string;
    path: string;
    method: string;
    call: 'status' | 'start' | 'qrImage' | 'revoke';
  }> = [
    { code: 'forbidden', status: 403, error: 'forbidden', path: 'status', method: 'GET', call: 'status' },
    { code: 'not-configured', status: 503, error: 'whatsapp-not-configured', path: 'status', method: 'GET', call: 'status' },
    { code: 'credential-unavailable', status: 503, error: 'whatsapp-connection-unavailable', path: 'status', method: 'GET', call: 'status' },
    { code: 'provider-unavailable', status: 503, error: 'whatsapp-provider-unavailable', path: 'connect', method: 'POST', call: 'start' },
    { code: 'qr-not-ready', status: 409, error: 'whatsapp-qr-not-ready', path: 'qr', method: 'GET', call: 'qrImage' },
    { code: 'store-unavailable', status: 503, error: 'whatsapp-connection-unavailable', path: 'revoke', method: 'POST', call: 'revoke' },
  ];
  for (const entry of cases) {
    const service = {
      async getStatus() { throw new OfficeWhatsappServiceError(entry.code, 'failure'); },
      async start() { throw new OfficeWhatsappServiceError(entry.code, 'failure'); },
      async qrImage() { throw new OfficeWhatsappServiceError(entry.code, 'failure'); },
      async revoke() { throw new OfficeWhatsappServiceError(entry.code, 'failure'); },
    } as unknown as OfficeWhatsappConnectionService;
    const handler = handlerWith(service);
    const response = await handler({
      method: entry.method,
      pathname: `/api/v1/organizations/${ORG}/office-connections/whatsapp/${entry.path}`,
      authorization: 'Bearer fixture',
      rawBody: entry.path === 'connect'
        ? JSON.stringify({ riskAcknowledged: true, riskVersion: 'qr-ban-risk-v1' })
        : undefined,
    });
    assert.equal(response.status, entry.status, `${entry.call}:${entry.code}`);
    assert.deepEqual(response.body, { error: entry.error }, `${entry.call}:${entry.code}`);
  }
});
