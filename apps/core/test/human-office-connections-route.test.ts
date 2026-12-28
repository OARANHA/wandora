import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  HumanOfficeConnectionsReadService,
  OwnerOfficeConnectionsSnapshot,
} from '../src/supervision/human-office-connections.js';
import { HumanAccessError, type HumanSupervisionReadService } from '../src/supervision/human-read.js';
import { createHumanSupervisionHandler } from '../src/runtime/human-supervision.js';

const ORG = '00000000-0000-0000-0000-0000000000a1';
const ORG_OTHER = '00000000-0000-0000-0000-0000000000b1';
const USER = '20000000-0000-0000-0000-0000000000a1';

function baseService(): HumanSupervisionReadService {
  return {
    async getSessionContext() {
      return { user: { id: USER, name: 'Gestora' }, organizations: [] };
    },
    async listAttentionRequired() { return []; },
    async listConversations() { return []; },
    async getConversationDetail() { throw new Error('not used'); },
  } as unknown as HumanSupervisionReadService;
}

function handlerWith(service?: HumanOfficeConnectionsReadService) {
  return createHumanSupervisionHandler(
    baseService(),
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined,
    service,
  );
}

test('office connections GET is canonical read-only and rejects non-GET', async () => {
  const snapshot: OwnerOfficeConnectionsSnapshot = {
    company: { id: ORG, name: 'Empresa A', role: 'owner' },
    whatsapp: { state: 'not-configured' },
    email: { state: 'not-configured' },
    personalAssistant: { state: 'not-configured' },
    otherApps: { state: 'not-configured' },
  };
  const service = {
    async getOfficeConnections(_authorization: string | undefined, organizationId: string) {
      if (organizationId !== ORG) throw new HumanAccessError('forbidden', 'Organization access is not allowed.');
      return snapshot;
    },
  } as unknown as HumanOfficeConnectionsReadService;
  const handler = handlerWith(service);

  const allowed = await handler({
    method: 'GET',
    pathname: `/api/v1/organizations/${ORG}/office-connections`,
    authorization: 'Bearer fixture',
  });
  assert.equal(allowed.status, 200);
  assert.deepEqual(allowed.body, snapshot);
  const encoded = JSON.stringify(allowed.body);
  for (const forbidden of ['secret', 'token', 'oauth', 'stripe', 'phone', 'email@']) {
    assert.equal(encoded.includes(forbidden), false);
  }

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const rejected = await handler({
      method,
      pathname: `/api/v1/organizations/${ORG}/office-connections`,
      authorization: 'Bearer fixture',
    });
    assert.equal(rejected.status, 405);
  }

  const invalidId = await handler({
    method: 'GET',
    pathname: '/api/v1/organizations/not-a-uuid/office-connections',
    authorization: 'Bearer fixture',
  });
  assert.equal(invalidId.status, 404);

  const missingService = await handlerWith();
  const closed = await missingService({
    method: 'GET',
    pathname: `/api/v1/organizations/${ORG}/office-connections`,
    authorization: 'Bearer fixture',
  });
  assert.equal(closed.status, 404);
});

test('office connections fails closed for another company without leaking states', async () => {
  const service = {
    async getOfficeConnections(_authorization: string | undefined, organizationId: string) {
      if (organizationId !== ORG) throw new HumanAccessError('forbidden', 'Organization access is not allowed.');
      return {
        company: { id: ORG, name: 'Empresa A', role: 'owner' as const },
        whatsapp: { state: 'simulated' as const },
        email: { state: 'not-configured' as const },
        personalAssistant: { state: 'not-configured' as const },
        otherApps: { state: 'not-configured' as const },
      };
    },
  } as unknown as HumanOfficeConnectionsReadService;
  const handler = handlerWith(service);
  const response = await handler({
    method: 'GET',
    pathname: `/api/v1/organizations/${ORG_OTHER}/office-connections`,
    authorization: 'Bearer fixture',
  });
  assert.equal(response.status, 403);
  assert.deepEqual(response.body, { error: 'forbidden' });
  assert.equal(JSON.stringify(response.body).includes('Empresa A'), false);
});
