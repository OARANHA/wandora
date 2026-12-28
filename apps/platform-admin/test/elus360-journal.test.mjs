import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createActionService } from '../src/actions.mjs';
import { readAudit } from '../src/audit.mjs';
import { Elus360JournalError, prepareElus360JournalEvent } from '../src/elus360-journal.mjs';
import { ELUS360_SLUG } from '../src/packages.mjs';
import { writePackageAssignment } from '../src/package-store.mjs';

const COMPANY = 'b98e1128-54df-42ce-ac38-823162af3741';
const CONNECTION = 'c17e0305-cae9-4106-878d-cae359b7aaf2';
const ACTOR = { subject: 'sub-aranha', email: 'aranha@example.com' };
const NOW = new Date('2026-12-28T12:00:00.000Z');

function seedDocument() {
  return {
    version: 1,
    events: {
      evt_existing: {
        status: 'processed',
        companyId: '32784eba-1410-4c8e-b271-ab0f828797a1',
        activation: {
          status: 'activated',
          companyId: '32784eba-1410-4c8e-b271-ab0f828797a1',
          connectionId: CONNECTION,
        },
        updatedAt: '2026-12-27T09:40:51.000Z',
      },
    },
    invites: { [COMPANY]: { status: 'sent', emailHash: 'synthetic-hash' } },
    provisioning: { 'request-1': { status: 'completed', organizationId: '00000000-0000-4000-8000-0000000000a1' } },
  };
}

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status });

async function journalActionHarness({ journalFile, omitJournal = false, patchBehavior = null } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-journal-action-'));
  const dataDir = join(dir, 'data');
  const auditFile = join(dir, 'audit.jsonl');
  const stateFile = journalFile ?? join(dir, 'activation-state.json');
  let pluginEnabled = true;
  const patches = [];
  const mockFetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    if (path === `/api/companies/${COMPANY}`) return jsonResponse({ id: COMPANY, status: 'active' });
    if (path === `/api/companies/${COMPANY}/tools/connections`) {
      return jsonResponse({
        connections: [{
          id: CONNECTION, name: 'ELUS360', status: 'active', enabled: pluginEnabled,
          config: { sourceTemplateKey: ELUS360_SLUG },
        }],
      });
    }
    if (path === `/api/tool-connections/${CONNECTION}` && init.method === 'PATCH') {
      patches.push(body.enabled);
      if (patchBehavior) {
        const custom = await patchBehavior({ body, patches, current: pluginEnabled });
        if (custom) return custom;
      }
      pluginEnabled = body.enabled;
      return jsonResponse({ id: CONNECTION, enabled: pluginEnabled, status: 'active' });
    }
    return jsonResponse({}, 404);
  };
  const service = createActionService({
    apiBase: 'http://paperclip.test',
    getToken: () => 'operator-token-test',
    auditFile,
    dataDir,
    elus360ActivationStateFile: omitJournal ? null : stateFile,
    fetchImpl: mockFetch,
    now: () => NOW,
  });
  await writePackageAssignment(dataDir, COMPANY, {
    segment: 'clinica', updatedAt: NOW.toISOString(), updatedBy: ACTOR,
  });
  return {
    dir, service, auditFile, stateFile, patches,
    get pluginEnabled() { return pluginEnabled; },
  };
}

test('journal prepares temp, commits atomically and preserves the v1 document', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-journal-'));
  const file = join(dir, 'activation-state.json');
  await writeFile(file, `${JSON.stringify(seedDocument(), null, 2)}\n`, { mode: 0o600 });

  const prepared = await prepareElus360JournalEvent({
    filePath: file,
    companyId: COMPANY,
    connectionId: CONNECTION,
    enabled: false,
    beforeEnabled: true,
    now: NOW,
  });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), seedDocument());
  const during = await readdir(dir);
  assert.equal(during.some((name) => name.includes('.tmp-')), true);
  await prepared.commit();
  const after = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(after.invites, seedDocument().invites);
  assert.deepEqual(after.provisioning, seedDocument().provisioning);
  assert.deepEqual(after.events.evt_existing, seedDocument().events.evt_existing);
  assert.equal(after.events[prepared.eventId].status, 'processed');
  assert.equal(after.events[prepared.eventId].companyId, COMPANY);
  assert.deepEqual(after.events[prepared.eventId].activation, {
    status: 'deactivated',
    companyId: COMPANY,
    connectionId: CONNECTION,
    source: 'office-toggle',
  });
  assert.equal(after.events[prepared.eventId].updatedAt, NOW.toISOString());
  assert.equal((await readdir(dir)).some((name) => name.includes('.tmp-')), false);
  assert.equal((await stat(file)).mode & 0o777, 0o600);

  const again = await prepareElus360JournalEvent({
    filePath: file,
    companyId: COMPANY,
    connectionId: CONNECTION,
    enabled: true,
    beforeEnabled: false,
    now: NOW,
  });
  await again.commit();
  const final = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(final.events[again.eventId].activation.status, 'activated');
  assert.ok(Date.parse(final.events[again.eventId].updatedAt) > Date.parse(final.events[prepared.eventId].updatedAt));
});

test('journal abort and invalid state fail closed without touching the live file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-journal-abort-'));
  const file = join(dir, 'activation-state.json');
  const original = `${JSON.stringify(seedDocument(), null, 2)}\n`;
  await writeFile(file, original);
  const prepared = await prepareElus360JournalEvent({
    filePath: file, companyId: COMPANY, connectionId: CONNECTION,
    enabled: false, beforeEnabled: true, now: NOW,
  });
  await prepared.abort();
  assert.equal(await readFile(file, 'utf8'), original);
  assert.equal((await readdir(dir)).some((name) => name.includes('.tmp-')), false);

  await writeFile(file, '{broken');
  await assert.rejects(
    () => prepareElus360JournalEvent({
      filePath: file, companyId: COMPANY, connectionId: CONNECTION,
      enabled: false, beforeEnabled: true, now: NOW,
    }),
    (error) => error instanceof Elus360JournalError && error.code === 'elus360-journal-invalid-json',
  );
  assert.equal(await readFile(file, 'utf8'), '{broken');

  await assert.rejects(
    () => prepareElus360JournalEvent({
      filePath: join(dir, 'missing', 'activation-state.json'),
      companyId: COMPANY, connectionId: CONNECTION,
      enabled: false, beforeEnabled: true, now: NOW,
    }),
    (error) => error instanceof Elus360JournalError && error.code === 'elus360-journal-unwritable',
  );
});

test('ELUS360 toggle without a configured journal fails closed before Paperclip', async () => {
  const harness = await journalActionHarness({ omitJournal: true });
  await assert.rejects(
    () => harness.service.setCompanyPlugin({ actor: ACTOR, companyId: COMPANY, pluginSlug: ELUS360_SLUG, enabled: false }),
    (error) => error.code === 'elus360-journal-not-configured' && error.status === 503,
  );
  assert.deepEqual(harness.patches, []);
  assert.equal(harness.pluginEnabled, true);
  const entries = await readAudit(harness.auditFile);
  assert.ok(entries.some((entry) => entry.action === 'company.plugin' && entry.result === 'error' && entry.error === 'elus360-journal-not-configured'));
});

test('ELUS360 toggle with invalid journal or Paperclip failure leaves plugin and journal unchanged', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-journal-invalid-'));
  const badFile = join(dir, 'activation-state.json');
  await writeFile(badFile, '{broken');
  const invalidHarness = await journalActionHarness({ journalFile: badFile });
  await assert.rejects(
    () => invalidHarness.service.setCompanyPlugin({ actor: ACTOR, companyId: COMPANY, pluginSlug: ELUS360_SLUG, enabled: false }),
    (error) => error.code === 'elus360-journal-invalid-json' && error.status === 503,
  );
  assert.deepEqual(invalidHarness.patches, []);
  assert.equal(invalidHarness.pluginEnabled, true);
  assert.equal(await readFile(badFile, 'utf8'), '{broken');
  const invalidEntries = await readAudit(invalidHarness.auditFile);
  assert.ok(invalidEntries.some((entry) => entry.result === 'error' && entry.error === 'elus360-journal-invalid-json'));

  const patchFailHarness = await journalActionHarness({
    patchBehavior: async () => jsonResponse({ error: 'paperclip down' }, 500),
  });
  await writeFile(patchFailHarness.stateFile, `${JSON.stringify(seedDocument(), null, 2)}\n`);
  const before = await readFile(patchFailHarness.stateFile, 'utf8');
  await assert.rejects(
    () => patchFailHarness.service.setCompanyPlugin({ actor: ACTOR, companyId: COMPANY, pluginSlug: ELUS360_SLUG, enabled: false }),
    (error) => error.code === 'paperclip-rejected' && error.status === 502,
  );
  assert.equal(await readFile(patchFailHarness.stateFile, 'utf8'), before);
  assert.equal((await readdir(patchFailHarness.dir)).some((name) => name.includes('.tmp-')), false);
  assert.equal(patchFailHarness.pluginEnabled, true);
});

test('journal commit failure after Paperclip PATCH is compensated and never reported as success', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-journal-commit-fail-'));
  const stateFile = join(dir, 'activation-state.json');
  const original = `${JSON.stringify(seedDocument(), null, 2)}\n`;
  await writeFile(stateFile, original);
  let brokeDirectory = false;
  const harness = await journalActionHarness({
    journalFile: stateFile,
    patchBehavior: async ({ body }) => {
      if (body.enabled === false && !brokeDirectory) {
        brokeDirectory = true;
        await chmod(dir, 0o500);
      }
      return null;
    },
  });
  try {
    await assert.rejects(
      () => harness.service.setCompanyPlugin({ actor: ACTOR, companyId: COMPANY, pluginSlug: ELUS360_SLUG, enabled: false }),
      (error) => error.code === 'elus360-journal-write-failed' && error.status === 503,
    );
  } finally {
    await chmod(dir, 0o700);
  }
  assert.deepEqual(harness.patches, [false, true]);
  assert.equal(harness.pluginEnabled, true);
  assert.equal(await readFile(stateFile, 'utf8'), original);
  const entries = await readAudit(harness.auditFile);
  assert.ok(entries.some((entry) => entry.action === 'company.plugin' && entry.result === 'error' && entry.error === 'elus360-journal-write-failed'));
});

test('journal commit failure with failed Paperclip rollback is reported honestly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-elus-journal-rollback-fail-'));
  const stateFile = join(dir, 'activation-state.json');
  await writeFile(stateFile, `${JSON.stringify(seedDocument(), null, 2)}\n`);
  let brokeDirectory = false;
  const harness = await journalActionHarness({
    journalFile: stateFile,
    patchBehavior: async ({ body }) => {
      if (body.enabled === false && !brokeDirectory) {
        brokeDirectory = true;
        await chmod(dir, 0o500);
        return null;
      }
      if (brokeDirectory && body.enabled === true) {
        return jsonResponse({ error: 'rollback rejected' }, 500);
      }
      return null;
    },
  });
  try {
    await assert.rejects(
      () => harness.service.setCompanyPlugin({ actor: ACTOR, companyId: COMPANY, pluginSlug: ELUS360_SLUG, enabled: false }),
      (error) => error.code === 'elus360-journal-write-failed-rollback-failed' && error.status === 502,
    );
  } finally {
    await chmod(dir, 0o700);
  }
  const entries = await readAudit(harness.auditFile);
  assert.ok(entries.some((entry) => entry.result === 'error' && entry.error === 'elus360-journal-write-failed-rollback-failed'));
});

test('journal config requires an absolute mounted file path', async () => {
  const { loadConfig } = await import('../src/config.mjs');
  await assert.rejects(
    () => loadConfig({ WANDORA_ELUS360_ACTIVATION_STATE_FILE: 'relative/activation-state.json' }),
    /WANDORA_ELUS360_ACTIVATION_STATE_FILE must be an absolute mounted file/,
  );
  const config = await loadConfig({ WANDORA_ELUS360_ACTIVATION_STATE_FILE: '/run/elus360-activation/activation-state.json' });
  assert.equal(config.elus360ActivationStateFile, '/run/elus360-activation/activation-state.json');
});
