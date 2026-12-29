import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Script } from 'node:vm';
import { buildCompanyConsole } from '../src/company-console.mjs';
import { createPlatformAdminServer } from '../src/server.mjs';

const issuer = 'https://supabase.wandora.test/auth/v1';
const audience = 'authenticated';
const nowSeconds = 1_800_000_000;
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'console-test-key', alg: 'ES256', use: 'sig' };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const makeToken = (subject) => {
  const header = encode({ alg: 'ES256', typ: 'JWT', kid: 'console-test-key' });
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

const normalizedCompany = {
  id: 'company-1',
  name: 'Wandora',
  packages: [{ key: 'funcionario-digital', label: 'Funcionário Digital' }, { key: 'elus360', label: 'ELUS360' }],
  agents: [
    {
      id: 'ana', name: 'Ana', title: 'Comercial Digital', role: 'ceo', status: 'idle',
      tokens: { total: 113997 }, costCents: 142, instructions: 'SEGREDO-NAO-SAIR',
    },
    { id: 'vendas', name: 'Vendas', title: null, role: 'general', status: 'paused', tokens: null, costCents: null, reportsTo: 'ana' },
    { id: 'general', name: 'General', role: 'general', status: 'paused', tokens: { total: 10 }, costCents: 0, reportsTo: 'ana' },
    { id: 'extra', name: 'Extra', role: 'general', status: 'error', reportsTo: 'ana' },
  ],
  auxiliaries: {
    identification: 'reliable',
    cap: 2,
    employees: [{ agentId: 'ana', auxiliaryIds: ['vendas', 'general', 'extra'], count: 3, cap: 2, overCap: true }],
    unidentified: [],
  },
  identityServices: {
    employeeMailbox: { state: 'simulated', readable: true, addresses: { ana: 'ana@simulado.wandora.invalid' } },
    ownerWhatsappChannel: { state: 'not-configured', readable: true },
  },
  connectors: [
    { id: 'elus', name: 'ELUS360', status: 'active', enabled: true, source: 'plugin-77616e646f72612e656c75733336302d7631-elus360', askFirstTools: 4 },
    { id: 'crm', name: 'ELUS360 Read-Only', status: 'active', enabled: true, source: null, askFirstTools: null },
    { id: 'draft', name: 'Rascunho', status: 'draft', enabled: false, source: 'stripe', askFirstTools: null },
  ],
  approvals: [
    { id: 'ap-1', title: 'Atualizar lead', type: 'crm_write', status: 'pending', financial: false },
    { id: 'ap-2', title: 'Pagar fatura', type: 'payment', status: 'pending', financial: true },
    { id: 'ap-3', title: 'Já aprovada', type: 'crm_write', status: 'approved', financial: false },
  ],
  costSummary: {
    tokensTotal: 114007, costTotalCents: 142, unpricedAgents: 2, openTasks: 3, doneTasks: 5,
  },
};

test('console da empresa agrega funcionárias, canais, aprovações, pacotes/plugins e uso em linguagem leiga e somente leitura', () => {
  const view = buildCompanyConsole(normalizedCompany);
  assert.equal(view.readOnly, true);
  assert.equal(view.realSend, false);
  assert.equal(view.title, 'Console da empresa (somente leitura)');
  assert.match(view.intro, /não altera nada, não envia nada de verdade e não muda as regras de aprovação/);

  assert.equal(view.employees.total, 1);
  assert.equal(view.employees.hierarchy, 'reliable');
  assert.deepEqual(view.employees.items.map((item) => item.name), ['Ana']);
  assert.equal(view.employees.items[0].role, 'Comercial Digital');
  assert.equal(view.employees.items[0].statusLabel, 'Disponível');
  assert.equal(view.employees.items[0].usageLabel, '113.997 tokens');
  assert.equal(view.employees.items[0].costLabel, 'US$ 1,42');
  assert.equal(view.employees.items[0].auxiliariesCount, 3);
  assert.equal(view.employees.items[0].overCap, true);

  assert.equal(view.channels.items.length, 2);
  assert.equal(view.channels.items[0].key, 'employee-mailbox');
  assert.equal(view.channels.items[0].state, 'simulated');
  assert.equal(view.channels.items[0].stateLabel, 'Simulado · sem caixa real');
  assert.equal(view.channels.items[0].realSend, false);
  assert.equal(view.channels.items[0].realLink, false);
  assert.equal(view.channels.items[1].key, 'owner-whatsapp-channel');
  assert.equal(view.channels.items[1].state, 'not-configured');
  assert.equal(view.channels.items[1].stateLabel, 'Não configurado');
  assert.equal(view.channels.realSendLabel, 'Envio real: desligado');

  assert.equal(view.approvals.count, 2);
  assert.deepEqual(view.approvals.items.map((item) => item.decisionLabel), [
    'Aguardando aprovação antes de escrever',
    'Envolve dinheiro: aprovação do Aranha',
  ]);
  assert.equal(view.approvals.items[1].financial, true);
  assert.equal(view.approvals.askFirstTools, 4);
  assert.match(view.approvals.note, /escritas continuam pedindo aprovação antes de acontecer/);

  assert.deepEqual(view.packagesPlugins.packages, ['Funcionário Digital', 'ELUS360']);
  assert.deepEqual(view.packagesPlugins.activePlugins, ['ELUS360']);
  assert.deepEqual(view.packagesPlugins.activeConnections, ['ELUS360 Read-Only']);
  assert.match(view.packagesPlugins.note, /nenhuma ferramenta é ativada ou alterada/);

  assert.equal(view.usage.available, true);
  assert.equal(view.usage.tokensLabel, '114.007 tokens');
  assert.equal(view.usage.costLabel, 'US$ 1,42');
  assert.equal(view.usage.unpricedLabel, '2 funcionária(s) ainda sem custo calculado');
  assert.equal(view.usage.tasksLabel, '3 em aberto · 5 concluídos');
  assert.equal(view.usage.readOnly, true);
  assert.equal(view.usage.title, 'Uso e limites (somente leitura)');
  const rows = Object.fromEntries(view.usage.limitRows.map((row) => [row.key, row]));
  assert.equal(rows['recorded-tokens'].value, '114.007 tokens');
  assert.equal(rows['recorded-cost'].value, 'US$ 1,42');
  assert.match(rows['recorded-cost'].detail, /2 funcionária\(s\) ainda sem custo calculado/);
  assert.equal(rows['recorded-tasks'].value, '3 em aberto · 5 concluídos');
  assert.equal(rows['monthly-budget'].value, 'não registrado');
  assert.equal(rows['monthly-spend'].value, 'não registrado');
  assert.equal(rows['usage-cap'].value, 'não registrado');
  assert.equal(view.usage.employees.length, 1);
  assert.equal(view.usage.employees[0].name, 'Ana');
  assert.equal(view.usage.employees[0].tokensRecordedLabel, '113.997 tokens');
  assert.equal(view.usage.employees[0].costRecordedLabel, 'US$ 1,42');
  assert.equal(view.usage.employees[0].monthlyLimitLabel, 'não registrado');
  assert.equal(view.usage.employees[0].monthlySpentLabel, 'não registrado');
  assert.equal('button' in view.usage, false);

  assert.equal(JSON.stringify(view).includes('SEGREDO-NAO-SAIR'), false);
  assert.equal(JSON.stringify(view).includes('simulado.wandora.invalid'), false);
});

test('console da empresa falha fechado sem hierarquia, sem canais legíveis, sem plugins e sem uso', () => {
  const view = buildCompanyConsole({
    agents: [
      { id: 'a1', name: 'Ana', role: 'ceo', status: 'idle' },
      { id: 'a2', name: 'Auxiliar', role: 'general', status: 'paused' },
    ],
    auxiliaries: { identification: 'unidentified', reason: 'reports-to-unavailable' },
    identityServices: {
      employeeMailbox: { state: 'simulated', readable: false, addresses: { a1: 'ana@simulado.wandora.invalid' } },
      ownerWhatsappChannel: { state: 'simulated', readable: false },
    },
    connectors: [],
    packages: [],
    approvals: [],
    costSummary: null,
  });
  assert.equal(view.employees.hierarchy, 'unidentified');
  assert.equal(view.employees.total, 2);
  assert.match(view.employees.note, /ordem de gestão não pôde ser lida/);
  assert.equal(view.employees.items[0].role, 'Responsável pela empresa');
  assert.equal(view.employees.items[1].role, 'Apoio interno');
  assert.equal(view.channels.items[0].state, 'unreadable');
  assert.equal(view.channels.items[0].stateLabel, 'Leitura indisponível');
  assert.equal(view.channels.items[1].state, 'unreadable');
  assert.equal(view.approvals.count, 0);
  assert.equal(view.approvals.askFirstTools, null);
  assert.deepEqual(view.packagesPlugins.packages, []);
  assert.deepEqual(view.packagesPlugins.activePlugins, []);
  assert.equal(view.usage.available, false);
  assert.equal(view.usage.tokensLabel, 'consumo não informado');
  assert.equal(view.usage.costLabel, 'custo não informado');
  assert.equal(view.usage.tasksLabel, 'trabalhos não informados');
  const failClosedRows = Object.fromEntries(view.usage.limitRows.map((row) => [row.key, row]));
  for (const key of ['recorded-tokens', 'recorded-cost', 'recorded-tasks', 'monthly-budget', 'monthly-spend', 'usage-cap']) {
    assert.equal(failClosedRows[key].value, 'não registrado', `missing usage row ${key}`);
  }
  assert.equal(view.usage.employees[0].tokensRecordedLabel, 'não registrado');
  assert.equal(view.usage.employees[0].costRecordedLabel, 'não registrado');
  assert.equal(view.usage.employees[0].monthlyLimitLabel, 'não registrado');
  assert.equal(view.usage.employees[0].monthlySpentLabel, 'não registrado');

  const empty = buildCompanyConsole(undefined);
  assert.equal(empty.readOnly, true);
  assert.equal(empty.employees.total, 0);
  assert.equal(empty.channels.items.length, 2);
  assert.equal(empty.usage.available, false);
  assert.equal(empty.usage.employees.length, 0);
});

test('uso e limites é somente leitura, fail-closed e nunca inventa custo, token ou limite', () => {
  const view = buildCompanyConsole({
    id: 'company-usage',
    name: 'Uso',
    agents: [
      {
        id: 'a1', name: 'Ana', role: 'ceo', status: 'idle',
        tokens: { input: 100, output: 50, cached: 25, total: 150 }, costCents: 0,
        budget: { monthlyCents: 5000, spentCents: 250 }, apiKey: 'SEGREDO-CHAVE-NAO-SAIR',
      },
      {
        id: 'a2', name: 'General', role: 'general', status: 'paused',
        tokens: { input: 0, output: 0, cached: 0, total: 0 }, costCents: 0,
        budget: { monthlyCents: 0, spentCents: 0 }, instructions: 'SEGREDO-INSTRUCAO',
      },
      { id: 'a3', name: 'Sem registro', role: 'general', status: 'paused' },
    ],
    auxiliaries: { identification: 'unidentified', reason: 'reports-to-unavailable' },
    connectors: [],
    packages: [],
    approvals: [],
    costSummary: {
      monthSpendCents: 250, monthBudgetCents: 10000, tokensTotal: 150,
      costTotalCents: 0, unpricedAgents: 1, openTasks: 2, doneTasks: 3,
    },
  }, { nicheCapacities: [{ layers: { usageCap: { ok: false, status: 'pending' } } }] });
  assert.equal(view.readOnly, true);
  assert.equal(view.realSend, false);
  assert.equal(view.usage.readOnly, true);
  const rows = Object.fromEntries(view.usage.limitRows.map((row) => [row.key, row]));
  assert.equal(rows['recorded-tokens'].value, '150 tokens');
  assert.equal(rows['recorded-cost'].value, 'não registrado');
  assert.equal(rows['recorded-tasks'].value, '2 em aberto · 3 concluídos');
  assert.equal(rows['monthly-budget'].value, 'US$ 100,00');
  assert.equal(rows['monthly-spend'].value, 'US$ 2,50');
  assert.equal(rows['usage-cap'].value, 'não configurado');
  assert.match(rows['usage-cap'].detail, /não foi definido nem aplicado/);

  const byName = Object.fromEntries(view.usage.employees.map((emp) => [emp.name, emp]));
  assert.equal(byName.Ana.tokensRecordedLabel, '150 tokens');
  assert.equal(byName.Ana.costRecordedLabel, 'não registrado');
  assert.equal(byName.Ana.monthlyLimitLabel, 'US$ 50,00');
  assert.equal(byName.Ana.monthlySpentLabel, 'US$ 2,50');
  assert.equal(byName.General.tokensRecordedLabel, 'nenhum consumo registrado');
  assert.equal(byName.General.costRecordedLabel, 'não registrado');
  assert.equal(byName.General.monthlyLimitLabel, 'não configurado');
  assert.equal(byName.General.monthlySpentLabel, 'não registrado');
  assert.equal(byName['Sem registro'].tokensRecordedLabel, 'não registrado');
  assert.equal(byName['Sem registro'].costRecordedLabel, 'não registrado');
  assert.equal(byName['Sem registro'].monthlyLimitLabel, 'não registrado');
  assert.equal(byName['Sem registro'].monthlySpentLabel, 'não registrado');

  const serialized = JSON.stringify(view);
  assert.equal(serialized.includes('SEGREDO-CHAVE-NAO-SAIR'), false);
  assert.equal(serialized.includes('SEGREDO-INSTRUCAO'), false);
  assert.equal(serialized.includes('apiKey'), false);

  const noSummary = buildCompanyConsole({ id: 'x', agents: [] });
  const noSummaryRows = Object.fromEntries(noSummary.usage.limitRows.map((row) => [row.key, row]));
  assert.equal(noSummaryRows['monthly-budget'].value, 'não registrado');
  assert.equal(noSummaryRows['monthly-budget'].detail.includes('nada foi inventado'), true);

  const enforced = buildCompanyConsole({ id: 'y', agents: [] }, {
    nicheCapacities: [{ layers: { usageCap: { ok: true, status: 'enforced' } } }],
  });
  const enforcedCap = enforced.usage.limitRows.find((row) => row.key === 'usage-cap');
  assert.match(enforcedCap.value, /^definido no backend \(valor não informado nesta leitura\)$/);
  assert.equal(/\d/.test(enforcedCap.value), false);
});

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
    approvals: [
      { id: 'ap-1', title: 'Atualizar lead', type: 'crm_write', status: 'pending', createdAt: '2026-12-28T11:00:00.000Z' },
    ],
    costSummary: { tokensTotal: 1200, costTotalCents: 50, unpricedAgents: 1, openTasks: 1, doneTasks: 2 },
  }],
};

test('rota /office existente expõe companyConsole derivado sem nova rota, sem escrita e com página renderizável em aba própria', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-company-console-'));
  const file = join(dir, 'snapshot.json');
  const payload = JSON.stringify(rawSnapshot);
  await writeFile(file, payload);
  const server = createPlatformAdminServer({ port: 8790, auth, clientsFile: file });
  const base = await listen(server);
  const operator = makeToken('platform-operator');
  try {
    const page = await (await fetch(`${base}/`)).text();
    assert.equal(page.includes('livemode=false'), false);
    for (const marker of [
      "key: 'console'", 'Console da empresa', 'function renderCompanyConsole', 'renderCompanyConsole(company)',
      "setAttribute('data-company-console'", "setAttribute('data-console-block'", 'somente leitura',
      'Funcionárias', 'Canais de atendimento', 'Aprovações pendentes', 'Pacotes e plugins ativos', 'Uso',
      'Uso e limites (somente leitura)', 'Por funcionária', 'data-usage-limit-row', 'data-usage-employee',
      'não registrado', 'não configurado',
      'Envio real: desligado', 'Nenhum envio real acontece', 'Não configurado',
    ]) {
      assert.ok(page.includes(marker), `page missing ${marker}`);
    }
    const script = /<script>([\s\S]*?)<\/script>/.exec(page);
    assert.ok(script);
    assert.doesNotThrow(() => new Script(script[1]));

    const body = await (await fetch(`${base}/internal/v1/platform/office`, {
      headers: { authorization: `Bearer ${operator}` },
    })).json();
    const consoleView = body.companies[0].companyConsole;
    assert.equal(consoleView.readOnly, true);
    assert.equal(consoleView.realSend, false);
    assert.equal(consoleView.employees.total, 1);
    assert.equal(consoleView.employees.items[0].name, 'Ana');
    assert.equal(consoleView.employees.items[0].auxiliariesCount, 1);
    assert.equal(consoleView.channels.items[0].state, 'not-configured');
    assert.equal(consoleView.channels.realSendLabel, 'Envio real: desligado');
    assert.equal(consoleView.approvals.count, 1);
    assert.equal(consoleView.approvals.askFirstTools, 4);
    assert.deepEqual(consoleView.packagesPlugins.packages, ['Funcionário Digital', 'ELUS360']);
    assert.deepEqual(consoleView.packagesPlugins.activePlugins, ['ELUS360']);
    assert.equal(consoleView.usage.tokensLabel, '1.200 tokens');
    assert.equal(consoleView.usage.tasksLabel, '1 em aberto · 2 concluídos');
    assert.equal(consoleView.usage.readOnly, true);
    assert.equal(consoleView.usage.employees.length, 1);
    assert.equal(consoleView.usage.employees[0].name, 'Ana');
    assert.equal(consoleView.usage.employees[0].tokensRecordedLabel, '1.200 tokens');
    assert.equal(consoleView.usage.employees[0].costRecordedLabel, 'US$ 0,50');
    assert.equal(consoleView.usage.employees[0].monthlyLimitLabel, 'não registrado');
    const limitRows = Object.fromEntries(consoleView.usage.limitRows.map((row) => [row.key, row]));
    assert.equal(limitRows['recorded-tokens'].value, '1.200 tokens');
    assert.equal(limitRows['recorded-cost'].value, 'US$ 0,50');
    assert.equal(limitRows['recorded-tasks'].value, '1 em aberto · 2 concluídos');
    assert.equal(limitRows['monthly-budget'].value, 'não configurado');
    assert.equal(limitRows['usage-cap'].value, 'não configurado');

    assert.equal((await fetch(`${base}/internal/v1/platform/office`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${base}/internal/v1/platform/company-console`)).status, 404);
    assert.equal((await fetch(`${base}/internal/v1/platform/usage-limits`)).status, 404);
    assert.equal(await readFile(file, 'utf8'), payload);

    const noToken = await fetch(`${base}/internal/v1/platform/office`);
    assert.equal(noToken.status, 401);
  } finally { await close(server); }
});
