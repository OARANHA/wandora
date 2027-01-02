import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Script } from 'node:vm';
import { computeAlerts, collectDiskUsage } from '../src/health.mjs';
import { fetchStripeBilling, assertStripeTestKey, createElus360CheckoutSession, createElus360PaymentLink } from '../src/stripe.mjs';
import { createActionService, isFinancialApproval } from '../src/actions.mjs';
import { readAudit, appendAudit, buildAuditEntry } from '../src/audit.mjs';
import { loadConfig } from '../src/config.mjs';
import { createPlatformAdminServer } from '../src/server.mjs';
import { ELUS360_SLUG, ELUS360_TOOLS } from '../src/packages.mjs';
import { writePackageAssignment } from '../src/package-store.mjs';

const issuer = 'https://supabase.wandora.test/auth/v1';
const audience = 'authenticated';
const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0);
const nowSeconds = Math.floor(nowMs / 1000);
const ELUS_CONNECTION_ID = 'c17e0305-cae9-4106-878d-cae359b7aaf2';
const ELUS_CONNECTION_B_ID = 'd27e0305-cae9-4106-878d-cae359b7aaf3';
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'v3-test-key', alg: 'ES256', use: 'sig' };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const makeToken = (subject, email) => {
  const header = encode({ alg: 'ES256', typ: 'JWT', kid: 'v3-test-key' });
  const payload = encode({ sub: subject, email, iss: issuer, aud: audience, iat: nowSeconds - 5, exp: nowSeconds + 300 });
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${signature.toString('base64url')}`;
};
const authFetch = async () => new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
async function close(server) { await new Promise((resolve) => server.close(resolve)); }
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status });

test('alerts cover critical company, stopped agent, broken connector and VPS disk', () => {
  const snapshot = {
    companies: [{
      id: 'b98e1128-54df-42ce-ac38-823162af3741', name: 'Wandora', health: { status: 'red', reasons: ['1 agente(s) com erro'] },
      agents: [
        { id: 'a1', name: 'Ana', status: 'paused' },
        { id: 'a2', name: 'Vendas', status: 'error' },
      ],
      connectors: [
        { id: 'k1', name: 'Stripe', status: 'error', enabled: true },
        { id: 'k2', name: 'ELUS360', status: 'paused', enabled: true },
        { id: 'k3', name: 'Draft', status: 'draft', enabled: false },
      ],
    }, {
      id: 'e7422a00-0000-4000-8000-000000000001', name: 'Wandora Customer Hire Canary', test: true,
      health: { status: 'yellow', reasons: ['Todos os agentes pausados'] },
      agents: [{ id: 't1', name: 'Ana', status: 'paused' }],
      connectors: [],
    }],
  };
  const alerts = computeAlerts(snapshot, {
    disk: { available: true, usedPercent: 93, freeBytes: 10 * 1024 ** 3, totalBytes: 200 * 1024 ** 3 },
    billing: { configured: true, overdueCount: 2 },
  });
  const codes = alerts.map((alert) => alert.code);
  assert.equal(codes.filter((code) => code === 'company-critical').length, 1);
  assert.equal(codes.filter((code) => code === 'agent-stopped').length, 3);
  assert.equal(codes.filter((code) => code === 'connector-broken').length, 2);
  assert.ok(alerts.some((alert) => alert.code === 'vps-disk' && alert.severity === 'red' && alert.test === false));
  assert.ok(alerts.some((alert) => alert.code === 'billing-overdue' && alert.severity === 'yellow' && alert.test === true));
  assert.ok(alerts.some((alert) => alert.code === 'agent-stopped' && alert.companyName === 'Wandora Customer Hire Canary' && alert.test === true));
  assert.ok(alerts.some((alert) => alert.code === 'company-critical' && alert.companyName === 'Wandora' && alert.test === false));
  assert.equal(alerts[0].severity, 'red');
  const disk = collectDiskUsage(tmpdir(), () => new Date(nowMs));
  assert.equal(disk.available, true);
  assert.ok(disk.usedPercent >= 0 && disk.usedPercent <= 100);
  assert.equal(collectDiskUsage('/definitely/missing/path').available, false);
});

test('Stripe integration only accepts test mode, rejects live data and summarizes billing', async () => {
  assert.throws(() => assertStripeTestKey('sk_live_12345678'), (error) => error.code === 'stripe-test-key-required');
  const key = 'sk_test_1234567890abcdef';
  const monthStart = Date.UTC(2026, 11, 1) / 1000;
  const oldPaid = Date.UTC(2026, 10, 15) / 1000;
  const seen = [];
  const stripeFetch = async (url, init) => {
    seen.push({ url: String(url), authorization: init.headers.authorization });
    const path = new URL(String(url)).pathname;
    if (path === '/v1/subscriptions') {
      return jsonResponse({
        has_more: false,
        data: [
          {
            id: 'sub_1', status: 'active', livemode: false, created: monthStart,
            customer: { id: 'cus_1', name: 'Cliente Um', email: 'um@example.com' },
            current_period_end: nowSeconds + 86_400,
            items: { data: [{ price: { nickname: 'Funcionário Digital', unit_amount: 29700, recurring: { interval: 'month' }, product: 'prod_1' } }] },
          },
          {
            id: 'sub_2', status: 'past_due', livemode: false, created: monthStart,
            customer: { id: 'cus_2', name: 'Cliente Dois' },
            items: { data: [{ current_period_end: nowSeconds + 172_800, price: { nickname: 'ELUS360', unit_amount: 21900, recurring: { interval: 'year' }, product: 'prod_2' } }] },
          },
        ],
      });
    }
    if (path === '/v1/invoices') {
      return jsonResponse({
        has_more: false,
        data: [
          { id: 'in_1', status: 'paid', livemode: false, customer: { id: 'cus_1', name: 'Cliente Um' }, amount_paid: 29700, amount_due: 29700, currency: 'brl', created: nowSeconds - 3600, status_transitions: { paid_at: nowSeconds - 3600 } },
          { id: 'in_2', status: 'open', livemode: false, customer: { id: 'cus_2', name: 'Cliente Dois' }, amount_paid: 0, amount_due: 21900, currency: 'brl', created: nowSeconds - 7200, due_date: nowSeconds - 3600 },
          { id: 'in_old', status: 'paid', livemode: false, customer: { id: 'cus_1', name: 'Cliente Um' }, amount_paid: 29700, amount_due: 29700, currency: 'brl', created: oldPaid, status_transitions: { paid_at: oldPaid } },
        ],
      });
    }
    return jsonResponse({}, 404);
  };
  const result = await fetchStripeBilling({ secretKey: key, apiBase: 'https://stripe.test', fetchImpl: stripeFetch, now: () => new Date(nowMs) });
  assert.equal(result.billing.configured, true);
  assert.equal(result.billing.mode, 'test');
  assert.equal(result.billing.livemode, false);
  assert.equal(result.billing.revenueMonthCents, 29700);
  assert.equal(result.billing.currency, 'brl');
  assert.equal(result.billing.paidThisMonth, 1);
  assert.equal(result.billing.overdueCount, 1);
  assert.equal(result.billing.overdueAmountCents, 21900);
  assert.equal(result.billing.nextChargeAt, new Date((nowSeconds + 86_400) * 1000).toISOString());
  assert.equal(result.billing.paidCustomers[0].name, 'Cliente Um');
  assert.equal(result.billing.overdueCustomers[0].name, 'Cliente Dois');
  assert.equal(result.clients.length, 2);
  const clientOne = result.clients.find((client) => client.id === 'cus_1');
  assert.equal(clientOne.subscriptions[0].product, 'funcionario-digital');
  assert.equal(clientOne.subscriptions[0].amountCents, 29700);
  const clientTwo = result.clients.find((client) => client.id === 'cus_2');
  assert.equal(clientTwo.subscriptions[0].product, 'elus360');
  assert.equal(clientTwo.subscriptions[0].billingCycle, 'annual');
  assert.equal(clientTwo.subscriptions[0].currentPeriodEnd, new Date((nowSeconds + 172_800) * 1000).toISOString());
  assert.equal(seen.every((call) => call.url.startsWith('https://stripe.test/v1/')), true);
  assert.equal(seen.every((call) => call.authorization === `Basic ${Buffer.from(`${key}:`).toString('base64')}`), true);
  assert.equal(JSON.stringify(result).includes(key), false);

  const liveDataFetch = async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === '/v1/subscriptions') return jsonResponse({ data: [{ id: 'sub_live', status: 'active', livemode: true }] });
    return jsonResponse({ data: [] });
  };
  await assert.rejects(
    () => fetchStripeBilling({ secretKey: key, apiBase: 'https://stripe.test', fetchImpl: liveDataFetch, now: () => new Date(nowMs) }),
    (error) => error.code === 'stripe-live-data-rejected',
  );
});

test('control actions validate, call Paperclip, preserve secret refs and write audit trail', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-actions-'));
  const dataDir = join(dir, 'data');
  const auditFile = join(dir, 'audit.jsonl');
  const calls = [];
  const mockFetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, path, body, authorization: init.headers.authorization });
    if (path === '/api/companies/b98e1128-54df-42ce-ac38-823162af3741') {
      return jsonResponse({ id: 'b98e1128-54df-42ce-ac38-823162af3741', status: init.method === 'PATCH' ? body.status : 'paused' });
    }
    if (path === '/api/agents/a1') {
      if (init.method === 'GET') {
        return jsonResponse({
          id: 'a1', adapterType: 'wandora_mastra',
          adapterConfig: {
            model: { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
            env: { WANDORA_MODEL_API_KEY: { type: 'secret_ref', secretId: 'secret-id-xyz', version: 'latest' } },
          },
        });
      }
      return jsonResponse({ id: 'a1', adapterType: 'wandora_mastra', adapterConfig: body.adapterConfig });
    }
    if (path === '/api/tool-connections/k1') {
      if (init.method === 'PATCH') return jsonResponse({ id: 'k1', companyId: 'b98e1128-54df-42ce-ac38-823162af3741', enabled: body.enabled, status: 'active' });
      return jsonResponse({
        id: 'k1', companyId: 'b98e1128-54df-42ce-ac38-823162af3741', applicationId: 'app-cal-1',
        enabled: true, status: 'active', config: { sourceTemplateKey: 'google-calendar', connectionMethodKey: 'customer-read-oauth' },
      });
    }
    if (path === '/api/tool-connections/k1/catalog') {
      return jsonResponse({ catalog: [{ id: 'cat-cal-read', toolName: 'get-event', riskLevel: 'read' }] });
    }
    if (path === '/api/companies/b98e1128-54df-42ce-ac38-823162af3741/tools/policies') {
      return jsonResponse({ policies: [] });
    }
    if (path === '/api/approvals/ap1') {
      return jsonResponse({ id: 'ap1', type: 'request_board_approval', status: 'pending', payload: { toolName: 'stripe_create_refund', action: 'refund' } });
    }
    if (path === '/api/approvals/ap2') {
      return jsonResponse({ id: 'ap2', type: 'request_board_approval', status: 'pending', payload: { toolName: 'elus360_create_task' } });
    }
    if (path === '/api/approvals/ap1/approve' || path === '/api/approvals/ap2/approve') return jsonResponse({ status: 'approved' });
    return jsonResponse({}, 404);
  };
  const service = createActionService({
    apiBase: 'http://paperclip.test',
    getToken: () => 'operator-token-test',
    auditFile,
    dataDir,
    fetchImpl: mockFetch,
    now: () => new Date(nowMs),
  });
  const actor = { subject: 'sub-aranha', email: 'aranha@example.com' };
  await writePackageAssignment(dataDir, 'b98e1128-54df-42ce-ac38-823162af3741', { segment: 'eletrica-servicos', updatedAt: new Date(nowMs).toISOString(), updatedBy: actor });

  const company = await service.setCompanyStatus({ actor, companyId: 'b98e1128-54df-42ce-ac38-823162af3741', status: 'active' });
  assert.equal(company.result.status, 'active');
  assert.equal(company.audit.actor.email, 'aranha@example.com');
  assert.equal(company.audit.action, 'company.status');
  assert.deepEqual(company.audit.before, { status: 'paused' });
  assert.deepEqual(company.audit.after, { status: 'active' });

  const model = await service.setAgentModel({ actor, agentId: 'a1', providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1017' });
  assert.equal(model.result.model.modelId, 'deepseek-ai/DeepSeek-V4.1-Flash-1017');
  assert.equal(model.result.keyCustody, 'paperclip_secret_ref');
  const agentPatch = calls.find((call) => call.path === '/api/agents/a1' && call.method === 'PATCH');
  assert.equal(agentPatch.body.adapterConfig.env.WANDORA_MODEL_API_KEY.secretId, 'secret-id-xyz');
  assert.equal(agentPatch.body.adapterConfig.model.modelId, 'deepseek-ai/DeepSeek-V4.1-Flash-1017');
  assert.equal(JSON.stringify(model).includes('secret-id-xyz'), false);
  await assert.rejects(
    () => service.setAgentModel({ actor, agentId: 'a1', providerId: 'deepinfra', modelId: 'evil/model' }),
    (error) => error.code === 'model-not-allowed' && error.status === 400,
  );

  const connector = await service.setConnectorEnabled({ actor, companyId: 'b98e1128-54df-42ce-ac38-823162af3741', connectionId: 'k1', enabled: false });
  assert.equal(connector.result.enabled, false);
  assert.equal(connector.audit.action, 'connector.enabled');
  assert.equal(connector.audit.target.app, 'google-calendar');
  assert.equal(connector.audit.target.method, 'customer-read-oauth');

  await assert.rejects(
    () => service.approveApproval({ actor, approvalId: 'ap1', decisionNote: 'tentativa', aranhaConfirmed: false }),
    (error) => error.code === 'aranha-confirmation-required' && error.status === 409,
  );
  const approvedFinancial = await service.approveApproval({ actor, approvalId: 'ap1', decisionNote: 'ok Aranha', aranhaConfirmed: true });
  assert.equal(approvedFinancial.result.financial, true);
  assert.equal(approvedFinancial.audit.action, 'approval.approve.financial');
  const approvedWrite = await service.approveApproval({ actor, approvalId: 'ap2', aranhaConfirmed: false });
  assert.equal(approvedWrite.result.financial, false);
  assert.equal(approvedWrite.audit.action, 'approval.approve');
  assert.equal(isFinancialApproval({ type: 'request_board_approval', payload: { toolName: 'create_invoice' } }), true);
  assert.equal(isFinancialApproval({ type: 'request_board_approval', payload: { toolName: 'elus360_create_task' } }), false);

  const entries = await readAudit(auditFile);
  assert.ok(entries.length >= 6);
  assert.equal(entries[0].action, 'approval.approve');
  assert.ok(entries.some((entry) => entry.result === 'error' && entry.error === 'aranha-confirmation-required'));
  const raw = await readFile(auditFile, 'utf8');
  assert.equal(raw.includes('secret-id-xyz'), false);
  assert.ok(calls.every((call) => call.authorization === 'Bearer operator-token-test'));
});

test('Escritório recusa escrita com auditoria e só aprova tool gateway após executar a ação nativa', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-approval-bridge-'));
  const auditFile = join(dir, 'audit.jsonl');
  const calls = [];
  const approvals = new Map([
    ['tg-approve', { id: 'tg-approve', companyId: 'company-a', type: 'request_board_approval', status: 'pending', payload: { source: 'tool_gateway', tool: 'elus360_create_task', actionRequestId: 'action-approve' } }],
    ['tg-reject', { id: 'tg-reject', companyId: 'company-a', type: 'request_board_approval', status: 'pending', payload: { source: 'tool_gateway', tool: 'elus360_update_lead', actionRequestId: 'action-reject' } }],
    ['generic-reject', { id: 'generic-reject', companyId: 'company-a', type: 'request_board_approval', status: 'pending', payload: { title: 'Escrita comum' } }],
    ['finance-reject', { id: 'finance-reject', companyId: 'company-a', type: 'request_board_approval', status: 'pending', payload: { toolName: 'stripe_refund' } }],
    ['tg-missing-action', { id: 'tg-missing-action', companyId: 'company-a', type: 'request_board_approval', status: 'pending', payload: { source: 'tool_gateway', tool: 'elus360_create_task' } }],
  ]);
  const mockFetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, path, body });
    const approvalMatch = /^\/api\/approvals\/([^/]+)$/.exec(path);
    if (approvalMatch) {
      const approval = approvals.get(approvalMatch[1]);
      return approval ? jsonResponse(approval) : jsonResponse({}, 404);
    }
    const approveMatch = /^\/api\/approvals\/([^/]+)\/approve$/.exec(path);
    if (approveMatch) {
      const approval = approvals.get(approveMatch[1]);
      approval.status = 'approved';
      return jsonResponse(approval);
    }
    const rejectMatch = /^\/api\/approvals\/([^/]+)\/reject$/.exec(path);
    if (rejectMatch) {
      const approval = approvals.get(rejectMatch[1]);
      approval.status = 'rejected';
      return jsonResponse(approval);
    }
    if (path === '/api/tool-gateway/action-requests/action-approve/approve') {
      return jsonResponse({ status: 'executed' });
    }
    if (path === '/api/tool-gateway/action-requests/action-reject/decline') {
      return jsonResponse({ status: 'rejected' });
    }
    return jsonResponse({}, 404);
  };
  const service = createActionService({
    apiBase: 'http://paperclip.test', getToken: () => 'operator-token-test',
    auditFile, fetchImpl: mockFetch, now: () => new Date(nowMs),
  });
  const actor = { subject: 'sub-aranha', email: 'aranha@example.com' };

  const approved = await service.approveApproval({ actor, approvalId: 'tg-approve' });
  assert.equal(approved.result.status, 'approved');
  assert.equal(approved.result.toolGateway, true);
  assert.equal(approved.result.executionStatus, 'executed');
  assert.equal(approved.audit.action, 'approval.approve');
  const approveFormalIndex = calls.findIndex((call) => call.path === '/api/approvals/tg-approve/approve');
  const approveActionIndex = calls.findIndex((call) => call.path === '/api/tool-gateway/action-requests/action-approve/approve');
  assert.ok(approveFormalIndex >= 0 && approveActionIndex > approveFormalIndex);
  assert.deepEqual(calls[approveActionIndex].body, { companyId: 'company-a' });

  const reconcile = await service.approveApproval({ actor, approvalId: 'tg-approve' });
  assert.equal(reconcile.result.alreadyApproved, true);
  assert.equal(calls.filter((call) => call.path === '/api/approvals/tg-approve/approve').length, 1);

  const rejected = await service.rejectApproval({ actor, approvalId: 'tg-reject', decisionNote: 'dados errados' });
  assert.equal(rejected.result.status, 'rejected');
  assert.equal(rejected.audit.action, 'approval.reject');
  const declineIndex = calls.findIndex((call) => call.path === '/api/tool-gateway/action-requests/action-reject/decline');
  const rejectFormalIndex = calls.findIndex((call) => call.path === '/api/approvals/tg-reject/reject');
  assert.ok(declineIndex >= 0 && rejectFormalIndex > declineIndex);
  assert.deepEqual(calls[declineIndex].body, { companyId: 'company-a', reason: 'dados errados' });

  const generic = await service.rejectApproval({ actor, approvalId: 'generic-reject' });
  assert.equal(generic.result.status, 'rejected');
  assert.equal(generic.audit.action, 'approval.reject');
  const financial = await service.rejectApproval({ actor, approvalId: 'finance-reject' });
  assert.equal(financial.audit.action, 'approval.reject.financial');
  assert.equal(financial.result.financial, true);

  await assert.rejects(
    () => service.approveApproval({ actor, approvalId: 'tg-missing-action' }),
    (error) => error.code === 'approval-action-missing' && error.status === 409,
  );
  await assert.rejects(
    () => service.rejectApproval({ actor, approvalId: 'tg-missing-action' }),
    (error) => error.code === 'approval-action-missing' && error.status === 409,
  );
  const raw = await readFile(auditFile, 'utf8');
  assert.equal(raw.includes('operator-token-test'), false);
});

test('Escritório aprova e recusa action-request Ask first com a mesma auditoria, sem executar ao recusar', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-action-request-'));
  const auditFile = join(dir, 'audit.jsonl');
  const companyId = 'company-a';
  const actionApprove = '431c2546-a538-4965-ac2e-87ed320aa708';
  const actionReject = 'd91056bb-00f9-40f6-b824-f8f823987516';
  const actionNoDetails = 'b5cd8fb8-ffe4-4c0e-b3ea-c3b077213218';
  const statuses = new Map([
    [actionApprove, 'pending'],
    [actionReject, 'pending'],
    [actionNoDetails, 'pending'],
  ]);
  const executeCounts = new Map([[actionApprove, 0], [actionReject, 0], [actionNoDetails, 0]]);
  const calls = [];
  const actionItem = (id, summary) => ({
    request: {
      id,
      companyId,
      status: 'pending',
      approvalId: null,
      canonicalArgumentsSummary: summary,
      requestedByAgentId: '96aa56f8-2b85-4585-92ce-540d5e890daf',
      createdAt: '2026-12-27T08:03:00.000Z',
    },
    toolName: 'app.app-gallery-plugin-77616e646f72612e656c75733336302d7631-elus360--c17e0305:elus360-create-task',
    riskLevel: 'write',
  });
  const mockFetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ method: init?.method, path, body });
    if (path.startsWith('/api/approvals/')) return jsonResponse({}, 404);
    if (path === '/api/tool-gateway/audit') {
      return jsonResponse({
        events: [
          {
            action: 'tool_gateway.approval_requested',
            agentDisplayName: 'Ana',
            details: {
              approvalId: null,
              actionRequestId: actionApprove,
              upstreamToolName: 'elus360_create_task',
              argumentsSummary: { summary: JSON.stringify({ title: 'Tarefa aprovada', priority: 'high' }) },
            },
          },
          {
            action: 'tool_gateway.approval_requested',
            agentDisplayName: 'Ana',
            details: {
              approvalId: null,
              actionRequestId: actionReject,
              upstreamToolName: 'elus360_update_lead',
              argumentsSummary: { summary: JSON.stringify({ lead_id: 'lead-1', title: 'Lead atualizado' }) },
            },
          },
          {
            action: 'tool_gateway.approval_requested',
            agentDisplayName: 'Ana',
            details: {
              approvalId: null,
              actionRequestId: actionNoDetails,
              upstreamToolName: 'elus360_create_task',
              argumentsSummary: null,
            },
          },
        ],
      });
    }
    if (path === `/api/companies/${companyId}/tools/action-requests`) {
      const items = [actionApprove, actionReject, actionNoDetails]
        .filter((id) => statuses.get(id) === 'pending')
        .map((id) => actionItem(
          id,
          id === actionNoDetails
            ? null
            : {
                summary: JSON.stringify(id === actionApprove
                  ? { title: 'Tarefa aprovada', priority: 'high' }
                  : { lead_id: 'lead-1', title: 'Lead atualizado' }),
              },
        ));
      return jsonResponse({ actionRequests: items });
    }
    const approveMatch = /^\/api\/tool-gateway\/action-requests\/([^/]+)\/approve$/.exec(path);
    if (approveMatch) {
      const id = approveMatch[1];
      if (statuses.get(id) === 'rejected') return jsonResponse({ error: 'not pending' }, 409);
      if (statuses.get(id) === 'pending') {
        statuses.set(id, 'executed');
        executeCounts.set(id, executeCounts.get(id) + 1);
      }
      return jsonResponse({ status: statuses.get(id) });
    }
    const declineMatch = /^\/api\/tool-gateway\/action-requests\/([^/]+)\/decline$/.exec(path);
    if (declineMatch) {
      const id = declineMatch[1];
      if (['approved', 'executing', 'executed', 'failed'].includes(statuses.get(id))) {
        return jsonResponse({ error: 'already approved' }, 409);
      }
      if (statuses.get(id) === 'pending') statuses.set(id, 'rejected');
      return jsonResponse({ status: statuses.get(id) });
    }
    return jsonResponse({}, 404);
  };
  const service = createActionService({
    apiBase: 'http://paperclip.test',
    getToken: () => 'operator-token-test',
    auditFile,
    fetchImpl: mockFetch,
    now: () => new Date(nowMs),
  });
  const actor = { subject: 'sub-aranha', email: 'aranha@example.com' };

  const rejected = await service.rejectApproval({
    actor,
    approvalId: actionReject,
    companyId,
    decisionNote: 'dados errados',
  });
  assert.equal(rejected.result.status, 'rejected');
  assert.equal(rejected.result.actionRequest, true);
  assert.equal(rejected.result.alreadyRejected, false);
  assert.equal(rejected.audit.action, 'approval.reject');
  assert.equal(rejected.audit.target.id, actionReject);
  assert.equal(statuses.get(actionReject), 'rejected');
  assert.equal(executeCounts.get(actionReject), 0);
  const decline = calls.find((call) => call.path.endsWith(`/action-requests/${actionReject}/decline`));
  assert.deepEqual(decline.body, { companyId, reason: 'dados errados' });
  assert.equal(calls.some((call) => call.path.startsWith('/api/approvals/') && call.method === 'POST'), false);

  const replayReject = await service.rejectApproval({ actor, approvalId: actionReject, companyId });
  assert.equal(replayReject.result.alreadyRejected, true);
  assert.equal(executeCounts.get(actionReject), 0);

  const approved = await service.approveApproval({ actor, approvalId: actionApprove, companyId });
  assert.equal(approved.result.status, 'approved');
  assert.equal(approved.result.actionRequest, true);
  assert.equal(approved.result.executionStatus, 'executed');
  assert.equal(approved.result.alreadyApproved, false);
  assert.equal(approved.audit.action, 'approval.approve');
  assert.equal(approved.audit.target.id, actionApprove);
  assert.equal(statuses.get(actionApprove), 'executed');
  assert.equal(executeCounts.get(actionApprove), 1);
  const approveCall = calls.find((call) => call.path.endsWith(`/action-requests/${actionApprove}/approve`));
  assert.deepEqual(approveCall.body, { companyId });

  const replayApprove = await service.approveApproval({ actor, approvalId: actionApprove, companyId });
  assert.equal(replayApprove.result.alreadyApproved, true);
  assert.equal(replayApprove.result.executionStatus, 'executed');
  assert.equal(executeCounts.get(actionApprove), 1);

  await assert.rejects(
    () => service.approveApproval({ actor, approvalId: actionNoDetails, companyId }),
    (error) => error.code === 'details-unavailable' && error.status === 409,
  );
  assert.equal(statuses.get(actionNoDetails), 'pending');
  assert.equal(executeCounts.get(actionNoDetails), 0);

  await assert.rejects(
    () => service.rejectApproval({ actor, approvalId: 'action-from-other-company', companyId }),
    (error) => error.code === 'not-found' && error.status === 404,
  );

  const raw = await readFile(auditFile, 'utf8');
  assert.equal(raw.includes('operator-token-test'), false);
  assert.ok(raw.includes('"action":"approval.reject"'));
  assert.ok(raw.includes('"action":"approval.approve"'));
});

test('ator inválido ou sem subject+email é recusado fail-closed antes de qualquer escrita', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-actor-'));
  const auditFile = join(dir, 'audit.jsonl');
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return jsonResponse({});
  };
  const service = createActionService({
    apiBase: 'http://paperclip.test',
    getToken: () => 'operator-token-test',
    auditFile,
    dataDir: dir,
    stripe: {
      secretKey: 'sk_test_1234567890abcdef',
      apiBase: 'https://stripe.test',
      elus360PriceId: 'price_elus360test',
      successUrl: 'https://control.wandora.test/escritorio/?ok=1',
      cancelUrl: 'https://control.wandora.test/escritorio/?cancel=1',
    },
    fetchImpl: mockFetch,
    now: () => new Date(nowMs),
  });
  const invalidActors = [
    'aranha@example.com',
    null,
    undefined,
    {},
    { subject: 'sub-aranha' },
    { email: 'aranha@example.com' },
    { subject: '', email: 'aranha@example.com' },
    { subject: 'sub-aranha', email: '' },
    { subject: 'sub-aranha', email: 'sem-arroba' },
    { subject: 'sub-aranha', email: 'aranha@example.com\ninjected' },
    { subject: 'sub\naranha', email: 'aranha@example.com' },
  ];
  const actions = [
    (actor) => service.setCompanyStatus({ actor, companyId: 'b98e1128-54df-42ce-ac38-823162af3741', status: 'active' }),
    (actor) => service.setAgentModel({ actor, agentId: 'a1', providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1017' }),
    (actor) => service.setConnectorEnabled({ actor, connectionId: 'k1', enabled: false }),
    (actor) => service.approveApproval({ actor, approvalId: 'ap1', aranhaConfirmed: true }),
    (actor) => service.rejectApproval({ actor, approvalId: 'ap1' }),
    (actor) => service.setCompanyPlugin({ actor, companyId: 'b98e1128-54df-42ce-ac38-823162af3741', pluginSlug: ELUS360_SLUG, enabled: false }),
    (actor) => service.createElus360Checkout({ actor, companyId: 'b98e1128-54df-42ce-ac38-823162af3741', customerEmail: 'cliente@example.com' }),
    (actor) => service.createElus360PaymentLink({ actor, companyId: 'b98e1128-54df-42ce-ac38-823162af3741', customerEmail: 'cliente@example.com' }),
    (actor) => service.setCompanyPackage({ actor, companyId: 'b98e1128-54df-42ce-ac38-823162af3741', segment: 'eletrica-servicos' }),
  ];
  for (const actor of invalidActors) {
    for (const call of actions) {
      await assert.rejects(
        () => call(actor),
        (error) => error.name === 'ActionError' && error.code === 'invalid-actor' && error.status === 403,
      );
    }
  }
  assert.equal(calls, 0, 'nenhuma chamada ao Paperclip/Stripe pode ocorrer com ator inválido');
  assert.deepEqual(await readAudit(auditFile), []);
  await assert.rejects(() => readFile(auditFile, 'utf8'), /ENOENT/);

  assert.throws(
    () => buildAuditEntry({ actor: 'aranha@example.com', action: 'x', target: {}, summary: 'x' }),
    (error) => error.code === 'invalid-actor',
  );
  assert.throws(
    () => buildAuditEntry({ actor: { subject: 'sub' }, action: 'x', target: {}, summary: 'x' }),
    (error) => error.code === 'invalid-actor',
  );
  const normalized = buildAuditEntry({
    actor: { subject: ' sub-aranha ', email: ' aranha@example.com ' },
    action: 'x', target: {}, summary: 'x', now: () => new Date(nowMs),
  });
  assert.deepEqual(normalized.actor, { subject: 'sub-aranha', email: 'aranha@example.com' });
});

test('rota de ação recusa JWT de operador sem email sem chamar Paperclip nem gravar auditoria', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-actor-http-'));
  const dataDir = join(dir, 'data');
  const authFile = join(dir, 'operator-auth.json');
  await writeFile(authFile, JSON.stringify({ credentials: { 'http://paperclip.test': { token: 'operator-token-http' } } }));
  let calls = 0;
  const mockPaperclip = async () => {
    calls += 1;
    return jsonResponse({});
  };
  const config = {
    port: 8790, dataDir, hostDataPath: dir,
    paperclip: { apiBase: 'http://paperclip.test', authFile },
    auth: {
      jwksUrl: `${issuer}/.well-known/jwks.json`, issuer, audience, subjects: new Set(['platform-operator']),
      publishableKey: 'sb_publishable_test_key_123456', tokenUrl: `${issuer}/token?grant_type=password`,
      fetchImpl: authFetch, now: () => nowMs,
    },
  };
  const server = createPlatformAdminServer(config, { fetchImpl: mockPaperclip, now: () => new Date(nowMs), logger: { error() {} } });
  const base = await listen(server);
  try {
    const tokenWithoutEmail = makeToken('platform-operator');
    const response = await fetch(`${base}/internal/v1/platform/actions/company-status`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenWithoutEmail}`, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'b98e1128-54df-42ce-ac38-823162af3741', status: 'active' }),
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), {
      error: 'invalid-actor',
      message: 'Ator do operador inválido: subject e email são obrigatórios.',
    });
    assert.equal(calls, 0);
    await assert.rejects(() => readFile(join(dataDir, 'audit.jsonl'), 'utf8'), /ENOENT/);
  } finally {
    await close(server);
  }
});

test('config accepts only a test-mode Stripe key file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-config-'));
  const testKeyFile = join(dir, 'stripe_test');
  await writeFile(testKeyFile, 'sk_test_1234567890abcdef\n');
  const config = await loadConfig({ WANDORA_STRIPE_TEST_SECRET_KEY_FILE: testKeyFile });
  assert.equal(config.stripe.secretKey, 'sk_test_1234567890abcdef');
  assert.equal(config.stripe.apiBase, 'https://api.stripe.com');
  const liveKeyFile = join(dir, 'stripe_live');
  await writeFile(liveKeyFile, 'sk_live_1234567890abcdef\n');
  await assert.rejects(() => loadConfig({ WANDORA_STRIPE_TEST_SECRET_KEY_FILE: liveKeyFile }), /test-mode secret key/);
});

test('server exposes live office snapshot, audited action route and new dashboard UI', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-office-v3-'));
  const dataDir = join(dir, 'data');
  const authFile = join(dir, 'operator-auth.json');
  const stripeKey = 'sk_test_1234567890abcdef';
  await writeFile(authFile, JSON.stringify({ credentials: { 'http://paperclip.test': { token: 'operator-token-123456' } } }));
  const monthStart = Date.UTC(2026, 11, 1) / 1000;
  let lastStripeCheckoutForm = null;
  let lastStripePaymentLinkForm = null;
  let pluginConnectionEnabled = true;
  const companySecrets = [];
  const mockPaperclip = async (url, init) => {
    const parsedUrl = new URL(String(url));
    const path = parsedUrl.pathname;
    let body = null;
    if (init?.body) {
      try { body = JSON.parse(init.body); } catch { body = String(init.body); }
    }
    if (parsedUrl.origin === 'https://stripe.test') {
      if (path === '/v1/prices/price_elus360test') {
        return jsonResponse({ id: 'price_elus360test', active: true, livemode: false, unit_amount: 21900, currency: 'brl', recurring: { interval: 'month' }, product: { id: 'prod_elus', name: 'ELUS360', livemode: false } });
      }
      if (path === '/v1/checkout/sessions') {
        lastStripeCheckoutForm = String(init.body);
        return jsonResponse({ id: 'cs_test_server_1', livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_test_server_1', expires_at: nowSeconds + 1800 });
      }
      if (path === '/v1/payment_links') {
        lastStripePaymentLinkForm = String(init.body);
        return jsonResponse({ id: 'plink_test_server_1', livemode: false, active: true, url: 'https://buy.stripe.com/test_server_link_1' });
      }
      if (path === '/v1/subscriptions') {
        return jsonResponse({
          has_more: false,
          data: [{
            id: 'sub_1', status: 'active', livemode: false, created: monthStart,
            customer: { id: 'cus_1', name: 'Cliente Um', email: 'um@example.com' },
            current_period_end: nowSeconds + 86_400,
            items: { data: [{ price: { nickname: 'Funcionário Digital', unit_amount: 29700, recurring: { interval: 'month' } } }] },
          }],
        });
      }
      if (path === '/v1/invoices') {
        return jsonResponse({
          has_more: false,
          data: [{ id: 'in_1', status: 'paid', livemode: false, customer: { id: 'cus_1', name: 'Cliente Um' }, amount_paid: 29700, amount_due: 29700, currency: 'brl', created: nowSeconds - 60, status_transitions: { paid_at: nowSeconds - 60 } }],
        });
      }
      return jsonResponse({}, 404);
    }
    if (path === '/api/companies') {
      return jsonResponse([{ id: 'b98e1128-54df-42ce-ac38-823162af3741', name: 'Wandora', issuePrefix: 'WANAA', status: 'active' }]);
    }
    if (path === '/api/companies/b98e1128-54df-42ce-ac38-823162af3741/agents') {
      return jsonResponse([
        {
          id: 'a1', name: 'Ana', title: 'Comercial Digital', role: 'ceo', status: 'idle', adapterType: 'wandora_mastra',
          capabilities: 'Alma da Ana', reportsTo: null,
          adapterConfig: {
            model: { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
            env: { WANDORA_MODEL_API_KEY: { type: 'secret_ref', secretId: 'secret-id-xyz', version: 'latest' } },
          },
        },
        { id: 'a2', name: 'Vendas', title: 'Especialista em Vendas', role: 'general', status: 'paused', adapterType: 'process', reportsTo: 'a1' },
      ]);
    }
    if (path === '/api/companies/b98e1128-54df-42ce-ac38-823162af3741/tools/connections') {
      return jsonResponse({ connections: [{ id: ELUS_CONNECTION_ID, name: 'ELUS360', status: 'active', enabled: pluginConnectionEnabled, config: { sourceTemplateKey: ELUS360_SLUG } }] });
    }
    if (path === `/api/tool-connections/${ELUS_CONNECTION_ID}`) {
      if (init.method === 'PATCH') {
        pluginConnectionEnabled = body.enabled;
        return jsonResponse({ id: ELUS_CONNECTION_ID, enabled: pluginConnectionEnabled, status: 'active' });
      }
      return jsonResponse({ id: ELUS_CONNECTION_ID, enabled: pluginConnectionEnabled, status: 'active' });
    }
    if (path === `/api/tool-connections/${ELUS_CONNECTION_ID}/catalog`) {
      const names = [...ELUS360_TOOLS.read, ...ELUS360_TOOLS.approval];
      return jsonResponse({ catalog: names.map((name, index) => ({ id: `cat-${index}`, toolName: name, name, riskLevel: ELUS360_TOOLS.read.includes(name) ? 'read' : 'write' })) });
    }
    if (path === '/api/companies/b98e1128-54df-42ce-ac38-823162af3741/tools/policies') {
      return jsonResponse({ policies: ELUS360_TOOLS.approval.map((name, index) => ({ enabled: true, policyType: 'require_approval', selectors: { catalogEntryId: `cat-${ELUS360_TOOLS.read.length + index}` } })) });
    }
    if (path === '/api/companies/b98e1128-54df-42ce-ac38-823162af3741/issues') return jsonResponse([]);
    if (path === '/api/companies/b98e1128-54df-42ce-ac38-823162af3741/dashboard') return jsonResponse({ tasks: { open: 1, done: 2 }, costs: { monthSpendCents: 0, monthBudgetCents: 0 }, pendingApprovals: 0 });
    if (path === '/api/companies/b98e1128-54df-42ce-ac38-823162af3741/approvals') return jsonResponse([]);
    if (path === '/api/agents/a1/runtime-state') return jsonResponse({ totalInputTokens: 100, totalOutputTokens: 20, totalCachedInputTokens: 0, totalCostCents: 0, lastRunStatus: 'succeeded' });
    if (path === '/api/agents/a2/runtime-state') return jsonResponse({});
    if (path === '/api/agents/a1') {
      if (init.method === 'GET') {
        return jsonResponse({
          id: 'a1', adapterType: 'wandora_mastra',
          adapterConfig: {
            model: { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
            env: { WANDORA_MODEL_API_KEY: { type: 'secret_ref', secretId: 'secret-id-xyz', version: 'latest' } },
          },
        });
      }
      return jsonResponse({ id: 'a1', adapterType: 'wandora_mastra', adapterConfig: body.adapterConfig });
    }
    if (path === '/api/companies/b98e1128-54df-42ce-ac38-823162af3741') {
      return jsonResponse({ id: 'b98e1128-54df-42ce-ac38-823162af3741', status: init.method === 'PATCH' ? body.status : 'active' });
    }
    if (path === '/api/companies/b98e1128-54df-42ce-ac38-823162af3741/secrets') {
      if (init.method === 'GET') return jsonResponse({ secrets: companySecrets });
      if (init.method === 'POST') {
        const created = { id: 'secret-bridge-1', key: body.key, status: 'active' };
        companySecrets.push(created);
        return jsonResponse({ secret: created });
      }
    }
    return jsonResponse({}, 404);
  };
  const auth = {
    jwksUrl: `${issuer}/.well-known/jwks.json`, issuer, audience, subjects: new Set(['platform-operator']),
    publishableKey: 'sb_publishable_test_key_123456', tokenUrl: `${issuer}/token?grant_type=password`,
    fetchImpl: authFetch, now: () => nowMs,
  };
  const config = {
    port: 8790, dataDir, hostDataPath: dir,
    paperclip: { apiBase: 'http://paperclip.test', authFile },
    elus360ActivationStateFile: join(dir, 'activation-state.json'),
    elusBridgeToken: 'dsk_test_bridge_token_0123456789abcdef',
    stripe: { secretKey: stripeKey, apiBase: 'https://stripe.test', elus360PriceId: 'price_elus360test', successUrl: 'https://control.wandora.test/escritorio/?ok=1', cancelUrl: 'https://control.wandora.test/escritorio/?cancel=1' },
    auth,
  };
  const server = createPlatformAdminServer(config, { fetchImpl: mockPaperclip, now: () => new Date(nowMs), logger: { error() {} } });
  const base = await listen(server);
  const operator = makeToken('platform-operator', 'aranha@example.com');
  try {
    const page = await (await fetch(`${base}/`)).text();
    for (const marker of ['Painel do administrador', 'account-chip', 'max-width: none', '--ink-60: rgba(9, 9, 11, .78)', 'company-avatar', 'code-fold', 'Código interno', 'Pacotes e plugins', 'Status e alertas', 'Ligar conexão', 'MODO TESTE', 'Alertas reais', 'Empresas de teste', 'badge test', 'isTestActor', 'Empresas reais', 'Organograma', 'Funcionários', 'Custo por agente', 'Histórico de trabalho', 'Stripe em modo teste', 'Auditoria', 'Trocar modelo', 'Aprovar escrita', 'Recusar escrita', 'Pausar empresa', 'id="page-plugins"', 'elus360-checkout', 'elus360-payment-link', 'Gerar link de pagamento (teste)', 'company-package', 'company-plugin', 'Aplicar pacote', 'Ativar plugin', 'Desativar plugin', 'Ask first', 'Stripe modo teste', 'Incluir perfil da empresa', 'data-checkout-profile-enable', 'data-checkout-profile-field', 'organizationDisplayName', 'contactEmail', 'timezone', 'Perfil de provisionamento incluído', 'plugin-card', 'app-icon', 'assets/brands/', 'Estado por empresa', 'Segmentos:', 'Escrita opcional em Ask first', 'Dados clínicos', 'Auxiliares internos', 'não identificável', 'acima do teto', 'teto de', 'Pacotes de nicho', 'Pacote de nicho', 'data-niche-card', 'Capacidade efetiva', 'fail-closed', 'Regras do dono', 'Teto de uso', 'Nenhum botão é exibido', 'id="page-employee"', 'renderEmployeeDetail', 'openEmployee', 'data-company-tab', 'company-index', 'renderCompanyChannels', 'data-company-channels', 'Canais da empresa: e-mail e WhatsApp', 'Abrir ficha', 'Visão geral', 'Pessoas', 'Conectores e pacotes', 'Aprovações e histórico', 'Catálogo ao vivo:', 'PENDENTE · não encontrado', 'Decisão do Aranha:', 'Escritório por empresa:']) {
      assert.ok(page.includes(marker), `page missing ${marker}`);
    }
    const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(page);
    assert.ok(scriptMatch);
    assert.equal(page.includes('livemode=false'), false);
    assert.doesNotThrow(() => new Script(scriptMatch[1]));
    const iconResponse = await fetch(`${base}/assets/brands/google-calendar.svg`);
    assert.equal(iconResponse.status, 200);
    assert.match(iconResponse.headers.get('content-type'), /image\/svg\+xml/);
    assert.ok((await iconResponse.text()).includes('<svg'));
    assert.equal((await fetch(`${base}/assets/brands/..%2Fpackage.json`)).status, 404);
    assert.equal((await fetch(`${base}/assets/brands/unknown.svg`)).status, 404);
    assert.equal((await fetch(`${base}/assets/brands/google-calendar.svg`, { method: 'POST' })).status, 405);
    assert.equal(page.includes('id="token"'), false);
    assert.equal(page.includes('data-niche-toggle'), false);
    assert.match(page, /Administrador conectado/);
    assert.equal(page.includes('super admin'), false);
    assert.equal(page.includes('superadmin'), false);
    assert.equal(page.includes('Snapshot e VPS'), false);
    assert.equal(page.includes('disco da VPS'), false);
    assert.equal((await fetch(`${base}/internal/v1/platform/actions/agent-model`, { method: 'POST' })).status, 401);
    assert.equal((await fetch(`${base}/internal/v1/platform/actions/connector-enabled`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
    assert.equal((await fetch(`${base}/internal/v1/platform/actions/connector-enabled`, {
      method: 'POST',
      headers: { authorization: `Bearer ${makeToken('ordinary-tenant-owner', 'dono@example.com')}`, 'content-type': 'application/json' },
      body: '{}',
    })).status, 403);
    assert.equal((await fetch(`${base}/internal/v1/platform/actions/connector-enabled`, { headers: { authorization: `Bearer ${operator}` } })).status, 405);
    assert.equal((await fetch(`${base}/internal/v1/platform/actions/company-package`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    })).status, 401);
    assert.equal((await fetch(`${base}/internal/v1/platform/actions/company-package`, {
      method: 'POST',
      headers: { authorization: `Bearer ${makeToken('ordinary-tenant-owner', 'dono@example.com')}`, 'content-type': 'application/json' },
      body: '{}',
    })).status, 403);
    assert.equal((await fetch(`${base}/internal/v1/platform/actions/niche-package`, {
      method: 'POST',
      headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'b98e1128-54df-42ce-ac38-823162af3741', nichePackageId: 'nicho-clinica', enabled: true }),
    })).status, 404);

    const refreshed = await fetch(`${base}/internal/v1/platform/refresh`, {
      method: 'POST', headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(refreshed.status, 200);
    const office = await (await fetch(`${base}/internal/v1/platform/office`, { headers: { authorization: `Bearer ${operator}` } })).json();
    assert.equal(office.companies.length, 1);
    assert.equal(office.companies[0].agents[0].instructions, 'Alma da Ana');
    assert.equal(office.companies[0].agents[1].reportsTo, 'a1');
    assert.equal(office.companies[0].auxiliaries.identification, 'reliable');
    assert.equal(office.companies[0].auxiliaries.cap, 2);
    assert.deepEqual(office.companies[0].auxiliaries.employees, [{
      agentId: 'a1', auxiliaryIds: ['a2'], count: 1, cap: 2, overCap: false,
    }]);
    assert.equal(office.billing.configured, true);
    assert.equal(office.billing.revenueMonthCents, 29700);
    assert.equal(office.actionsEnabled, true);
    assert.equal(office.allowedModels.length, 3);
    assert.equal(office.packages.length, 3);
    assert.equal(office.nichePackages.length, 3);
    assert.equal(office.nicheCatalogReference.schemaVersion, 1);
    assert.ok(office.nicheCatalogReference.revision);
    const nicheForCompany = office.nicheCapacities['b98e1128-54df-42ce-ac38-823162af3741'];
    assert.equal(Array.isArray(nicheForCompany), true);
    assert.equal(nicheForCompany.length, 3);
    assert.ok(nicheForCompany.every((item) => item.effective === false));
    assert.ok(nicheForCompany.every((item) => item.layers.activation.supported === false));
    assert.ok(nicheForCompany.every((item) => item.layers.plan.ok === false && item.layers.ownerRules.ok === false && item.layers.usageCap.ok === false));
    assert.equal(office.catalogReference.totalEntries, 102);
    assert.equal(office.catalogReference.observedAt, '2026-12-29');
    assert.ok(office.catalogReference.readMethod.includes('sem expor o token'));
    assert.equal(office.aranhaDecisionLabels.custo, 'custo');
    assert.equal(office.catalogReference.builtInApps + office.catalogReference.pluginApps, office.catalogReference.totalEntries);
    assert.ok(office.packages.every((pkg) => pkg.pendingCatalog.some((item) => item.slug === 'whatsapp' && item.liveCatalog === 'not-found')));
    assert.ok(nicheForCompany.every((item) => item.pendingCatalog.length >= 1 && item.pendingCatalog.every((pending) => pending.available === false && pending.liveCatalog === 'not-found')));
    assert.ok(office.packages.every((pkg) => pkg.apps.every((app) => app.icon && app.descriptionPt && app.descriptionPt.length > 30)));
    assert.ok(office.packages.some((pkg) => pkg.id === 'clinica' && pkg.apps.some((app) => app.slug === 'google-calendar')));
    assert.equal(office.stripeCheckoutEnabled, true);
    assert.ok(Array.isArray(office.alerts) && office.alerts.some((alert) => alert.code === 'agent-stopped'));
    assert.ok(office.refresh.lastSuccessAt);
    assert.equal(JSON.stringify(office).includes('secret-id-xyz'), false);
    const clientsBody = await (await fetch(`${base}/internal/v1/platform/clients`, { headers: { authorization: `Bearer ${operator}` } })).json();
    assert.equal(clientsBody.clients.length, 1);
    assert.equal(clientsBody.clients[0].name, 'Cliente Um');

    const modelResponse = await fetch(`${base}/internal/v1/platform/actions/agent-model`, {
      method: 'POST',
      headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ agentId: 'a1', providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1017' }),
    });
    assert.equal(modelResponse.status, 200);
    const modelBody = await modelResponse.json();
    assert.equal(modelBody.ok, true);
    assert.equal(modelBody.audit.actor.email, 'aranha@example.com');
    assert.equal(modelBody.audit.action, 'agent.model');
    assert.equal(JSON.stringify(modelBody).includes('secret-id-xyz'), false);
    const audit = await (await fetch(`${base}/internal/v1/platform/audit`, { headers: { authorization: `Bearer ${operator}` } })).json();
    assert.equal(audit.entries.length, 1);
    assert.equal(audit.entries[0].action, 'agent.model');
    const auditRaw = await readFile(join(dataDir, 'audit.jsonl'), 'utf8');
    assert.equal(auditRaw.includes('secret-id-xyz'), false);

    const badApprove = await fetch(`${base}/internal/v1/platform/actions/approval-approve`, {
      method: 'POST',
      headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ approvalId: 'missing' }),
    });
    assert.equal(badApprove.status, 404);
    const badReject = await fetch(`${base}/internal/v1/platform/actions/approval-reject`, {
      method: 'POST',
      headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ approvalId: 'missing' }),
    });
    assert.equal(badReject.status, 404);

    const packageResponse = await fetch(`${base}/internal/v1/platform/actions/company-package`, {
      method: 'POST',
      headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'b98e1128-54df-42ce-ac38-823162af3741', segment: 'eletrica-servicos' }),
    });
    assert.equal(packageResponse.status, 200);
    const packageBody = await packageResponse.json();
    assert.equal(packageBody.audit.action, 'company.package');
    assert.equal(packageBody.result.segment, 'eletrica-servicos');
    const packageFile = JSON.parse(await readFile(join(dataDir, 'plugin-packages.json'), 'utf8'));
    assert.equal(packageFile.assignments['b98e1128-54df-42ce-ac38-823162af3741'].segment, 'eletrica-servicos');
    const officeAfterPackage = await (await fetch(`${base}/internal/v1/platform/office`, { headers: { authorization: `Bearer ${operator}` } })).json();
    const eletricaCapacity = officeAfterPackage.nicheCapacities['b98e1128-54df-42ce-ac38-823162af3741'].find((item) => item.segment === 'eletrica-servicos');
    assert.equal(eletricaCapacity.layers.toolsPackage.ok, true);
    assert.equal(eletricaCapacity.layers.tools.ready, 1);
    assert.equal(eletricaCapacity.effective, false);
    assert.equal(eletricaCapacity.layers.plan.ok, false);
    assert.equal(eletricaCapacity.layers.ownerRules.ok, false);
    assert.equal(eletricaCapacity.layers.usageCap.ok, false);
    const clinicaCapacity = officeAfterPackage.nicheCapacities['b98e1128-54df-42ce-ac38-823162af3741'].find((item) => item.segment === 'clinica');
    assert.equal(clinicaCapacity.layers.toolsPackage.ok, false);
    assert.equal(clinicaCapacity.layers.tools.ready, 0);
    assert.equal((await fetch(`${base}/internal/v1/platform/actions/company-package`, {
      method: 'POST', headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'b98e1128-54df-42ce-ac38-823162af3741', segment: 'inexistente' }),
    })).status, 400);
    const connectorWithoutCompany = await fetch(`${base}/internal/v1/platform/actions/connector-enabled`, {
      method: 'POST', headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ connectionId: 'k1', enabled: false }),
    });
    assert.equal(connectorWithoutCompany.status, 400);
    assert.equal((await connectorWithoutCompany.json()).error, 'invalid-request');

    const checkoutResponse = await fetch(`${base}/internal/v1/platform/actions/elus360-checkout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'b98e1128-54df-42ce-ac38-823162af3741', customerEmail: 'cliente.teste@example.com' }),
    });
    assert.equal(checkoutResponse.status, 200);
    const checkoutBody = await checkoutResponse.json();
    assert.equal(checkoutBody.result.checkout.sessionId, 'cs_test_server_1');
    assert.equal(checkoutBody.result.checkout.url, 'https://checkout.stripe.com/c/pay/cs_test_server_1');
    assert.equal(checkoutBody.result.checkout.livemode, undefined);
    assert.equal(checkoutBody.audit.action, 'company.checkout.elus360');
    assert.equal(JSON.stringify(checkoutBody).includes(stripeKey), false);
    assert.equal(checkoutBody.audit.after.provisioningProfile, false);
    const legacyForm = new URLSearchParams(lastStripeCheckoutForm);
    assert.equal(legacyForm.get('metadata[provisioning_version]'), null);
    assert.equal(legacyForm.get('metadata[prov_org]'), null);

    const companyProfile = {
      organizationDisplayName: 'Wandora Perfil HTTP',
      entityType: 'pj',
      legalName: 'Wandora Perfil HTTP LTDA',
      taxId: '11222333000181',
      responsibleName: 'Responsavel HTTP',
      contactEmail: 'perfil.http@example.test',
      phone: '11999999999',
      postalCode: '01001000',
      addressLine1: 'Praca da Se',
      addressNumber: '1',
      addressComplement: null,
      district: 'Se',
      city: 'Sao Paulo',
      stateCode: 'SP',
      website: null,
      businessSegment: 'servicos',
      timezone: 'America/Sao_Paulo',
    };
    lastStripeCheckoutForm = null;
    const profileCheckoutResponse = await fetch(`${base}/internal/v1/platform/actions/elus360-checkout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'b98e1128-54df-42ce-ac38-823162af3741', customerEmail: null, companyProfile }),
    });
    assert.equal(profileCheckoutResponse.status, 200);
    const profileCheckoutBody = await profileCheckoutResponse.json();
    assert.equal(profileCheckoutBody.result.checkout.sessionId, 'cs_test_server_1');
    assert.equal(profileCheckoutBody.audit.after.provisioningProfile, true);
    const profileForm = new URLSearchParams(lastStripeCheckoutForm);
    assert.equal(profileForm.get('customer_email'), 'perfil.http@example.test');
    assert.equal(profileForm.get('metadata[provisioning_version]'), 'elus360-v1');
    assert.equal(profileForm.get('subscription_data[metadata][provisioning_version]'), 'elus360-v1');
    assert.equal(profileForm.get('metadata[prov_org]'), 'Wandora Perfil HTTP');
    assert.equal(profileForm.get('metadata[prov_entity]'), 'pj');
    assert.equal(profileForm.get('metadata[prov_tax]'), '11222333000181');
    assert.equal(profileForm.get('subscription_data[metadata][prov_timezone]'), 'America/Sao_Paulo');
    const profileAuditRaw = await readFile(join(dataDir, 'audit.jsonl'), 'utf8');
    for (const pii of ['perfil.http@example.test', '11222333000181', 'Wandora Perfil HTTP LTDA', 'Responsavel HTTP', 'Praca da Se']) {
      assert.equal(profileAuditRaw.includes(pii), false, `auditoria não pode conter ${pii}`);
      assert.equal(JSON.stringify(profileCheckoutBody).includes(pii), false, `resposta não pode conter ${pii}`);
    }

    lastStripeCheckoutForm = null;
    const invalidProfileResponse = await fetch(`${base}/internal/v1/platform/actions/elus360-checkout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'b98e1128-54df-42ce-ac38-823162af3741', companyProfile: { ...companyProfile, legalName: '' } }),
    });
    assert.equal(invalidProfileResponse.status, 400);
    const invalidProfileBody = await invalidProfileResponse.json();
    assert.equal(invalidProfileBody.error, 'stripe-profile-invalid');
    assert.equal(invalidProfileBody.message, 'Perfil da empresa inválido para o checkout.');
    assert.equal(lastStripeCheckoutForm, null);

    lastStripePaymentLinkForm = null;
    const paymentLinkResponse = await fetch(`${base}/internal/v1/platform/actions/elus360-payment-link`, {
      method: 'POST',
      headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'b98e1128-54df-42ce-ac38-823162af3741', customerEmail: null, companyProfile }),
    });
    assert.equal(paymentLinkResponse.status, 200);
    const paymentLinkBody = await paymentLinkResponse.json();
    assert.equal(paymentLinkBody.result.paymentLink.id, 'plink_test_server_1');
    assert.equal(paymentLinkBody.result.paymentLink.url, 'https://buy.stripe.com/test_server_link_1?client_reference_id=b98e1128-54df-42ce-ac38-823162af3741');
    assert.equal(paymentLinkBody.result.paymentLink.testMode, true);
    assert.equal(paymentLinkBody.audit.action, 'company.payment-link.elus360');
    assert.equal(paymentLinkBody.audit.after.provisioningProfile, true);
    assert.equal(paymentLinkBody.audit.after.bridgeSecretCustodied, true);
    assert.equal(paymentLinkBody.result.paymentLink.provisioningProfile, true);
    assert.equal(companySecrets.length, 1);
    assert.equal(companySecrets[0].key, 'wandora.elus360.bridge-token');
    assert.equal(JSON.stringify(paymentLinkBody).includes(stripeKey), false);
    const paymentLinkForm = new URLSearchParams(lastStripePaymentLinkForm);
    assert.equal(paymentLinkForm.get('line_items[0][price]'), 'price_elus360test');
    assert.equal(paymentLinkForm.get('metadata[paperclip_company_id]'), 'b98e1128-54df-42ce-ac38-823162af3741');
    assert.equal(paymentLinkForm.get('metadata[product]'), 'elus360');
    assert.equal(paymentLinkForm.get('metadata[provisioning_version]'), 'elus360-v1');
    assert.equal(paymentLinkForm.get('metadata[prov_org]'), 'Wandora Perfil HTTP');
    assert.equal(paymentLinkForm.get('subscription_data[metadata][prov_timezone]'), 'America/Sao_Paulo');
    assert.equal(paymentLinkForm.get('client_reference_id'), null);
    const paymentLinkAuditRaw = await readFile(join(dataDir, 'audit.jsonl'), 'utf8');
    for (const pii of ['perfil.http@example.test', '11222333000181', 'Wandora Perfil HTTP LTDA', 'Responsavel HTTP', 'Praca da Se']) {
      assert.equal(paymentLinkAuditRaw.includes(pii), false, `auditoria não pode conter ${pii}`);
      assert.equal(JSON.stringify(paymentLinkBody).includes(pii), false, `resposta não pode conter ${pii}`);
    }
    const invalidPaymentLinkResponse = await fetch(`${base}/internal/v1/platform/actions/elus360-payment-link`, {
      method: 'POST',
      headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'b98e1128-54df-42ce-ac38-823162af3741', companyProfile: { ...companyProfile, legalName: '' } }),
    });
    assert.equal(invalidPaymentLinkResponse.status, 400);
    assert.equal((await invalidPaymentLinkResponse.json()).error, 'stripe-profile-invalid');
    const missingProfilePaymentLink = await fetch(`${base}/internal/v1/platform/actions/elus360-payment-link`, {
      method: 'POST', headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'b98e1128-54df-42ce-ac38-823162af3741', customerEmail: 'cliente.teste@example.com' }),
    });
    assert.equal(missingProfilePaymentLink.status, 400);
    assert.equal((await missingProfilePaymentLink.json()).error, 'stripe-profile-invalid');
    const pluginOffResponse = await fetch(`${base}/internal/v1/platform/actions/company-plugin`, {
      method: 'POST', headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'b98e1128-54df-42ce-ac38-823162af3741', pluginSlug: ELUS360_SLUG, enabled: false }),
    });
    assert.equal(pluginOffResponse.status, 200);
    const pluginOff = await pluginOffResponse.json();
    assert.equal(pluginOff.audit.action, 'company.plugin');
    assert.equal(pluginOff.audit.actor.email, 'aranha@example.com');
    assert.ok(Date.parse(pluginOff.audit.at) > 0);
    assert.equal(pluginOff.audit.target.plugin, ELUS360_SLUG);
    assert.deepEqual(pluginOff.audit.before, { enabled: true, status: 'active', approvalGuards: null });
    assert.equal(pluginOff.audit.after.enabled, false);
    assert.equal(pluginOff.result.changed, true);
    assert.ok(pluginOff.result.journalEventId);
    const pluginOnResponse = await fetch(`${base}/internal/v1/platform/actions/company-plugin`, {
      method: 'POST', headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'b98e1128-54df-42ce-ac38-823162af3741', pluginSlug: ELUS360_SLUG, enabled: true }),
    });
    assert.equal(pluginOnResponse.status, 200);
    const pluginOn = await pluginOnResponse.json();
    assert.equal(pluginOn.audit.action, 'company.plugin');
    assert.equal(pluginOn.result.enabled, true);
    assert.equal(pluginOn.result.approvalGuards, 4);
    assert.equal(pluginOn.audit.after.approvalGuards, 4);
    const journalAfterToggle = JSON.parse(await readFile(join(dir, 'activation-state.json'), 'utf8'));
    const toggleEvents = Object.values(journalAfterToggle.events).filter((entry) => entry.activation?.source === 'office-toggle');
    assert.deepEqual(toggleEvents.map((entry) => entry.activation.status), ['deactivated', 'activated']);
    assert.equal(toggleEvents.every((entry) => entry.companyId === 'b98e1128-54df-42ce-ac38-823162af3741'), true);
    assert.equal(toggleEvents.every((entry) => entry.activation.connectionId === ELUS_CONNECTION_ID), true);
    const auditAfter = await (await fetch(`${base}/internal/v1/platform/audit`, { headers: { authorization: `Bearer ${operator}` } })).json();
    assert.ok(auditAfter.entries.some((entry) => entry.action === 'company.checkout.elus360'));
    assert.ok(auditAfter.entries.some((entry) => entry.action === 'company.payment-link.elus360'));
    assert.ok(auditAfter.entries.some((entry) => entry.action === 'company.package'));
    assert.ok(auditAfter.entries.some((entry) => entry.action === 'company.plugin' && entry.after.enabled === false));
    assert.ok(auditAfter.entries.some((entry) => entry.action === 'company.plugin' && entry.after.enabled === true));
  } finally {
    await close(server);
  }

  const standby = createPlatformAdminServer({ port: 8790, auth: undefined }, { logger: { error() {} } });
  const standbyBase = await listen(standby);
  try {
    assert.equal((await fetch(`${standbyBase}/internal/v1/platform/actions/agent-model`, { method: 'POST' })).status, 404);
    assert.equal((await fetch(`${standbyBase}/internal/v1/platform/audit`)).status, 404);
  } finally { await close(standby); }
});

test('checkout ELUS360 por empresa usa modo teste, client_reference_id e metadados do produto', async () => {
  const key = 'sk_test_1234567890abcdef';
  const companyId = 'b98e1128-54df-42ce-ac38-823162af3741';
  let sentForm = null;
  const mockFetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === '/v1/prices/price_elus360test') {
      return jsonResponse({ id: 'price_elus360test', active: true, livemode: false, unit_amount: 21900, currency: 'brl', recurring: { interval: 'month' }, product: { id: 'prod_elus', name: 'ELUS360', livemode: false } });
    }
    if (path === '/v1/checkout/sessions') {
      sentForm = String(init.body);
      return jsonResponse({ id: 'cs_test_abc123', livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_test_abc123', expires_at: nowSeconds + 1800 });
    }
    return jsonResponse({}, 404);
  };
  const checkout = await createElus360CheckoutSession({
    secretKey: key,
    apiBase: 'https://stripe.test',
    priceId: 'price_elus360test',
    companyId,
    customerEmail: 'Cliente.Teste@Example.com',
    successUrl: 'https://control.wandora.test/ok',
    cancelUrl: 'https://control.wandora.test/cancel',
    fetchImpl: mockFetch,
  });
  assert.equal(checkout.sessionId, 'cs_test_abc123');
  assert.equal(checkout.testMode, true);
  assert.equal(checkout.amountCents, 21900);
  assert.equal(checkout.productName, 'ELUS360');
  const params = new URLSearchParams(sentForm);
  assert.equal(params.get('mode'), 'subscription');
  assert.equal(params.get('client_reference_id'), companyId);
  assert.equal(params.get('metadata[paperclip_company_id]'), companyId);
  assert.equal(params.get('metadata[product]'), 'elus360');
  assert.equal(params.get('subscription_data[metadata][paperclip_company_id]'), companyId);
  assert.equal(params.get('subscription_data[metadata][product]'), 'elus360');
  assert.equal(params.get('customer_email'), 'cliente.teste@example.com');
  assert.equal(params.get('line_items[0][price]'), 'price_elus360test');

  const mismatch = async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === '/v1/prices/price_elus360test') {
      return jsonResponse({ id: 'price_elus360test', active: true, livemode: false, unit_amount: 21900, currency: 'brl', recurring: { interval: 'month' }, product: { id: 'prod_other', name: 'Outro produto', livemode: false } });
    }
    return jsonResponse({}, 404);
  };
  await assert.rejects(
    () => createElus360CheckoutSession({
      secretKey: key, apiBase: 'https://stripe.test', priceId: 'price_elus360test', companyId,
      successUrl: 'https://control.wandora.test/ok', cancelUrl: 'https://control.wandora.test/cancel', fetchImpl: mismatch,
    }),
    (error) => error.code === 'stripe-product-mismatch',
  );
  const live = async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === '/v1/prices/price_elus360test') {
      return jsonResponse({ id: 'price_elus360test', active: true, livemode: true, unit_amount: 21900, currency: 'brl', recurring: { interval: 'month' }, product: { id: 'prod_elus', name: 'ELUS360', livemode: true } });
    }
    return jsonResponse({}, 404);
  };
  await assert.rejects(
    () => createElus360CheckoutSession({
      secretKey: key, apiBase: 'https://stripe.test', priceId: 'price_elus360test', companyId,
      successUrl: 'https://control.wandora.test/ok', cancelUrl: 'https://control.wandora.test/cancel', fetchImpl: live,
    }),
    (error) => error.code === 'stripe-live-data-rejected',
  );
});

test('link de pagamento ELUS360 por empresa usa modo teste, referencia da empresa e metadados do produto', async () => {
  const key = 'sk_test_1234567890abcdef';
  const companyId = 'b98e1128-54df-42ce-ac38-823162af3741';
  const profile = {
    organizationDisplayName: 'Wandora Link E2E',
    entityType: 'pj',
    legalName: 'Wandora Link E2E LTDA',
    taxId: '11222333000181',
    responsibleName: 'Responsavel Link',
    contactEmail: 'link.e2e@example.test',
    phone: '11999999999',
    postalCode: '01001000',
    addressLine1: 'Praca da Se',
    addressNumber: '1',
    district: 'Se',
    city: 'Sao Paulo',
    stateCode: 'SP',
    timezone: 'America/Sao_Paulo',
  };
  let sentForm = null;
  const mockFetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === '/v1/prices/price_elus360test') {
      return jsonResponse({ id: 'price_elus360test', active: true, livemode: false, unit_amount: 21900, currency: 'brl', recurring: { interval: 'month' }, product: { id: 'prod_elus', name: 'ELUS360', livemode: false } });
    }
    if (path === '/v1/payment_links') {
      sentForm = String(init.body);
      return jsonResponse({ id: 'plink_test_abc123', livemode: false, active: true, url: 'https://buy.stripe.com/test_abc123' });
    }
    return jsonResponse({}, 404);
  };
  const link = await createElus360PaymentLink({
    secretKey: key,
    apiBase: 'https://stripe.test',
    priceId: 'price_elus360test',
    companyId,
    provisioningProfile: profile,
    fetchImpl: mockFetch,
  });
  assert.equal(link.paymentLinkId, 'plink_test_abc123');
  assert.equal(link.url, `https://buy.stripe.com/test_abc123?client_reference_id=${companyId}`);
  assert.equal(link.testMode, true);
  assert.equal(link.amountCents, 21900);
  assert.equal(link.productName, 'ELUS360');
  const params = new URLSearchParams(sentForm);
  assert.equal(params.get('line_items[0][price]'), 'price_elus360test');
  assert.equal(params.get('metadata[paperclip_company_id]'), companyId);
  assert.equal(params.get('metadata[product]'), 'elus360');
  assert.equal(params.get('subscription_data[metadata][paperclip_company_id]'), companyId);
  assert.equal(params.get('subscription_data[metadata][product]'), 'elus360');
  assert.equal(params.get('metadata[provisioning_version]'), 'elus360-v1');
  assert.equal(params.get('metadata[prov_org]'), 'Wandora Link E2E');
  assert.equal(params.get('subscription_data[metadata][prov_city]'), 'Sao Paulo');
  assert.equal(params.get('client_reference_id'), null);

  const live = async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === '/v1/prices/price_elus360test') {
      return jsonResponse({ id: 'price_elus360test', active: true, livemode: false, unit_amount: 21900, currency: 'brl', recurring: { interval: 'month' }, product: { id: 'prod_elus', name: 'ELUS360', livemode: false } });
    }
    if (path === '/v1/payment_links') {
      return jsonResponse({ id: 'plink_live_1', livemode: true, active: true, url: 'https://buy.stripe.com/live_link' });
    }
    return jsonResponse({}, 404);
  };
  await assert.rejects(
    () => createElus360PaymentLink({
      secretKey: key, apiBase: 'https://stripe.test', priceId: 'price_elus360test', companyId,
      provisioningProfile: profile, fetchImpl: live,
    }),
    (error) => error.code === 'stripe-live-data-rejected',
  );
});

test('checkout de teste com perfil de onboarding envia metadados divididos sem vazar PII na auditoria', async () => {
  const key = 'sk_test_1234567890abcdef';
  const companyId = 'b98e1128-54df-42ce-ac38-823162af3741';
  const dir = await mkdtemp(join(tmpdir(), 'wandora-checkout-profile-'));
  const auditFile = join(dir, 'audit.jsonl');
  let sentForm = null;
  const profile = {
    organizationDisplayName: 'Wandora Provisioning E2E',
    entityType: 'pj',
    legalName: 'Wandora Provisioning E2E LTDA',
    taxId: '11222333000181',
    responsibleName: 'Responsavel Teste',
    contactEmail: 'cliente.provisioning@example.test',
    phone: '11999999999',
    postalCode: '01001000',
    addressLine1: 'Praca da Se',
    addressNumber: '1',
    addressComplement: null,
    district: 'Se',
    city: 'Sao Paulo',
    stateCode: 'SP',
    website: null,
    businessSegment: 'servicos',
    timezone: 'America/Sao_Paulo',
  };
  const mockFetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === `/api/companies/${companyId}`) return jsonResponse({ id: companyId, status: 'active' });
    if (path === '/v1/prices/price_elus360test') {
      return jsonResponse({ id: 'price_elus360test', active: true, livemode: false, unit_amount: 21900, currency: 'brl', recurring: { interval: 'month' }, product: { id: 'prod_elus', name: 'ELUS360', livemode: false } });
    }
    if (path === '/v1/checkout/sessions') {
      sentForm = String(init.body);
      return jsonResponse({ id: 'cs_test_profile_1', livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_test_profile_1', expires_at: nowSeconds + 1800 });
    }
    return jsonResponse({}, 404);
  };
  const service = createActionService({
    apiBase: 'http://paperclip.test', getToken: () => 'operator-token-test', auditFile,
    stripe: {
      secretKey: key, apiBase: 'https://stripe.test', elus360PriceId: 'price_elus360test',
      successUrl: 'https://control.wandora.test/ok', cancelUrl: 'https://control.wandora.test/cancel',
    },
    fetchImpl: mockFetch, now: () => new Date(nowMs),
  });
  const actor = { subject: 'sub-aranha', email: 'aranha@example.com' };
  const checkout = await service.createElus360Checkout({ actor, companyId, customerEmail: null, companyProfile: profile });
  assert.equal(checkout.result.checkout.sessionId, 'cs_test_profile_1');
  assert.equal(checkout.audit.after.provisioningProfile, true);
  const params = new URLSearchParams(sentForm);
  assert.equal(params.get('customer_email'), 'cliente.provisioning@example.test');
  assert.equal(params.get('metadata[provisioning_version]'), 'elus360-v1');
  assert.equal(params.get('subscription_data[metadata][provisioning_version]'), 'elus360-v1');
  assert.equal(params.get('metadata[prov_org]'), 'Wandora Provisioning E2E');
  assert.equal(params.get('metadata[prov_entity]'), 'pj');
  assert.equal(params.get('metadata[prov_tax]'), '11222333000181');
  assert.equal(params.get('metadata[prov_email]'), 'cliente.provisioning@example.test');
  assert.equal(params.get('subscription_data[metadata][prov_city]'), 'Sao Paulo');
  assert.equal(params.get('metadata[prov_timezone]'), 'America/Sao_Paulo');
  const auditRaw = await readFile(auditFile, 'utf8');
  for (const pii of ['cliente.provisioning@example.test', '11222333000181', 'Praca da Se', 'Responsavel Teste']) {
    assert.equal(auditRaw.includes(pii), false, `auditoria não pode conter ${pii}`);
  }
  await assert.rejects(
    () => createElus360CheckoutSession({
      secretKey: key, apiBase: 'https://stripe.test', priceId: 'price_elus360test', companyId,
      customerEmail: 'outro@example.test', provisioningProfile: profile,
      successUrl: 'https://control.wandora.test/ok', cancelUrl: 'https://control.wandora.test/cancel', fetchImpl: mockFetch,
    }),
    (error) => error.code === 'stripe-profile-invalid',
  );
});

test('plugin por empresa exige pacote aplicado, conexão existente e Ask first nas 4 escritas do ELUS360', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-plugin-action-'));
  const dataDir = join(dir, 'data');
  const auditFile = join(dir, 'audit.jsonl');
  const companyId = 'b98e1128-54df-42ce-ac38-823162af3741';
  let connEnabled = true;
  let policies = [];
  let connections = [{
    id: ELUS_CONNECTION_ID, name: 'ELUS360', status: 'active', enabled: true,
    config: { sourceTemplateKey: ELUS360_SLUG },
  }];
  const calls = [];
  const mockFetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, path, body });
    if (path === `/api/companies/${companyId}`) return jsonResponse({ id: companyId, status: 'active' });
    if (path === `/api/companies/${companyId}/tools/connections`) return jsonResponse({ connections });
    if (path === `/api/tool-connections/${ELUS_CONNECTION_ID}` && init.method === 'PATCH') {
      connEnabled = body.enabled;
      connections = [{ ...connections[0], enabled: connEnabled }];
      return jsonResponse({ id: ELUS_CONNECTION_ID, enabled: connEnabled, status: 'active' });
    }
    if (path === `/api/tool-connections/${ELUS_CONNECTION_ID}/catalog`) {
      const names = [...ELUS360_TOOLS.read, ...ELUS360_TOOLS.approval];
      return jsonResponse({ catalog: names.map((name, index) => ({
        id: `cat-${index}`, toolName: name, name,
        riskLevel: ELUS360_TOOLS.read.includes(name) ? 'read' : 'write',
      })) });
    }
    if (path === `/api/companies/${companyId}/tools/policies`) return jsonResponse({ policies });
    return jsonResponse({}, 404);
  };
  const journalFile = join(dir, 'activation-state.json');
  const service = createActionService({
    apiBase: 'http://paperclip.test', getToken: () => 'operator-token-test', auditFile, dataDir,
    elus360ActivationStateFile: journalFile,
    fetchImpl: mockFetch, now: () => new Date(nowMs),
  });
  const actor = { subject: 'sub-aranha', email: 'aranha@example.com' };

  await assert.rejects(
    () => service.setCompanyPlugin({ actor, companyId, pluginSlug: ELUS360_SLUG, enabled: false }),
    (error) => error.code === 'package-not-assigned' && error.status === 409,
  );
  await writePackageAssignment(dataDir, companyId, { segment: 'clinica', updatedAt: new Date(nowMs).toISOString(), updatedBy: actor });
  await assert.rejects(
    () => service.setCompanyPlugin({ actor, companyId, pluginSlug: 'plugin-interno-x', enabled: false }),
    (error) => error.code === 'plugin-not-in-package' && error.status === 400,
  );
  const disabled = await service.setCompanyPlugin({ actor, companyId, pluginSlug: ELUS360_SLUG, enabled: false });
  assert.equal(disabled.result.enabled, false);
  assert.equal(disabled.result.segment, 'clinica');
  assert.equal(disabled.audit.action, 'company.plugin');
  assert.equal(disabled.audit.actor.email, 'aranha@example.com');
  assert.ok(Date.parse(disabled.audit.at) > 0);
  assert.equal(disabled.audit.target.plugin, ELUS360_SLUG);
  assert.equal(disabled.audit.after.enabled, false);
  assert.equal(JSON.stringify(disabled).includes('operator-token-test'), false);

  policies = ELUS360_TOOLS.approval.slice(0, 3).map((name, index) => ({
    enabled: true, policyType: 'require_approval', selectors: { catalogEntryId: `cat-${ELUS360_TOOLS.read.length + index}` },
  }));
  const patchesBefore = calls.filter((call) => call.method === 'PATCH').length;
  await assert.rejects(
    () => service.setCompanyPlugin({ actor, companyId, pluginSlug: ELUS360_SLUG, enabled: true }),
    (error) => error.code === 'plugin-approval-guard-missing' && error.status === 409,
  );
  assert.equal(calls.filter((call) => call.method === 'PATCH').length, patchesBefore);
  assert.equal(connEnabled, false);

  policies = ELUS360_TOOLS.approval.map((name, index) => ({
    enabled: true, policyType: 'require_approval', selectors: { catalogEntryId: `cat-${ELUS360_TOOLS.read.length + index}` },
  }));
  const enabled = await service.setCompanyPlugin({ actor, companyId, pluginSlug: ELUS360_SLUG, enabled: true });
  assert.equal(enabled.result.enabled, true);
  assert.equal(enabled.result.approvalGuards, 4);
  assert.equal(enabled.audit.before.approvalGuards, 4);
  const journalStates = Object.values(JSON.parse(await readFile(journalFile, 'utf8')).events)
    .filter((entry) => entry.companyId === companyId)
    .map((entry) => entry.activation?.status);
  assert.deepEqual(journalStates, ['deactivated', 'activated']);
  assert.equal(enabled.audit.after.journalEventId, enabled.result.journalEventId);

  connections = [];
  await assert.rejects(
    () => service.setCompanyPlugin({ actor, companyId, pluginSlug: ELUS360_SLUG, enabled: false }),
    (error) => error.code === 'plugin-connection-missing' && error.status === 409,
  );
  const entries = await readAudit(auditFile);
  assert.ok(entries.some((entry) => entry.action === 'company.plugin' && entry.result === 'ok' && entry.before.enabled === true && entry.after.enabled === false));
  assert.ok(entries.some((entry) => entry.action === 'company.plugin' && entry.result === 'error' && entry.error === 'plugin-approval-guard-missing'));
  assert.ok(entries.some((entry) => entry.action === 'company.plugin' && entry.result === 'error' && entry.error === 'plugin-connection-missing'));
  for (const entry of entries.filter((item) => item.action === 'company.plugin' && item.result === 'ok')) {
    assert.equal(entry.actor.email, 'aranha@example.com');
    assert.ok(entry.at && entry.target.id === companyId && entry.target.plugin === ELUS360_SLUG);
  }
  for (const secret of ['operator-token-test', 'secretId', 'bridge-token']) {
    assert.equal((await readFile(auditFile, 'utf8')).includes(secret), false);
  }
});

test('plugin por empresa falha fechado com conexão ambígua e catálogo sem nome de ferramenta', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-plugin-hardening-'));
  const dataDir = join(dir, 'data');
  const auditFile = join(dir, 'audit.jsonl');
  const companyId = 'b98e1128-54df-42ce-ac38-823162af3741';
  const baseCatalog = () => {
    const names = [...ELUS360_TOOLS.read, ...ELUS360_TOOLS.approval];
    return names.map((name, index) => ({
      id: `cat-${index}`, toolName: name, name,
      riskLevel: ELUS360_TOOLS.read.includes(name) ? 'read' : 'write',
    }));
  };
  const policies = ELUS360_TOOLS.approval.map((name, index) => ({
    enabled: true, policyType: 'require_approval', selectors: { catalogEntryId: `cat-${ELUS360_TOOLS.read.length + index}` },
  }));
  let connections = [
    { id: ELUS_CONNECTION_ID, name: 'ELUS360', status: 'active', enabled: true, config: { sourceTemplateKey: ELUS360_SLUG } },
    { id: ELUS_CONNECTION_B_ID, name: 'ELUS360', status: 'active', enabled: true, config: { sourceTemplateKey: ELUS360_SLUG } },
  ];
  let catalogEntries = baseCatalog();
  const calls = [];
  const mockFetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, path, body });
    if (path === `/api/companies/${companyId}`) return jsonResponse({ id: companyId, status: 'active' });
    if (path === `/api/companies/${companyId}/tools/connections`) return jsonResponse({ connections });
    if ((path === `/api/tool-connections/${ELUS_CONNECTION_ID}` || path === `/api/tool-connections/${ELUS_CONNECTION_B_ID}`) && init.method === 'PATCH') {
      const id = path.split('/').pop();
      connections = connections.map((item) => (item.id === id ? { ...item, enabled: body.enabled } : item));
      return jsonResponse({ id, enabled: body.enabled, status: 'active' });
    }
    if (path === `/api/tool-connections/${ELUS_CONNECTION_ID}/catalog`) return jsonResponse({ catalog: catalogEntries });
    if (path === `/api/companies/${companyId}/tools/policies`) return jsonResponse({ policies });
    return jsonResponse({}, 404);
  };
  const journalFile = join(dir, 'activation-state.json');
  const service = createActionService({
    apiBase: 'http://paperclip.test', getToken: () => 'operator-token-test', auditFile, dataDir,
    elus360ActivationStateFile: journalFile,
    fetchImpl: mockFetch, now: () => new Date(nowMs),
  });
  const actor = { subject: 'sub-aranha', email: 'aranha@example.com' };
  await writePackageAssignment(dataDir, companyId, { segment: 'eletrica-servicos', updatedAt: new Date(nowMs).toISOString(), updatedBy: actor });

  await assert.rejects(
    () => service.setCompanyPlugin({ actor, companyId, pluginSlug: ELUS360_SLUG, enabled: false }),
    (error) => error.code === 'plugin-connection-ambiguous' && error.status === 409,
  );
  assert.equal(calls.some((call) => call.method === 'PATCH'), false);

  connections = [connections[0], { ...connections[1], status: 'archived' }];
  const disabled = await service.setCompanyPlugin({ actor, companyId, pluginSlug: ELUS360_SLUG, enabled: false });
  assert.equal(disabled.result.connectionId, ELUS_CONNECTION_ID);
  assert.equal(disabled.result.enabled, false);
  assert.equal(calls.filter((call) => call.method === 'PATCH').length, 1);
  assert.equal(calls.find((call) => call.method === 'PATCH').path, `/api/tool-connections/${ELUS_CONNECTION_ID}`);
  assert.equal(Object.values(JSON.parse(await readFile(journalFile, 'utf8')).events)[0].activation.status, 'deactivated');

  connections = [connections[0]];
  catalogEntries = [...baseCatalog(), { id: 'cat-malformed', riskLevel: 'read' }];
  const patchesBefore = calls.filter((call) => call.method === 'PATCH').length;
  await assert.rejects(
    () => service.setCompanyPlugin({ actor, companyId, pluginSlug: ELUS360_SLUG, enabled: true }),
    (error) => error.code === 'plugin-catalog-invalid' && error.status === 409,
  );
  assert.equal(calls.filter((call) => call.method === 'PATCH').length, patchesBefore);
  assert.equal(connections[0].enabled, false);

  const entries = await readAudit(auditFile);
  assert.ok(entries.some((entry) => entry.action === 'company.plugin' && entry.result === 'error' && entry.error === 'plugin-connection-ambiguous'));
  assert.ok(entries.some((entry) => entry.action === 'company.plugin' && entry.result === 'error' && entry.error === 'plugin-catalog-invalid'));
  assert.ok(entries.some((entry) => entry.action === 'company.plugin' && entry.result === 'ok' && entry.before.enabled === true && entry.after.enabled === false));
  assert.equal((await readFile(auditFile, 'utf8')).includes('operator-token-test'), false);
});

test('pacotes curados cobrem os tres segmentos, incluem ELUS360 e excluem financeiro e agregadores', async () => {
  const { PACKAGES, ELUS360_TOOLS } = await import('../src/packages.mjs');
  assert.deepEqual(PACKAGES.map((pkg) => pkg.id), ['eletrica-servicos', 'loja-comercio', 'clinica']);
  assert.equal(ELUS360_TOOLS.read.length, 8);
  assert.equal(ELUS360_TOOLS.approval.length, 4);
  for (const pkg of PACKAGES) {
    assert.ok(pkg.apps.some((app) => app.kind === 'plugin' && app.slug.includes('elus360')));
    assert.ok(pkg.excluded.some((item) => item.slug === 'stripe'));
    assert.ok(pkg.apps.every((app) => app.justification && app.justification.length > 20));
  }
  const clinica = PACKAGES.find((pkg) => pkg.id === 'clinica');
  assert.equal(clinica.apps.some((app) => app.slug === 'google-calendar'), true);
  assert.equal(clinica.apps.some((app) => app.slug === 'gmail'), false);
  assert.equal(clinica.excluded.some((item) => item.slug === 'google-drive'), true);
  const loja = PACKAGES.find((pkg) => pkg.id === 'loja-comercio');
  assert.equal(loja.apps.some((app) => app.slug === 'shopify' && app.methods.includes('storefront-mcp')), true);
  assert.equal(loja.excluded.some((item) => item.slug === 'shopify' && item.method === 'ucp-commerce'), true);
});

test('conector por empresa exige pacote, isolamento, método curado e Ask first/bloqueio do catálogo', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-connector-guards-'));
  const dataDir = join(dir, 'data');
  const auditFile = join(dir, 'audit.jsonl');
  const companyId = 'b98e1128-54df-42ce-ac38-823162af3741';
  const otherCompanyId = '5d7ec217-118c-4292-8136-0a9ab16926ea';
  let connection = {
    id: 'conn-cal', companyId, applicationId: 'app-cal-1', enabled: true, status: 'active',
    config: { sourceTemplateKey: 'google-calendar', connectionMethodKey: 'customer-read-oauth' },
  };
  let catalog = [
    { id: 'cat-r', toolName: 'get-event', riskLevel: 'read' },
    { id: 'cat-w', toolName: 'create-event', riskLevel: 'write' },
    { id: 'cat-d', toolName: 'delete-event', riskLevel: 'destructive' },
  ];
  let policies = [];
  let patches = 0;
  const mockFetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    if (path === '/api/tool-connections/conn-cal') {
      if (init.method === 'PATCH') {
        patches += 1;
        connection = { ...connection, enabled: body.enabled };
        return jsonResponse({ id: connection.id, companyId, enabled: body.enabled, status: 'active' });
      }
      return jsonResponse(connection);
    }
    if (path === '/api/tool-connections/conn-cal/catalog') return jsonResponse({ catalog });
    if (path === `/api/companies/${companyId}/tools/policies`) return jsonResponse({ policies });
    return jsonResponse({}, 404);
  };
  const service = createActionService({
    apiBase: 'http://paperclip.test', getToken: () => 'operator-token-test', auditFile, dataDir,
    fetchImpl: mockFetch, now: () => new Date(nowMs),
  });
  const actor = { subject: 'sub-aranha', email: 'aranha@example.com' };

  await assert.rejects(
    () => service.setConnectorEnabled({ actor, companyId, connectionId: 'conn-cal', enabled: false }),
    (error) => error.code === 'package-not-assigned' && error.status === 409,
  );
  await writePackageAssignment(dataDir, companyId, { segment: 'eletrica-servicos', updatedAt: new Date(nowMs).toISOString(), updatedBy: actor });
  await writePackageAssignment(dataDir, otherCompanyId, { segment: 'eletrica-servicos', updatedAt: new Date(nowMs).toISOString(), updatedBy: actor });
  await assert.rejects(
    () => service.setConnectorEnabled({ actor, companyId: otherCompanyId, connectionId: 'conn-cal', enabled: false }),
    (error) => error.code === 'connection-company-mismatch' && error.status === 403,
  );
  connection = { ...connection, config: { ...connection.config, sourceTemplateKey: 'stripe' } };
  await assert.rejects(
    () => service.setConnectorEnabled({ actor, companyId, connectionId: 'conn-cal', enabled: false }),
    (error) => error.code === 'connector-not-in-package' && error.status === 400,
  );
  connection = { ...connection, config: { ...connection.config, sourceTemplateKey: 'google-calendar', connectionMethodKey: 'local' } };
  await assert.rejects(
    () => service.setConnectorEnabled({ actor, companyId, connectionId: 'conn-cal', enabled: false }),
    (error) => error.code === 'connector-method-not-allowed' && error.status === 409,
  );
  connection = { ...connection, config: { ...connection.config, connectionMethodKey: 'customer-read-oauth' } };
  policies = [];
  await assert.rejects(
    () => service.setConnectorEnabled({ actor, companyId, connectionId: 'conn-cal', enabled: true }),
    (error) => error.code === 'connector-approval-guard-missing' && error.status === 409,
  );
  policies = [
    { id: 'p-allow', policyType: 'allow', priority: 10, enabled: true, selectors: { catalogEntryId: 'cat-w' } },
    { id: 'p-req', policyType: 'require_approval', priority: 50, enabled: true, selectors: { catalogEntryId: 'cat-w' } },
  ];
  await assert.rejects(
    () => service.setConnectorEnabled({ actor, companyId, connectionId: 'conn-cal', enabled: true }),
    (error) => error.code === 'connector-approval-guard-missing' && error.status === 409,
  );
  policies = [
    { id: 'p-intent', policyType: 'require_approval', priority: 10, enabled: true, selectors: { catalogEntryId: 'cat-w' }, config: { source: 'connection_intent' } },
    { id: 'p-block', policyType: 'block', priority: 50, enabled: true, selectors: { toolName: 'delete-event' } },
  ];
  await assert.rejects(
    () => service.setConnectorEnabled({ actor, companyId, connectionId: 'conn-cal', enabled: true }),
    (error) => error.code === 'connector-approval-guard-missing' && error.status === 409,
  );
  policies = [
    { id: 'p-req', policyType: 'require_approval', priority: 50, enabled: true, selectors: { catalogEntryId: 'cat-w' } },
  ];
  await assert.rejects(
    () => service.setConnectorEnabled({ actor, companyId, connectionId: 'conn-cal', enabled: true }),
    (error) => error.code === 'connector-destructive-guard-missing' && error.status === 409,
  );
  assert.equal(patches, 0);
  policies = [
    { id: 'p-req', policyType: 'require_approval', priority: 50, enabled: true, selectors: { catalogEntryId: 'cat-w' } },
    { id: 'p-block', policyType: 'block', priority: 50, enabled: true, selectors: { toolName: 'delete-event' } },
  ];
  const enabled = await service.setConnectorEnabled({ actor, companyId, connectionId: 'conn-cal', enabled: true });
  assert.equal(enabled.result.enabled, true);
  assert.equal(enabled.result.method, 'customer-read-oauth');
  assert.equal(enabled.result.guards.totalTools, 3);
  assert.equal(enabled.result.guards.writeTools, 1);
  assert.equal(enabled.result.guards.destructiveTools, 1);
  assert.equal(enabled.result.guards.guards.length, 2);
  assert.equal(enabled.audit.action, 'connector.enabled');
  assert.equal(enabled.audit.actor.email, 'aranha@example.com');
  assert.ok(Date.parse(enabled.audit.at) > 0);
  assert.equal(enabled.audit.target.app, 'google-calendar');
  assert.equal(enabled.audit.target.method, 'customer-read-oauth');
  assert.equal(patches, 1);
  // Desligar não precisa de catálogo nem de guarda: só reduz capacidade.
  catalog = [];
  const disabled = await service.setConnectorEnabled({ actor, companyId, connectionId: 'conn-cal', enabled: false });
  assert.equal(disabled.result.enabled, false);
  assert.equal(disabled.result.guards, null);
  assert.equal(patches, 2);
  // Ligações seguintes com catálogo vazio, inválido ou risco desconhecido falham fechado.
  await assert.rejects(
    () => service.setConnectorEnabled({ actor, companyId, connectionId: 'conn-cal', enabled: true }),
    (error) => error.code === 'connector-catalog-empty' && error.status === 409,
  );
  catalog = [{ id: 'cat-x', toolName: 'x', riskLevel: 'unknown' }];
  await assert.rejects(
    () => service.setConnectorEnabled({ actor, companyId, connectionId: 'conn-cal', enabled: true }),
    (error) => error.code === 'connector-catalog-invalid' && error.status === 409,
  );
  catalog = [{ id: 'cat-x', riskLevel: 'read' }];
  await assert.rejects(
    () => service.setConnectorEnabled({ actor, companyId, connectionId: 'conn-cal', enabled: true }),
    (error) => error.code === 'connector-catalog-invalid' && error.status === 409,
  );
  const entries = await readAudit(auditFile);
  assert.ok(entries.some((entry) => entry.action === 'connector.enabled' && entry.result === 'ok' && entry.after.enabled === true && entry.after.guards.guards.length === 2));
  assert.ok(entries.some((entry) => entry.action === 'connector.enabled' && entry.result === 'error' && entry.error === 'connector-approval-guard-missing'));
  assert.ok(entries.some((entry) => entry.action === 'connector.enabled' && entry.result === 'error' && entry.error === 'connector-destructive-guard-missing'));
  assert.ok(entries.some((entry) => entry.action === 'connector.enabled' && entry.result === 'error' && entry.error === 'connection-company-mismatch'));
  const raw = await readFile(auditFile, 'utf8');
  for (const secret of ['operator-token-test', 'secretId', 'bridge-token']) {
    assert.equal(raw.includes(secret), false);
    assert.equal(JSON.stringify(enabled).includes(secret), false);
  }
});

test('curadoria de plugins usa catálogo vivo, ícones locais e exclusões por risco sem liberar o catálogo inteiro', async () => {
  const { PACKAGES, CATALOG_REFERENCE, allowedConnectionMethods } = await import('../src/packages.mjs');
  assert.equal(CATALOG_REFERENCE.totalEntries, 102);
  assert.equal(CATALOG_REFERENCE.builtInApps, 101);
  assert.equal(CATALOG_REFERENCE.pluginApps, 1);
  assert.equal(CATALOG_REFERENCE.builtInApps + CATALOG_REFERENCE.pluginApps, CATALOG_REFERENCE.totalEntries);
  assert.equal(CATALOG_REFERENCE.defaultPolicy.includes('default-deny'), true);
  const expectedMethods = {
    [ELUS360_SLUG]: ['bridge'],
    'google-calendar': ['customer-read-oauth', 'customer-write-oauth'],
    'google-sheets': ['customer-read-oauth', 'customer-write-oauth'],
    'gmail': ['customer-read-oauth', 'customer-draft-oauth'],
    'shopify': ['storefront-mcp'],
  };
  const expectedRisks = {
    [ELUS360_SLUG]: { bridge: 'S3' },
    'google-calendar': { 'customer-read-oauth': 'S3', 'customer-write-oauth': 'S4' },
    'google-sheets': { 'customer-read-oauth': 'S3', 'customer-write-oauth': 'S4' },
    'gmail': { 'customer-read-oauth': 'S3', 'customer-draft-oauth': 'S4' },
    'shopify': { 'storefront-mcp': 'S3' },
  };
  const forbiddenApps = ['stripe', 'aws', 'supabase', '1password', 'zapier', 'composio', 'arcade', 'executor', 'google-workspace-closed-beta'];
  for (const pkg of PACKAGES) {
    assert.ok(pkg.apps.length <= 4);
    assert.ok(pkg.excluded.some((item) => item.category === 'financeiro' && item.slug === 'stripe'));
    assert.ok(pkg.excluded.some((item) => item.category === 'agregador'));
    assert.ok(pkg.excluded.some((item) => item.category === 'infraestrutura'));
    assert.ok(pkg.excluded.some((item) => item.category === 'metodo' && item.slug === 'google-sheets' && item.method === 'local'));
    assert.ok(pkg.excluded.some((item) => item.category === 'comercio' && item.slug === 'shopify' && item.method === 'ucp-commerce'));
    for (const item of pkg.excluded) {
      assert.ok(typeof item.reason === 'string' && item.reason.length > 20);
      assert.ok(typeof item.category === 'string' && item.category.length > 0);
    }
    for (const app of pkg.apps) {
      assert.equal(forbiddenApps.includes(app.slug), false);
      assert.ok(app.icon && app.descriptionPt && app.descriptionPt.length > 30);
      assert.ok(app.justification && app.justification.length > 20);
      assert.deepEqual(allowedConnectionMethods(app).sort(), expectedMethods[app.slug].sort());
      assert.deepEqual(app.methodRiskTiers, expectedRisks[app.slug]);
      for (const excludedMethod of app.excludedMethods || []) {
        assert.equal(allowedConnectionMethods(app).includes(excludedMethod), false);
      }
      const icon = await readFile(new URL(`../src/brands/apps/${app.icon}`, import.meta.url), 'utf8');
      assert.ok(icon.includes('<svg'));
      assert.equal(/<script/i.test(icon), false);
      assert.equal(/href=["']https?:/i.test(icon), false);
      if (app.kind === 'plugin') {
        assert.equal(app.slug, ELUS360_SLUG);
        assert.equal(app.readTools, 8);
        assert.equal(app.approvalTools, 4);
        assert.ok(app.writePolicy.includes('Ask first'));
      }
    }
  }
  const clinica = PACKAGES.find((pkg) => pkg.id === 'clinica');
  assert.equal(clinica.apps.length, 2);
  assert.ok(clinica.excluded.some((item) => item.category === 'dados-clinicos' && item.slug === 'google-drive'));
  assert.ok(clinica.excluded.some((item) => item.category === 'dados-clinicos' && item.slug === 'gmail'));
  assert.ok(clinica.excluded.some((item) => item.category === 'dados-clinicos' && item.slug === 'google-sheets'));
  assert.equal(clinica.apps.some((app) => app.slug === 'gmail'), false);
  assert.equal(clinica.apps.some((app) => app.slug === 'google-sheets'), false);
});

test('pacotes de nicho v1 sao dado versionado fail-closed com isolamento entre empresas', async () => {
  const {
    NICHE_CATALOG_REFERENCE,
    NICHE_PACKAGES,
    evaluateCompanyNichePackages,
    evaluateNicheCapacity,
    findNichePackage,
  } = await import('../src/niche-packages.mjs');
  const { PACKAGES } = await import('../src/packages.mjs');
  assert.equal(NICHE_CATALOG_REFERENCE.schemaVersion, 1);
  assert.equal(NICHE_CATALOG_REFERENCE.basedOnToolsCatalog.totalEntries, 102);
  assert.deepEqual(NICHE_PACKAGES.map((pkg) => pkg.segment), PACKAGES.map((pkg) => pkg.id));
  assert.deepEqual(NICHE_PACKAGES.map((pkg) => pkg.id), [
    'nicho-eletrica-servicos', 'nicho-loja-comercio', 'nicho-clinica',
  ]);
  for (const niche of NICHE_PACKAGES) {
    assert.equal(niche.version, '1.0.0');
    assert.equal(niche.compatibility.toolsPackageId, niche.segment);
    assert.deepEqual(niche.compatibility.compatiblePlans, []);
    assert.ok(niche.compatibility.includedPluginSlugs.includes(ELUS360_SLUG));
    const tools = PACKAGES.find((pkg) => pkg.id === niche.segment);
    assert.ok(tools.apps.some((app) => app.kind === 'plugin' && app.slug === ELUS360_SLUG));
    assert.ok(niche.prompt.objective.length > 30);
    assert.ok(niche.prompt.qualifyingQuestions.length >= 3);
    assert.ok(niche.prompt.neverDoes.length >= 3);
    assert.ok(niche.ownerRules.length >= 4);
    for (const rule of niche.ownerRules) {
      assert.equal(Object.prototype.hasOwnProperty.call(rule, 'value'), false);
    }
    assert.equal(niche.limits.maxTaskDepth, 1);
    assert.equal(niche.limits.maxAuxiliaries, 2);
    assert.equal(niche.limits.usageCap.tokens, null);
    assert.equal(niche.limits.usageCap.executionsPerDay, null);
    assert.equal(niche.limits.usageCap.status, 'pending-commercial-definition');
    assert.ok(niche.limits.escalation.length >= 2);
    assert.ok(niche.limits.upsell.length > 20);
  }
  assert.equal(findNichePackage('nicho-inexistente'), null);
  assert.throws(
    () => evaluateNicheCapacity({ nichePackageId: 'nicho-inexistente', company: { connectors: [] } }),
    (error) => error.code === 'niche-package-unknown',
  );

  const companyA = {
    id: 'company-a',
    name: 'Empresa A',
    connectors: [{
      id: 'conn-a', name: 'ELUS360', status: 'active', enabled: true,
      source: ELUS360_SLUG, method: 'bridge',
    }],
  };
  const companyB = { id: 'company-b', name: 'Empresa B', connectors: [] };
  const assignments = {
    'company-a': { segment: 'eletrica-servicos', updatedAt: '2026-12-28T10:00:00.000Z' },
  };
  const capacityA = evaluateCompanyNichePackages({ company: companyA, packageAssignments: assignments });
  const capacityB = evaluateCompanyNichePackages({ company: companyB, packageAssignments: assignments });
  const eletricaA = capacityA.find((item) => item.segment === 'eletrica-servicos');
  assert.equal(eletricaA.layers.toolsPackage.ok, true);
  assert.equal(eletricaA.layers.tools.ready, 1);
  assert.equal(eletricaA.effective, false);
  assert.equal(eletricaA.layers.activation.status, 'fail-closed');
  assert.equal(eletricaA.layers.plan.ok, false);
  assert.equal(eletricaA.layers.ownerRules.pending, 4);
  assert.equal(eletricaA.layers.usageCap.ok, false);
  assert.ok(eletricaA.blockedReasons.some((reason) => reason.includes('só mudaria a tela')));
  assert.equal(capacityA.find((item) => item.segment === 'clinica').layers.toolsPackage.ok, false);
  assert.ok(capacityB.every((item) => item.layers.toolsPackage.ok === false));
  assert.ok(capacityB.every((item) => item.layers.tools.ready === 0));
  assert.ok(capacityB.every((item) => item.effective === false));

  const withFutureLayers = evaluateNicheCapacity({
    nichePackageId: 'nicho-eletrica-servicos',
    company: companyA,
    assignment: assignments['company-a'],
    plan: { key: 'teste', approved: true },
    ownerRulesApproved: ['preco-hora', 'preco-m2', 'faixa-atendimento', 'desconto-maximo'],
    usageCap: { limit: 1000, enforced: true },
  });
  // Mesmo com todas as camadas preenchidas, ativação na execução não existe.
  assert.equal(withFutureLayers.effective, false);
  assert.equal(withFutureLayers.layers.activation.supported, false);
});

test('curadoria por nicho registra presenca ao vivo, risco, controle do Escritorio e decisoes do Aranha', async () => {
  const { PACKAGES, CATALOG_REFERENCE, ARANHA_DECISIONS, ARANHA_DECISION_LABELS, ELUS360_SLUG } = await import('../src/packages.mjs');
  const { NICHE_CATALOG_REFERENCE, evaluateCompanyNichePackages } = await import('../src/niche-packages.mjs');
  assert.equal(CATALOG_REFERENCE.observedAt, '2026-12-29');
  assert.equal(CATALOG_REFERENCE.paperclipVersion, 'v2026.1221.0');
  assert.equal(CATALOG_REFERENCE.paperclipCommit, 'f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7');
  assert.equal(CATALOG_REFERENCE.totalLiveEntries, 102);
  assert.equal(CATALOG_REFERENCE.readMethod.includes('guidanceMd'), true);
  assert.equal(NICHE_CATALOG_REFERENCE.revision, '2026-12-29.1');
  assert.equal(NICHE_CATALOG_REFERENCE.basedOnToolsCatalog.observedAt, '2026-12-29');
  assert.ok(NICHE_CATALOG_REFERENCE.basedOnToolsCatalog.readMethod.includes('sem expor o token'));
  assert.deepEqual(Object.keys(ARANHA_DECISION_LABELS).sort(), Object.keys(ARANHA_DECISIONS).sort());
  const decisionKeys = new Set(Object.keys(ARANHA_DECISIONS));
  for (const pkg of PACKAGES) {
    assert.ok(Array.isArray(pkg.pendingCatalog) && pkg.pendingCatalog.length >= 1);
    assert.ok(pkg.excluded.every((item) => item.slug !== 'whatsapp'));
    assert.ok(pkg.pendingCatalog.some((item) => item.slug === 'whatsapp'));
    if (pkg.id === 'loja-comercio') assert.ok(pkg.pendingCatalog.some((item) => item.slug === 'shopify-admin'));
    const appSlugs = new Set(pkg.apps.map((app) => app.slug));
    for (const app of pkg.apps) {
      assert.equal(app.liveCatalog, 'found');
      assert.equal(app.risk.read, true);
      assert.equal(app.risk.write, 'ask-first');
      assert.ok(app.riskLabel.length > 20);
      assert.equal(app.officeControl.canToggle, true);
      assert.equal(app.officeControl.scope, 'por empresa');
      assert.equal(app.officeControl.action, app.kind === 'plugin' ? 'company.plugin' : 'connector.enabled');
      assert.ok(app.officeControl.summary.includes(app.kind === 'plugin' ? 'company.plugin' : 'connector.enabled'));
      assert.ok(app.aranhaDecisions.length >= 1);
      assert.ok(app.aranhaDecisions.every((key) => decisionKeys.has(key)));
    }
    for (const item of pkg.pendingCatalog) {
      assert.equal(item.liveCatalog, 'not-found');
      assert.equal(item.status, 'PENDENTE/não encontrado');
      assert.equal(item.officeControl.canToggle, false);
      assert.equal(item.officeControl.action, null);
      assert.equal(item.risk, null);
      assert.equal(item.reason.includes('PENDENTE/não encontrado'), true);
      assert.equal(appSlugs.has(item.slug), false);
    }
  }
  const elusPackages = PACKAGES.filter((pkg) => pkg.apps.some((app) => app.slug === ELUS360_SLUG));
  assert.equal(elusPackages.length, 3);
  for (const pkg of elusPackages) {
    const elus = pkg.apps.find((app) => app.slug === ELUS360_SLUG);
    assert.deepEqual(elus.aranhaDecisions, ['custo']);
    assert.equal(elus.methodRiskTiers.bridge, 'S3');
  }
  const googleApps = PACKAGES.flatMap((pkg) => pkg.apps).filter((app) => ['google-calendar', 'google-sheets', 'gmail'].includes(app.slug));
  assert.ok(googleApps.length >= 6);
  for (const app of googleApps) {
    assert.deepEqual(app.aranhaDecisions, ['oauth-terceiro', 'verificacao-provedor']);
  }
  const shopify = PACKAGES.find((pkg) => pkg.id === 'loja-comercio').apps.find((app) => app.slug === 'shopify');
  assert.deepEqual(shopify.aranhaDecisions, ['verificacao-provedor']);
  assert.equal(shopify.liveCatalog, 'found');
  const capacity = evaluateCompanyNichePackages({ company: { id: 'c1', connectors: [] } });
  const loja = capacity.find((item) => item.segment === 'loja-comercio');
  assert.deepEqual(loja.pendingCatalog.map((item) => item.slug).sort(), ['shopify-admin', 'whatsapp']);
  const clinica = capacity.find((item) => item.segment === 'clinica');
  assert.deepEqual(clinica.pendingCatalog.map((item) => item.slug), ['whatsapp']);
  for (const item of capacity.flatMap((entry) => entry.pendingCatalog)) {
    assert.equal(item.liveCatalog, 'not-found');
    assert.equal(item.available, false);
    assert.equal(item.officeControl.canToggle, false);
  }
});
