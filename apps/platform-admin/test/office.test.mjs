import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Script } from 'node:vm';
import { isTestCompanyName, loadOfficeSnapshot, testCompanyMarkers } from '../src/office.mjs';
import { createPlatformAdminServer } from '../src/server.mjs';
import { collectPaperclipSnapshot } from '../scripts/collect-paperclip-snapshot.mjs';

const issuer = 'https://supabase.wandora.test/auth/v1';
const audience = 'authenticated';
const nowSeconds = 1_800_000_000;
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'office-test-key', alg: 'ES256', use: 'sig' };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (subject) => {
  const header = encode({ alg: 'ES256', typ: 'JWT', kid: 'office-test-key' });
  const payload = encode({ sub: subject, iss: issuer, aud: audience, iat: nowSeconds - 5, exp: nowSeconds + 300 });
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${signature.toString('base64url')}`;
};
const fetchImpl = async () => new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });
const auth = {
  jwksUrl: 'https://supabase.wandora.test/auth/v1/.well-known/jwks.json',
  issuer, audience, subjects: new Set(['platform-operator']), fetchImpl, now: () => nowSeconds * 1000,
};
async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
async function close(server) { await new Promise((resolve) => server.close(resolve)); }

const officeSnapshot = {
  generatedAt: '2026-12-27T08:00:00.000Z',
  clients: [],
  companies: [
    {
      id: 'b98e1128-54df-42ce-ac38-823162af3741',
      name: 'Wandora',
      prefix: 'WANAA',
      status: 'active',
      packages: ['funcionario-digital', 'elus360'],
      hierarchyObservable: true,
      agents: [
        {
          id: '96aa56f8-2b85-4585-92ce-540d5e890daf',
          name: 'Ana',
          title: 'Comercial Digital',
          role: 'ceo',
          status: 'idle',
          adapterType: 'wandora_mastra',
          model: { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
          keyCustody: 'paperclip_secret_ref',
        },
        {
          id: '55053206-823e-4dc2-be61-23e1722af630',
          name: 'General',
          role: 'general',
          status: 'paused',
          adapterType: 'process',
          reportsTo: '96aa56f8-2b85-4585-92ce-540d5e890daf',
          instructions: 'Apoio interno supervisionado; não fala com o cliente final.',
          model: null,
          keyCustody: 'not_applicable',
        },
      ],
      connectors: [
        {
          id: 'db8fd179-c63d-4eb2-821b-b2c685b0e4b2',
          name: 'ELUS360',
          status: 'active',
          enabled: true,
          source: 'plugin-77616e646f72612e656c75733336302d7631-elus360',
          installedAgents: 1,
          askFirstTools: 4,
        },
      ],
    },
    {
      id: '5d7ec217-118c-4292-8136-0a9ab16926ea',
      name: '28PRO',
      status: 'active',
      packages: ['funcionario-digital'],
      hierarchyObservable: true,
      agents: [],
      connectors: [],
    },
  ],
};

test('office snapshot normalizes companies, packages, models, connectors and traffic-light health', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-office-'));
  const file = join(dir, 'snapshot.json');
  await writeFile(file, JSON.stringify(officeSnapshot));
  const data = await loadOfficeSnapshot(file);
  assert.equal(data.companies.length, 2);
  assert.deepEqual(data.companies.map((company) => company.name), ['28PRO', 'Wandora']);
  const wandora = data.companies[1];
  assert.deepEqual(wandora.packages, [
    { key: 'funcionario-digital', label: 'Funcionário Digital' },
    { key: 'elus360', label: 'ELUS360' },
  ]);
  assert.deepEqual(wandora.agents[0].model, {
    providerId: 'deepinfra',
    modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
    source: 'agent',
  });
  assert.equal(wandora.agents[0].keyCustody, 'paperclip_secret_ref');
  assert.equal(wandora.agents[1].reportsTo, '96aa56f8-2b85-4585-92ce-540d5e890daf');
  assert.equal(wandora.auxiliaries.identification, 'reliable');
  assert.equal(wandora.auxiliaries.cap, 2);
  assert.deepEqual(wandora.auxiliaries.employees, [{
    agentId: '96aa56f8-2b85-4585-92ce-540d5e890daf',
    auxiliaryIds: ['55053206-823e-4dc2-be61-23e1722af630'],
    count: 1,
    cap: 2,
    overCap: false,
  }]);
  assert.deepEqual(wandora.auxiliaries.unidentified, []);
  assert.equal(wandora.connectors[0].askFirstTools, 4);
  assert.equal(wandora.health.status, 'green');
  assert.equal(data.companies[0].health.status, 'yellow');
  assert.equal(data.companies[0].health.reasons[0], 'Sem agentes cadastrados');
  assert.deepEqual(data.summary, {
    companies: 2,
    agents: 2,
    connectors: 1,
    packages: { 'funcionario-digital': 2, elus360: 1 },
    health: { green: 1, yellow: 1, red: 0 },
    real: { companies: 2, agents: 2, connectors: 1, health: { green: 1, yellow: 1, red: 0 } },
    test: { companies: 0, agents: 0, connectors: 0, health: { green: 0, yellow: 0, red: 0 } },
  });
  assert.equal(wandora.test, false);
  assert.deepEqual(wandora.testMarkers, []);
  assert.equal(data.companies[0].test, false);
});

test('office snapshot marks canary, E2E and proof companies as test without removing them', async () => {
  assert.equal(isTestCompanyName('Wandora Customer Hire Canary'), true);
  assert.equal(isTestCompanyName('Wandora ELUS360 Checkout E2E 20261227'), true);
  assert.equal(isTestCompanyName('Wandora Internal Supervised Proof'), true);
  assert.equal(isTestCompanyName('Wandora'), false);
  assert.equal(isTestCompanyName('28PRO'), false);
  assert.deepEqual(testCompanyMarkers('Wandora ELUS360 Checkout E2E 20261227'), ['e2e']);
  const base = structuredClone(officeSnapshot);
  const testNames = [
    'Wandora Customer Hire Canary',
    'Wandora ELUS360 Checkout E2E 20261227',
    'Wandora Internal Supervised Proof',
  ];
  for (const [index, name] of testNames.entries()) {
    base.companies.push({
      id: `test-company-${index}`,
      name,
      prefix: `T${index}`,
      status: 'active',
      packages: ['funcionario-digital'],
      agents: [{ id: `test-agent-${index}`, name: 'Ana', status: 'paused', adapterType: 'wandora_mastra' }],
      connectors: [],
    });
  }
  const dir = await mkdtemp(join(tmpdir(), 'wandora-office-test-'));
  const file = join(dir, 'snapshot.json');
  await writeFile(file, JSON.stringify(base));
  const data = await loadOfficeSnapshot(file);
  assert.equal(data.companies.length, 5);
  const testCompanies = data.companies.filter((company) => company.test);
  assert.deepEqual(testCompanies.map((company) => company.name).sort(), [...testNames].sort());
  assert.equal(data.companies.filter((company) => !company.test).length, 2);
  assert.deepEqual(data.summary.real, {
    companies: 2, agents: 2, connectors: 1, health: { green: 1, yellow: 1, red: 0 },
  });
  assert.deepEqual(data.summary.test, {
    companies: 3, agents: 3, connectors: 0, health: { green: 0, yellow: 3, red: 0 },
  });
  assert.equal(data.summary.companies, 5);
});

test('office snapshot fails closed for invalid model, packages or duplicate companies', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-office-'));
  const file = join(dir, 'snapshot.json');
  const base = structuredClone(officeSnapshot);
  base.companies[0].agents[0].model = { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214', baseUrl: 'https://evil.invalid' };
  await writeFile(file, JSON.stringify(base));
  await assert.rejects(() => loadOfficeSnapshot(file), /model|invalid/i);
  const duplicate = structuredClone(officeSnapshot);
  duplicate.companies[1].id = duplicate.companies[0].id;
  await writeFile(file, JSON.stringify(duplicate));
  await assert.rejects(() => loadOfficeSnapshot(file), /duplicate/);
  const badPackage = structuredClone(officeSnapshot);
  badPackage.companies[0].packages = ['plano-menor'];
  await writeFile(file, JSON.stringify(badPackage));
  await assert.rejects(() => loadOfficeSnapshot(file), /packages/);
  const badPermissions = structuredClone(officeSnapshot);
  badPermissions.companies[0].agents[0].permissions = { canCreateAgents: 'yes' };
  await writeFile(file, JSON.stringify(badPermissions));
  await assert.rejects(() => loadOfficeSnapshot(file), /canCreateAgents/);
  await assert.rejects(() => loadOfficeSnapshot('/tmp/missing-office.json'), (error) => error.code === 'office-source-unavailable');
});

test('read-only office route requires operator auth, rejects writes and stays closed in standby', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-office-'));
  const file = join(dir, 'snapshot.json');
  await writeFile(file, JSON.stringify(officeSnapshot));
  const server = createPlatformAdminServer({ port: 8790, auth, clientsFile: file });
  const base = await listen(server);
  try {
    assert.equal((await fetch(`${base}/`)).status, 200);
    assert.match(await (await fetch(`${base}/`)).text(), /Escritório do Aranha/);
    assert.equal((await fetch(`${base}/internal/v1/platform/office`)).status, 401);
    assert.equal((await fetch(`${base}/internal/v1/platform/office`, { headers: { authorization: `Bearer ${token('ordinary-tenant-owner')}` } })).status, 403);
    const response = await fetch(`${base}/internal/v1/platform/office`, { headers: { authorization: `Bearer ${token('platform-operator')}` } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.companies.length, 2);
    assert.equal(body.companies[1].agents[0].model.modelId, 'deepseek-ai/DeepSeek-V4.1-Flash-1214');
    assert.equal(body.nichePackages.length, 3);
    assert.equal(body.nicheCatalogReference.schemaVersion, 1);
    for (const company of body.companies) {
      assert.equal(Array.isArray(body.nicheCapacities[company.id]), true);
      assert.equal(body.nicheCapacities[company.id].length, 3);
      assert.ok(body.nicheCapacities[company.id].every((item) => item.effective === false));
      assert.ok(body.nicheCapacities[company.id].every((item) => item.layers.toolsPackage.ok === false));
      assert.ok(body.nicheCapacities[company.id].every((item) => item.layers.activation.supported === false));
    }
    assert.equal((await fetch(`${base}/internal/v1/platform/office`, { method: 'POST', headers: { authorization: `Bearer ${token('platform-operator')}` } })).status, 405);
    assert.equal((await fetch(`${base}/internal/v1/platform/office`, { method: 'PUT', headers: { authorization: `Bearer ${token('platform-operator')}` } })).status, 405);
  } finally { await close(server); }

  const standby = createPlatformAdminServer({ port: 8790, auth: undefined });
  const standbyBase = await listen(standby);
  try {
    assert.equal((await fetch(`${standbyBase}/internal/v1/platform/office`)).status, 404);
  } finally { await close(standby); }
});

test('collector maps real Paperclip shape without leaking secrets or credentials', async () => {
  const secretId = '8e0a6660-df2d-4e1c-8210-3c9dc478f298';
  const token = 'synthetic-operator-token-never-in-output';
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url: String(url), authorization: init?.headers?.authorization });
    const path = new URL(String(url)).pathname;
    if (path === '/api/companies') {
      return new Response(JSON.stringify([{ id: 'b98e1128-54df-42ce-ac38-823162af3741', name: 'Wandora', issuePrefix: 'WANAA', status: 'active' }]), { status: 200 });
    }
    if (path.endsWith('/agents')) {
      return new Response(JSON.stringify([
        {
          id: '96aa56f8-2b85-4585-92ce-540d5e890daf', name: 'Ana', title: 'Comercial Digital', role: 'ceo', status: 'idle',
          adapterType: 'wandora_mastra', reportsTo: null, capabilities: 'Atendimento comercial supervisionado pela Wandora.',
          adapterConfig: {
            model: { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
            env: { WANDORA_MODEL_API_KEY: { type: 'secret_ref', secretId, version: 'latest' } },
          },
        },
      ]), { status: 200 });
    }
    if (path.endsWith('/tools/connections')) {
      return new Response(JSON.stringify({
        connections: [
          { id: 'db8fd179-c63d-4eb2-821b-b2c685b0e4b2', name: 'ELUS360', status: 'active', enabled: true, config: { sourceTemplateKey: 'plugin-elus360', connectionMethodKey: 'bridge' } },
        ],
      }), { status: 200 });
    }
    if (path.endsWith('/issues')) {
      return new Response(JSON.stringify([
        { id: 'a8fffd06-8df0-48a6-8e52-24cd49519cea', identifier: 'WANAA-9', title: 'Prova ELUS360', status: 'done', assigneeAgentId: '96aa56f8-2b85-4585-92ce-540d5e890daf', createdAt: '2026-12-27T08:00:00.000Z', completedAt: '2026-12-27T08:01:00.000Z' },
      ]), { status: 200 });
    }
    if (path.endsWith('/dashboard')) {
      return new Response(JSON.stringify({ tasks: { open: 1, done: 6 }, costs: { monthSpendCents: 0, monthBudgetCents: 0 }, pendingApprovals: 1 }), { status: 200 });
    }
    if (path.endsWith('/approvals')) {
      return new Response(JSON.stringify([
        { id: 'approval-1', type: 'request_board_approval', status: 'pending', requestedByAgentId: '96aa56f8-2b85-4585-92ce-540d5e890daf', createdAt: '2026-12-27T08:02:00.000Z', payload: { toolName: 'stripe_refund', secretId: 'must-not-leak' } },
      ]), { status: 200 });
    }
    if (path.includes('/runtime-state')) {
      return new Response(JSON.stringify({ totalInputTokens: 100, totalOutputTokens: 20, totalCachedInputTokens: 10, totalCostCents: 0, lastRunStatus: 'succeeded' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  const snapshot = await collectPaperclipSnapshot({
    apiBase: 'http://127.0.0.1:3100',
    token,
    fetchImpl: mockFetch,
    now: () => new Date('2026-12-27T08:10:00.000Z'),
  });
  assert.equal(calls.length, 12);
  assert.equal(calls.every((call) => call.authorization === `Bearer ${token}`), true);
  assert.equal(snapshot.generatedAt, '2026-12-27T08:10:00.000Z');
  assert.equal(snapshot.companies[0].name, 'Wandora');
  assert.deepEqual(snapshot.companies[0].packages, ['funcionario-digital', 'elus360']);
  assert.deepEqual(snapshot.companies[0].agents[0].model, {
    providerId: 'deepinfra',
    modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
    source: 'agent',
  });
  assert.equal(snapshot.companies[0].agents[0].keyCustody, 'paperclip_secret_ref');
  assert.equal(snapshot.companies[0].agents[0].instructions, 'Atendimento comercial supervisionado pela Wandora.');
  assert.equal(snapshot.companies[0].hierarchyObservable, true);
  assert.deepEqual(snapshot.companies[0].agents[0].tokens, { input: 100, output: 20, cached: 10, total: 120 });
  assert.equal(snapshot.companies[0].agents[0].lastRunStatus, 'succeeded');
  assert.equal(snapshot.companies[0].connectors[0].source, 'plugin-elus360');
  assert.equal(snapshot.companies[0].connectors[0].method, 'bridge');
  assert.equal(snapshot.companies[0].workHistory.length, 1);
  assert.equal(snapshot.companies[0].workHistory[0].identifier, 'WANAA-9');
  assert.equal(snapshot.companies[0].approvals.length, 1);
  assert.equal(snapshot.companies[0].approvals[0].financial, true);
  assert.equal(snapshot.companies[0].costSummary.pendingApprovals, 1);
  const serialized = JSON.stringify(snapshot);
  assert.equal(serialized.includes(secretId), false);
  assert.equal(serialized.includes(token), false);
  assert.equal(serialized.includes('must-not-leak'), false);
  await assert.rejects(
    () => collectPaperclipSnapshot({ apiBase: 'http://x', token: 'short', fetchImpl: mockFetch }),
    /token is required/,
  );
});

test('collector includes allowed ELUS360 write action requests with simple details and excludes unknown tools', async () => {
  const token = 'synthetic-operator-token-never-in-output';
  const companyId = 'b98e1128-54df-42ce-ac38-823162af3741';
  const actionId = '431c2546-a538-4965-ac2e-87ed320aa708';
  const unknownId = 'd91056bb-00f9-40f6-b824-f8f823987516';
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
  const mockFetch = async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === '/api/companies') {
      return new Response(JSON.stringify([{ id: companyId, name: 'Wandora', issuePrefix: 'WANAA', status: 'active' }]), { status: 200 });
    }
    if (path.endsWith('/agents')) return new Response('[]', { status: 200 });
    if (path.endsWith('/tools/connections')) return new Response('{"connections":[]}', { status: 200 });
    if (path.endsWith('/issues')) return new Response('[]', { status: 200 });
    if (path.endsWith('/dashboard')) return new Response('{}', { status: 200 });
    if (path.endsWith('/approvals')) return new Response('[]', { status: 200 });
    if (path.endsWith('/tools/action-requests')) {
      return new Response(JSON.stringify({
        actionRequests: [
          actionItem(actionId, {
            summary: JSON.stringify({
              title: 'Ligar para o cliente',
              due_date: '2026-12-30T15:00:00-03:00',
              priority: 'high',
              secretId: 'must-not-leak',
            }),
          }),
          actionItem(unknownId, { summary: JSON.stringify({ amount: 1 }) }),
        ],
      }), { status: 200 });
    }
    if (path === '/api/tool-gateway/audit') {
      return new Response(JSON.stringify({
        events: [
          {
            action: 'tool_gateway.approval_requested',
            agentDisplayName: 'Ana',
            details: {
              approvalId: null,
              actionRequestId: actionId,
              upstreamToolName: 'elus360_create_task',
              argumentsSummary: null,
            },
          },
          {
            action: 'tool_gateway.approval_requested',
            agentDisplayName: 'Ana',
            details: {
              approvalId: null,
              actionRequestId: unknownId,
              upstreamToolName: 'stripe_create_refund',
              argumentsSummary: null,
            },
          },
        ],
      }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  const snapshot = await collectPaperclipSnapshot({
    apiBase: 'http://127.0.0.1:3100',
    token,
    fetchImpl: mockFetch,
    now: () => new Date('2026-12-27T08:10:00.000Z'),
  });
  const approvals = snapshot.companies[0].approvals;
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].id, actionId);
  assert.equal(approvals[0].type, 'tool_gateway_action_request');
  assert.equal(approvals[0].title, 'Criar tarefa no CRM');
  assert.equal(approvals[0].status, 'pending');
  assert.ok(approvals[0].summary.includes('Título da tarefa: Ligar para o cliente'));
  assert.ok(approvals[0].summary.includes('Prazo: 2026-12-30T15:00:00-03:00'));
  assert.equal(approvals[0].financial, false);
  assert.equal(snapshot.companies[0].costSummary.pendingApprovals, 1);
  const serialized = JSON.stringify(snapshot);
  assert.equal(serialized.includes('must-not-leak'), false);
  assert.equal(serialized.includes('secretId'), false);
  assert.equal(serialized.includes(token), false);
});



test('auxiliares internos v1: vínculo confiável por reportsTo na mesma empresa, teto 2 e falha fechada', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-aux-'));
  const file = join(dir, 'snapshot.json');
  const agent = (id, name, reportsTo, extra = {}) => ({
    id, name, role: 'general', title: 'Apoio interno', status: 'paused', adapterType: 'process',
    reportsTo, keyCustody: 'not_applicable', model: null, ...extra,
  });
  const snapshot = {
    generatedAt: '2026-12-28T08:00:00.000Z',
    clients: [],
    companies: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Empresa A',
        status: 'active',
        packages: ['funcionario-digital'],
        hierarchyObservable: true,
        agents: [
          agent('a1', 'Ana A', null, {
            role: 'ceo', title: 'Comercial Digital',
            instructions: 'Atende clientes e assina as respostas.',
            model: { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
          }),
          agent('a2', 'Aux Um', 'a1', { instructions: 'Qualifica oportunidades e prepara propostas.' }),
          agent('a3', 'Aux Dois', 'a1'),
          agent('a4', 'Aux Três', 'a1'),
          agent('a5', 'Neto', 'a2'),
          agent('a6', 'Órfão', 'missing-parent'),
          agent('a7', 'De Outra Empresa', 'b1'),
          agent('a8', 'Ciclo Um', 'a9'),
          agent('a9', 'Ciclo Dois', 'a8'),
        ],
        connectors: [],
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Empresa B',
        status: 'active',
        packages: ['funcionario-digital'],
        hierarchyObservable: true,
        agents: [
          agent('b1', 'Bia B', null, { role: 'ceo', title: 'Atendimento' }),
          agent('b2', 'Aux de Bia', 'b1'),
        ],
        connectors: [],
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        name: 'Empresa C',
        status: 'active',
        packages: ['funcionario-digital'],
        hierarchyObservable: false,
        agents: [agent('c1', 'Carla C', null), agent('c2', 'Sem Backend', 'c1')],
        connectors: [],
      },
    ],
  };
  await writeFile(file, JSON.stringify(snapshot));
  const data = await loadOfficeSnapshot(file);
  const companyA = data.companies.find((company) => company.name === 'Empresa A');
  const companyB = data.companies.find((company) => company.name === 'Empresa B');
  const companyC = data.companies.find((company) => company.name === 'Empresa C');

  assert.equal(companyA.auxiliaries.identification, 'reliable');
  assert.equal(companyA.auxiliaries.cap, 2);
  assert.equal(companyA.auxiliaries.employees.length, 1);
  assert.deepEqual(companyA.auxiliaries.employees[0], {
    agentId: 'a1',
    auxiliaryIds: ['a2', 'a3', 'a4'],
    count: 3,
    cap: 2,
    overCap: true,
  });
  assert.deepEqual(companyA.auxiliaries.unidentified, [
    { agentId: 'a5', reason: 'nested-depth' },
    { agentId: 'a6', reason: 'unknown-parent' },
    { agentId: 'a7', reason: 'unknown-parent' },
    { agentId: 'a8', reason: 'cycle' },
    { agentId: 'a9', reason: 'cycle' },
  ]);

  assert.equal(companyB.auxiliaries.identification, 'reliable');
  assert.deepEqual(companyB.auxiliaries.employees[0], {
    agentId: 'b1',
    auxiliaryIds: ['b2'],
    count: 1,
    cap: 2,
    overCap: false,
  });
  assert.equal(companyB.auxiliaries.employees.some((entry) => entry.auxiliaryIds.includes('a7')), false);
  assert.equal(companyB.auxiliaries.unidentified.some((entry) => entry.agentId === 'a7'), false);

  assert.equal(companyC.auxiliaries.identification, 'unidentified');
  assert.equal(companyC.auxiliaries.reason, 'reports-to-unavailable');
  assert.deepEqual(companyC.auxiliaries.employees, []);
  assert.deepEqual(companyC.auxiliaries.unidentified, [
    { agentId: 'c1', reason: 'reports-to-unavailable' },
    { agentId: 'c2', reason: 'reports-to-unavailable' },
  ]);
});

test('coletor marca hierarquia não observável quando reportsTo falta ou é inválido', async () => {
  const mockFetch = async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === '/api/companies') return new Response(JSON.stringify([{ id: '11111111-1111-4111-8111-111111111111', name: 'Sem Vínculo', status: 'active' }]), { status: 200 });
    if (path.endsWith('/agents')) return new Response(JSON.stringify([
      { id: 'a1', name: 'Ana', title: 'Atendimento', role: 'ceo', status: 'idle', adapterType: 'process', capabilities: 'Alma' },
      { id: 'a2', name: 'Aux', title: 'Apoio', role: 'general', status: 'paused', adapterType: 'process', reportsTo: '../fora' },
    ]), { status: 200 });
    if (path.endsWith('/tools/connections') || path.endsWith('/issues') || path.endsWith('/approvals')) return new Response(JSON.stringify([]), { status: 200 });
    if (path.endsWith('/dashboard')) return new Response(JSON.stringify({}), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  const snapshot = await collectPaperclipSnapshot({
    apiBase: 'http://127.0.0.1:3100',
    token: 'synthetic-operator-token-123456',
    fetchImpl: mockFetch,
    now: () => new Date('2026-12-28T08:00:00.000Z'),
  });
  assert.equal(snapshot.companies[0].hierarchyObservable, false);
  assert.equal(snapshot.companies[0].agents[1].reportsTo, null);
});

test('rota office de auxiliares exige superadmin e isola empresas', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-aux-route-'));
  const file = join(dir, 'snapshot.json');
  const snapshot = structuredClone(officeSnapshot);
  snapshot.companies[1].agents = [{
    id: 'b1', name: 'Bia', role: 'ceo', title: 'Atendimento', status: 'idle', adapterType: 'process',
    reportsTo: null, model: null, keyCustody: 'not_applicable',
  }, {
    id: 'b2', name: 'Aux Bia', role: 'general', title: 'Apoio', status: 'paused', adapterType: 'process',
    reportsTo: 'b1', model: null, keyCustody: 'not_applicable',
  }];
  await writeFile(file, JSON.stringify(snapshot));
  const server = createPlatformAdminServer({ port: 8790, auth, clientsFile: file });
  const base = await listen(server);
  try {
    assert.equal((await fetch(`${base}/internal/v1/platform/office`)).status, 401);
    assert.equal((await fetch(`${base}/internal/v1/platform/office`, {
      headers: { authorization: `Bearer ${token('ordinary-tenant-owner')}` },
    })).status, 403);
    const response = await fetch(`${base}/internal/v1/platform/office`, {
      headers: { authorization: `Bearer ${token('platform-operator')}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    const wandora = body.companies.find((company) => company.name === 'Wandora');
    const other = body.companies.find((company) => company.name === '28PRO');
    assert.deepEqual(wandora.auxiliaries.employees[0].auxiliaryIds, ['55053206-823e-4dc2-be61-23e1722af630']);
    assert.deepEqual(other.auxiliaries.employees[0].auxiliaryIds, ['b2']);
    const payload = JSON.stringify(body);
    assert.equal(payload.includes('secretId'), false);
  } finally { await close(server); }
});

test('ficha de identidade v1: Ana no Core e Vendas no Paperclip com estado, permissões, custo e última atividade', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-identity-'));
  const file = join(dir, 'snapshot.json');
  const anaId = '96aa56f8-2b85-4585-92ce-540d5e890daf';
  const vendasId = 'f3436782-2f14-4c7d-8c0b-08927c122c01';
  const snapshot = {
    generatedAt: '2026-12-28T09:00:00.000Z',
    clients: [],
    companies: [{
      id: 'b98e1128-54df-42ce-ac38-823162af3741',
      name: 'Wandora',
      prefix: 'WANAA',
      status: 'active',
      packages: ['funcionario-digital', 'elus360'],
      agents: [
        {
          id: anaId,
          name: 'Ana',
          title: 'Comercial Digital',
          role: 'ceo',
          status: 'idle',
          adapterType: 'wandora_mastra',
          reportsTo: null,
          identitySource: 'core',
          model: { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
          keyCustody: 'paperclip_secret_ref',
          instructions: 'Atendimento comercial supervisionado pela Wandora.',
          instructionsOrigin: 'capabilities',
          permissions: { canCreateAgents: true, canCreateSkills: true },
          access: { canAssignTasks: true, taskAssignSource: 'ceo_role' },
          budget: { monthlyCents: 0, spentCents: 0 },
          signals: { pluginKey: 'wandora.organization-adapter-v1', agentKey: 'ana-commercial-v1' },
          bundle: { mode: null, entryFile: 'AGENTS.md', filePaths: [], hasFiles: false, entryText: null },
          lastHeartbeatAt: '2026-12-27T11:41:06.215Z',
          updatedAt: '2026-12-27T11:41:06.215Z',
          lastRunStatus: 'succeeded',
          tokens: { input: 271616, output: 6728, cached: 201600, total: 278344 },
          costCents: 0,
        },
        {
          id: vendasId,
          name: 'Vendas',
          title: 'Especialista em Vendas',
          role: 'general',
          status: 'paused',
          adapterType: 'process',
          reportsTo: anaId,
          identitySource: 'paperclip',
          model: null,
          keyCustody: 'not_applicable',
          instructions: 'Setor de Vendas supervisionado: qualifica oportunidades, organiza propostas e recomenda próximo passo. Não envia mensagens, não promete desconto e não altera preço sem aprovação humana.',
          instructionsOrigin: 'capabilities',
          pauseReason: 'manual',
          permissions: { canCreateAgents: true, canCreateSkills: true },
          access: { canAssignTasks: true, taskAssignSource: 'agent_creator' },
          budget: { monthlyCents: 0, spentCents: 0 },
          signals: {
            mode: 'supervised', sector: 'vendas', reportsToRole: 'chefe-administrativa',
            runtimePending: 'wandora_mastra_sector_binding', setupAdapterPending: false,
          },
          bundle: { mode: null, entryFile: 'AGENTS.md', filePaths: [], hasFiles: false, entryText: null },
          updatedAt: '2026-12-27T03:24:34.325Z',
          lastHeartbeatAt: null,
          tokens: null,
          costCents: null,
        },
      ],
      connectors: [{
        id: 'db8fd179-c63d-4eb2-821b-b2c685b0e4b2', name: 'ELUS360', status: 'active', enabled: true,
        source: 'elus360', method: 'bridge', installedAgents: 1, askFirstTools: 4,
      }],
    }],
  };
  await writeFile(file, JSON.stringify(snapshot));
  const data = await loadOfficeSnapshot(file);
  const wandora = data.companies[0];
  const ana = wandora.agents.find((agent) => agent.name === 'Ana');
  const vendas = wandora.agents.find((agent) => agent.name === 'Vendas');

  assert.equal(ana.identity.kind, 'visible');
  assert.equal(ana.identity.kindLabel, 'Funcionária visível');
  assert.equal(ana.identity.source, 'core');
  assert.match(ana.identity.sourceLabel, /Core \/ Wandora/);
  assert.equal(ana.identity.soul.origin, 'core-mirror');
  assert.equal(ana.identity.soul.text, 'Atendimento comercial supervisionado pela Wandora.');
  assert.ok(ana.identity.can.includes('Criar outros agentes'));
  assert.ok(ana.identity.can.includes('Atribuir tarefas'));
  assert.ok(ana.identity.can.includes('Representar a empresa e assinar respostas'));
  assert.equal(ana.identity.state.key, 'active');
  assert.equal(ana.identity.state.label, 'Ativo · ocioso');
  assert.equal(ana.identity.permissionReview.needed, false);
  assert.equal(ana.identity.cost.tokensTotal, 278344);
  assert.equal(ana.identity.activity.hasActivity, true);
  assert.equal(ana.identity.activity.lastRunStatus, 'succeeded');
  assert.deepEqual(ana.identity.tools.connectors, ['ELUS360']);
  assert.deepEqual(ana.identity.tools.pluginKeys, ['wandora.organization-adapter-v1']);

  assert.equal(vendas.identity.kind, 'internal');
  assert.equal(vendas.identity.kindLabel, 'Agente interno');
  assert.equal(vendas.identity.source, 'paperclip');
  assert.match(vendas.identity.sourceLabel, /Paperclip/);
  assert.equal(vendas.identity.who.reportsToLabel, 'Ana (Comercial Digital)');
  assert.equal(vendas.identity.soul.origin, 'paperclip-capabilities');
  assert.match(vendas.identity.soul.text, /Setor de Vendas supervisionado/);
  assert.ok(vendas.identity.can.includes('Criar outros agentes'));
  assert.ok(vendas.identity.cannot.includes('Falar com o cliente final ou enviar mensagens externas'));
  assert.equal(vendas.identity.permissionReview.needed, true);
  assert.equal(vendas.identity.permissionReview.flags[0].code, 'excess-permission-internal');
  assert.equal(vendas.identity.state.key, 'paused-no-engine');
  assert.equal(vendas.identity.state.label, 'Pausado · sem motor');
  assert.ok(vendas.identity.state.reasons.includes('Pausa manual no Paperclip'));
  assert.ok(vendas.identity.state.reasons.includes('Orçamento mensal de US$ 0,00 (sem verba alocada)'));
  assert.ok(vendas.identity.state.reasons.includes('Sem binding de setor no Core (runtime pendente)'));
  assert.ok(vendas.identity.state.reasons.includes('Sem motor Wandora (adaptador process)'));
  assert.equal(vendas.identity.cost.budgetMonthlyCents, 0);
  assert.equal(vendas.identity.activity.hasActivity, false);
  assert.equal(JSON.stringify(data).includes('secretId'), false);
});

test('coletor mapeia detalhe, permissões, orçamento, sinais e bundle do Paperclip sem vazar segredo', async () => {
  const companyId = 'b98e1128-54df-42ce-ac38-823162af3741';
  const anaId = '96aa56f8-2b85-4585-92ce-540d5e890daf';
  const vendasId = 'f3436782-2f14-4c7d-8c0b-08927c122c01';
  const token = 'synthetic-operator-token-never-in-output';
  const mockFetch = async (url) => {
    const parsed = new URL(String(url));
    const path = parsed.pathname;
    if (path === '/api/companies') {
      return new Response(JSON.stringify([{ id: companyId, name: 'Wandora', issuePrefix: 'WANAA', status: 'active' }]), { status: 200 });
    }
    if (path.endsWith('/agents')) {
      return new Response(JSON.stringify([
        {
          id: anaId, name: 'Ana', title: 'Comercial Digital', role: 'ceo', status: 'idle', adapterType: 'wandora_mastra',
          reportsTo: null, capabilities: 'Atendimento comercial supervisionado pela Wandora.', lastHeartbeatAt: '2026-12-27T11:41:06.215Z',
          permissions: { canCreateAgents: true, canCreateSkills: true }, budgetMonthlyCents: 0, spentMonthlyCents: '0.0000000',
        },
        {
          id: vendasId, name: 'Vendas', title: 'Especialista em Vendas', role: 'general', status: 'paused', adapterType: 'process',
          reportsTo: anaId, capabilities: 'Setor de Vendas supervisionado.', permissions: { canCreateAgents: true, canCreateSkills: true },
          budgetMonthlyCents: 0, spentMonthlyCents: '0.0000000',
          metadata: { mode: 'supervised', sector: 'vendas', runtimePending: 'wandora_mastra_sector_binding', secretId: 'must-not-leak' },
        },
      ]), { status: 200 });
    }
    if (path === `/api/agents/${anaId}`) {
      return new Response(JSON.stringify({
        id: anaId, permissions: { canCreateAgents: true, canCreateSkills: true },
        access: { canAssignTasks: true, taskAssignSource: 'ceo_role' },
        budgetMonthlyCents: 0, spentMonthlyCents: '0.0000000', pauseReason: null,
        updatedAt: '2026-12-27T11:41:06.215Z',
        metadata: { pluginManagedAgent: { pluginKey: 'wandora.organization-adapter-v1', agentKey: 'ana-commercial-v1', secretId: 'must-not-leak' } },
      }), { status: 200 });
    }
    if (path === `/api/agents/${vendasId}`) {
      return new Response(JSON.stringify({
        id: vendasId, permissions: { canCreateAgents: true, canCreateSkills: true },
        access: { canAssignTasks: true, taskAssignSource: 'agent_creator' },
        budgetMonthlyCents: 0, spentMonthlyCents: '0.0000000', pauseReason: 'manual',
        updatedAt: '2026-12-27T03:24:34.325Z',
        metadata: { mode: 'supervised', sector: 'vendas', reportsToRole: 'chefe-administrativa', runtimePending: 'wandora_mastra_sector_binding' },
      }), { status: 200 });
    }
    if (path === `/api/agents/${vendasId}/instructions-bundle`) {
      return new Response(JSON.stringify({
        mode: 'managed', entryFile: 'AGENTS.md', rootPath: '/paperclip/private', files: [{ path: 'AGENTS.md' }],
        secretId: 'must-not-leak',
      }), { status: 200 });
    }
    if (path === `/api/agents/${vendasId}/instructions-bundle/file`) {
      assert.equal(parsed.searchParams.get('path'), 'AGENTS.md');
      return new Response(JSON.stringify({ path: 'AGENTS.md', content: 'Alma do setor de Vendas no Paperclip.\nNunca fala com o cliente final.' }), { status: 200 });
    }
    if (path === `/api/agents/${anaId}/runtime-state`) {
      return new Response(JSON.stringify({ totalInputTokens: 100, totalOutputTokens: 20, totalCachedInputTokens: 10, totalCostCents: 0, lastRunStatus: 'succeeded' }), { status: 200 });
    }
    if (path.endsWith('/tools/connections')) {
      return new Response(JSON.stringify({ connections: [{ id: 'k1', name: 'ELUS360', status: 'active', enabled: true }] }), { status: 200 });
    }
    if (path.endsWith('/issues') || path.endsWith('/approvals')) return new Response('[]', { status: 200 });
    if (path.endsWith('/dashboard')) return new Response(JSON.stringify({ costs: { monthSpendCents: 0, monthBudgetCents: 0 } }), { status: 200 });
    if (path.endsWith('/tools/action-requests')) return new Response(JSON.stringify({ actionRequests: [] }), { status: 200 });
    if (path === '/api/tool-gateway/audit') return new Response(JSON.stringify({ events: [] }), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  const snapshot = await collectPaperclipSnapshot({
    apiBase: 'http://127.0.0.1:3100', token, fetchImpl: mockFetch,
    now: () => new Date('2026-12-28T09:00:00.000Z'),
  });
  const agents = snapshot.companies[0].agents;
  const ana = agents.find((agent) => agent.name === 'Ana');
  const vendas = agents.find((agent) => agent.name === 'Vendas');
  assert.equal(ana.identitySource, 'core');
  assert.deepEqual(ana.permissions, { canCreateAgents: true, canCreateSkills: true });
  assert.deepEqual(ana.access, { canAssignTasks: true, taskAssignSource: 'ceo_role' });
  assert.deepEqual(ana.signals, {
    mode: null, sector: null, runtimePending: null, reportsToRole: null,
    setupAdapterPending: false, pluginKey: 'wandora.organization-adapter-v1', agentKey: 'ana-commercial-v1',
  });
  assert.equal(vendas.identitySource, 'paperclip');
  assert.equal(vendas.pauseReason, 'manual');
  assert.deepEqual(vendas.budget, { monthlyCents: 0, spentCents: 0 });
  assert.equal(vendas.bundle.mode, 'managed');
  assert.equal(vendas.bundle.entryText, 'Alma do setor de Vendas no Paperclip.\nNunca fala com o cliente final.');
  assert.equal(vendas.instructions, 'Alma do setor de Vendas no Paperclip.\nNunca fala com o cliente final.');
  assert.equal(vendas.instructionsOrigin, 'paperclip-bundle');
  const serialized = JSON.stringify(snapshot);
  assert.equal(serialized.includes('must-not-leak'), false);
  assert.equal(serialized.includes('secretId'), false);
  assert.equal(serialized.includes('/paperclip/private'), false);
  assert.equal(serialized.includes(token), false);
  assert.equal(snapshot.companies[0].identityServices, undefined);
  const e2eDir = await mkdtemp(join(tmpdir(), 'wandora-identity-collector-'));
  const e2eFile = join(e2eDir, 'snapshot.json');
  await writeFile(e2eFile, JSON.stringify(snapshot));
  const loaded = await loadOfficeSnapshot(e2eFile);
  const loadedAna = loaded.companies[0].agents.find((agent) => agent.name === 'Ana');
  assert.equal(loadedAna.identity.services.mailbox.state, 'not-configured');
  assert.equal(loadedAna.identity.services.mailbox.address, null);
  assert.equal(loadedAna.identity.services.ownerWhatsapp.state, 'not-configured');
});

test('página do Escritório inclui a ficha de identidade legível sem bloco de TXT cru', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-identity-ui-'));
  const file = join(dir, 'snapshot.json');
  await writeFile(file, JSON.stringify(officeSnapshot));
  const server = createPlatformAdminServer({ port: 8790, auth, clientsFile: file });
  const base = await listen(server);
  try {
    const page = await (await fetch(`${base}/`)).text();
    for (const marker of ['data-identity-sheet', 'Ficha de identidade legível', 'Alma / instruções em texto legível', 'Quem é', 'Pode', 'Não pode', 'Revisão de permissão', 'Estado real', 'Modelo, ferramentas e custo', 'Última atividade', 'Reporta a:', 'E-mail e WhatsApp do dono', 'data-identity-services', 'data-identity-service', 'data-service-state', 'O que falta decisão do Aranha para ligar de verdade', 'Não configurado']) {
      assert.ok(page.includes(marker), `page missing ${marker}`);
    }
    assert.equal(page.includes('<pre'), false);
    const script = /<script>([\s\S]*?)<\/script>/.exec(page);
    assert.ok(script);
    assert.doesNotThrow(() => new Script(script[1]));
  } finally { await close(server); }
});

test('Escritório separa a ficha do funcionário em página própria, usa abas na ficha da empresa e mostra canais de e-mail/WhatsApp uma vez por empresa', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-layout-ui-'));
  const file = join(dir, 'snapshot.json');
  await writeFile(file, JSON.stringify(officeSnapshot));
  const server = createPlatformAdminServer({ port: 8790, auth, clientsFile: file });
  const base = await listen(server);
  try {
    const page = await (await fetch(`${base}/`)).text();
    for (const marker of [
      'id="page-employee"', 'function renderEmployeeDetail', 'function openEmployee',
      'function renderCompanyTabs', "setAttribute('data-company-tab'", "key: 'overview'", "key: 'people'",
      "key: 'channels'", "key: 'connections'", "key: 'history'", 'function renderCompanyChannels',
      "setAttribute('data-company-channels'", 'Canais da empresa: e-mail e WhatsApp',
      'definidos uma vez por empresa', 'Nenhuma funcionária tem canal próprio nesta fase',
      'Abrir ficha', 'data-open-employee',
    ]) {
      assert.ok(page.includes(marker), `page missing ${marker}`);
    }
    const script = /<script>([\s\S]*?)<\/script>/.exec(page);
    assert.ok(script);
    assert.doesNotThrow(() => new Script(script[1]));
    const code = script[1];
    const sheetStart = code.indexOf('function renderIdentitySheet');
    const channelsStart = code.indexOf('function renderCompanyChannels', sheetStart);
    assert.ok(sheetStart > 0 && channelsStart > sheetStart);
    const sheetCode = code.slice(sheetStart, channelsStart);
    assert.equal(sheetCode.includes('servicesBlock'), false);
    assert.equal(sheetCode.includes('ownerWhatsapp'), false);
    assert.equal(sheetCode.includes('E-mail da funcionária'), false);
    assert.ok(sheetCode.includes('data-identity-sheet'));
    assert.ok(sheetCode.includes('Alma / instruções em texto legível'));
    const detailStart = code.indexOf('function renderCompanyDetail', channelsStart);
    assert.ok(detailStart > channelsStart);
    const channelsCode = code.slice(channelsStart, detailStart);
    for (const marker of ['employee-mailbox', 'owner-whatsapp-channel', 'data-identity-service', 'data-service-state', 'Não configurado', 'Envio real: desligado', 'O que falta decisão do Aranha para ligar de verdade']) {
      assert.ok(channelsCode.includes(marker), `company channels missing ${marker}`);
    }
    const peopleStart = code.indexOf("if (activeTab === 'people')", detailStart);
    const channelsTab = code.indexOf("if (activeTab === 'channels')", peopleStart);
    assert.ok(peopleStart > detailStart && channelsTab > peopleStart);
    const peopleCode = code.slice(peopleStart, channelsTab);
    assert.ok(peopleCode.includes('openEmployee(c.id, a.id)'));
    assert.equal(peopleCode.includes('renderIdentitySheet('), false);
    assert.equal(peopleCode.includes('appendAuxiliaries('), false);
    const employeeStart = code.indexOf('function renderEmployeeDetail');
    const financeStart = code.indexOf('function renderFinance', employeeStart);
    assert.ok(employeeStart > 0 && financeStart > employeeStart);
    const employeeCode = code.slice(employeeStart, financeStart);
    assert.ok(employeeCode.includes('renderIdentitySheet(company, agent)'));
    assert.ok(employeeCode.includes('appendAuxiliaries(auxPanel, company, agent)'));
    assert.ok(employeeCode.includes("'Trocar modelo'"));
    const auxStart = code.indexOf('function renderAuxiliaryItem');
    const auxEnd = code.indexOf('function appendAuxiliaries', auxStart);
    const auxCode = code.slice(auxStart, auxEnd);
    assert.ok(auxCode.includes("openEmployee(company.id, auxiliary.id)"));
    assert.equal(auxCode.includes('renderIdentitySheet('), false);
  } finally { await close(server); }
});

test('ficha após a remediação: Vendas/General não criam agentes, Ana preservada e resíduo simple_default fica explícito', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-identity-remediated-'));
  const file = join(dir, 'snapshot.json');
  const anaId = '96aa56f8-2b85-4585-92ce-540d5e890daf';
  const vendasId = 'f3436782-2f14-4c7d-8c0b-08927c122c01';
  const generalId = '55053206-823e-4dc2-be61-23e1722af630';
  const internal = (id, name, title, pauseReason) => ({
    id, name, title, role: 'general', status: 'paused', adapterType: 'process', reportsTo: anaId,
    identitySource: 'paperclip', model: null, keyCustody: 'not_applicable', instructions: 'Setor interno supervisionado.',
    instructionsOrigin: 'capabilities', pauseReason,
    permissions: { canCreateAgents: false, canCreateSkills: true },
    access: { canAssignTasks: true, taskAssignSource: 'simple_default' },
    budget: { monthlyCents: 0, spentCents: 0 }, signals: {}, bundle: { mode: null, entryFile: 'AGENTS.md', filePaths: [], hasFiles: false, entryText: null },
    updatedAt: '2026-12-28T10:09:20.000Z', lastHeartbeatAt: null, tokens: null, costCents: null,
  });
  const snapshot = {
    generatedAt: '2026-12-28T10:10:00.000Z', clients: [],
    companies: [{
      id: 'b98e1128-54df-42ce-ac38-823162af3741', name: 'Wandora', prefix: 'WANAA', status: 'active', packages: ['funcionario-digital'],
      agents: [
        {
          id: anaId, name: 'Ana', title: 'Comercial Digital', role: 'ceo', status: 'idle', adapterType: 'wandora_mastra',
          reportsTo: null, identitySource: 'core', model: { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
          keyCustody: 'paperclip_secret_ref', instructions: 'Atendimento supervisionado.', instructionsOrigin: 'capabilities',
          permissions: { canCreateAgents: true, canCreateSkills: true }, access: { canAssignTasks: true, taskAssignSource: 'ceo_role' },
          budget: { monthlyCents: 0, spentCents: 0 }, signals: {}, bundle: { mode: null, entryFile: 'AGENTS.md', filePaths: [], hasFiles: false, entryText: null },
          lastHeartbeatAt: null, updatedAt: '2026-12-28T10:09:20.000Z', lastRunStatus: null, tokens: null, costCents: null,
        },
        internal(vendasId, 'Vendas', 'Especialista em Vendas', 'manual'),
        internal(generalId, 'General', null, 'setup'),
      ],
      connectors: [],
    }],
  };
  await writeFile(file, JSON.stringify(snapshot));
  const data = await loadOfficeSnapshot(file);
  const wandora = data.companies[0];
  const ana = wandora.agents.find((agent) => agent.name === 'Ana');
  const vendas = wandora.agents.find((agent) => agent.name === 'Vendas');
  const general = wandora.agents.find((agent) => agent.name === 'General');
  assert.ok(ana.identity.can.includes('Criar outros agentes'));
  assert.equal(ana.identity.permissionReview.needed, false);
  for (const agent of [vendas, general]) {
    assert.equal(agent.identity.cannot.includes('Criar outros agentes'), true);
    assert.equal(agent.identity.can.includes('Criar outros agentes'), false);
    assert.equal(agent.identity.can.includes('Atribuir tarefas (regra padrão do Paperclip para membro ativo)'), true);
    assert.equal(agent.identity.permissionReview.needed, true);
    assert.deepEqual(agent.identity.permissionReview.flags.map((flag) => flag.code), [
      'excess-permission-internal',
      'assign-simple-default-residual',
    ]);
  }
});

test('permissão não legível na ficha falha fechada sem presumir permissão', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-identity-unreadable-'));
  const file = join(dir, 'snapshot.json');
  const anaId = '96aa56f8-2b85-4585-92ce-540d5e890daf';
  const vendasId = 'f3436782-2f14-4c7d-8c0b-08927c122c01';
  const snapshot = {
    generatedAt: '2026-12-28T10:10:00.000Z', clients: [],
    companies: [{
      id: 'b98e1128-54df-42ce-ac38-823162af3741', name: 'Wandora', prefix: 'WANAA', status: 'active', packages: ['funcionario-digital'],
      agents: [
        {
          id: anaId, name: 'Ana', title: 'Comercial Digital', role: 'ceo', status: 'idle', adapterType: 'wandora_mastra',
          reportsTo: null, identitySource: 'core', model: null, keyCustody: 'paperclip_secret_ref', instructions: null,
          instructionsOrigin: null, permissions: { canCreateAgents: true, canCreateSkills: true },
          access: { canAssignTasks: true, taskAssignSource: 'ceo_role' }, budget: { monthlyCents: 0, spentCents: 0 },
          signals: {}, bundle: { mode: null, entryFile: null, filePaths: [], hasFiles: false, entryText: null },
          lastHeartbeatAt: null, updatedAt: null, tokens: null, costCents: null,
        },
        {
          id: vendasId, name: 'Vendas', title: 'Especialista em Vendas', role: 'general', status: 'paused', adapterType: 'process',
          reportsTo: anaId, identitySource: 'paperclip', model: null, keyCustody: 'not_applicable', instructions: null,
          instructionsOrigin: null, pauseReason: 'manual',
          permissions: { canCreateAgents: null, canCreateSkills: true },
          access: { canAssignTasks: null, taskAssignSource: null }, budget: { monthlyCents: 0, spentCents: 0 },
          signals: {}, bundle: { mode: null, entryFile: null, filePaths: [], hasFiles: false, entryText: null },
          updatedAt: null, lastHeartbeatAt: null, tokens: null, costCents: null,
        },
      ],
      connectors: [],
    }],
  };
  await writeFile(file, JSON.stringify(snapshot));
  const data = await loadOfficeSnapshot(file);
  const vendas = data.companies[0].agents.find((agent) => agent.name === 'Vendas');
  assert.equal(vendas.identity.can.includes('Criar outros agentes'), false);
  assert.equal(vendas.identity.can.includes('Atribuir tarefas'), false);
  assert.equal(vendas.identity.cannot.includes('Permissões não legíveis no snapshot (tratadas como negadas até nova coleta)'), true);
  assert.equal(vendas.identity.permissionReview.needed, true);
  assert.ok(vendas.identity.permissionReview.flags.some((flag) => flag.code === 'permission-unreadable'));
});

test('ficha sem projeção mostra e-mail e canal do dono como não configurados, sem inventar endereço ou vínculo', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-identity-services-default-'));
  const file = join(dir, 'snapshot.json');
  await writeFile(file, JSON.stringify(officeSnapshot));
  const data = await loadOfficeSnapshot(file);
  const wandora = data.companies.find((company) => company.name === 'Wandora');
  const ana = wandora.agents.find((agent) => agent.name === 'Ana');
  const general = wandora.agents.find((agent) => agent.name === 'General');

  for (const [agent, kind] of [[ana, 'visible'], [general, 'internal']]) {
    const mailbox = agent.identity.services.mailbox;
    const owner = agent.identity.services.ownerWhatsapp;
    assert.equal(mailbox.state, 'not-configured');
    assert.equal(mailbox.stateLabel, 'Não configurado');
    assert.equal(mailbox.address, null);
    assert.equal(mailbox.addressLabel, 'Endereço previsto: não definido');
    assert.equal(mailbox.realMailbox, false);
    assert.equal(mailbox.realSend, false);
    assert.equal(mailbox.enabled, false);
    assert.equal(mailbox.readable, true);
    assert.ok(mailbox.facts.includes('Caixa real: desligada'));
    assert.ok(mailbox.facts.includes('Envio real: desligado'));
    assert.ok(mailbox.facts.includes('Ligado de verdade: não'));
    assert.ok(mailbox.decisions.length >= 3);
    assert.match(mailbox.decisionNote, /decisão explícita do Aranha/);
    if (kind === 'internal') assert.match(mailbox.summary, /Agente interno não tem caixa/);
    assert.equal(owner.state, 'not-configured');
    assert.equal(owner.stateLabel, 'Não configurado');
    assert.equal(owner.realBinding, false);
    assert.equal(owner.realSend, false);
    assert.equal(owner.enabled, false);
    assert.ok(owner.facts.includes('Vínculo real: nenhum'));
    assert.ok(owner.facts.includes('Ligado de verdade: não'));
    assert.ok(owner.decisions.some((item) => /número dedicado/.test(item)));
    assert.equal(JSON.stringify(owner).includes('phone'), false);
  }
  const serialized = JSON.stringify(data);
  assert.equal(serialized.includes('simulado.wandora.invalid'), false);
});

test('ficha aceita projeção simulada segura e isola empresas e funcionárias', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-identity-services-simulated-'));
  const file = join(dir, 'snapshot.json');
  const anaId = '96aa56f8-2b85-4585-92ce-540d5e890daf';
  const vendasId = 'f3436782-2f14-4c7d-8c0b-08927c122c01';
  const baseAgent = (id, name, extra = {}) => ({
    id, name, status: 'idle', adapterType: 'wandora_mastra', model: null, keyCustody: 'not_applicable',
    ...extra,
  });
  const snapshot = {
    generatedAt: '2026-12-28T09:30:00.000Z',
    clients: [],
    companies: [
      {
        id: '11111111-1111-4111-8111-111111111111', name: 'Empresa A', status: 'active', packages: ['funcionario-digital'],
        hierarchyObservable: true,
        identityServices: {
          employeeMailbox: { state: 'simulated', mailboxes: [{ agentId: anaId, address: 'ana@simulado.wandora.invalid' }] },
          ownerWhatsappChannel: { state: 'simulated' },
        },
        agents: [
          baseAgent(anaId, 'Ana', { role: 'ceo', reportsTo: null, identitySource: 'core' }),
          baseAgent(vendasId, 'Vendas', { role: 'general', reportsTo: anaId, identitySource: 'paperclip' }),
        ],
        connectors: [],
      },
      {
        id: '22222222-2222-4222-8222-222222222222', name: 'Empresa B', status: 'active', packages: ['funcionario-digital'],
        hierarchyObservable: true,
        agents: [baseAgent(anaId, 'Ana B', { role: 'ceo', reportsTo: null, identitySource: 'core' })],
        connectors: [],
      },
    ],
  };
  await writeFile(file, JSON.stringify(snapshot));
  const data = await loadOfficeSnapshot(file);
  const companyA = data.companies.find((company) => company.name === 'Empresa A');
  const companyB = data.companies.find((company) => company.name === 'Empresa B');
  const ana = companyA.agents.find((agent) => agent.name === 'Ana');
  const vendas = companyA.agents.find((agent) => agent.name === 'Vendas');
  const anaB = companyB.agents.find((agent) => agent.name === 'Ana B');

  assert.equal(ana.identity.services.mailbox.state, 'simulated');
  assert.equal(ana.identity.services.mailbox.stateLabel, 'Simulado · sem caixa real');
  assert.equal(ana.identity.services.mailbox.address, 'ana@simulado.wandora.invalid');
  assert.equal(ana.identity.services.mailbox.addressLabel, 'Endereço simulado: ana@simulado.wandora.invalid');
  assert.equal(ana.identity.services.mailbox.realMailbox, false);
  assert.equal(ana.identity.services.mailbox.realSend, false);
  assert.equal(ana.identity.services.mailbox.enabled, false);
  assert.match(ana.identity.services.mailbox.summary, /sem caixa de e-mail real/);
  assert.equal(ana.identity.services.ownerWhatsapp.state, 'simulated');
  assert.equal(ana.identity.services.ownerWhatsapp.stateLabel, 'Simulado · sem vínculo real');
  assert.equal(ana.identity.services.ownerWhatsapp.realBinding, false);
  assert.equal(ana.identity.services.ownerWhatsapp.realSend, false);

  assert.equal(vendas.identity.services.mailbox.state, 'not-configured');
  assert.equal(vendas.identity.services.mailbox.address, null);
  assert.match(vendas.identity.services.mailbox.summary, /Agente interno não tem caixa/);
  assert.equal(vendas.identity.services.ownerWhatsapp.state, 'simulated');

  assert.equal(anaB.identity.services.mailbox.state, 'not-configured');
  assert.equal(anaB.identity.services.mailbox.address, null);
  assert.equal(anaB.identity.services.ownerWhatsapp.state, 'not-configured');
  assert.equal(JSON.stringify(companyB).includes('ana@simulado.wandora.invalid'), false);
  assert.equal(JSON.stringify(companyB).includes('"state":"simulated"'), false);
});

test('ficha falha fechada diante de projeção inválida, domínio real, telefone ou agente desconhecido', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-identity-services-invalid-'));
  const file = join(dir, 'snapshot.json');
  const anaId = '96aa56f8-2b85-4585-92ce-540d5e890daf';
  const validCompany = () => ({
    id: '11111111-1111-4111-8111-111111111111', name: 'Empresa A', status: 'active', packages: ['funcionario-digital'],
    hierarchyObservable: true,
    agents: [
      { id: anaId, name: 'Ana', role: 'ceo', status: 'idle', adapterType: 'wandora_mastra', reportsTo: null, identitySource: 'core', model: null, keyCustody: 'not_applicable' },
    ],
    connectors: [],
  });
  const cases = [
    ['domínio real', { employeeMailbox: { state: 'simulated', mailboxes: [{ agentId: anaId, address: 'ana@empresa.com' }] } }, 'ana@empresa.com', 'mailbox'],
    ['telefone no canal', { ownerWhatsappChannel: { state: 'simulated', phone: '+5511999999999' } }, '+5511999999999', 'owner'],
    ['agente desconhecido', { employeeMailbox: { state: 'simulated', mailboxes: [{ agentId: 'agente-fora', address: 'x@simulado.wandora.invalid' }] } }, 'x@simulado.wandora.invalid', 'mailbox'],
    ['duplicado', { employeeMailbox: { state: 'simulated', mailboxes: [
      { agentId: anaId, address: 'ana@simulado.wandora.invalid' },
      { agentId: anaId, address: 'ana2@simulado.wandora.invalid' },
    ] } }, 'ana2@simulado.wandora.invalid', 'mailbox'],
    ['estado inválido', { ownerWhatsappChannel: { state: 'connected' } }, '"state":"connected"', 'owner'],
  ];
  for (const [label, identityServices, forbidden, service] of cases) {
    const snapshot = { generatedAt: '2026-12-28T09:30:00.000Z', clients: [], companies: [{ ...validCompany(), identityServices }] };
    await writeFile(file, JSON.stringify(snapshot));
    const data = await loadOfficeSnapshot(file);
    const services = data.companies[0].agents[0].identity.services;
    const view = service === 'mailbox' ? services.mailbox : services.ownerWhatsapp;
    assert.equal(view.state, 'not-configured', label);
    assert.equal(view.stateLabel, 'Não configurado', label);
    assert.equal(view.readable, false, label);
    assert.equal(view.simulated, false, label);
    if (service === 'mailbox') assert.equal(view.address, null, label);
    assert.ok(view.warning && /não configurado/.test(view.warning), label);
    assert.equal(JSON.stringify(data).includes(forbidden), false, label);
  }
});

test('rota do Escritório não vaza e-mail ou canal do dono sem superadmin e mantém isolamento', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-identity-services-auth-'));
  const file = join(dir, 'snapshot.json');
  const anaId = '96aa56f8-2b85-4585-92ce-540d5e890daf';
  const address = 'ana@simulado.wandora.invalid';
  const snapshot = {
    generatedAt: '2026-12-28T09:30:00.000Z',
    clients: [],
    companies: [
      {
        id: '11111111-1111-4111-8111-111111111111', name: 'Empresa A', status: 'active', packages: ['funcionario-digital'],
        hierarchyObservable: true,
        identityServices: {
          employeeMailbox: { state: 'simulated', mailboxes: [{ agentId: anaId, address }] },
          ownerWhatsappChannel: { state: 'simulated' },
        },
        agents: [{ id: anaId, name: 'Ana', role: 'ceo', status: 'idle', adapterType: 'wandora_mastra', reportsTo: null, identitySource: 'core', model: null, keyCustody: 'not_applicable' }],
        connectors: [],
      },
      {
        id: '22222222-2222-4222-8222-222222222222', name: 'Empresa B', status: 'active', packages: ['funcionario-digital'],
        hierarchyObservable: true,
        agents: [{ id: anaId, name: 'Ana B', role: 'ceo', status: 'idle', adapterType: 'wandora_mastra', reportsTo: null, identitySource: 'core', model: null, keyCustody: 'not_applicable' }],
        connectors: [],
      },
    ],
  };
  await writeFile(file, JSON.stringify(snapshot));
  const server = createPlatformAdminServer({ port: 8790, auth, clientsFile: file });
  const base = await listen(server);
  try {
    const page = await (await fetch(`${base}/`)).text();
    assert.equal(page.includes(address), false);
    assert.equal(page.includes('ana@simulado.wandora.invalid'), false);

    const anonymous = await fetch(`${base}/internal/v1/platform/office`);
    assert.equal(anonymous.status, 401);
    assert.equal((await anonymous.text()).includes(address), false);

    const ordinary = await fetch(`${base}/internal/v1/platform/office`, {
      headers: { authorization: `Bearer ${token('ordinary-tenant-owner')}` },
    });
    assert.equal(ordinary.status, 403);
    assert.equal((await ordinary.text()).includes(address), false);

    const allowed = await fetch(`${base}/internal/v1/platform/office`, {
      headers: { authorization: `Bearer ${token('platform-operator')}` },
    });
    assert.equal(allowed.status, 200);
    const body = await allowed.json();
    const companyA = body.companies.find((company) => company.name === 'Empresa A');
    const companyB = body.companies.find((company) => company.name === 'Empresa B');
    assert.equal(companyA.agents[0].identity.services.mailbox.address, address);
    assert.equal(companyA.agents[0].identity.services.ownerWhatsapp.state, 'simulated');
    assert.equal(companyB.agents[0].identity.services.mailbox.state, 'not-configured');
    assert.equal(companyB.agents[0].identity.services.mailbox.address, null);
    assert.equal(JSON.stringify(companyB).includes(address), false);
  } finally { await close(server); }
});
