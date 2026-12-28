import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ELUS360_SLUG } from '../src/packages.mjs';
import {
  buildElus360ReconciliationPlan,
  collectPaperclipElus360LiveState,
  Elus360ReconcileError,
  parseElus360JournalStates,
  reconcileElus360Journal,
} from '../src/elus360-reconcile.mjs';

const COMPANY_NO_EVENT = 'b98e1128-54df-42ce-ac38-823162af3741';
const COMPANY_ACTIVE_DISABLED = '11111111-1111-4111-8111-111111111111';
const COMPANY_INACTIVE_ENABLED = '22222222-2222-4222-8222-222222222222';
const COMPANY_SYNC = '33333333-3333-4333-8333-333333333333';
const CONN_1 = 'c17e0305-cae9-4106-878d-cae359b7aaf2';
const CONN_2 = 'c27e0305-cae9-4106-878d-cae359b7aaf2';
const CONN_3 = 'c37e0305-cae9-4106-878d-cae359b7aaf2';
const CONN_4 = 'c47e0305-cae9-4106-878d-cae359b7aaf2';
const ACTOR = { subject: 'sub-aranha', email: 'aranha@example.com' };
const NOW = new Date('2026-12-28T21:00:00.000Z');

function seedDocument() {
  return {
    version: 1,
    events: {
      evt_active_disabled: {
        status: 'processed',
        companyId: COMPANY_ACTIVE_DISABLED,
        activation: {
          status: 'activated',
          companyId: COMPANY_ACTIVE_DISABLED,
          connectionId: CONN_2,
          source: 'office-toggle',
        },
        updatedAt: '2026-12-27T10:00:00.000Z',
      },
      evt_inactive_enabled: {
        status: 'processed',
        companyId: COMPANY_INACTIVE_ENABLED,
        activation: {
          status: 'deactivated',
          companyId: COMPANY_INACTIVE_ENABLED,
          connectionId: CONN_3,
          source: 'office-toggle',
        },
        updatedAt: '2026-12-27T11:00:00.000Z',
      },
      evt_sync: {
        status: 'processed',
        companyId: COMPANY_SYNC,
        activation: {
          status: 'activated',
          companyId: COMPANY_SYNC,
          connectionId: CONN_4,
          source: 'activation-webhook',
        },
        updatedAt: '2026-12-27T12:00:00.000Z',
      },
    },
    invites: { [COMPANY_NO_EVENT]: { status: 'sent', emailHash: 'synthetic-hash' } },
    provisioning: { 'request-1': { status: 'completed', organizationId: '00000000-0000-4000-8000-0000000000a1' } },
  };
}

function liveSeed() {
  return [
    { companyId: COMPANY_NO_EVENT, companyStatus: 'active', exists: true, connectionId: CONN_1, enabled: true, problem: null },
    { companyId: COMPANY_ACTIVE_DISABLED, companyStatus: 'active', exists: true, connectionId: CONN_2, enabled: false, problem: null },
    { companyId: COMPANY_INACTIVE_ENABLED, companyStatus: 'active', exists: true, connectionId: CONN_3, enabled: true, problem: null },
    { companyId: COMPANY_SYNC, companyStatus: 'active', exists: true, connectionId: CONN_4, enabled: true, problem: null },
  ];
}

async function seedJournal(dir) {
  const file = join(dir, 'activation-state.json');
  await writeFile(file, `${JSON.stringify(seedDocument(), null, 2)}\n`, { mode: 0o600 });
  return file;
}

test('dry-run lists the three divergence directions and never writes journal or audit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-reconcile-dry-'));
  const file = await seedJournal(dir);
  const auditFile = join(dir, 'audit.jsonl');
  const before = await readFile(file, 'utf8');
  const beforeStat = await stat(file);

  const result = await reconcileElus360Journal({
    filePath: file,
    liveCompanies: liveSeed(),
    mode: 'dry-run',
    actor: ACTOR,
    auditFile,
    now: () => NOW,
  });

  assert.equal(result.mode, 'dry-run');
  assert.equal(result.summary.divergences, 3);
  assert.equal(result.summary.ambiguities, 0);
  assert.deepEqual(result.applied, []);
  assert.deepEqual(result.divergences.map((item) => item.type).sort(), [
    'enabled_without_journal_event',
    'journal_active_live_disabled',
    'journal_inactive_live_enabled',
  ]);
  assert.equal(await readFile(file, 'utf8'), before);
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal((await stat(file)).mtimeMs, beforeStat.mtimeMs);
  assert.deepEqual(await readdir(dir), ['activation-state.json']);
});

test('apply records processed reconcile events with actor/timestamp and is idempotent', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-reconcile-apply-'));
  const file = await seedJournal(dir);
  const auditFile = join(dir, 'audit.jsonl');

  const first = await reconcileElus360Journal({
    filePath: file,
    liveCompanies: liveSeed(),
    mode: 'apply',
    actor: ACTOR,
    auditFile,
    now: () => NOW,
  });

  assert.equal(first.applied.length, 3);
  const document = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(document.invites, seedDocument().invites);
  assert.deepEqual(document.provisioning, seedDocument().provisioning);
  assert.deepEqual(document.events.evt_active_disabled, seedDocument().events.evt_active_disabled);
  assert.equal(Object.keys(document.events).length, 6);
  for (const applied of first.applied) {
    const event = document.events[applied.eventId];
    assert.equal(event.status, 'processed');
    assert.equal(event.companyId, applied.companyId);
    assert.equal(event.activation.companyId, applied.companyId);
    assert.equal(event.activation.connectionId, applied.connectionId);
    assert.equal(event.activation.source, 'reconcile');
    assert.equal(event.updatedAt, NOW.toISOString());
  }
  const byCompany = new Map(Object.values(document.events).map((event) => [event.companyId, event]));
  assert.equal(byCompany.get(COMPANY_NO_EVENT).activation.status, 'already_active');
  assert.equal(byCompany.get(COMPANY_ACTIVE_DISABLED).activation.status, 'deactivated');
  assert.equal(byCompany.get(COMPANY_INACTIVE_ENABLED).activation.status, 'already_active');
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal((await readdir(dir)).some((name) => name.includes('.tmp-')), false);

  const auditLines = (await readFile(auditFile, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(auditLines.length, 3);
  for (const entry of auditLines) {
    assert.equal(entry.action, 'elus360.journal.reconcile');
    assert.deepEqual(entry.actor, ACTOR);
    assert.equal(entry.at, NOW.toISOString());
    assert.equal(entry.after.source, 'reconcile');
    assert.equal(entry.result, 'ok');
    assert.equal(typeof entry.after.journalEventId, 'string');
  }
  if (process.platform !== 'win32') assert.equal((await stat(auditFile)).mode & 0o777, 0o600);

  const states = parseElus360JournalStates(await readFile(file, 'utf8'));
  assert.equal(states.get(COMPANY_NO_EVENT), 'active');
  assert.equal(states.get(COMPANY_ACTIVE_DISABLED), 'inactive');
  assert.equal(states.get(COMPANY_INACTIVE_ENABLED), 'active');

  const snapshot = await readFile(file, 'utf8');
  const second = await reconcileElus360Journal({
    filePath: file,
    liveCompanies: liveSeed(),
    mode: 'apply',
    actor: ACTOR,
    auditFile,
    now: () => new Date('2026-12-28T22:00:00.000Z'),
  });
  assert.equal(second.applied.length, 0);
  assert.equal(second.summary.divergences, 0);
  assert.equal(await readFile(file, 'utf8'), snapshot);
  assert.equal((await readFile(auditFile, 'utf8')).trim().split('\n').length, 3);
});

test('invalid journal and ambiguity fail closed without any write', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-reconcile-invalid-'));
  const file = join(dir, 'activation-state.json');
  const auditFile = join(dir, 'audit.jsonl');
  await writeFile(file, '{invalid json', { mode: 0o600 });

  await assert.rejects(
    () => reconcileElus360Journal({ filePath: file, liveCompanies: liveSeed(), mode: 'dry-run' }),
    (error) => error instanceof Elus360ReconcileError && error.code === 'elus360-journal-invalid-json',
  );
  await assert.rejects(
    () => reconcileElus360Journal({ filePath: file, liveCompanies: liveSeed(), mode: 'apply', actor: ACTOR, auditFile }),
    (error) => error instanceof Elus360ReconcileError && error.code === 'elus360-journal-invalid-json',
  );
  assert.equal(await readFile(file, 'utf8'), '{invalid json');
  assert.deepEqual(await readdir(dir), ['activation-state.json']);

  const tieDocument = seedDocument();
  tieDocument.events.evt_tie = {
    status: 'processed',
    companyId: COMPANY_ACTIVE_DISABLED,
    activation: {
      status: 'deactivated',
      companyId: COMPANY_ACTIVE_DISABLED,
      connectionId: CONN_2,
      source: 'office-toggle',
    },
    updatedAt: '2026-12-27T10:00:00.000Z',
  };
  const tieRaw = `${JSON.stringify(tieDocument, null, 2)}\n`;
  await writeFile(file, tieRaw, { mode: 0o600 });
  const tiePlan = buildElus360ReconciliationPlan({ journalRaw: tieRaw, liveCompanies: liveSeed() });
  assert.equal(tiePlan.ambiguities.some((item) => item.type === 'journal-ambiguous' && item.companyId === COMPANY_ACTIVE_DISABLED), true);

  await assert.rejects(
    () => reconcileElus360Journal({ filePath: file, liveCompanies: liveSeed(), mode: 'apply', actor: ACTOR, auditFile }),
    (error) => error instanceof Elus360ReconcileError && error.code === 'elus360-reconcile-ambiguous',
  );
  assert.equal(await readFile(file, 'utf8'), tieRaw);
  assert.deepEqual(await readdir(dir), ['activation-state.json']);

  const liveAmbiguous = liveSeed();
  liveAmbiguous[0].problem = 'multiple-elus360-connections';
  const plan = buildElus360ReconciliationPlan({ journalRaw: tieRaw.replace('"updatedAt": "2026-12-27T10:00:00.000Z"', '"updatedAt": "2026-12-27T09:00:00.000Z"'), liveCompanies: liveAmbiguous });
  assert.equal(plan.ambiguities.some((item) => item.type === 'live-ambiguous' && item.companyId === COMPANY_NO_EVENT), true);
});

test('parser rejects invalid shapes but keeps ordering by updatedAt and never turns deactivated active', () => {
  const base = seedDocument();
  const states = parseElus360JournalStates(JSON.stringify(base));
  assert.equal(states.get(COMPANY_ACTIVE_DISABLED), 'active');
  assert.equal(states.get(COMPANY_INACTIVE_ENABLED), 'inactive');
  assert.equal(states.get(COMPANY_SYNC), 'active');

  const later = seedDocument();
  later.events.evt_later = {
    status: 'processed',
    companyId: COMPANY_ACTIVE_DISABLED,
    activation: {
      status: 'deactivated',
      companyId: COMPANY_ACTIVE_DISABLED,
      connectionId: CONN_2,
      source: 'office-toggle',
    },
    updatedAt: '2026-12-27T13:00:00.000Z',
  };
  assert.equal(parseElus360JournalStates(JSON.stringify(later)).get(COMPANY_ACTIVE_DISABLED), 'inactive');

  assert.throws(() => parseElus360JournalStates('[]'), (error) => error.code === 'elus360-journal-invalid-shape');
  assert.equal(parseElus360JournalStates(JSON.stringify({ version: 1, events: {} })).get(COMPANY_NO_EVENT), undefined);
});

test('live collector reads Paperclip connections fail-closed and filters archived/other plugins', async () => {
  const twoCompanies = [
    { id: COMPANY_NO_EVENT, status: 'active' },
    { id: COMPANY_SYNC, status: 'active' },
  ];
  const mockFetch = async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === '/api/companies') return new Response(JSON.stringify(twoCompanies), { status: 200 });
    if (path === `/api/companies/${COMPANY_NO_EVENT}/tools/connections`) {
      return new Response(JSON.stringify({
        connections: [
          { id: CONN_1, status: 'active', enabled: true, config: { sourceTemplateKey: ELUS360_SLUG } },
          { id: CONN_2, status: 'archived', enabled: true, config: { sourceTemplateKey: ELUS360_SLUG } },
          { id: CONN_3, status: 'active', enabled: true, config: { sourceTemplateKey: 'other-plugin' } },
        ],
      }), { status: 200 });
    }
    if (path === `/api/companies/${COMPANY_SYNC}/tools/connections`) {
      return new Response(JSON.stringify({
        connections: [
          { id: CONN_4, status: 'active', enabled: true, config: { sourceTemplateKey: ELUS360_SLUG } },
        ],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: 'not-found' }), { status: 404 });
  };
  const live = await collectPaperclipElus360LiveState({
    apiBase: 'http://paperclip.test',
    token: 'operator-token-test',
    fetchImpl: mockFetch,
  });
  assert.equal(live.length, 2);
  const first = live.find((item) => item.companyId === COMPANY_NO_EVENT);
  assert.equal(first.exists, true);
  assert.equal(first.enabled, true);
  assert.equal(first.connectionId, CONN_1);
  assert.equal(first.problem, null);

  const ambiguousFetch = async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === '/api/companies') return new Response(JSON.stringify([{ id: COMPANY_NO_EVENT, status: 'active' }]), { status: 200 });
    return new Response(JSON.stringify({
      connections: [
        { id: CONN_1, status: 'active', enabled: true, config: { sourceTemplateKey: ELUS360_SLUG } },
        { id: CONN_2, status: 'active', enabled: false, config: { sourceTemplateKey: ELUS360_SLUG } },
      ],
    }), { status: 200 });
  };
  const ambiguous = await collectPaperclipElus360LiveState({
    apiBase: 'http://paperclip.test',
    token: 'operator-token-test',
    fetchImpl: ambiguousFetch,
  });
  assert.equal(ambiguous[0].problem, 'multiple-elus360-connections');
});
