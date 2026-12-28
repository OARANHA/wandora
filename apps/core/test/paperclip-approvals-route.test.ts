import assert from 'node:assert/strict';
import test from 'node:test';
import { HumanAuthError } from '../src/human-auth/es256-jwks.js';
import { createHumanSupervisionHandler } from '../src/runtime/human-supervision.js';
import type { HumanSupervisionReadService } from '../src/supervision/human-read.js';
import { HumanAccessError } from '../src/supervision/human-read.js';
import {
  PaperclipApprovalError,
  type PaperclipApprovalService,
} from '../src/supervision/paperclip-approvals.js';
import type { HumanSendProposalService } from '../src/supervision/human-send-proposal.js';

const ORG = '00000000-0000-0000-0000-0000000000a1';
const APPROVAL = '70000000-0000-0000-0000-0000000000a1';
const WORK = '60000000-0000-0000-0000-0000000000a1';
const PROPOSAL = '70000000-0000-0000-0000-0000000000a2';
const PAPERCLIP_ITEM = {
  source: 'paperclip' as const,
  approvalId: APPROVAL,
  actionRequestId: '80000000-0000-0000-0000-0000000000a1',
  toolName: 'elus360_create_task' as const,
  toolLabel: 'Criar tarefa no CRM',
  title: 'Criar tarefa no CRM',
  summary: 'A funcionária digital pediu autorização para criar uma tarefa no CRM ELUS360.',
  employeeName: 'Ana',
  fields: [{ label: 'Título da tarefa', value: 'Ligar para o cliente' }],
  createdAt: '2026-12-28T05:00:00.000Z',
  detailsAvailable: true,
};
const SEND_ITEM = {
  proposalId: PROPOSAL,
  workItemId: WORK,
  conversationId: '50000000-0000-0000-0000-0000000000a1',
  employeeName: 'Ana',
  contactLabel: 'Cliente A',
  channel: 'whatsapp',
  recipientMasked: '+5551••••0001',
  text: 'Resposta segura',
  rationale: 'Sem compromisso',
  createdAt: '2026-12-28T05:00:00.000Z',
  sendAction: { state: 'unavailable' as const, reason: 'channel-unavailable' as const },
};

function readService(): HumanSupervisionReadService {
  return {} as unknown as HumanSupervisionReadService;
}

function handler(options: {
  send?: HumanSendProposalService;
  paperclip?: PaperclipApprovalService;
}) {
  return createHumanSupervisionHandler(
    readService(),
    options.send,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.paperclip,
  );
}

test('approvals queue is hidden without either service and requires exact UUID route', async () => {
  const h = handler({});
  assert.deepEqual(await h({
    method: 'GET', pathname: `/api/v1/organizations/${ORG}/approvals`, authorization: 'Bearer x',
  }), { status: 404, body: { error: 'not-found' } });
  assert.deepEqual(await h({
    method: 'POST',
    pathname: `/api/v1/organizations/${ORG}/approvals/${APPROVAL}/approve`,
    authorization: 'Bearer x',
  }), { status: 404, body: { error: 'not-found' } });
});

test('queue merges supervised proposals and Paperclip native approvals without duplicating either', async () => {
  const sendCalls: unknown[] = [];
  const paperclipCalls: unknown[] = [];
  const send = {
    async listPendingApprovals(args: unknown) {
      sendCalls.push(args);
      return [SEND_ITEM];
    },
  } as unknown as HumanSendProposalService;
  const paperclip = {
    async listPendingApprovals(args: unknown) {
      paperclipCalls.push(args);
      return [PAPERCLIP_ITEM];
    },
  } as unknown as PaperclipApprovalService;
  const h = handler({ send, paperclip });
  const response = await h({
    method: 'GET', pathname: `/api/v1/organizations/${ORG}/approvals`, authorization: 'Bearer x',
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { items: [SEND_ITEM, PAPERCLIP_ITEM] });
  assert.deepEqual(sendCalls, [{ authorization: 'Bearer x', organizationId: ORG }]);
  assert.deepEqual(paperclipCalls, [{ authorization: 'Bearer x', organizationId: ORG }]);
});

test('queue still shows supervised proposals and flags Paperclip unavailability instead of hiding the outage', async () => {
  const send = {
    async listPendingApprovals() {
      return [SEND_ITEM];
    },
  } as unknown as HumanSendProposalService;
  const paperclip = {
    async listPendingApprovals() {
      throw new PaperclipApprovalError('paperclip-unavailable', 502, 'Paperclip down');
    },
  } as unknown as PaperclipApprovalService;
  const h = handler({ send, paperclip });
  const response = await h({
    method: 'GET', pathname: `/api/v1/organizations/${ORG}/approvals`, authorization: 'Bearer x',
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { items: [SEND_ITEM], paperclipUnavailable: true });

  const forbidden = {
    async listPendingApprovals() {
      throw new HumanAccessError('forbidden', 'no');
    },
  } as unknown as PaperclipApprovalService;
  const forbiddenResponse = await handler({ send, paperclip: forbidden })({
    method: 'GET', pathname: `/api/v1/organizations/${ORG}/approvals`, authorization: 'Bearer x',
  });
  assert.deepEqual(forbiddenResponse, { status: 403, body: { error: 'forbidden' } });
});

test('Paperclip approve route is POST-only, UUID-bound, body-closed and forwards only canonical selectors', async () => {
  const approveCalls: unknown[] = [];
  const rejectCalls: unknown[] = [];
  const paperclip = {
    async approveApproval(args: unknown) {
      approveCalls.push(args);
      return {
        status: 'approved' as const,
        approvalId: APPROVAL,
        actionRequestId: PAPERCLIP_ITEM.actionRequestId,
        toolName: 'elus360_create_task' as const,
        alreadyDecided: false,
        executionStatus: 'executed' as const,
      };
    },
    async rejectApproval(args: unknown) {
      rejectCalls.push(args);
      return {
        status: 'rejected' as const,
        approvalId: APPROVAL,
        actionRequestId: PAPERCLIP_ITEM.actionRequestId,
        toolName: 'elus360_create_task' as const,
        alreadyDecided: false,
      };
    },
  } as unknown as PaperclipApprovalService;
  const h = handler({ paperclip });
  const base = `/api/v1/organizations/${ORG}/approvals/${APPROVAL}`;

  assert.equal((await h({
    method: 'GET', pathname: base + '/approve', authorization: 'Bearer x',
  })).status, 405);
  assert.equal((await h({
    method: 'POST', pathname: `/api/v1/organizations/not-a-uuid/approvals/${APPROVAL}/approve`, authorization: 'Bearer x',
  })).status, 404);
  assert.equal((await h({
    method: 'POST', pathname: `/api/v1/organizations/${ORG}/approvals/not-a-uuid/approve`, authorization: 'Bearer x',
  })).status, 404);
  assert.deepEqual(await h({
    method: 'POST', pathname: base + '/approve', authorization: 'Bearer x', rawBody: JSON.stringify({ extra: true }),
  }), { status: 400, body: { error: 'invalid-decision-request' } });
  assert.equal(approveCalls.length, 0);

  const approved = await h({
    method: 'POST', pathname: base + '/approve', authorization: 'Bearer x',
  });
  assert.equal(approved.status, 200);
  assert.equal((approved.body as { executionStatus?: string }).executionStatus, 'executed');
  assert.deepEqual(approveCalls, [{ authorization: 'Bearer x', organizationId: ORG, approvalId: APPROVAL }]);

  const rejected = await h({
    method: 'POST', pathname: base + '/reject', authorization: 'Bearer x',
  });
  assert.equal(rejected.status, 200);
  assert.deepEqual(rejectCalls, [{ authorization: 'Bearer x', organizationId: ORG, approvalId: APPROVAL }]);
  assert.equal((await h({
    method: 'GET', pathname: base + '/reject', authorization: 'Bearer x',
  })).status, 405);
  assert.equal((await h({
    method: 'POST', pathname: `/api/v1/organizations/${ORG}/approvals/${APPROVAL}/cancel`, authorization: 'Bearer x',
  })).status, 405);
  assert.equal(approveCalls.length, 1);
  assert.equal(rejectCalls.length, 1);
});

test('Paperclip decision route maps missing or invalid token to 401', async () => {
  let called = 0;
  const paperclip = {
    async approveApproval() {
      called += 1;
      throw new HumanAuthError('invalid-token', 'missing token');
    },
    async rejectApproval() {
      called += 1;
      throw new HumanAuthError('invalid-token', 'missing token');
    },
  } as unknown as PaperclipApprovalService;
  const h = handler({ paperclip });
  for (const decision of ['approve', 'reject']) {
    const response = await h({
      method: 'POST',
      pathname: `/api/v1/organizations/${ORG}/approvals/${APPROVAL}/${decision}`,
      authorization: undefined,
    });
    assert.deepEqual(response, { status: 401, body: { error: 'unauthorized' } });
  }
  assert.equal(called, 2);
});

test('Paperclip decision conflicts and upstream failures map to normalized statuses', async () => {
  const cases: Array<[PaperclipApprovalError, number, string]> = [
    [new PaperclipApprovalError('already-decided', 409, 'decided'), 409, 'already-decided'],
    [new PaperclipApprovalError('details-unavailable', 409, 'no details'), 409, 'details-unavailable'],
    [new PaperclipApprovalError('approval-not-pending', 409, 'not pending'), 409, 'approval-not-pending'],
    [new PaperclipApprovalError('not-found', 404, 'missing'), 404, 'not-found'],
    [new PaperclipApprovalError('paperclip-unavailable', 502, 'down'), 502, 'paperclip-unavailable'],
  ];
  for (const [error, status, code] of cases) {
    const paperclip = {
      async approveApproval() {
        throw error;
      },
    } as unknown as PaperclipApprovalService;
    const response = await handler({ paperclip })({
      method: 'POST',
      pathname: `/api/v1/organizations/${ORG}/approvals/${APPROVAL}/approve`,
      authorization: 'Bearer x',
    });
    assert.equal(response.status, status);
    assert.deepEqual(response.body, { error: code });
  }
});
