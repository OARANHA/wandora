import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Pool } from 'pg';
import { HumanAuthError, type HumanTokenVerifier } from '../src/human-auth/es256-jwks.js';
import { HumanAccessError } from '../src/supervision/human-read.js';
import {
  PaperclipApprovalError,
  PaperclipApprovalService,
  PaperclipApprovalsClientError,
  type PaperclipApprovalsClient,
} from '../src/supervision/paperclip-approvals.js';

const ORG_A = '00000000-0000-0000-0000-0000000000a1';
const ORG_B = '00000000-0000-0000-0000-0000000000b1';
const COMPANY_A = '11111111-1111-4111-8111-1111111111a1';
const COMPANY_B = '11111111-1111-4111-8111-1111111111b1';
const OWNER_A = '10000000-0000-0000-0000-0000000000a1';
const MEMBER_A = '10000000-0000-0000-0000-0000000000a2';
const OWNER_B = '10000000-0000-0000-0000-0000000000b1';
const SUBJECT_OWNER_A = 'paperclip-approvals-owner-a';
const SUBJECT_MEMBER_A = 'paperclip-approvals-member-a';
const SUBJECT_OWNER_B = 'paperclip-approvals-owner-b';
const APPROVAL_TASK = '70000000-0000-0000-0000-0000000000a1';
const APPROVAL_LEAD = '70000000-0000-0000-0000-0000000000a2';
const APPROVAL_NO_DETAILS = '70000000-0000-0000-0000-0000000000a3';
const APPROVAL_OTHER_TOOL = '70000000-0000-0000-0000-0000000000a4';
const APPROVAL_OTHER_TYPE = '70000000-0000-0000-0000-0000000000a5';
const APPROVAL_B = '70000000-0000-0000-0000-0000000000b1';
const ACTION_TASK = '80000000-0000-0000-0000-0000000000a1';
const ACTION_LEAD = '80000000-0000-0000-0000-0000000000a2';
const ACTION_NO_DETAILS = '80000000-0000-0000-0000-0000000000a3';
const ACTION_OTHER_TOOL = '80000000-0000-0000-0000-0000000000a4';
const ACTION_OTHER_TYPE = '80000000-0000-0000-0000-0000000000a5';
const ACTION_B = '80000000-0000-0000-0000-0000000000b1';
const CREATED_AT = '2026-12-28T05:00:00.000Z';
const NOW = '2026-12-28T05:01:00.000Z';

const runtimePool = new Pool({ connectionString: process.env.DATABASE_URL });
const fixturePool = new Pool({ connectionString: process.env.FIXTURE_DATABASE_URL });

after(async () => {
  await Promise.all([runtimePool.end(), fixturePool.end()]);
});

const verifier = (subject: string): HumanTokenVerifier => ({
  async verifyAuthorization(authorization) {
    if (authorization !== `Bearer ${subject}`) {
      throw new HumanAuthError('invalid-token', 'invalid fixture token');
    }
    return { subject };
  },
});

type FakeApproval = {
  id: string;
  companyId: string;
  type: string;
  status: string;
  payload: Record<string, unknown>;
  requestedByAgentId: string;
  createdAt: string;
};

type FakeAction = { status: string; executeCount: number };

function fakePaperclip() {
  const approvals = new Map<string, FakeApproval>([
    [APPROVAL_TASK, {
      id: APPROVAL_TASK, companyId: COMPANY_A, type: 'request_board_approval', status: 'pending',
      payload: {
        source: 'tool_gateway', tool: 'elus360_create_task', actionRequestId: ACTION_TASK,
        secretId: 'never-shown', token: 'never-shown',
      },
      requestedByAgentId: 'agent-ana', createdAt: CREATED_AT,
    }],
    [APPROVAL_LEAD, {
      id: APPROVAL_LEAD, companyId: COMPANY_A, type: 'request_board_approval', status: 'pending',
      payload: {
        source: 'tool_gateway', tool: 'elus360_update_lead', actionRequestId: ACTION_LEAD,
      },
      requestedByAgentId: 'agent-ana', createdAt: '2026-12-28T04:59:00.000Z',
    }],
    [APPROVAL_NO_DETAILS, {
      id: APPROVAL_NO_DETAILS, companyId: COMPANY_A, type: 'request_board_approval', status: 'pending',
      payload: {
        source: 'tool_gateway', tool: 'elus360_assign_conversation', actionRequestId: ACTION_NO_DETAILS,
      },
      requestedByAgentId: 'agent-ana', createdAt: '2026-12-28T04:58:00.000Z',
    }],
    [APPROVAL_OTHER_TOOL, {
      id: APPROVAL_OTHER_TOOL, companyId: COMPANY_A, type: 'request_board_approval', status: 'pending',
      payload: {
        source: 'tool_gateway', tool: 'stripe_create_refund', actionRequestId: ACTION_OTHER_TOOL,
      },
      requestedByAgentId: 'agent-ana', createdAt: CREATED_AT,
    }],
    [APPROVAL_OTHER_TYPE, {
      id: APPROVAL_OTHER_TYPE, companyId: COMPANY_A, type: 'hire_agent', status: 'pending',
      payload: { source: 'tool_gateway', tool: 'elus360_create_task', actionRequestId: ACTION_OTHER_TYPE },
      requestedByAgentId: 'agent-ana', createdAt: CREATED_AT,
    }],
    [APPROVAL_B, {
      id: APPROVAL_B, companyId: COMPANY_B, type: 'request_board_approval', status: 'pending',
      payload: {
        source: 'tool_gateway', tool: 'elus360_create_task', actionRequestId: ACTION_B,
      },
      requestedByAgentId: 'agent-b', createdAt: CREATED_AT,
    }],
  ]);
  const actions = new Map<string, FakeAction>([
    [ACTION_TASK, { status: 'pending', executeCount: 0 }],
    [ACTION_LEAD, { status: 'pending', executeCount: 0 }],
    [ACTION_NO_DETAILS, { status: 'pending', executeCount: 0 }],
    [ACTION_OTHER_TOOL, { status: 'pending', executeCount: 0 }],
    [ACTION_OTHER_TYPE, { status: 'pending', executeCount: 0 }],
    [ACTION_B, { status: 'pending', executeCount: 0 }],
  ]);
  const calls: Array<{ method: string; id: string }> = [];
  const audit = [
    {
      action: 'tool_gateway.approval_requested',
      agentDisplayName: 'Ana',
      details: {
        approvalId: APPROVAL_TASK, actionRequestId: ACTION_TASK, tool: 'elus360_create_task',
        argumentsSummary: {
          summary: JSON.stringify({
            title: 'Ligar para o cliente sobre o orçamento',
            description: 'Confirmar prazo e condições.',
            priority: 'high',
            lead_id: '90000000-0000-4000-8000-000000000001',
            secretId: 'never-shown',
          }),
          sha256: 'a'.repeat(64),
        },
      },
    },
    {
      action: 'tool_gateway.approval_requested',
      agentDisplayName: 'Ana',
      details: {
        approvalId: APPROVAL_LEAD, actionRequestId: ACTION_LEAD, tool: 'elus360_update_lead',
        argumentsSummary: {
          summary: JSON.stringify({
            lead_id: '90000000-0000-4000-8000-000000000001',
            title: 'Lead qualificado',
            value_cents: 123456,
            tags_adicionar: ['prioridade', 'orçamento'],
          }),
          sha256: 'b'.repeat(64),
        },
      },
    },
    {
      action: 'tool_gateway.approval_requested',
      agentDisplayName: 'Ana',
      details: {
        approvalId: APPROVAL_OTHER_TOOL, actionRequestId: ACTION_OTHER_TOOL, tool: 'stripe_create_refund',
        argumentsSummary: { summary: JSON.stringify({ amount: 1 }) },
      },
    },
    {
      action: 'tool_gateway.approval_requested',
      agentDisplayName: 'Ana',
      details: {
        approvalId: APPROVAL_OTHER_TYPE, actionRequestId: ACTION_OTHER_TYPE, tool: 'elus360_create_task',
        argumentsSummary: { summary: JSON.stringify({ title: 'Nao deve aparecer' }) },
      },
    },
    {
      action: 'tool_gateway.approval_requested',
      agentDisplayName: 'Ana B',
      details: {
        approvalId: APPROVAL_B, actionRequestId: ACTION_B, tool: 'elus360_create_task',
        argumentsSummary: { summary: JSON.stringify({ title: 'Empresa B' }) },
      },
    },
  ];
  const client: PaperclipApprovalsClient = {
    async listPendingApprovals(companyId) {
      calls.push({ method: 'list', id: companyId });
      return [...approvals.values()].filter((item) => item.companyId === companyId);
    },
    async listApprovalAudit(companyId) {
      calls.push({ method: 'audit', id: companyId });
      const ids = new Set([...approvals.values()].filter((item) => item.companyId === companyId).map((item) => item.id));
      return audit.filter((event) => ids.has(String(event.details.approvalId)));
    },
    async getApproval(approvalId) {
      calls.push({ method: 'get', id: approvalId });
      const found = approvals.get(approvalId);
      if (!found) throw new PaperclipApprovalsClientError('not-found', 'missing');
      return found;
    },
    async approveApproval(approvalId) {
      calls.push({ method: 'approve-formal', id: approvalId });
      const found = approvals.get(approvalId)!;
      if (found.status === 'pending' || found.status === 'revision_requested') found.status = 'approved';
      else if (found.status !== 'approved') throw new PaperclipApprovalsClientError('conflict', 'not pending');
      return found;
    },
    async rejectApproval(approvalId) {
      calls.push({ method: 'reject-formal', id: approvalId });
      const found = approvals.get(approvalId)!;
      if (found.status === 'pending' || found.status === 'revision_requested') found.status = 'rejected';
      else if (found.status !== 'rejected') throw new PaperclipApprovalsClientError('conflict', 'not pending');
      return found;
    },
    async approveActionRequest(companyId, actionRequestId) {
      calls.push({ method: 'approve-action', id: actionRequestId });
      const approval = [...approvals.values()].find((item) => item.payload.actionRequestId === actionRequestId);
      if (!approval || approval.companyId !== companyId) throw new PaperclipApprovalsClientError('not-found', 'missing');
      if (approval.status !== 'approved') throw new PaperclipApprovalsClientError('conflict', 'formal approval required');
      const action = actions.get(actionRequestId)!;
      if (action.status === 'rejected') throw new PaperclipApprovalsClientError('conflict', 'already rejected');
      if (action.status === 'pending') {
        action.status = 'executed';
        action.executeCount += 1;
      }
      return { status: action.status };
    },
    async declineActionRequest(companyId, actionRequestId) {
      calls.push({ method: 'decline-action', id: actionRequestId });
      const approval = [...approvals.values()].find((item) => item.payload.actionRequestId === actionRequestId);
      if (!approval || approval.companyId !== companyId) throw new PaperclipApprovalsClientError('not-found', 'missing');
      const action = actions.get(actionRequestId)!;
      if (['approved', 'executing', 'executed'].includes(action.status)) {
        throw new PaperclipApprovalsClientError('conflict', 'already approved');
      }
      if (action.status === 'pending') action.status = 'rejected';
      return { status: action.status };
    },
  };
  return { client, approvals, actions, calls };
}

async function resetFixture(): Promise<void> {
  await fixturePool.query(`TRUNCATE
    wandora_private.control_plane_provider_bindings,
    wandora.audit_records, wandora.memberships, wandora.user_identities,
    wandora.users, wandora.organizations RESTART IDENTITY CASCADE`);

  await fixturePool.query(
    `INSERT INTO wandora.organizations (id, slug, display_name)
     VALUES ($1, 'org-a', 'Org A'), ($2, 'org-b', 'Org B')`,
    [ORG_A, ORG_B],
  );
  await fixturePool.query(
    `INSERT INTO wandora.users (id, display_name)
     VALUES ($1, 'Owner A'), ($2, 'Member A'), ($3, 'Owner B')`,
    [OWNER_A, MEMBER_A, OWNER_B],
  );
  await fixturePool.query(
    `INSERT INTO wandora.user_identities (user_id, provider, provider_subject)
     VALUES ($1, 'supabase', $4), ($2, 'supabase', $5), ($3, 'supabase', $6)`,
    [OWNER_A, MEMBER_A, OWNER_B, SUBJECT_OWNER_A, SUBJECT_MEMBER_A, SUBJECT_OWNER_B],
  );
  await fixturePool.query(
    `INSERT INTO wandora.memberships (organization_id, user_id, role, status)
     VALUES ($1, $2, 'owner', 'active'), ($1, $3, 'member', 'active'), ($4, $5, 'owner', 'active')`,
    [ORG_A, OWNER_A, MEMBER_A, ORG_B, OWNER_B],
  );
  await fixturePool.query(
    `INSERT INTO wandora_private.control_plane_provider_bindings
       (organization_id, provider, provider_company_ref)
     VALUES ($1, 'paperclip', $2), ($3, 'paperclip', $4)`,
    [ORG_A, COMPANY_A, ORG_B, COMPANY_B],
  );
}

async function audits(): Promise<Array<{ actor_type: string; actor_id: string; action: string; subject_type: string; subject_id: string; correlation_id: string }>> {
  const result = await fixturePool.query(
    `SELECT actor_type::text AS actor_type, actor_id, action::text AS action,
            subject_type, subject_id, correlation_id
       FROM wandora.audit_records ORDER BY created_at, id`,
  );
  return result.rows as Array<{
    actor_type: string; actor_id: string; action: string;
    subject_type: string; subject_id: string; correlation_id: string;
  }>;
}

async function assertScopeReset(): Promise<void> {
  const result = await runtimePool.query<{ scope: string | null }>(
    `SELECT wandora.current_core_organization_id()::text AS scope`,
  );
  assert.equal(result.rows[0]?.scope, null);
}

test('queue lists only the bound company ELUS360 native approvals with readable CRM fields', async () => {
  await resetFixture();
  const fake = fakePaperclip();
  const service = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_OWNER_A), fake.client, () => NOW,
  );
  const items = await service.listPendingApprovals({
    authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A,
  });
  assert.equal(items.length, 3);
  const byId = new Map(items.map((item) => [item.approvalId, item]));
  assert.equal(byId.has(APPROVAL_OTHER_TOOL), false);
  assert.equal(byId.has(APPROVAL_OTHER_TYPE), false);
  assert.equal(byId.has(APPROVAL_B), false);

  const task = byId.get(APPROVAL_TASK)!;
  assert.equal(task.source, 'paperclip');
  assert.equal(task.toolName, 'elus360_create_task');
  assert.equal(task.employeeName, 'Ana');
  assert.equal(task.detailsAvailable, true);
  assert.deepEqual(task.fields, [
    { label: 'Título da tarefa', value: 'Ligar para o cliente sobre o orçamento' },
    { label: 'Descrição', value: 'Confirmar prazo e condições.' },
    { label: 'Prioridade', value: 'high' },
    { label: 'Lead (ID)', value: '90000000-0000-4000-8000-000000000001' },
  ]);
  assert.equal(JSON.stringify(task).includes('never-shown'), false);
  assert.equal(JSON.stringify(task).includes('secretId'), false);

  const lead = byId.get(APPROVAL_LEAD)!;
  assert.equal(lead.detailsAvailable, true);
  assert.ok(lead.fields.some((field) => field.label === 'Valor do lead' && field.value === 'R$ 1.234,56 (123456 centavos)'));
  assert.ok(lead.fields.some((field) => field.label === 'Adicionar etiquetas' && field.value === 'prioridade, orçamento'));

  const noDetails = byId.get(APPROVAL_NO_DETAILS)!;
  assert.equal(noDetails.detailsAvailable, false);
  assert.deepEqual(noDetails.fields, []);
  assert.deepEqual(fake.calls.filter((call) => call.method === 'audit'), [{ method: 'audit', id: COMPANY_A }]);
  assert.deepEqual(await audits(), []);
  await assertScopeReset();
});

test('member, foreign tenant and cross-company approval fail before any Paperclip mutation', async () => {
  await resetFixture();
  const fake = fakePaperclip();
  const ownerService = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_OWNER_A), fake.client, () => NOW,
  );
  const memberService = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_MEMBER_A), fake.client, () => NOW,
  );
  const ownerBService = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_OWNER_B), fake.client, () => NOW,
  );

  await assert.rejects(
    () => memberService.listPendingApprovals({ authorization: `Bearer ${SUBJECT_MEMBER_A}`, organizationId: ORG_A }),
    (error) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  await assert.rejects(
    () => memberService.approveApproval({
      authorization: `Bearer ${SUBJECT_MEMBER_A}`, organizationId: ORG_A, approvalId: APPROVAL_TASK,
    }),
    (error) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  await assert.rejects(
    () => memberService.rejectApproval({
      authorization: `Bearer ${SUBJECT_MEMBER_A}`, organizationId: ORG_A, approvalId: APPROVAL_TASK,
    }),
    (error) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  await assert.rejects(
    () => ownerBService.approveApproval({
      authorization: `Bearer ${SUBJECT_OWNER_B}`, organizationId: ORG_A, approvalId: APPROVAL_TASK,
    }),
    (error) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  await assert.rejects(
    () => ownerService.approveApproval({
      authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: APPROVAL_B,
    }),
    (error) => error instanceof PaperclipApprovalError && error.code === 'not-found',
  );
  await assert.rejects(
    () => ownerService.rejectApproval({
      authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: APPROVAL_B,
    }),
    (error) => error instanceof PaperclipApprovalError && error.code === 'not-found',
  );
  assert.deepEqual(
    fake.calls.filter((call) => call.method.includes('approve') || call.method.includes('reject') || call.method.includes('decline')),
    [],
  );
  assert.equal(fake.actions.get(ACTION_TASK)?.executeCount, 0);
  assert.equal(fake.actions.get(ACTION_B)?.executeCount, 0);
  assert.deepEqual(await audits(), []);
  await assertScopeReset();
});

test('approving executes the native Paperclip action once; replay and audit are idempotent', async () => {
  await resetFixture();
  const fake = fakePaperclip();
  const service = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_OWNER_A), fake.client, () => NOW,
  );
  const first = await service.approveApproval({
    authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: APPROVAL_TASK,
  });
  assert.deepEqual(first, {
    status: 'approved',
    approvalId: APPROVAL_TASK,
    actionRequestId: ACTION_TASK,
    toolName: 'elus360_create_task',
    alreadyDecided: false,
    executionStatus: 'executed',
  });
  assert.equal(fake.actions.get(ACTION_TASK)?.executeCount, 1);
  assert.equal(fake.approvals.get(APPROVAL_TASK)?.status, 'approved');

  const replay = await service.approveApproval({
    authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: APPROVAL_TASK,
  });
  assert.equal(replay.alreadyDecided, true);
  assert.equal(replay.executionStatus, 'executed');
  assert.equal(fake.actions.get(ACTION_TASK)?.executeCount, 1);
  assert.equal(
    fake.calls.filter((call) => call.method === 'approve-formal' && call.id === APPROVAL_TASK).length,
    1,
  );

  const rows = await audits();
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    actor_type: 'human',
    actor_id: OWNER_A,
    action: 'approval-decided',
    subject_type: 'paperclip-approval:elus360_create_task',
    subject_id: APPROVAL_TASK,
    correlation_id: `paperclip-approve:${APPROVAL_TASK}`,
  });
  await assertScopeReset();
});

test('approve requires readable arguments before touching Paperclip', async () => {
  await resetFixture();
  const fake = fakePaperclip();
  const service = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_OWNER_A), fake.client, () => NOW,
  );
  await assert.rejects(
    () => service.approveApproval({
      authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: APPROVAL_NO_DETAILS,
    }),
    (error) => error instanceof PaperclipApprovalError && error.code === 'details-unavailable' && error.status === 409,
  );
  assert.deepEqual(
    fake.calls.filter((call) => call.method.includes('approve')),
    [],
  );
  assert.equal(fake.actions.get(ACTION_NO_DETAILS)?.executeCount, 0);
  assert.deepEqual(await audits(), []);
});

test('reject blocks the native action without execution, rejects approve-after-reject and is idempotent', async () => {
  await resetFixture();
  const fake = fakePaperclip();
  const service = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_OWNER_A), fake.client, () => NOW,
  );
  const rejected = await service.rejectApproval({
    authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: APPROVAL_TASK,
  });
  assert.deepEqual(rejected, {
    status: 'rejected',
    approvalId: APPROVAL_TASK,
    actionRequestId: ACTION_TASK,
    toolName: 'elus360_create_task',
    alreadyDecided: false,
  });
  assert.equal(fake.actions.get(ACTION_TASK)?.status, 'rejected');
  assert.equal(fake.actions.get(ACTION_TASK)?.executeCount, 0);
  assert.equal(fake.approvals.get(APPROVAL_TASK)?.status, 'rejected');
  const declineIndex = fake.calls.findIndex((call) => call.method === 'decline-action');
  const rejectIndex = fake.calls.findIndex((call) => call.method === 'reject-formal');
  assert.ok(declineIndex >= 0 && rejectIndex >= 0 && declineIndex < rejectIndex);

  const replay = await service.rejectApproval({
    authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: APPROVAL_TASK,
  });
  assert.equal(replay.alreadyDecided, true);
  assert.equal(fake.actions.get(ACTION_TASK)?.executeCount, 0);

  await assert.rejects(
    () => service.approveApproval({
      authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: APPROVAL_TASK,
    }),
    (error) => error instanceof PaperclipApprovalError && error.code === 'already-decided' && error.status === 409,
  );
  assert.equal(fake.actions.get(ACTION_TASK)?.executeCount, 0);

  const rows = await audits();
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    actor_type: 'human',
    actor_id: OWNER_A,
    action: 'approval-decided',
    subject_type: 'paperclip-approval:elus360_create_task',
    subject_id: APPROVAL_TASK,
    correlation_id: `paperclip-reject:${APPROVAL_TASK}`,
  });
  await assertScopeReset();
});

test('reject after approval is refused and approved-formal pending-action replay reconciles exactly once', async () => {
  await resetFixture();
  const fake = fakePaperclip();
  const service = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_OWNER_A), fake.client, () => NOW,
  );
  // Simulate a partial previous attempt: formal approval was approved but the
  // action request is still pending (for example a timeout between the calls).
  fake.approvals.get(APPROVAL_TASK)!.status = 'approved';
  const reconciled = await service.approveApproval({
    authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: APPROVAL_TASK,
  });
  assert.equal(reconciled.alreadyDecided, true);
  assert.equal(reconciled.executionStatus, 'executed');
  assert.equal(fake.actions.get(ACTION_TASK)?.executeCount, 1);
  assert.equal(
    fake.calls.filter((call) => call.method === 'approve-formal' && call.id === APPROVAL_TASK).length,
    0,
  );

  await assert.rejects(
    () => service.rejectApproval({
      authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: APPROVAL_TASK,
    }),
    (error) => error instanceof PaperclipApprovalError && error.code === 'already-decided' && error.status === 409,
  );
  assert.equal(fake.actions.get(ACTION_TASK)?.executeCount, 1);
  const rows = await audits();
  assert.equal(rows.filter((row) => row.action === 'approval-decided').length, 1);
});

test('company without a Paperclip binding returns an empty native queue without calling Paperclip', async () => {
  await resetFixture();
  await fixturePool.query(
    `DELETE FROM wandora_private.control_plane_provider_bindings WHERE organization_id = $1`,
    [ORG_B],
  );
  const fake = fakePaperclip();
  const service = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_OWNER_B), fake.client, () => NOW,
  );
  const items = await service.listPendingApprovals({
    authorization: `Bearer ${SUBJECT_OWNER_B}`, organizationId: ORG_B,
  });
  assert.deepEqual(items, []);
  assert.deepEqual(fake.calls, []);
});
