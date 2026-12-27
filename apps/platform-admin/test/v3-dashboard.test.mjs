import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { computeAlerts, collectDiskUsage } from '../src/health.mjs';
import { fetchStripeBilling, assertStripeTestKey } from '../src/stripe.mjs';
import { createActionService, isFinancialApproval } from '../src/actions.mjs';
import { readAudit, appendAudit, buildAuditEntry } from '../src/audit.mjs';
import { loadConfig } from '../src/config.mjs';
import { createPlatformAdminServer } from '../src/server.mjs';

const issuer = 'https://supabase.wandora.test/auth/v1';
const audience = 'authenticated';
const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0);
const nowSeconds = Math.floor(nowMs / 1000);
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
      id: 'c1', name: 'Wandora', health: { status: 'red', reasons: ['1 agente(s) com erro'] },
      agents: [
        { id: 'a1', name: 'Ana', status: 'paused' },
        { id: 'a2', name: 'Vendas', status: 'error' },
      ],
      connectors: [
        { id: 'k1', name: 'Stripe', status: 'error', enabled: true },
        { id: 'k2', name: 'ELUS360', status: 'paused', enabled: true },
        { id: 'k3', name: 'Draft', status: 'draft', enabled: false },
      ],
    }],
  };
  const alerts = computeAlerts(snapshot, {
    disk: { available: true, usedPercent: 93, freeBytes: 10 * 1024 ** 3, totalBytes: 200 * 1024 ** 3 },
    billing: { configured: true, overdueCount: 2 },
  });
  const codes = alerts.map((alert) => alert.code);
  assert.equal(codes.filter((code) => code === 'company-critical').length, 1);
  assert.equal(codes.filter((code) => code === 'agent-stopped').length, 2);
  assert.equal(codes.filter((code) => code === 'connector-broken').length, 2);
  assert.ok(alerts.some((alert) => alert.code === 'vps-disk' && alert.severity === 'red'));
  assert.ok(alerts.some((alert) => alert.code === 'billing-overdue' && alert.severity === 'yellow'));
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
  const auditFile = join(dir, 'audit.jsonl');
  const calls = [];
  const mockFetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method: init.method, path, body, authorization: init.headers.authorization });
    if (path === '/api/companies/c1') {
      return jsonResponse({ id: 'c1', status: init.method === 'PATCH' ? body.status : 'paused' });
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
      return jsonResponse({ id: 'k1', enabled: init.method === 'PATCH' ? body.enabled : true, status: 'active' });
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
    fetchImpl: mockFetch,
    now: () => new Date(nowMs),
  });
  const actor = { subject: 'sub-aranha', email: 'aranha@example.com' };

  const company = await service.setCompanyStatus({ actor, companyId: 'c1', status: 'active' });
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

  const connector = await service.setConnectorEnabled({ actor, connectionId: 'k1', enabled: false });
  assert.equal(connector.result.enabled, false);
  assert.equal(connector.audit.action, 'connector.enabled');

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
  const mockPaperclip = async (url, init) => {
    const parsedUrl = new URL(String(url));
    const path = parsedUrl.pathname;
    const body = init?.body ? JSON.parse(init.body) : null;
    if (parsedUrl.origin === 'https://stripe.test') {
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
      return jsonResponse([{ id: 'c1', name: 'Wandora', issuePrefix: 'WANAA', status: 'active' }]);
    }
    if (path === '/api/companies/c1/agents') {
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
    if (path === '/api/companies/c1/tools/connections') {
      return jsonResponse({ connections: [{ id: 'k1', name: 'ELUS360', status: 'active', enabled: true, config: { sourceTemplateKey: 'plugin-elus360' } }] });
    }
    if (path === '/api/companies/c1/issues') return jsonResponse([]);
    if (path === '/api/companies/c1/dashboard') return jsonResponse({ tasks: { open: 1, done: 2 }, costs: { monthSpendCents: 0, monthBudgetCents: 0 }, pendingApprovals: 0 });
    if (path === '/api/companies/c1/approvals') return jsonResponse([]);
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
    if (path === '/api/companies/c1') {
      return jsonResponse({ id: 'c1', status: init.method === 'PATCH' ? body.status : 'active' });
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
    stripe: { secretKey: stripeKey, apiBase: 'https://stripe.test' },
    auth,
  };
  const server = createPlatformAdminServer(config, { fetchImpl: mockPaperclip, now: () => new Date(nowMs), logger: { error() {} } });
  const base = await listen(server);
  const operator = makeToken('platform-operator', 'aranha@example.com');
  try {
    const page = await (await fetch(`${base}/`)).text();
    for (const marker of ['Painel de super admin', 'account-chip', 'Organograma', 'Funcionários', 'Custo por agente', 'Histórico de trabalho', 'Stripe em modo teste', 'Auditoria', 'Trocar modelo', 'Aprovar escrita', 'Pausar empresa']) {
      assert.ok(page.includes(marker), `page missing ${marker}`);
    }
    assert.equal(page.includes('id="token"'), false);
    assert.match(page, /Superadmin conectado/);
    assert.equal((await fetch(`${base}/internal/v1/platform/actions/agent-model`, { method: 'POST' })).status, 401);
    assert.equal((await fetch(`${base}/internal/v1/platform/actions/agent-model`, { headers: { authorization: `Bearer ${operator}` } })).status, 405);

    const refreshed = await fetch(`${base}/internal/v1/platform/refresh`, {
      method: 'POST', headers: { authorization: `Bearer ${operator}`, 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(refreshed.status, 200);
    const office = await (await fetch(`${base}/internal/v1/platform/office`, { headers: { authorization: `Bearer ${operator}` } })).json();
    assert.equal(office.companies.length, 1);
    assert.equal(office.companies[0].agents[0].instructions, 'Alma da Ana');
    assert.equal(office.billing.configured, true);
    assert.equal(office.billing.revenueMonthCents, 29700);
    assert.equal(office.actionsEnabled, true);
    assert.equal(office.allowedModels.length, 3);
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
