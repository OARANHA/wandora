import assert from 'node:assert/strict';
import test from 'node:test';
import type { HumanOwnerConsoleReadService, OwnerConsoleSnapshot } from '../src/supervision/human-owner-console.js';
import { HumanAccessError, type HumanSupervisionReadService } from '../src/supervision/human-read.js';
import { createHumanSupervisionHandler } from '../src/runtime/human-supervision.js';

const ORG = '00000000-0000-0000-0000-0000000000a1';
const USER = '20000000-0000-0000-0000-0000000000a1';

function baseService(): HumanSupervisionReadService {
  return {
    async getSessionContext() {
      return { user: { id: USER, name: 'Gestor' }, organizations: [] };
    },
    async listAttentionRequired() { return []; },
    async listConversations() { return []; },
    async getConversationDetail() { throw new Error('not used'); },
  } as unknown as HumanSupervisionReadService;
}

function consoleService(snapshot?: OwnerConsoleSnapshot): HumanOwnerConsoleReadService {
  return {
    async getOwnerConsole(_authorization: string | undefined, organizationId: string) {
      if (organizationId !== ORG) throw new HumanAccessError('forbidden', 'Organization access is not allowed.');
      return snapshot ?? {
        company: { id: ORG, name: 'Empresa A', role: 'owner' },
        employees: [],
        recentWork: [],
        pendingApprovals: [],
        plan: { state: 'not-configured' },
        ownerWhatsappChannel: { state: 'not-configured' },
      };
    },
  } as unknown as HumanOwnerConsoleReadService;
}

test('owner console GET is canonical read-only and rejects non-GET', async () => {
  const snapshot: OwnerConsoleSnapshot = {
    company: { id: ORG, name: 'Empresa A', role: 'owner' },
    employees: [{
      id: '30000000-0000-0000-0000-0000000000a1',
      name: 'Ana',
      role: 'commercial-assistant',
      status: 'active',
      autonomy: 'supervised',
      approvalRequiredFor: [
        'discount',
        'special-price',
        'delivery-deadline',
        'payment-terms',
        'contractual',
      ],
      mailbox: { state: 'not-configured', address: null },
    }],
    recentWork: [{
      id: '40000000-0000-0000-0000-0000000000a1',
      employeeId: '30000000-0000-0000-0000-0000000000a1',
      employeeName: 'Ana',
      title: 'Resumo do atendimento',
      state: 'review-ready',
      result: { summary: 'Resultado pronto para revisão.' },
      updatedAt: '2026-12-28T12:00:00.000Z',
    }],
    pendingApprovals: [{
      workItemId: '50000000-0000-0000-0000-0000000000a1',
      employeeName: 'Ana',
      contactLabel: 'Cliente A',
      proposalSummary: 'Resposta segura A',
      updatedAt: '2026-12-28T12:00:00.000Z',
    }],
    plan: { state: 'not-configured' },
    ownerWhatsappChannel: { state: 'not-configured' },
  };
  const handler = createHumanSupervisionHandler(baseService(), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, consoleService(snapshot));

  const allowed = await handler({
    method: 'GET',
    pathname: `/api/v1/organizations/${ORG}/owner-console`,
    authorization: 'Bearer fixture',
  });
  assert.equal(allowed.status, 200);
  assert.deepEqual(allowed.body, snapshot);
  const encoded = JSON.stringify(allowed.body);
  assert.equal(encoded.includes('secret'), false);
  assert.equal(encoded.includes('token'), false);
  assert.equal(encoded.includes('paperclip'), false);
  assert.equal(encoded.includes('stripe'), false);
  assert.equal(encoded.includes('phone'), false);
  assert.equal(encoded.includes('auxiliar'), false);

  const post = await handler({
    method: 'POST',
    pathname: `/api/v1/organizations/${ORG}/owner-console`,
    authorization: 'Bearer fixture',
  });
  assert.equal(post.status, 405);

  const invalidId = await handler({
    method: 'GET',
    pathname: '/api/v1/organizations/not-a-uuid/owner-console',
    authorization: 'Bearer fixture',
  });
  assert.equal(invalidId.status, 404);

  const missingService = createHumanSupervisionHandler(baseService());
  const closed = await missingService({
    method: 'GET',
    pathname: `/api/v1/organizations/${ORG}/owner-console`,
    authorization: 'Bearer fixture',
  });
  assert.equal(closed.status, 404);
});

test('owner console fails closed for another company without returning any snapshot', async () => {
  const handler = createHumanSupervisionHandler(baseService(), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, consoleService());
  const otherOrg = '00000000-0000-0000-0000-0000000000b1';
  const response = await handler({
    method: 'GET',
    pathname: `/api/v1/organizations/${otherOrg}/owner-console`,
    authorization: 'Bearer fixture',
  });
  assert.equal(response.status, 403);
  assert.deepEqual(response.body, { error: 'forbidden' });
  assert.equal(JSON.stringify(response.body).includes('Empresa A'), false);
});
