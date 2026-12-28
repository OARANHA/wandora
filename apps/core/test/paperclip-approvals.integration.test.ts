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
const ACTION_TASK_WRITE = '80000000-0000-0000-0000-0000000000a6';
const ACTION_LEAD_PREFIXED = '80000000-0000-0000-0000-0000000000a7';
const ACTION_UNKNOWN_WRITE = '80000000-0000-0000-0000-0000000000a8';
const ACTION_NO_DETAILS_WRITE = '80000000-0000-0000-0000-0000000000a9';
const ACTION_READ_WRITE = '80000000-0000-0000-0000-0000000000aa';
const ACTION_B = '80000000-0000-0000-0000-0000000000b1';
const ACTION_B_WRITE = '80000000-0000-0000-0000-0000000000b2';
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

type FakeAction = { companyId: string; status: string; executeCount: number };

function actionRequestItem(input: {
  id: string;
  companyId: string;
  approvalId: string | null;
  riskLevel: string;
  canonicalArgumentsSummary: unknown;
  createdAt?: string;
  requestedByAgentId?: string;
}) {
  const createdAt = input.createdAt ?? CREATED_AT;
  return {
    request: {
      id: input.id,
      companyId: input.companyId,
      invocationId: '99999999-0000-4000-8000-000000000001',
      issueId: '99999999-0000-4000-8000-000000000002',
      interactionId: '99999999-0000-4000-8000-000000000003',
      approvalId: input.approvalId,
      status: 'pending',
      canonicalArgumentsHash: 'a'.repeat(64),
      canonicalArgumentsSummary: input.canonicalArgumentsSummary,
      signedArguments: null,
      previewMarkdown: null,
      requestedByAgentId: input.requestedByAgentId ?? 'agent-ana',
      requestedByUserId: null,
      resolvedByAgentId: null,
      resolvedByUserId: null,
      decidedByAgentId: null,
      decidedByUserId: null,
      decidedAt: null,
      expiresAt: null,
      resolvedAt: null,
      createdAt,
      updatedAt: createdAt,
    },
    toolName: 'app.app-gallery-plugin-77616e646f72612e656c75733336302d7631-elus360--c17e0305:elus360-create-task',
    toolTitle: 'Criar tarefa no CRM',
    connectionId: 'c17e0305-cae9-4106-878d-cae359b7aaf2',
    connectionName: 'ELUS360',
    applicationName: 'ELUS360',
    riskLevel: input.riskLevel,
    requestedByAgentId: input.requestedByAgentId ?? 'agent-ana',
  };
}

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
    [ACTION_TASK, { companyId: COMPANY_A, status: 'pending', executeCount: 0 }],
    [ACTION_LEAD, { companyId: COMPANY_A, status: 'pending', executeCount: 0 }],
    [ACTION_NO_DETAILS, { companyId: COMPANY_A, status: 'pending', executeCount: 0 }],
    [ACTION_OTHER_TOOL, { companyId: COMPANY_A, status: 'pending', executeCount: 0 }],
    [ACTION_OTHER_TYPE, { companyId: COMPANY_A, status: 'pending', executeCount: 0 }],
    [ACTION_TASK_WRITE, { companyId: COMPANY_A, status: 'pending', executeCount: 0 }],
    [ACTION_LEAD_PREFIXED, { companyId: COMPANY_A, status: 'pending', executeCount: 0 }],
    [ACTION_UNKNOWN_WRITE, { companyId: COMPANY_A, status: 'pending', executeCount: 0 }],
    [ACTION_NO_DETAILS_WRITE, { companyId: COMPANY_A, status: 'pending', executeCount: 0 }],
    [ACTION_READ_WRITE, { companyId: COMPANY_A, status: 'pending', executeCount: 0 }],
    [ACTION_B, { companyId: COMPANY_B, status: 'pending', executeCount: 0 }],
    [ACTION_B_WRITE, { companyId: COMPANY_B, status: 'pending', executeCount: 0 }],
  ]);
  const actionRequests = [
    actionRequestItem({
      id: ACTION_TASK,
      companyId: COMPANY_A,
      approvalId: APPROVAL_TASK,
      riskLevel: 'write',
      canonicalArgumentsSummary: null,
      requestedByAgentId: 'agent-ana',
    }),
    actionRequestItem({
      id: ACTION_TASK_WRITE,
      companyId: COMPANY_A,
      approvalId: null,
      riskLevel: 'write',
      canonicalArgumentsSummary: {
        summary: JSON.stringify({
          title: 'Ligar para o cliente sobre o orçamento',
          description: 'Confirmar prazo e condições.',
          priority: 'high',
          lead_id: '90000000-0000-4000-8000-000000000001',
          secretId: 'never-shown',
        }),
        sha256: 'a'.repeat(64),
      },
      requestedByAgentId: 'agent-ana',
    }),
    actionRequestItem({
      id: ACTION_LEAD_PREFIXED,
      companyId: COMPANY_A,
      approvalId: null,
      riskLevel: 'write',
      canonicalArgumentsSummary: {
        summary: JSON.stringify({
          lead_id: '90000000-0000-4000-8000-000000000001',
          title: 'Lead qualificado',
          value_cents: 123456,
          tags_adicionar: ['prioridade', 'orçamento'],
        }),
        sha256: 'b'.repeat(64),
      },
      requestedByAgentId: 'agent-ana',
    }),
    actionRequestItem({
      id: ACTION_UNKNOWN_WRITE,
      companyId: COMPANY_A,
      approvalId: null,
      riskLevel: 'write',
      canonicalArgumentsSummary: { summary: JSON.stringify({ amount: 1 }) },
      requestedByAgentId: 'agent-ana',
    }),
    actionRequestItem({
      id: ACTION_NO_DETAILS_WRITE,
      companyId: COMPANY_A,
      approvalId: null,
      riskLevel: 'write',
      canonicalArgumentsSummary: null,
      requestedByAgentId: 'agent-ana',
    }),
    actionRequestItem({
      id: ACTION_READ_WRITE,
      companyId: COMPANY_A,
      approvalId: null,
      riskLevel: 'read',
      canonicalArgumentsSummary: { summary: JSON.stringify({ title: 'Leitura não deve aparecer' }) },
      requestedByAgentId: 'agent-ana',
    }),
    actionRequestItem({
      id: ACTION_B_WRITE,
      companyId: COMPANY_B,
      approvalId: null,
      riskLevel: 'write',
      canonicalArgumentsSummary: { summary: JSON.stringify({ title: 'Empresa B' }) },
      requestedByAgentId: 'agent-b',
    }),
  ];
  const calls: Array<{ method: string; id: string }> = [];
  const audit = [
    {
      action: 'tool_gateway.approval_requested',
      companyId: COMPANY_A,
      agentDisplayName: 'Ana',
      details: {
        approvalId: APPROVAL_TASK, actionRequestId: ACTION_TASK, upstreamToolName: 'elus360_create_task',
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
      companyId: COMPANY_A,
      agentDisplayName: 'Ana',
      details: {
        approvalId: APPROVAL_LEAD, actionRequestId: ACTION_LEAD, upstreamToolName: 'elus360_update_lead',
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
      companyId: COMPANY_A,
      agentDisplayName: 'Ana',
      details: {
        approvalId: APPROVAL_NO_DETAILS, actionRequestId: ACTION_NO_DETAILS, upstreamToolName: 'elus360_assign_conversation',
        argumentsSummary: null,
      },
    },
    {
      action: 'tool_gateway.approval_requested',
      companyId: COMPANY_A,
      agentDisplayName: 'Ana',
      details: {
        approvalId: APPROVAL_OTHER_TOOL, actionRequestId: ACTION_OTHER_TOOL, upstreamToolName: 'stripe_create_refund',
        argumentsSummary: { summary: JSON.stringify({ amount: 1 }) },
      },
    },
    {
      action: 'tool_gateway.approval_requested',
      companyId: COMPANY_A,
      agentDisplayName: 'Ana',
      details: {
        approvalId: APPROVAL_OTHER_TYPE, actionRequestId: ACTION_OTHER_TYPE, upstreamToolName: 'elus360_create_task',
        argumentsSummary: { summary: JSON.stringify({ title: 'Nao deve aparecer' }) },
      },
    },
    {
      action: 'tool_gateway.approval_requested',
      companyId: COMPANY_A,
      agentDisplayName: 'Ana',
      details: {
        approvalId: null, actionRequestId: ACTION_TASK_WRITE, upstreamToolName: 'elus360_create_task',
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
      companyId: COMPANY_A,
      agentDisplayName: 'Ana',
      details: {
        approvalId: null, actionRequestId: ACTION_LEAD_PREFIXED, upstreamToolName: 'elus360_update_lead',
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
      companyId: COMPANY_A,
      agentDisplayName: 'Ana',
      details: {
        approvalId: null, actionRequestId: ACTION_UNKNOWN_WRITE, upstreamToolName: 'stripe_create_refund',
        argumentsSummary: { summary: JSON.stringify({ amount: 1 }) },
      },
    },
    {
      action: 'tool_gateway.approval_requested',
      companyId: COMPANY_A,
      agentDisplayName: 'Ana',
      details: {
        approvalId: null, actionRequestId: ACTION_NO_DETAILS_WRITE, upstreamToolName: 'elus360_assign_conversation',
        argumentsSummary: null,
      },
    },
    {
      action: 'tool_gateway.approval_requested',
      companyId: COMPANY_A,
      agentDisplayName: 'Ana',
      details: {
        approvalId: null, actionRequestId: ACTION_READ_WRITE, upstreamToolName: 'elus360_create_task',
        argumentsSummary: null,
      },
    },
    {
      action: 'tool_gateway.approval_requested',
      companyId: COMPANY_B,
      agentDisplayName: 'Ana B',
      details: {
        approvalId: APPROVAL_B, actionRequestId: ACTION_B, upstreamToolName: 'elus360_create_task',
        argumentsSummary: { summary: JSON.stringify({ title: 'Empresa B' }) },
      },
    },
    {
      action: 'tool_gateway.approval_requested',
      companyId: COMPANY_B,
      agentDisplayName: 'Ana B',
      details: {
        approvalId: null, actionRequestId: ACTION_B_WRITE, upstreamToolName: 'elus360_create_task',
        argumentsSummary: null,
      },
    },
  ];
  const client: PaperclipApprovalsClient = {
    async listPendingApprovals(companyId) {
      calls.push({ method: 'list', id: companyId });
      return [...approvals.values()].filter((item) => item.companyId === companyId);
    },
    async listPendingActionRequests(companyId) {
      calls.push({ method: 'list-actions', id: companyId });
      return actionRequests.filter((item) => (
        item.request.companyId === companyId && actions.get(item.request.id)?.status === 'pending'
      ));
    },
    async listApprovalAudit(companyId) {
      calls.push({ method: 'audit', id: companyId });
      return audit.filter((event) => event.companyId === companyId);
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
      const action = actions.get(actionRequestId);
      if (!action || action.companyId !== companyId) throw new PaperclipApprovalsClientError('not-found', 'missing');
      const approval = [...approvals.values()].find((item) => item.payload.actionRequestId === actionRequestId);
      if (approval && approval.companyId !== companyId) throw new PaperclipApprovalsClientError('not-found', 'missing');
      if (approval && approval.status !== 'approved') throw new PaperclipApprovalsClientError('conflict', 'formal approval required');
      if (['rejected', 'cancelled', 'expired'].includes(action.status)) {
        throw new PaperclipApprovalsClientError('conflict', 'already rejected');
      }
      if (action.status === 'pending') {
        action.status = 'executed';
        action.executeCount += 1;
      }
      return { status: action.status };
    },
    async declineActionRequest(companyId, actionRequestId) {
      calls.push({ method: 'decline-action', id: actionRequestId });
      const action = actions.get(actionRequestId);
      if (!action || action.companyId !== companyId) throw new PaperclipApprovalsClientError('not-found', 'missing');
      if (['approved', 'executing', 'executed', 'failed'].includes(action.status)) {
        throw new PaperclipApprovalsClientError('conflict', 'already approved');
      }
      if (action.status === 'pending') action.status = 'rejected';
      else if (action.status !== 'rejected') throw new PaperclipApprovalsClientError('conflict', 'already decided');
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

test('queue lists only the bound company ELUS360 native approvals and write action requests with readable CRM fields', async () => {
  await resetFixture();
  const fake = fakePaperclip();
  const service = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_OWNER_A), fake.client, () => NOW,
  );
  const items = await service.listPendingApprovals({
    authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A,
  });
  assert.equal(items.length, 6);
  const byId = new Map(items.map((item) => [item.approvalId, item]));
  assert.equal(byId.has(APPROVAL_OTHER_TOOL), false);
  assert.equal(byId.has(APPROVAL_OTHER_TYPE), false);
  assert.equal(byId.has(APPROVAL_B), false);
  assert.equal(byId.has(ACTION_UNKNOWN_WRITE), false);
  assert.equal(byId.has(ACTION_READ_WRITE), false);
  assert.equal(byId.has(ACTION_B_WRITE), false);
  assert.equal(items.filter((item) => item.actionRequestId === ACTION_TASK).length, 1);

  const task = byId.get(APPROVAL_TASK)!;
  assert.equal(task.source, 'paperclip');
  assert.equal(task.actionRequestId, ACTION_TASK);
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

  const writeTask = byId.get(ACTION_TASK_WRITE)!;
  assert.equal(writeTask.actionRequestId, ACTION_TASK_WRITE);
  assert.equal(writeTask.toolName, 'elus360_create_task');
  assert.equal(writeTask.employeeName, 'Ana');
  assert.equal(writeTask.detailsAvailable, true);
  assert.deepEqual(writeTask.fields, task.fields);
  assert.equal(JSON.stringify(writeTask).includes('never-shown'), false);
  assert.equal(JSON.stringify(writeTask).includes('secretId'), false);

  const lead = byId.get(APPROVAL_LEAD)!;
  assert.equal(lead.detailsAvailable, true);
  assert.ok(lead.fields.some((field) => field.label === 'Valor do lead' && field.value === 'R$ 1.234,56 (123456 centavos)'));
  assert.ok(lead.fields.some((field) => field.label === 'Adicionar etiquetas' && field.value === 'prioridade, orçamento'));

  const prefixedLead = byId.get(ACTION_LEAD_PREFIXED)!;
  assert.equal(prefixedLead.toolName, 'elus360_update_lead');
  assert.equal(prefixedLead.detailsAvailable, true);
  assert.ok(prefixedLead.fields.some((field) => field.label === 'Valor do lead' && field.value === 'R$ 1.234,56 (123456 centavos)'));

  const noDetails = byId.get(APPROVAL_NO_DETAILS)!;
  assert.equal(noDetails.detailsAvailable, false);
  assert.deepEqual(noDetails.fields, []);
  const writeNoDetails = byId.get(ACTION_NO_DETAILS_WRITE)!;
  assert.equal(writeNoDetails.detailsAvailable, false);
  assert.deepEqual(writeNoDetails.fields, []);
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
  await assert.rejects(
    () => memberService.approveApproval({
      authorization: `Bearer ${SUBJECT_MEMBER_A}`, organizationId: ORG_A, approvalId: ACTION_TASK_WRITE,
    }),
    (error) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  await assert.rejects(
    () => ownerBService.rejectApproval({
      authorization: `Bearer ${SUBJECT_OWNER_B}`, organizationId: ORG_A, approvalId: ACTION_TASK_WRITE,
    }),
    (error) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  await assert.rejects(
    () => ownerService.approveApproval({
      authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: ACTION_B_WRITE,
    }),
    (error) => error instanceof PaperclipApprovalError && error.code === 'not-found',
  );
  await assert.rejects(
    () => ownerService.rejectApproval({
      authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: ACTION_B_WRITE,
    }),
    (error) => error instanceof PaperclipApprovalError && error.code === 'not-found',
  );
  await assert.rejects(
    () => ownerService.approveApproval({
      authorization: undefined, organizationId: ORG_A, approvalId: ACTION_TASK_WRITE,
    }),
    (error) => error instanceof Error && error.name === 'HumanAuthError',
  );
  assert.deepEqual(
    fake.calls.filter((call) => call.method.includes('approve') || call.method.includes('reject') || call.method.includes('decline')),
    [],
  );
  assert.equal(fake.actions.get(ACTION_TASK)?.executeCount, 0);
  assert.equal(fake.actions.get(ACTION_TASK_WRITE)?.executeCount, 0);
  assert.equal(fake.actions.get(ACTION_B_WRITE)?.executeCount, 0);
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

test('approving pending write action-request executes once with Core audit and idempotent replay', async () => {
  await resetFixture();
  const fake = fakePaperclip();
  const service = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_OWNER_A), fake.client, () => NOW,
  );
  const first = await service.approveApproval({
    authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: ACTION_TASK_WRITE,
  });
  assert.deepEqual(first, {
    status: 'approved',
    approvalId: ACTION_TASK_WRITE,
    actionRequestId: ACTION_TASK_WRITE,
    toolName: 'elus360_create_task',
    alreadyDecided: false,
    executionStatus: 'executed',
  });
  assert.equal(fake.actions.get(ACTION_TASK_WRITE)?.status, 'executed');
  assert.equal(fake.actions.get(ACTION_TASK_WRITE)?.executeCount, 1);
  assert.equal(fake.calls.filter((call) => call.method === 'approve-formal').length, 0);

  const replay = await service.approveApproval({
    authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: ACTION_TASK_WRITE,
  });
  assert.equal(replay.alreadyDecided, true);
  assert.equal(replay.executionStatus, 'executed');
  assert.equal(fake.actions.get(ACTION_TASK_WRITE)?.executeCount, 1);
  assert.equal(fake.calls.filter((call) => call.method === 'approve-action').length, 2);

  const rows = await audits();
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    actor_type: 'human',
    actor_id: OWNER_A,
    action: 'approval-decided',
    subject_type: 'paperclip-approval:elus360_create_task',
    subject_id: ACTION_TASK_WRITE,
    correlation_id: `paperclip-approve:${ACTION_TASK_WRITE}`,
  });
  await assertScopeReset();
});

test('rejecting pending write action-request does not execute, is idempotent and blocks later approval', async () => {
  await resetFixture();
  const fake = fakePaperclip();
  const service = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_OWNER_A), fake.client, () => NOW,
  );
  const rejected = await service.rejectApproval({
    authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: ACTION_LEAD_PREFIXED,
  });
  assert.deepEqual(rejected, {
    status: 'rejected',
    approvalId: ACTION_LEAD_PREFIXED,
    actionRequestId: ACTION_LEAD_PREFIXED,
    toolName: 'elus360_update_lead',
    alreadyDecided: false,
  });
  assert.equal(fake.actions.get(ACTION_LEAD_PREFIXED)?.status, 'rejected');
  assert.equal(fake.actions.get(ACTION_LEAD_PREFIXED)?.executeCount, 0);
  assert.equal(fake.calls.filter((call) => call.method === 'reject-formal').length, 0);

  const replay = await service.rejectApproval({
    authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: ACTION_LEAD_PREFIXED,
  });
  assert.equal(replay.alreadyDecided, true);
  assert.equal(fake.actions.get(ACTION_LEAD_PREFIXED)?.executeCount, 0);

  await assert.rejects(
    () => service.approveApproval({
      authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: ACTION_LEAD_PREFIXED,
    }),
    (error) => error instanceof PaperclipApprovalError && error.code === 'already-decided' && error.status === 409,
  );
  assert.equal(fake.actions.get(ACTION_LEAD_PREFIXED)?.executeCount, 0);

  const rows = await audits();
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    actor_type: 'human',
    actor_id: OWNER_A,
    action: 'approval-decided',
    subject_type: 'paperclip-approval:elus360_update_lead',
    subject_id: ACTION_LEAD_PREFIXED,
    correlation_id: `paperclip-reject:${ACTION_LEAD_PREFIXED}`,
  });
  await assertScopeReset();
});

test('approving write action-request fails closed without readable canonical arguments', async () => {
  await resetFixture();
  const fake = fakePaperclip();
  const service = new PaperclipApprovalService(
    runtimePool, verifier(SUBJECT_OWNER_A), fake.client, () => NOW,
  );
  await assert.rejects(
    () => service.approveApproval({
      authorization: `Bearer ${SUBJECT_OWNER_A}`, organizationId: ORG_A, approvalId: ACTION_NO_DETAILS_WRITE,
    }),
    (error) => error instanceof PaperclipApprovalError && error.code === 'details-unavailable' && error.status === 409,
  );
  assert.equal(fake.calls.filter((call) => call.method === 'approve-action').length, 0);
  assert.equal(fake.calls.filter((call) => call.method === 'approve-formal').length, 0);
  assert.equal(fake.actions.get(ACTION_NO_DETAILS_WRITE)?.status, 'pending');
  assert.equal(fake.actions.get(ACTION_NO_DETAILS_WRITE)?.executeCount, 0);
  assert.deepEqual(await audits(), []);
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
