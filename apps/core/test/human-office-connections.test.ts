import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { HumanAccessError, type HumanSupervisionReadService } from '../src/supervision/human-read.js';
import { HumanOfficeConnectionsReadService } from '../src/supervision/human-office-connections.js';

const ORG = '00000000-0000-0000-0000-0000000000a1';
const USER = '20000000-0000-0000-0000-0000000000a1';

type QueryRecord = { text: string; values: unknown[] | undefined };

function fakePool(options: {
  role?: 'owner' | 'admin' | 'member' | null;
  queries: QueryRecord[];
  rollbacks?: { count: number };
}) {
  const client = {
    async query(text: string, values?: unknown[]) {
      options.queries.push({ text, values });
      if (text.startsWith('SELECT m.role')) {
        return { rows: options.role ? [{ role: options.role }] : [] };
      }
      if (text === 'ROLLBACK') {
        if (options.rollbacks) options.rollbacks.count += 1;
      }
      return { rows: [] };
    },
    release() {},
  };
  return {
    connect: async () => client,
  } as unknown as Pool;
}

function humanRead(role: 'owner' | 'admin' | 'member' | null, included = true): HumanSupervisionReadService {
  return {
    async getSessionContext() {
      return {
        user: { id: USER, name: 'Gestora' },
        organizations: included
          ? [{ id: ORG, slug: 'empresa-a', name: 'Empresa A', role: role ?? 'owner' }]
          : [],
      };
    },
  } as unknown as HumanSupervisionReadService;
}

test('office connections reads in scoped read-only transaction and reports honest states', async () => {
  const queries: QueryRecord[] = [];
  const pool = fakePool({ role: 'owner', queries });
  const service = new HumanOfficeConnectionsReadService(pool, humanRead('owner'), false);
  const snapshot = await service.getOfficeConnections('Bearer fixture', ORG);

  assert.deepEqual(snapshot, {
    company: { id: ORG, name: 'Empresa A', role: 'owner' },
    whatsapp: { state: 'not-configured' },
    email: { state: 'not-configured' },
    personalAssistant: { state: 'not-configured' },
    otherApps: { state: 'not-configured' },
  });
  assert.equal(queries[0]?.text, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.deepEqual(queries[1]?.values, [ORG]);
  assert.match(queries[1]?.text ?? '', /set_config\('wandora\.organization_id'/);
  assert.match(queries[2]?.text ?? '', /m\.status = 'active'/);
  assert.match(queries[2]?.text ?? '', /o\.status = 'active'/);
  assert.deepEqual(queries[2]?.values, [ORG, USER]);
  assert.equal(queries[3]?.text, 'COMMIT');
  assert.equal(queries.some((query) => /\b(INSERT|UPDATE|DELETE)\b/i.test(query.text)), false);
});

test('office connections reports simulated WhatsApp only from explicit simulated config', async () => {
  const queries: QueryRecord[] = [];
  const pool = fakePool({ role: 'admin', queries });
  const service = new HumanOfficeConnectionsReadService(pool, humanRead('admin'), true);
  const snapshot = await service.getOfficeConnections('Bearer fixture', ORG);
  assert.deepEqual(snapshot.whatsapp, { state: 'simulated' });
  assert.deepEqual(snapshot.email, { state: 'not-configured' });
  assert.deepEqual(snapshot.personalAssistant, { state: 'not-configured' });
  assert.deepEqual(snapshot.otherApps, { state: 'not-configured' });
  assert.equal(snapshot.company.role, 'admin');
});

test('office connections fails closed for inactive membership and foreign company', async () => {
  const queries: QueryRecord[] = [];
  const rollbacks = { count: 0 };
  const pool = fakePool({ role: null, queries, rollbacks });
  const service = new HumanOfficeConnectionsReadService(pool, humanRead('owner'), true);
  await assert.rejects(
    () => service.getOfficeConnections('Bearer fixture', ORG),
    (error: unknown) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  assert.equal(rollbacks.count, 1);

  const otherQueries: QueryRecord[] = [];
  const other = new HumanOfficeConnectionsReadService(
    fakePool({ role: 'owner', queries: otherQueries }),
    humanRead('owner', false),
    true,
  );
  await assert.rejects(
    () => other.getOfficeConnections('Bearer fixture', ORG),
    (error: unknown) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  assert.equal(otherQueries.length, 0);
});

test('office connections uses live WhatsApp state only from the real provider callback', async () => {
  const cases: Array<{ provider: () => Promise<'connected' | 'unavailable' | null>; expected: string }> = [
    { provider: async () => 'connected', expected: 'connected' },
    { provider: async () => 'unavailable', expected: 'unavailable' },
    { provider: async () => null, expected: 'simulated' },
    { provider: async () => { throw new Error('provider down'); }, expected: 'unavailable' },
  ];
  for (const entry of cases) {
    const queries: QueryRecord[] = [];
    const service = new HumanOfficeConnectionsReadService(
      fakePool({ role: 'owner', queries }),
      humanRead('owner'),
      true,
      entry.provider,
    );
    const snapshot = await service.getOfficeConnections('Bearer fixture', ORG);
    assert.equal(snapshot.whatsapp.state, entry.expected);
    assert.equal(queries.some((query) => /\b(INSERT|UPDATE|DELETE)\b/i.test(query.text)), false);
  }
});
