import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadOfficeSnapshot } from '../src/office.mjs';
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
  });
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
  assert.equal(calls.length, 10);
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
