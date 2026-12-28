import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { PoolClient } from 'pg';
import {
  OwnerConsoleElus360FileProjection,
  ownerConsoleElus360StateFileFromEnv,
  parseElus360ActivationState,
} from '../src/supervision/owner-console-plan.js';

const ORG_A = '00000000-0000-4000-8000-0000000000a1';
const ORG_B = '00000000-0000-4000-8000-0000000000b1';
const ORG_C = '00000000-0000-4000-8000-0000000000c1';
const COMPANY_A = '32784eba-1410-4c8e-b271-ab0f828797a1';
const COMPANY_B = 'b98e1128-54df-42ce-ac38-823162af3741';
const COMPANY_C = '5d7ec217-118c-4292-8136-0a9ab16926ea';
const CONNECTION = 'c17e0305-cae9-4106-878d-cae359b7aaf2';

function stateDoc(events: Record<string, unknown>): string {
  return JSON.stringify({ version: 1, events, invites: {} });
}
function event(companyId: string, activationStatus: string, connectionId = CONNECTION, updatedAt = '2026-12-28T12:00:00.000Z') {
  return {
    status: 'processed',
    companyId,
    activation: { status: activationStatus, companyId, connectionId },
    updatedAt,
  };
}
function clientFor(refs: Record<string, string[]>): PoolClient {
  return {
    async query(_sql: string, params: unknown[]) {
      return { rows: (refs[String(params[0])] ?? []).map((ref) => ({ provider_company_ref: ref })) };
    },
  } as unknown as PoolClient;
}

test('activation parser proves only unambiguous processed activation', () => {
  const parsed = parseElus360ActivationState(stateDoc({
    e1: event(COMPANY_A, 'activated'),
    e2: event(COMPANY_B, 'already_active'),
    e3: event(COMPANY_C, 'failed'),
  }));
  assert.equal(parsed.get(COMPANY_A), 'active');
  assert.equal(parsed.get(COMPANY_B), 'active');
  assert.equal(parsed.get(COMPANY_C), 'ambiguous');
  assert.throws(() => parseElus360ActivationState('{'));
  assert.throws(() => parseElus360ActivationState(JSON.stringify({ version: 2, events: {} })));
  assert.throws(() => parseElus360ActivationState(stateDoc({ e1: event(COMPANY_A, 'activated', 'not-a-uuid') })));
  assert.equal(
    parseElus360ActivationState(stateDoc({ e1: event(COMPANY_A, 'activated'), e2: event(COMPANY_A, 'failed') })).get(COMPANY_A),
    'ambiguous',
  );
});

test('activation parser recognizes explicit deactivation and never turns it back into active', () => {
  const parsed = parseElus360ActivationState(stateDoc({
    e0: event(COMPANY_A, 'activated', CONNECTION, '2026-12-28T10:00:00.000Z'),
    e1: event(COMPANY_A, 'deactivated', CONNECTION, '2026-12-28T11:00:00.000Z'),
    e2: event(COMPANY_B, 'deactivated', CONNECTION, '2026-12-28T11:00:00.000Z'),
    e3: event(COMPANY_C, 'deactivated', CONNECTION, '2026-12-28T11:00:00.000Z'),
    e4: event(COMPANY_C, 'activated', CONNECTION, '2026-12-28T12:00:00.000Z'),
  }));
  assert.equal(parsed.get(COMPANY_A), 'inactive');
  assert.equal(parsed.get(COMPANY_B), 'inactive');
  assert.equal(parsed.get(COMPANY_C), 'active');
  assert.throws(() => parseElus360ActivationState(stateDoc({ e1: event(COMPANY_A, 'deactivated', 'not-a-uuid') })));
  assert.throws(() => parseElus360ActivationState(stateDoc({ e1: event(COMPANY_A, 'deactivated', CONNECTION, 'not-a-date') })));
  assert.equal(
    parseElus360ActivationState(stateDoc({
      e1: event(COMPANY_A, 'activated', CONNECTION, '2026-12-28T12:00:00.000Z'),
      e2: event(COMPANY_A, 'deactivated', CONNECTION, '2026-12-28T12:00:00.000Z'),
    })).get(COMPANY_A),
    'ambiguous',
  );
});

test('file projection is disabled by default and rejects relative paths', () => {
  assert.equal(ownerConsoleElus360StateFileFromEnv({}), undefined);
  assert.equal(ownerConsoleElus360StateFileFromEnv({ WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE: 'relative.json' }), undefined);
  assert.equal(
    ownerConsoleElus360StateFileFromEnv({ WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE: '/var/lib/wandora/activation-state.json' }),
    '/var/lib/wandora/activation-state.json',
  );
});

test('file projection isolates companies and fails closed on missing or ambiguous bindings', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'owner-console-plan-'));
  const path = join(dir, 'activation-state.json');
  await writeFile(path, stateDoc({
    e1: event(COMPANY_A, 'activated'),
    e2: event(COMPANY_C, 'failed'),
  }));
  const projection = new OwnerConsoleElus360FileProjection(path);
  const client = clientFor({
    [ORG_A]: [COMPANY_A],
    [ORG_B]: [COMPANY_B],
    [ORG_C]: [COMPANY_C],
  });
  assert.deepEqual(await projection.resolve(client, ORG_A), { state: 'active' });
  assert.deepEqual(await projection.resolve(client, ORG_B), { state: 'not-configured' });
  assert.deepEqual(await projection.resolve(client, ORG_C), { state: 'unavailable' });
  const noBinding = clientFor({});
  assert.deepEqual(await projection.resolve(noBinding, ORG_A), { state: 'unavailable' });
  const duplicate = clientFor({ [ORG_A]: [COMPANY_A, COMPANY_B] });
  assert.deepEqual(await projection.resolve(duplicate, ORG_A), { state: 'unavailable' });
  const missing = new OwnerConsoleElus360FileProjection(join(dir, 'absent.json'));
  assert.deepEqual(await missing.resolve(client, ORG_A), { state: 'unavailable' });
});

test('file projection reports explicit inactive after deactivation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'owner-console-plan-inactive-'));
  const path = join(dir, 'activation-state.json');
  await writeFile(path, stateDoc({
    e1: event(COMPANY_A, 'activated', CONNECTION, '2026-12-28T10:00:00.000Z'),
    e2: event(COMPANY_A, 'deactivated', CONNECTION, '2026-12-28T11:00:00.000Z'),
  }));
  const projection = new OwnerConsoleElus360FileProjection(path);
  const client = clientFor({ [ORG_A]: [COMPANY_A] });
  assert.deepEqual(await projection.resolve(client, ORG_A), { state: 'inactive' });
  assert.notDeepEqual(await projection.resolve(client, ORG_A), { state: 'active' });
});
