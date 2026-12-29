import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Script } from 'node:vm';
import { buildCompanySummary } from '../src/company-summary.mjs';
import { createPlatformAdminServer } from '../src/server.mjs';

const summaryKeys = ['intro', 'lines', 'nextActions', 'nextActionsNote', 'note', 'readOnly', 'sources', 'summaryLabel', 'summaryStatus', 'title'];
const lineKeys = ['detail', 'key', 'label', 'value'];
const actionKeys = ['detail', 'key', 'readOnly', 'source', 'status', 'statusLabel', 'title'];

const checklistWith = (items, counts) => ({
  readOnly: true,
  title: 'Checklist de implantação (somente leitura)',
  summaryStatus: 'not-configured',
  summaryLabel: 'Checklist incompleto: falta configurar ou não foi possível ler tudo',
  counts: counts ?? {
    total: items.length,
    ready: items.filter((item) => item.status === 'ready').length,
    pending: items.filter((item) => item.status === 'pending').length,
    notConfigured: items.filter((item) => item.status === 'not-configured').length,
  },
  items,
  apiKey: 'SEGREDO-CHECKLIST-KEY',
});

const usageWith = (rows) => ({
  readOnly: true,
  title: 'Uso e limites (somente leitura)',
  limitRows: rows,
  secretToken: 'SEGREDO-USAGE-TOKEN',
});

const auditWith = (available, items) => ({
  readOnly: true,
  title: 'Histórico de auditoria (somente leitura)',
  available,
  items,
});

test('resumo da empresa usa somente checklist, auditoria e uso/limites, em linguagem leiga e com allowlist estrita', () => {
  const checklist = checklistWith([
    { key: 'employee-active', title: 'Funcionária ativa', status: 'ready', statusLabel: 'Pronto', detail: 'Ana está ativa.', readOnly: true },
    { key: 'channel-owner-whatsapp', title: 'Canal WhatsApp do dono', status: 'not-configured', statusLabel: 'Não configurado', detail: 'Canal não configurado.', readOnly: true },
    { key: 'employee-mailbox-configured', title: 'E-mail da funcionária configurado', status: 'pending', statusLabel: 'Pendente', detail: 'Só existe modo simulado.', readOnly: true },
    { key: 'plugins-released', title: 'Plugins liberados', status: 'pending', statusLabel: 'Pendente', detail: 'Plugin ELUS360 ligado.', readOnly: true },
    { key: 'elus360-active', title: 'ELUS360 ativo', status: 'not-configured', statusLabel: 'Não configurado', detail: 'Não liberado nesta leitura.', readOnly: true },
    { key: 'pending-approvals', title: 'Aprovações pendentes', status: 'not-configured', statusLabel: 'Não configurado', detail: 'Leitura indisponível.', readOnly: true },
    { key: 'extra-1', title: 'Item extra 1', status: 'pending', statusLabel: 'Pendente', detail: 'Detalhe 1.', readOnly: true },
    { key: 'extra-2', title: 'Item extra 2', status: 'pending', statusLabel: 'Pendente', detail: 'Detalhe 2.', readOnly: true },
  ]);
  const auditHistory = auditWith(true, [
    { at: '2026-12-29T03:00:00.000Z', actorLabel: 'Operador (a***@***)', actionLabel: 'Ativou ou desativou um plugin', resultLabel: 'Concluído', email: 'aranha.com@gmail.com', summary: 'SEGREDO-AUDIT' },
  ]);
  const usage = usageWith([
    { key: 'recorded-tokens', label: 'Consumo de tokens registrado', value: '1.200 tokens', detail: 'Somatório informado.' },
    { key: 'recorded-cost', label: 'Custo registrado', value: 'US$ 0,50', detail: 'Custo calculado pela última leitura.' },
    { key: 'monthly-budget', label: 'Limite de gasto mensal', value: 'não configurado', detail: 'Nenhum limite mensal informado.' },
    { key: 'usage-cap', label: 'Teto de uso de tokens ou execuções', value: 'não configurado', detail: 'Teto ainda não definido.' },
    { key: 'monthly-spend', label: 'Gasto no mês', value: 'não registrado', detail: 'Gasto não registrado.' },
  ]);

  const view = buildCompanySummary({ checklist, auditHistory, usage });
  assert.deepEqual(Object.keys(view).sort(), summaryKeys);
  assert.equal(view.readOnly, true);
  assert.equal(view.title, 'Resumo da empresa e próximas ações (somente leitura)');
  assert.equal(view.summaryStatus, 'not-configured');
  assert.deepEqual(view.sources, { checklist: true, auditHistory: true, usage: true });

  for (const line of view.lines) assert.deepEqual(Object.keys(line).sort(), lineKeys);
  const lines = Object.fromEntries(view.lines.map((line) => [line.key, line]));
  assert.equal(lines['setup-checklist'].value, '1 pronto · 4 pendentes · 3 não configurados');
  assert.equal(lines['last-audit'].value, 'Ativou ou desativou um plugin (Concluído)');
  assert.equal(lines['last-audit'].detail, 'Ator: Operador (a***@***).');
  assert.equal(lines['usage-cost'].value, 'US$ 0,50');
  assert.equal(lines['usage-budget'].value, 'não configurado');
  assert.equal(lines['usage-cap'].value, 'não configurado');

  assert.equal(view.nextActions.length, 6);
  for (const action of view.nextActions) {
    assert.deepEqual(Object.keys(action).sort(), actionKeys);
    assert.equal(action.readOnly, true);
    assert.equal(action.source, 'checklist');
  }
  assert.deepEqual(view.nextActions.map((action) => action.status), [
    'pending', 'pending', 'pending', 'pending', 'not-configured', 'not-configured',
  ]);
  assert.deepEqual(view.nextActions.map((action) => action.title), [
    'E-mail da funcionária configurado', 'Plugins liberados', 'Item extra 1', 'Item extra 2',
    'Canal WhatsApp do dono', 'ELUS360 ativo',
  ]);
  assert.equal(view.nextActions.some((action) => action.title === 'Funcionária ativa'), false);

  const serialized = JSON.stringify(view);
  for (const forbidden of ['SEGREDO', 'registro@example.com', 'aranha.com@gmail.com', 'apiKey', 'secretToken', 'SEGREDO-AUDIT']) {
    assert.equal(serialized.includes(forbidden), false, `resumo não pode expor ${forbidden}`);
  }
});

test('resumo falha fechado quando checklist, auditoria ou uso/limites estão ausentes ou inválidos', () => {
  for (const checklist of [undefined, null, {}, { counts: null, items: null }, { counts: { total: 0, ready: 0, pending: 0, notConfigured: 0 }, items: [] }, { counts: { total: 5, ready: 1, pending: 1, notConfigured: 1 }, items: [] }, { counts: { total: 3, ready: '3', pending: 0, notConfigured: 0 }, items: [] }]) {
    for (const auditHistory of [undefined, null, {}, { available: false, items: [] }, { available: true, items: null }]) {
      for (const usage of [undefined, null, {}, { limitRows: null }]) {
        const view = buildCompanySummary({ checklist, auditHistory, usage });
        assert.equal(view.readOnly, true);
        const lines = Object.fromEntries(view.lines.map((line) => [line.key, line]));
        assert.equal(lines['setup-checklist'].value, 'não registrado');
        assert.equal(lines['last-audit'].value, 'não registrado');
        assert.equal(lines['usage-cost'].value, 'não registrado');
        assert.equal(lines['usage-budget'].value, 'não registrado');
        assert.equal(lines['usage-cap'].value, 'não registrado');
        assert.deepEqual(view.nextActions, []);
        assert.match(view.nextActionsNote, /Checklist indisponível/);
        assert.deepEqual(view.sources, { checklist: false, auditHistory: false, usage: false });
        assert.equal(/\d/.test(lines['setup-checklist'].value + lines['last-audit'].value + lines['usage-cost'].value), false);
      }
    }
  }
});

test('resumo trata histórico vazio, checklist completo e uso com linha ausente sem inventar dados', () => {
  const allReady = checklistWith([
    { key: 'a', title: 'A', status: 'ready', statusLabel: 'Pronto', detail: 'ok', readOnly: true },
    { key: 'b', title: 'B', status: 'ready', statusLabel: 'Pronto', detail: 'ok', readOnly: true },
  ]);
  const view = buildCompanySummary({
    checklist: allReady,
    auditHistory: auditWith(true, []),
    usage: usageWith([{ key: 'recorded-cost', label: 'Custo registrado', value: 'não registrado', detail: 'Sem custo calculado.' }]),
  });
  assert.equal(view.summaryStatus, 'ready');
  assert.equal(view.summaryLabel, 'Sem pendências no checklist');
  const lines = Object.fromEntries(view.lines.map((line) => [line.key, line]));
  assert.equal(lines['setup-checklist'].value, '2 prontos · 0 pendentes · 0 não configurados');
  assert.equal(lines['last-audit'].value, 'Nenhuma ação registrada ainda');
  assert.equal(lines['usage-cost'].value, 'não registrado');
  assert.equal(lines['usage-budget'].value, 'não registrado');
  assert.equal(lines['usage-cap'].value, 'não registrado');
  assert.deepEqual(view.nextActions, []);
  assert.match(view.nextActionsNote, /Nenhuma próxima ação pendente/);
  assert.deepEqual(view.sources, { checklist: true, auditHistory: true, usage: true });

  const pendingOnly = buildCompanySummary({
    checklist: checklistWith([
      { key: 'p1', title: 'Item pendente', status: 'pending', statusLabel: 'Pendente', detail: 'Falta confirmar.', readOnly: true },
    ]),
    auditHistory: auditWith(true, [{ actionLabel: 'Ação sem resultado', resultLabel: '', actorLabel: '' }]),
    usage: usageWith([]),
  });
  assert.equal(pendingOnly.summaryStatus, 'pending');
  assert.equal(pendingOnly.lines.find((line) => line.key === 'last-audit').value, 'Ação sem resultado');
  assert.equal(pendingOnly.lines.find((line) => line.key === 'last-audit').detail, 'Ator não informado nesta leitura.');
  assert.equal(pendingOnly.nextActions.length, 1);
  assert.equal(pendingOnly.nextActions[0].title, 'Item pendente');
});

test('resumo de empresas diferentes é isolado e não compartilha checklist, auditoria ou uso', () => {
  const a = buildCompanySummary({
    checklist: checklistWith([{ key: 'a', title: 'Só da empresa A', status: 'pending', statusLabel: 'Pendente', detail: 'Pendência A.', readOnly: true }]),
    auditHistory: auditWith(true, [{ actionLabel: 'Ação da empresa A', resultLabel: 'Concluído', actorLabel: 'Operador (a***@***)' }]),
    usage: usageWith([{ key: 'recorded-cost', label: 'Custo registrado', value: 'US$ 0,50', detail: 'Custo A.' }]),
  });
  const b = buildCompanySummary({
    checklist: checklistWith([{ key: 'b', title: 'Só da empresa B', status: 'not-configured', statusLabel: 'Não configurado', detail: 'Pendência B.', readOnly: true }]),
    auditHistory: auditWith(true, [{ actionLabel: 'Ação da empresa B', resultLabel: 'Falhou', actorLabel: 'Serviço automatizado' }]),
    usage: usageWith([{ key: 'recorded-cost', label: 'Custo registrado', value: 'não registrado', detail: 'Sem custo B.' }]),
  });
  const serializedA = JSON.stringify(a);
  const serializedB = JSON.stringify(b);
  assert.equal(serializedA.includes('empresa B'), false);
  assert.equal(serializedB.includes('empresa A'), false);
  assert.equal(a.lines.find((line) => line.key === 'usage-cost').value, 'US$ 0,50');
  assert.equal(b.lines.find((line) => line.key === 'usage-cost').value, 'não registrado');
  assert.deepEqual(a.nextActions.map((action) => action.title), ['Só da empresa A']);
  assert.deepEqual(b.nextActions.map((action) => action.title), ['Só da empresa B']);
});

const issuer = 'https://supabase.wandora.test/auth/v1';
const audience = 'authenticated';
const nowSeconds = 1_800_000_000;
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'summary-test-key', alg: 'ES256', use: 'sig' };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const makeToken = (subject) => {
  const header = encode({ alg: 'ES256', typ: 'JWT', kid: 'summary-test-key' });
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
  generatedAt: '2026-12-29T03:00:00.000Z',
  clients: [],
  companies: [
    {
      id: 'company-1',
      name: 'Wandora',
      prefix: 'WANAA',
      status: 'active',
      packages: ['funcionario-digital', 'elus360'],
      hierarchyObservable: true,
      agents: [{ id: 'ana', name: 'Ana', title: 'Comercial Digital', role: 'ceo', status: 'idle', tokens: { total: 1200 }, costCents: 50 }],
      connectors: [{ id: 'c-1', name: 'ELUS360', status: 'active', enabled: true, source: 'plugin-77616e646f72612e656c75733336302d7631-elus360', installedAgents: 1, askFirstTools: 4 }],
      approvals: [],
      costSummary: { tokensTotal: 1200, costTotalCents: 50, unpricedAgents: 0, openTasks: 1, doneTasks: 2 },
    },
    {
      id: 'company-2',
      name: '28PRO',
      prefix: 'VENA',
      status: 'active',
      packages: ['funcionario-digital'],
      hierarchyObservable: true,
      agents: [{ id: 'bia', name: 'Bia', title: 'Atendimento', role: 'ceo', status: 'idle' }],
      connectors: [],
      approvals: [],
      costSummary: { tokensTotal: 0, costTotalCents: 0, unpricedAgents: 1, openTasks: 0, doneTasks: 0 },
    },
  ],
};

test('rota /office existente expõe companySummary por empresa, isolado, somente leitura, sem rota nova e sem escrita', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-company-summary-'));
  const snapshotFile = join(dir, 'snapshot.json');
  const auditFile = join(dir, 'audit.jsonl');
  const snapshotPayload = JSON.stringify(rawSnapshot);
  const auditPayload = [
    {
      at: '2026-12-29T03:00:00.000Z', action: 'company.plugin', target: { type: 'company', id: 'company-1' },
      actor: { subject: 'op', email: 'aranha.com@gmail.com' }, result: 'ok',
      before: { secret: 'SEGREDO-PAYLOAD' }, summary: 'SEGREDO-SUMMARY',
    },
    {
      at: '2026-12-29T03:10:00.000Z', action: 'company.status', target: { type: 'company', id: 'company-2' },
      actor: { subject: 'outro', email: 'outro@example.com' }, result: 'denied',
    },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n';
  await writeFile(snapshotFile, snapshotPayload);
  await writeFile(auditFile, auditPayload);
  const server = createPlatformAdminServer({ port: 8790, auth, clientsFile: snapshotFile, dataDir: dir });
  const base = await listen(server);
  const operator = makeToken('platform-operator');
  try {
    const page = await (await fetch(`${base}/`)).text();
    for (const marker of [
      'renderCompanySummary', "setAttribute('data-summary-block'", "setAttribute('data-next-action'",
      'Resumo da empresa e próximas ações (somente leitura)', 'Próximas ações', 'somente leitura',
    ]) {
      assert.ok(page.includes(marker), `page missing ${marker}`);
    }
    const script = /<script>([\s\S]*?)<\/script>/.exec(page);
    assert.ok(script);
    assert.doesNotThrow(() => new Script(script[1]));

    const response = await fetch(`${base}/internal/v1/platform/office`, { headers: { authorization: `Bearer ${operator}` } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.companies.length, 2);
    const wandora = body.companies.find((company) => company.id === 'company-1');
    const pro = body.companies.find((company) => company.id === 'company-2');
    assert.ok(wandora);
    assert.ok(pro);
    assert.equal(wandora.companySummary.readOnly, true);
    assert.equal(pro.companySummary.readOnly, true);
    assert.equal(wandora.companySummary.lines.find((line) => line.key === 'last-audit').value, 'Ativou ou desativou um plugin (Concluído)');
    assert.equal(pro.companySummary.lines.find((line) => line.key === 'last-audit').value, 'Alterou a situação da empresa (Recusado)');
    assert.equal(wandora.companySummary.lines.find((line) => line.key === 'usage-cost').value, 'US$ 0,50');
    assert.equal(pro.companySummary.lines.find((line) => line.key === 'usage-cost').value, 'não registrado');
    assert.equal(wandora.companySummary.lines.find((line) => line.key === 'usage-budget').value, 'não configurado');
    assert.equal(pro.companySummary.lines.find((line) => line.key === 'usage-budget').value, 'não configurado');
    assert.equal(JSON.stringify(wandora.companySummary).includes('28PRO'), false);
    assert.equal(JSON.stringify(pro.companySummary).includes('Wandora'), false);
    assert.equal(wandora.companySummary.nextActions.some((action) => action.title.includes('Bia')), false);
    assert.ok(wandora.companySummary.nextActions.length >= 1);
    assert.ok(pro.companySummary.nextActions.length >= 1);
    for (const company of body.companies) {
      assert.deepEqual(Object.keys(company.companySummary).sort(), summaryKeys);
      for (const action of company.companySummary.nextActions) {
        assert.equal(action.readOnly, true);
        assert.equal(action.source, 'checklist');
      }
    }
    const serialized = JSON.stringify(body);
    for (const forbidden of ['SEGREDO', 'aranha.com@gmail.com', 'outro@example.com']) {
      assert.equal(serialized.includes(forbidden), false);
    }

    assert.equal((await fetch(`${base}/internal/v1/platform/office`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${base}/internal/v1/platform/company-summary`)).status, 404);
    assert.equal(await readFile(snapshotFile, 'utf8'), snapshotPayload);
    assert.equal(await readFile(auditFile, 'utf8'), auditPayload);
  } finally { await close(server); }

  const dir2 = await mkdtemp(join(tmpdir(), 'wandora-company-summary-missing-'));
  const snapshot2 = join(dir2, 'snapshot.json');
  await writeFile(snapshot2, snapshotPayload);
  const server2 = createPlatformAdminServer({ port: 8790, auth, clientsFile: snapshot2, dataDir: dir2 });
  const base2 = await listen(server2);
  try {
    const body = await (await fetch(`${base2}/internal/v1/platform/office`, {
      headers: { authorization: `Bearer ${makeToken('platform-operator')}` },
    })).json();
    for (const company of body.companies) {
      assert.equal(company.companySummary.sources.auditHistory, false);
      assert.equal(company.companySummary.lines.find((line) => line.key === 'last-audit').value, 'não registrado');
      assert.equal(company.companySummary.readOnly, true);
    }
  } finally { await close(server2); }
});
