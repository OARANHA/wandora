import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Script } from 'node:vm';
import { readAuditStrict } from '../src/audit.mjs';
import { buildCompanyAuditHistory, maskAuditActor } from '../src/company-audit-history.mjs';
import { createPlatformAdminServer } from '../src/server.mjs';

const company = {
  id: 'company-1',
  name: 'Wandora',
  agents: [{ id: 'ana', name: 'Ana', role: 'ceo', status: 'idle' }],
  approvals: [{ id: 'ap-1', title: 'Atualizar lead', type: 'crm_write', status: 'pending' }],
};

const readable = (entries) => ({ readable: true, entries });

test('histórico por empresa filtra pelo vínculo da empresa, ordena do mais recente e usa allowlist estrita de campos', () => {
  const source = readable([
    {
      at: '2026-12-29T01:00:00Z', action: 'company.status', target: { type: 'company', id: 'company-1' },
      actor: { subject: 'op', email: 'aranha.com@gmail.com' }, result: 'ok',
      before: { secret: 'SEGREDO-PAYLOAD' }, summary: 'SEGREDO-SUMMARY', error: 'SEGREDO-ERRO',
    },
    {
      at: '2026-12-29T02:00:00Z', action: 'agent.model', target: { type: 'agent', id: 'ana' },
      actor: { subject: 'atlas-service-token', serviceToken: true }, result: 'ok',
    },
    {
      at: '2026-12-29T03:00:00Z', action: 'approval.reject', target: { type: 'approval', id: 'ap-1' },
      actor: { subject: 'teste', email: 'qa@t.test' }, result: 'error',
    },
    {
      at: '2026-12-29T04:00:00Z', action: 'company.status', target: { type: 'company', id: 'company-2' },
      actor: { subject: 'outro', email: 'outro@example.com' }, result: 'ok',
    },
    {
      at: '2026-12-29T05:00:00Z', action: 'service-token.office.read', target: { type: 'platform-admin-route', method: 'GET', path: '/office' },
      actor: { subject: 'atlas-service-token', serviceToken: true }, result: 'ok',
    },
  ]);
  const view = buildCompanyAuditHistory({ company, auditSource: source });
  assert.equal(view.readOnly, true);
  assert.equal(view.available, true);
  assert.equal(view.status, 'available');
  assert.equal(view.count, 3);
  assert.deepEqual(view.items.map((item) => item.actionLabel), [
    'Recusou uma escrita pendente',
    'Trocou o modelo da funcionária Ana',
    'Alterou a situação da empresa',
  ]);
  assert.deepEqual(view.items.map((item) => item.resultLabel), ['Falhou', 'Concluído', 'Concluído']);
  assert.deepEqual(view.items.map((item) => item.actorLabel), [
    'Conta de teste (q***@***)',
    'Serviço automatizado',
    'Operador (a***@***)',
  ]);
  assert.deepEqual(view.items.map((item) => item.at), [
    '2026-12-29T03:00:00.000Z', '2026-12-29T02:00:00.000Z', '2026-12-29T01:00:00.000Z',
  ]);
  for (const item of view.items) {
    assert.deepEqual(Object.keys(item).sort(), ['actionLabel', 'actorLabel', 'at', 'resultLabel']);
  }
  const serialized = JSON.stringify(view);
  for (const forbidden of ['SEGREDO', 'aranha.com@gmail.com', 'qa@t.test', 'outro@example.com', 'atlas-service-token', 'before', 'after', 'summary', 'error']) {
    assert.equal(serialized.includes(forbidden), false, `histórico não pode expor ${forbidden}`);
  }
});

test('histórico falha fechado quando a fonte está ilegível e nunca inventa ações ou ator', () => {
  for (const auditSource of [null, undefined, {}, { readable: false, entries: [] }, { readable: true, entries: null }]) {
    const view = buildCompanyAuditHistory({ company, auditSource });
    assert.equal(view.available, false);
    assert.equal(view.status, 'unavailable');
    assert.equal(view.message, 'Histórico indisponível');
    assert.deepEqual(view.items, []);
    assert.equal(view.count, 0);
  }
  const empty = buildCompanyAuditHistory({ company, auditSource: readable([]) });
  assert.equal(empty.available, true);
  assert.equal(empty.status, 'empty');
  assert.equal(empty.message, 'Nenhuma ação registrada para esta empresa ainda.');
  assert.deepEqual(empty.items, []);

  const unknown = buildCompanyAuditHistory({
    company,
    auditSource: readable([
      { at: 'não-é-data', action: 'acao.desconhecida', target: { type: 'company', id: 'company-1' }, actor: { subject: 'x' }, result: 'qualquer' },
      { at: '2026-12-29T00:00:00Z', action: 'company.package', target: { type: 'company', id: 'company-1' }, actor: { email: 'sem-formato' }, result: 'denied' },
    ]),
  });
  assert.equal(unknown.items.length, 2);
  assert.equal(unknown.items[0].at, '2026-12-29T00:00:00.000Z');
  assert.equal(unknown.items[0].actionLabel, 'Aplicou um pacote em modo teste');
  assert.equal(unknown.items[0].resultLabel, 'Recusado');
  assert.equal(unknown.items[0].actorLabel, 'Ator não identificado');
  assert.equal(unknown.items[1].at, null);
  assert.equal(unknown.items[1].actionLabel, 'Ação de controle registrada');
  assert.equal(unknown.items[1].resultLabel, 'Resultado não informado');
  assert.equal(unknown.items[1].actorLabel, 'Ator não identificado');
  assert.equal(JSON.stringify(unknown).includes('acao.desconhecida'), false);
  assert.equal(maskAuditActor(null).actorLabel, 'Ator não identificado');
});

test('readAuditStrict projeta apenas campos allowlistados e falha fechado em arquivo ausente ou corrompido', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-audit-strict-'));
  const missing = await readAuditStrict(join(dir, 'missing.jsonl'));
  assert.deepEqual(missing, { readable: false, entries: [] });

  const bad = join(dir, 'bad.jsonl');
  await writeFile(bad, `${JSON.stringify({ at: '2026-12-29T00:00:00Z', action: 'x' })}\n{quebrado\n`);
  assert.deepEqual(await readAuditStrict(bad), { readable: false, entries: [] });

  const good = join(dir, 'good.jsonl');
  const raw = `${JSON.stringify({
    id: 'id-1', at: '2026-12-29T00:00:00Z', action: 'company.status', result: 'ok',
    actor: { subject: 'op', email: 'aranha.com@gmail.com' },
    target: { type: 'company', id: 'company-1', plugin: 'ELUS360' },
    summary: 'SEGREDO-SUMMARY', before: { secret: 'SEGREDO' }, after: { token: 'SEGREDO' }, error: 'SEGREDO',
  })}\n`;
  await writeFile(good, raw);
  const result = await readAuditStrict(good);
  assert.equal(result.readable, true);
  assert.equal(result.entries.length, 1);
  assert.deepEqual(Object.keys(result.entries[0]).sort(), ['action', 'actor', 'at', 'result', 'target']);
  assert.deepEqual(Object.keys(result.entries[0].actor).sort(), ['email', 'serviceToken', 'subject']);
  assert.deepEqual(Object.keys(result.entries[0].target).sort(), ['id', 'type']);
  assert.equal(JSON.stringify(result).includes('SEGREDO'), false);
  assert.equal(JSON.stringify(result).includes('ELUS360'), false);
});

const issuer = 'https://supabase.wandora.test/auth/v1';
const audience = 'authenticated';
const nowSeconds = 1_800_000_000;
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'audit-test-key', alg: 'ES256', use: 'sig' };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const makeToken = (subject) => {
  const header = encode({ alg: 'ES256', typ: 'JWT', kid: 'audit-test-key' });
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
    id: 'company-1',
    name: 'Wandora',
    prefix: 'WANAA',
    status: 'active',
    packages: ['funcionario-digital', 'elus360'],
    hierarchyObservable: true,
    agents: [{ id: 'ana', name: 'Ana', title: 'Comercial Digital', role: 'ceo', status: 'idle' }],
    connectors: [],
    approvals: [{ id: 'ap-1', title: 'Atualizar lead', type: 'crm_write', status: 'pending' }],
    costSummary: { tokensTotal: 1200, costTotalCents: 50, unpricedAgents: 1, openTasks: 1, doneTasks: 2 },
  }],
};

test('rota /office existente expõe companyAuditHistory somente leitura e falha fechado sem fonte legível', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-company-audit-'));
  const snapshotFile = join(dir, 'snapshot.json');
  const auditFile = join(dir, 'audit.jsonl');
  const snapshotPayload = JSON.stringify(rawSnapshot);
  const auditPayload = [
    {
      at: '2026-12-29T01:00:00.000Z', action: 'company.plugin', target: { type: 'company', id: 'company-1' },
      actor: { subject: 'op', email: 'aranha.com@gmail.com' }, result: 'ok',
      before: { secret: 'SEGREDO-PAYLOAD' }, after: { token: 'SEGREDO-TOKEN' }, summary: 'SEGREDO-SUMMARY', error: 'SEGREDO-ERRO',
    },
    {
      at: '2026-12-29T02:00:00.000Z', action: 'company.status', target: { type: 'company', id: 'company-2' },
      actor: { subject: 'outro', email: 'outro@example.com' }, result: 'ok',
    },
    {
      at: '2026-12-29T03:00:00.000Z', action: 'service-token.office.read', target: { type: 'platform-admin-route', method: 'GET', path: '/office' },
      actor: { subject: 'atlas-service-token', serviceToken: true }, result: 'ok',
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
      'renderCompanyAuditHistory', "setAttribute('data-audit-history-block'", "setAttribute('data-audit-item'",
      'Histórico de auditoria (somente leitura)', 'Histórico indisponível', 'data-audit-result',
    ]) {
      assert.ok(page.includes(marker), `page missing ${marker}`);
    }
    const script = /<script>([\s\S]*?)<\/script>/.exec(page);
    assert.ok(script);
    assert.doesNotThrow(() => new Script(script[1]));

    const response = await fetch(`${base}/internal/v1/platform/office`, { headers: { authorization: `Bearer ${operator}` } });
    assert.equal(response.status, 200);
    const body = await response.json();
    const history = body.companies[0].companyAuditHistory;
    assert.equal(history.readOnly, true);
    assert.equal(history.available, true);
    assert.equal(history.count, 1);
    assert.equal(history.items[0].actionLabel, 'Ativou ou desativou um plugin');
    assert.equal(history.items[0].actorLabel, 'Operador (a***@***)');
    assert.equal(history.items[0].resultLabel, 'Concluído');
    const serialized = JSON.stringify(body);
    for (const forbidden of ['SEGREDO', 'aranha.com@gmail.com', 'outro@example.com', 'atlas-service-token']) {
      assert.equal(serialized.includes(forbidden), false);
    }

    assert.equal((await fetch(`${base}/internal/v1/platform/office`, { method: 'POST' })).status, 405);
    assert.equal((await fetch(`${base}/internal/v1/platform/company-audit-history`)).status, 404);
    assert.equal(await readFile(snapshotFile, 'utf8'), snapshotPayload);
    assert.equal(await readFile(auditFile, 'utf8'), auditPayload);
  } finally { await close(server); }

  const dir2 = await mkdtemp(join(tmpdir(), 'wandora-company-audit-missing-'));
  const snapshot2 = join(dir2, 'snapshot.json');
  await writeFile(snapshot2, snapshotPayload);
  const server2 = createPlatformAdminServer({ port: 8790, auth, clientsFile: snapshot2, dataDir: dir2 });
  const base2 = await listen(server2);
  try {
    const body = await (await fetch(`${base2}/internal/v1/platform/office`, {
      headers: { authorization: `Bearer ${makeToken('platform-operator')}` },
    })).json();
    const history = body.companies[0].companyAuditHistory;
    assert.equal(history.available, false);
    assert.equal(history.status, 'unavailable');
    assert.equal(history.message, 'Histórico indisponível');
    assert.deepEqual(history.items, []);
  } finally { await close(server2); }
});
