import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { promisify } from 'node:util';
import { readAudit } from '../src/audit.mjs';
import {
  applyElus360JournalReconciliation,
  planElus360JournalReconciliation,
} from '../src/elus360-reconcile.mjs';
import { ELUS360_SLUG } from '../src/packages.mjs';

const execFileAsync = promisify(execFile);
const CLI_SCRIPT = fileURLToPath(new URL('../scripts/reconcile-elus360-journal.mjs', import.meta.url));
const NOW = new Date('2026-12-28T12:00:00.000Z');
const ACTOR = { subject: 'sub-aranha', email: 'aranha@example.com' };
const COMPANIES = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555',
];
const [A, B, C, D, E] = COMPANIES;
const CONN_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONN_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CONN_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CONN_D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function event(companyId, connectionId, status, updatedAt) {
  return {
    status: 'processed',
    companyId,
    activation: { status, companyId, connectionId, source: 'office-toggle' },
    updatedAt,
  };
}

function seedDocument() {
  return {
    version: 1,
    events: {
      evt_a_off: event(A, CONN_A, 'deactivated', '2026-12-27T10:00:00.000Z'),
      evt_b_on: event(B, CONN_B, 'activated', '2026-12-27T10:00:00.000Z'),
      evt_c_on: event(C, CONN_C, 'already_active', '2026-12-27T10:00:00.000Z'),
    },
    invites: { [A]: { status: 'sent', emailHash: 'synthetic-hash' } },
    provisioning: { 'request-1': { status: 'completed', organizationId: '00000000-0000-4000-8000-0000000000a1' } },
  };
}

function liveConnections() {
  return {
    [A]: [{ id: CONN_A, name: 'ELUS360', status: 'active', enabled: true, config: { sourceTemplateKey: ELUS360_SLUG } }],
    [B]: [{ id: CONN_B, name: 'ELUS360', status: 'active', enabled: false, config: { sourceTemplateKey: ELUS360_SLUG } }],
    [C]: [{ id: CONN_C, name: 'ELUS360', status: 'active', enabled: true, config: { sourceTemplateKey: ELUS360_SLUG } }],
    [D]: [{ id: CONN_D, name: 'ELUS360', status: 'active', enabled: false, config: { sourceTemplateKey: ELUS360_SLUG } }],
    [E]: [{ id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', name: 'Outro', status: 'active', enabled: true, config: { sourceTemplateKey: 'google-calendar' } }],
  };
}

function mockFetch({ companies = COMPANIES.map((id) => ({ id, status: 'active' })), connections = liveConnections() } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET' });
    const path = new URL(String(url)).pathname;
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    if (path === '/api/companies') return json(companies);
    const match = /^\/api\/companies\/([^/]+)\/tools\/connections$/.exec(path);
    if (match) return json({ connections: connections[match[1]] ?? [] });
    return json({ error: 'not found' }, 404);
  };
  return { fetchImpl, calls };
}

async function writeJournal(dir, value = seedDocument()) {
  const file = join(dir, 'activation-state.json');
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  return file;
}

async function planFor(stateFile, fetchImpl) {
  return planElus360JournalReconciliation({
    apiBase: 'http://paperclip.test',
    token: 'operator-token-test',
    stateFile,
    fetchImpl,
    now: () => NOW,
  });
}

test('dry-run lista divergências nos dois sentidos e não grava journal nem auditoria', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-reconcile-dry-'));
  const stateFile = await writeJournal(dir);
  const auditFile = join(dir, 'audit.jsonl');
  const original = await readFile(stateFile, 'utf8');
  const { fetchImpl, calls } = mockFetch();

  const plan = await planFor(stateFile, fetchImpl);
  assert.equal(plan.summary.companiesChecked, 5);
  assert.equal(plan.summary.toActivate, 1);
  assert.equal(plan.summary.toDeactivate, 1);
  assert.equal(plan.summary.blocked, 0);
  assert.equal(plan.summary.aligned, 3);
  assert.equal(plan.summary.divergences, 2);
  const byCompany = new Map(plan.divergences.map((item) => [item.companyId, item]));
  assert.equal(byCompany.get(A).action, 'activate');
  assert.equal(byCompany.get(A).connectionId, CONN_A);
  assert.equal(byCompany.get(A).journalState, 'inactive');
  assert.equal(byCompany.get(A).reason, 'live-enabled-journal-inactive');
  assert.equal(byCompany.get(B).action, 'deactivate');
  assert.equal(byCompany.get(B).connectionId, CONN_B);
  assert.equal(byCompany.get(B).journalState, 'active');
  assert.equal(byCompany.get(B).reason, 'live-disabled-journal-active');
  assert.equal(await readFile(stateFile, 'utf8'), original);
  await assert.rejects(() => stat(auditFile), { code: 'ENOENT' });
  assert.equal(calls.every((call) => call.method === 'GET'), true);
});

test('CLI sem --apply é dry-run por padrão e não altera o journal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-reconcile-cli-'));
  const stateFile = await writeJournal(dir);
  const original = await readFile(stateFile, 'utf8');
  const server = createServer((request, response) => {
    if (request.method !== 'GET') {
      response.writeHead(405, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'method-not-allowed' }));
      return;
    }
    if (request.url === '/api/companies') {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(COMPANIES.map((id) => ({ id, status: 'active' }))));
      return;
    }
    const match = /^\/api\/companies\/([^/]+)\/tools\/connections$/.exec(request.url ?? '');
    if (match) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ connections: liveConnections()[match[1]] ?? [] }));
      return;
    }
    response.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'not-found' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const apiBase = `http://127.0.0.1:${address.port}`;
  const authFile = join(dir, 'auth.json');
  await writeFile(authFile, JSON.stringify({ credentials: { [apiBase]: { token: 'operator-token-test' } } }), { mode: 0o600 });
  try {
    const { stdout } = await execFileAsync(process.execPath, [CLI_SCRIPT, '--api-base', apiBase, '--auth-file', authFile, '--state-file', stateFile]);
    const output = JSON.parse(stdout);
    assert.equal(output.mode, 'dry-run');
    assert.equal(output.summary.toActivate, 1);
    assert.equal(output.summary.toDeactivate, 1);
    assert.equal(output.applied, undefined);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.equal(await readFile(stateFile, 'utf8'), original);
  await assert.rejects(() => stat(join(dir, 'audit.jsonl')), { code: 'ENOENT' });
});

test('apply grava eventos source=reconcile auditados, atômicos e idempotentes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-reconcile-apply-'));
  const stateFile = await writeJournal(dir);
  const auditFile = join(dir, 'audit.jsonl');
  const { fetchImpl, calls } = mockFetch();
  const plan = await planFor(stateFile, fetchImpl);

  const first = await applyElus360JournalReconciliation({
    plan, stateFile, auditFile, actor: ACTOR, now: () => NOW,
  });
  assert.equal(first.appliedCount, 2);
  const journal = JSON.parse(await readFile(stateFile, 'utf8'));
  assert.deepEqual(journal.invites, seedDocument().invites);
  assert.deepEqual(journal.provisioning, seedDocument().provisioning);
  assert.deepEqual(journal.events.evt_a_off, seedDocument().events.evt_a_off);
  assert.deepEqual(journal.events.evt_b_on, seedDocument().events.evt_b_on);
  const appliedEvents = first.applied.map((item) => journal.events[item.journalEventId]);
  assert.equal(appliedEvents.every((item) => item.status === 'processed'), true);
  assert.equal(appliedEvents.every((item) => item.activation.source === 'reconcile'), true);
  assert.equal(first.applied.every((item) => item.journalEventId.startsWith('reconcile_')), true);
  assert.equal(first.applied.find((item) => item.companyId === A).activationStatus, 'activated');
  assert.equal(first.applied.find((item) => item.companyId === A).enabled, true);
  assert.equal(first.applied.find((item) => item.companyId === B).activationStatus, 'deactivated');
  assert.equal(first.applied.find((item) => item.companyId === B).enabled, false);
  if (process.platform !== 'win32') {
    assert.equal((await stat(stateFile)).mode & 0o777, 0o600);
    assert.equal((await stat(auditFile)).mode & 0o777, 0o600);
  }
  assert.equal((await readdir(dir)).some((name) => name.includes('.tmp-')), false);

  const audits = await readAudit(auditFile);
  assert.equal(audits.length, 2);
  assert.equal(audits.every((entry) => entry.action === 'company.plugin.reconcile' && entry.result === 'ok'), true);
  assert.equal(audits.every((entry) => entry.actor.subject === ACTOR.subject && entry.actor.email === ACTOR.email), true);
  assert.equal(audits.every((entry) => entry.after.source === 'reconcile' && entry.after.journalEventId.startsWith('reconcile_')), true);
  assert.equal(calls.every((call) => call.method === 'GET'), true);

  const before = await readFile(stateFile, 'utf8');
  const auditBefore = await readFile(auditFile, 'utf8');
  const secondPlan = await planFor(stateFile, fetchImpl);
  assert.equal(secondPlan.summary.divergences, 0);
  assert.equal(secondPlan.summary.aligned, 5);
  const second = await applyElus360JournalReconciliation({
    plan: secondPlan, stateFile, auditFile, actor: ACTOR, now: () => NOW,
  });
  assert.equal(second.appliedCount, 0);
  assert.equal(await readFile(stateFile, 'utf8'), before);
  assert.equal(await readFile(auditFile, 'utf8'), auditBefore);
});

test('journal inválido, ambíguo ou ausente falha fechado antes de qualquer escrita', async () => {
  const cases = [
    ['{broken', 'elus360-journal-invalid-json'],
    [JSON.stringify({ version: 1, events: [] }), 'elus360-journal-invalid-shape'],
    [JSON.stringify({
      version: 1,
      events: {
        bad: {
          status: 'processed', companyId: A,
          activation: { status: 'unknown', companyId: A, connectionId: CONN_A },
          updatedAt: '2026-12-27T10:00:00.000Z',
        },
      },
    }), 'elus360-journal-status-unknown'],
    [JSON.stringify({
      version: 1,
      events: {
        first: event(A, CONN_A, 'activated', '2026-12-27T10:00:00.000Z'),
        second: event(A, CONN_A, 'deactivated', '2026-12-27T10:00:00.000Z'),
      },
    }), 'elus360-journal-state-ambiguous'],
  ];
  for (const [raw, code] of cases) {
    const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-reconcile-invalid-'));
    const stateFile = join(dir, 'activation-state.json');
    await writeFile(stateFile, raw);
    let called = false;
    await assert.rejects(
      () => planFor(stateFile, async () => { called = true; throw new Error('should not fetch'); }),
      (error) => error.code === code,
    );
    assert.equal(called, false);
    assert.equal(await readFile(stateFile, 'utf8'), raw);
    await assert.rejects(() => stat(join(dir, 'audit.jsonl')), { code: 'ENOENT' });
  }
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-reconcile-missing-'));
  await assert.rejects(
    () => planFor(join(dir, 'missing.json'), async () => { throw new Error('should not fetch'); }),
    (error) => error.code === 'elus360-journal-unreadable',
  );
});

test('ambiguidade no estado vivo bloqueia o plano e o apply sem tocar no journal ou auditoria', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-reconcile-ambiguous-'));
  const stateFile = await writeJournal(dir, {
    version: 1,
    events: {
      evt_e_on: event(E, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'activated', '2026-12-27T10:00:00.000Z'),
      evt_z_on: event('99999999-9999-4999-8999-999999999999', '99999999-9999-4999-8999-999999999999', 'activated', '2026-12-27T10:00:00.000Z'),
    },
  });
  const connections = liveConnections();
  connections[A] = [
    { id: CONN_A, name: 'ELUS360', status: 'active', enabled: true, config: { sourceTemplateKey: ELUS360_SLUG } },
    { id: '11111111-1111-4111-8111-111111111111', name: 'ELUS360', status: 'active', enabled: true, config: { sourceTemplateKey: ELUS360_SLUG } },
  ];
  connections[C] = [{ id: CONN_C, name: 'ELUS360', status: 'active', enabled: false, config: { sourceTemplateKey: ELUS360_SLUG } }];
  connections[E] = [];
  const { fetchImpl } = mockFetch({ connections });
  const original = await readFile(stateFile, 'utf8');
  const plan = await planFor(stateFile, fetchImpl);
  const reasons = plan.divergences.map((item) => item.reason).sort();
  assert.deepEqual(reasons, [
    'journal-active-without-live-connection',
    'journal-company-not-found',
    'multiple-elus360-connections',
  ]);
  assert.equal(plan.summary.blocked, 3);
  assert.equal(plan.divergences.every((item) => item.action === 'blocked'), true);
  await assert.rejects(
    () => applyElus360JournalReconciliation({
      plan, stateFile, auditFile: join(dir, 'audit.jsonl'), actor: ACTOR, now: () => NOW,
    }),
    (error) => error.code === 'elus360-reconcile-ambiguous',
  );
  assert.equal(await readFile(stateFile, 'utf8'), original);
  await assert.rejects(() => stat(join(dir, 'audit.jsonl')), { code: 'ENOENT' });
});

test('apply exige auditoria e ator válidos e falha fechado sem escrita', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-reconcile-actor-'));
  const stateFile = await writeJournal(dir);
  const { fetchImpl } = mockFetch();
  const plan = await planFor(stateFile, fetchImpl);
  const original = await readFile(stateFile, 'utf8');
  const auditFile = join(dir, 'audit.jsonl');
  await assert.rejects(
    () => applyElus360JournalReconciliation({ plan, stateFile, auditFile: undefined, actor: ACTOR, now: () => NOW }),
    (error) => error.code === 'elus360-reconcile-audit-not-configured',
  );
  await assert.rejects(
    () => applyElus360JournalReconciliation({ plan, stateFile, auditFile, actor: { subject: 'only-subject' }, now: () => NOW }),
    (error) => error.code === 'elus360-reconcile-actor-invalid',
  );
  assert.equal(await readFile(stateFile, 'utf8'), original);
  await assert.rejects(() => stat(auditFile), { code: 'ENOENT' });
});
