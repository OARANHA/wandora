import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Script } from 'node:vm';
import { buildCompanyChecklist } from '../src/company-checklist.mjs';
import { createPlatformAdminServer } from '../src/server.mjs';

const readyCompany = {
  id: 'company-ready',
  name: 'Wandora',
  packages: [{ key: 'funcionario-digital', label: 'Funcionário Digital' }, { key: 'elus360', label: 'ELUS360' }],
  agents: [
    { id: 'ana', name: 'Ana', role: 'ceo', status: 'idle', instructions: 'SEGREDO-NAO-SAIR' },
    { id: 'aux', name: 'Auxiliar', role: 'general', status: 'paused', reportsTo: 'ana' },
  ],
  auxiliaries: {
    identification: 'reliable',
    employees: [{ agentId: 'ana', auxiliaryIds: ['aux'], count: 1, cap: 2, overCap: false }],
  },
  identityServices: {
    employeeMailbox: { state: 'connected', readable: true, realSend: true, addresses: { ana: 'ana@real.example' } },
    ownerWhatsappChannel: { state: 'connected', readable: true, realSend: true, number: '+5500000000000' },
  },
  connectors: [
    { id: 'elus', name: 'ELUS360', status: 'active', enabled: true, source: 'plugin-77616e646f72612e656c75733336302d7631-elus360' },
  ],
  approvals: [],
};

test('checklist marca pronto apenas com evidência na leitura e não copia segredos ou contatos', () => {
  const view = buildCompanyChecklist(readyCompany);
  assert.equal(view.readOnly, true);
  assert.equal(view.realSend, false);
  assert.equal(view.summaryStatus, 'ready');
  assert.equal(view.counts.total, 9);
  assert.equal(view.counts.ready, 9);
  assert.equal(view.counts.pending, 0);
  assert.equal(view.counts.notConfigured, 0);
  assert.deepEqual(view.missing, []);
  assert.deepEqual(view.items.map((item) => item.key), [
    'employee-hired', 'employee-active', 'elus360-active',
    'channel-employee-email', 'channel-owner-whatsapp',
    'employee-mailbox-configured', 'package-released', 'plugins-released', 'pending-approvals',
  ]);
  assert.ok(view.items.every((item) => item.status === 'ready' && item.statusLabel === 'Pronto' && item.readOnly === true));
  assert.match(view.intro, /não coleta dados novos, não aprova, não envia, não cobra/);
  assert.equal(JSON.stringify(view).includes('SEGREDO-NAO-SAIR'), false);
  assert.equal(JSON.stringify(view).includes('ana@real.example'), false);
  assert.equal(JSON.stringify(view).includes('+5500000000000'), false);
});

test('checklist falha fechado quando fontes estão ilegíveis ou ausentes e nunca inventa pronto', () => {
  const view = buildCompanyChecklist({
    agents: [{ id: 'a1', name: 'Ana', role: 'ceo', status: 'idle' }],
    auxiliaries: { identification: 'unidentified', reason: 'reports-to-unavailable' },
    identityServices: {
      employeeMailbox: { state: 'simulated', readable: false },
      ownerWhatsappChannel: { state: 'simulated', readable: false },
    },
    connectors: null,
    packages: null,
    approvals: null,
  });
  const byKey = Object.fromEntries(view.items.map((item) => [item.key, item]));
  for (const key of ['employee-hired', 'employee-active', 'elus360-active', 'channel-employee-email', 'channel-owner-whatsapp', 'employee-mailbox-configured', 'package-released', 'plugins-released', 'pending-approvals']) {
    assert.equal(byKey[key].status, 'not-configured', key);
    assert.equal(byKey[key].statusLabel, 'Não configurado', key);
  }
  assert.equal(view.summaryStatus, 'not-configured');
  assert.equal(view.counts.ready, 0);
  assert.equal(view.counts.notConfigured, 9);
  assert.equal(view.missing.length, 9);
  assert.match(byKey['employee-hired'].detail, /não foi possível confirmar/i);
  assert.match(byKey['channel-employee-email'].detail, /Não foi possível ler este canal/);

  const empty = buildCompanyChecklist(undefined);
  assert.equal(empty.readOnly, true);
  assert.equal(empty.realSend, false);
  assert.equal(empty.items.length, 9);
  assert.equal(empty.counts.ready, 0);
  assert.equal(empty.summaryStatus, 'not-configured');
});

test('checklist usa pendente para configuração incompleta, simulação, aprovações e envio não comprovado', () => {
  const view = buildCompanyChecklist({
    packages: ['funcionario-digital'],
    agents: [{ id: 'ana', name: 'Ana', role: 'ceo', status: 'paused' }],
    auxiliaries: { identification: 'reliable', employees: [{ agentId: 'ana', auxiliaryIds: [], count: 0, cap: 2, overCap: false }] },
    identityServices: {
      employeeMailbox: { state: 'simulated', readable: true },
      ownerWhatsappChannel: { state: 'not-configured', readable: true },
    },
    connectors: [{ name: 'ELUS360', status: 'active', enabled: true, source: 'plugin-elus360' }],
    approvals: [
      { id: 'ap-1', title: 'Aprovar escrita', status: 'pending', financial: false },
      { id: 'ap-2', title: 'Pagar', status: 'pending', financial: true },
    ],
  });
  const byKey = Object.fromEntries(view.items.map((item) => [item.key, item]));
  assert.equal(byKey['employee-hired'].status, 'ready');
  assert.equal(byKey['employee-active'].status, 'pending');
  assert.equal(byKey['elus360-active'].status, 'pending');
  assert.match(byKey['elus360-active'].detail, /pacote não consta/);
  assert.equal(byKey['channel-employee-email'].status, 'pending');
  assert.equal(byKey['channel-owner-whatsapp'].status, 'not-configured');
  assert.equal(byKey['employee-mailbox-configured'].status, 'pending');
  assert.equal(byKey['package-released'].status, 'ready');
  assert.equal(byKey['plugins-released'].status, 'ready');
  assert.equal(byKey['pending-approvals'].status, 'pending');
  assert.match(byKey['pending-approvals'].detail, /2 aprovação\(ões\) pendente\(s\)/);
  assert.match(byKey['pending-approvals'].detail, /1 financeira\(s\) exige\(m\) o Aranha/);
  assert.match(byKey['pending-approvals'].detail, /nenhuma é aprovada ou recusada aqui/);
  assert.equal(view.summaryStatus, 'not-configured');
  assert.equal(view.counts.pending, 5);
  assert.equal(view.counts.notConfigured, 1);

  const connectedNoRealSend = buildCompanyChecklist({
    ...readyCompany,
    identityServices: {
      employeeMailbox: { state: 'connected', readable: true },
      ownerWhatsappChannel: { state: 'connected', readable: true, realSend: false },
    },
  });
  assert.equal(connectedNoRealSend.items.find((i) => i.key === 'channel-employee-email').status, 'pending');
  assert.equal(connectedNoRealSend.items.find((i) => i.key === 'employee-mailbox-configured').status, 'pending');
  assert.match(connectedNoRealSend.items.find((i) => i.key === 'channel-owner-whatsapp').detail, /sem confirmação de envio real/);
});

const issuer = 'https://supabase.wandora.test/auth/v1';
const audience = 'authenticated';
const nowSeconds = 1_800_000_000;
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'checklist-test-key', alg: 'ES256', use: 'sig' };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const makeToken = (subject) => {
  const header = encode({ alg: 'ES256', typ: 'JWT', kid: 'checklist-test-key' });
  const payload = encode({ sub: subject, email: 'aranha@example.com', iss: issuer, aud: audience, iat: nowSeconds - 5, exp: nowSeconds + 300 });
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${signature.toString('base64url')}`;
};
const authFetch = async () => new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });
const auth = {
  jwksUrl: `${issuer}/.well-known/jwks.json`,
  issuer,
  audience,
  subjects: new Set(['platform-operator']),
  publishableKey: 'sb_publishable_test_key_123456',
  tokenUrl: `${issuer}/token?grant_type=password`,
  fetchImpl: authFetch,
  now: () => nowSeconds * 1000,
};
async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
async function close(server) { await new Promise((resolve) => server.close(resolve)); }

const rawSnapshot = {
  generatedAt: '2026-12-28T12:00:00.000Z',
  clients: [],
  companies: [{
    id: 'b98e1128-54df-42ce-ac38-823162af3741',
    name: 'Wandora',
    prefix: 'WANAA',
    status: 'active',
    packages: ['funcionario-digital', 'elus360'],
    hierarchyObservable: true,
    agents: [
      { id: '96aa56f8-2b85-4585-92ce-540d5e890daf', name: 'Ana', title: 'Comercial Digital', role: 'ceo', status: 'idle', tokens: { total: 1200 }, costCents: 50 },
      { id: '55053206-823e-4dc2-be61-23e1722af630', name: 'General', role: 'general', status: 'paused', reportsTo: '96aa56f8-2b85-4585-92ce-540d5e890daf' },
    ],
    connectors: [
      { id: 'db8fd179-c63d-4eb2-821b-b2c685b0e4b2', name: 'ELUS360', status: 'active', enabled: true, source: 'plugin-77616e646f72612e656c75733336302d7631-elus360', installedAgents: 1, askFirstTools: 4 },
    ],
    approvals: [],
    costSummary: { tokensTotal: 1200, costTotalCents: 50, unpricedAgents: 1, openTasks: 1, doneTasks: 2 },
  }],
};

test('rota /office existente expõe companyChecklist derivado sem nova rota, sem escrita e renderizado no console', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-company-checklist-'));
  const file = join(dir, 'snapshot.json');
  const payload = JSON.stringify(rawSnapshot);
  await writeFile(file, payload);
  const server = createPlatformAdminServer({ port: 8790, auth, clientsFile: file });
  const base = await listen(server);
  const operator = makeToken('platform-operator');
  try {
    const page = await (await fetch(`${base}/`)).text();
    for (const marker of [
      'Checklist de implantação', 'function renderCompanyChecklist', 'renderCompanyChecklist(company)',
      "setAttribute('data-checklist-block'", "setAttribute('data-checklist-item'", 'data-checklist-status',
      'somente leitura', 'Pendente', 'Não configurado', 'Pronto',
    ]) {
      assert.ok(page.includes(marker), `page missing ${marker}`);
    }
    const script = /<script>([\s\S]*?)<\/script>/.exec(page);
    assert.ok(script);
    assert.doesNotThrow(() => new Script(script[1]));

    const body = await (await fetch(`${base}/internal/v1/platform/office`, {
      headers: { authorization: `Bearer ${operator}` },
    })).json();
    const checklist = body.companies[0].companyChecklist;
    assert.equal(checklist.readOnly, true);
    assert.equal(checklist.realSend, false);
    assert.equal(checklist.items.length, 9);
    assert.equal(checklist.summaryStatus, 'not-configured');
    const byKey = Object.fromEntries(checklist.items.map((item) => [item.key, item]));
    assert.equal(byKey['employee-hired'].status, 'ready');
    assert.equal(byKey['employee-active'].status, 'ready');
    assert.equal(byKey['elus360-active'].status, 'ready');
    assert.equal(byKey['channel-employee-email'].status, 'not-configured');
    assert.equal(byKey['owner-whatsapp'], undefined);
    assert.equal(byKey['channel-owner-whatsapp'].status, 'not-configured');
    assert.equal(byKey['employee-mailbox-configured'].status, 'not-configured');
    assert.equal(byKey['package-released'].status, 'ready');
    assert.equal(byKey['plugins-released'].status, 'ready');
    assert.equal(byKey['pending-approvals'].status, 'ready');
    assert.equal(body.companies[0].companyConsole.readOnly, true);

    assert.equal((await fetch(`${base}/internal/v1/platform/office`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${base}/internal/v1/platform/checklist`)).status, 404);
    assert.equal((await fetch(`${base}/internal/v1/platform/office`, { method: 'PUT' })).status, 405);
    assert.equal(await readFile(file, 'utf8'), payload);
    assert.equal((await fetch(`${base}/internal/v1/platform/office`)).status, 401);
  } finally { await close(server); }
});
