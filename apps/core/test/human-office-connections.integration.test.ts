import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Pool } from 'pg';
import { HumanAuthError, type HumanTokenVerifier } from '../src/human-auth/es256-jwks.js';
import { HumanAccessError, HumanSupervisionReadService } from '../src/supervision/human-read.js';
import { HumanOfficeConnectionsReadService } from '../src/supervision/human-office-connections.js';

const ORG_A = '00000000-0000-4000-8000-0000000000a1';
const ORG_B = '00000000-0000-4000-8000-0000000000b1';
const USER_A = '10000000-0000-4000-8000-0000000000a1';
const SUBJECT = 'supabase-office-connections-subject-a';

const runtimePool = new Pool({ connectionString: process.env.DATABASE_URL });
const fixturePool = new Pool({ connectionString: process.env.FIXTURE_DATABASE_URL });
after(async () => { await Promise.all([runtimePool.end(), fixturePool.end()]); });

const verifier = (subject = SUBJECT): HumanTokenVerifier => ({
  async verifyAuthorization(authorization) {
    if (authorization !== 'Bearer valid') {
      throw new HumanAuthError('invalid-token', 'invalid fixture token');
    }
    return { subject };
  },
});

async function resetFixture(): Promise<void> {
  await fixturePool.query(`TRUNCATE
    wandora.memberships, wandora.user_identities, wandora.users,
    wandora.organizations RESTART IDENTITY CASCADE`);
  await fixturePool.query(
    `INSERT INTO wandora.organizations (id, slug, display_name, status)
     VALUES ($1, 'office-a', 'Empresa A', 'active'), ($2, 'office-b', 'Empresa B', 'active')`,
    [ORG_A, ORG_B],
  );
  await fixturePool.query(
    `INSERT INTO wandora.users (id, display_name) VALUES ($1, 'Gestora A')`,
    [USER_A],
  );
  await fixturePool.query(
    `INSERT INTO wandora.user_identities (user_id, provider, provider_subject)
     VALUES ($1, 'supabase', $2)`,
    [USER_A, SUBJECT],
  );
  await fixturePool.query(
    `INSERT INTO wandora.memberships (organization_id, user_id, role, status)
     VALUES ($1, $2, 'owner', 'active')`,
    [ORG_A, USER_A],
  );
}

async function assertScopeReset(): Promise<void> {
  const result = await runtimePool.query<{ scope: string | null }>(
    `SELECT wandora.current_core_organization_id()::text AS scope`,
  );
  assert.equal(result.rows[0]?.scope, null);
}

test('office connections returns only the selected company with honest read-only states', async () => {
  await resetFixture();
  const humanRead = new HumanSupervisionReadService(runtimePool, verifier());
  const simulated = new HumanOfficeConnectionsReadService(runtimePool, humanRead, true);
  const snapshot = await simulated.getOfficeConnections('Bearer valid', ORG_A);
  assert.deepEqual(snapshot, {
    company: { id: ORG_A, name: 'Empresa A', role: 'owner' },
    whatsapp: { state: 'simulated' },
    email: { state: 'not-configured' },
    personalAssistant: { state: 'not-configured' },
    otherApps: { state: 'not-configured' },
  });
  const encoded = JSON.stringify(snapshot);
  for (const forbidden of ['Empresa B', 'secret', 'token', 'phone', 'oauth', 'stripe']) {
    assert.equal(encoded.includes(forbidden), false, `office connections leaked ${forbidden}`);
  }
  await assertScopeReset();

  const offline = new HumanOfficeConnectionsReadService(runtimePool, humanRead, false);
  const offlineSnapshot = await offline.getOfficeConnections('Bearer valid', ORG_A);
  assert.deepEqual(offlineSnapshot.whatsapp, { state: 'not-configured' });
  await assertScopeReset();

  await fixturePool.query(
    `UPDATE wandora.memberships SET role = 'admin' WHERE organization_id = $1 AND user_id = $2`,
    [ORG_A, USER_A],
  );
  const adminSnapshot = await offline.getOfficeConnections('Bearer valid', ORG_A);
  assert.equal(adminSnapshot.company.role, 'admin');
  await assertScopeReset();
});

test('office connections denies foreign company, inactive membership and inactive organization', async () => {
  await resetFixture();
  const humanRead = new HumanSupervisionReadService(runtimePool, verifier());
  const service = new HumanOfficeConnectionsReadService(runtimePool, humanRead, true);
  await assert.rejects(
    service.getOfficeConnections('Bearer valid', ORG_B),
    (error: unknown) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  await assertScopeReset();

  await fixturePool.query(
    `UPDATE wandora.memberships SET status = 'suspended' WHERE organization_id = $1 AND user_id = $2`,
    [ORG_A, USER_A],
  );
  await assert.rejects(
    service.getOfficeConnections('Bearer valid', ORG_A),
    (error: unknown) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  await assertScopeReset();

  await fixturePool.query(
    `UPDATE wandora.memberships SET status = 'active' WHERE organization_id = $1 AND user_id = $2`,
    [ORG_A, USER_A],
  );
  await fixturePool.query(
    `UPDATE wandora.organizations SET status = 'suspended' WHERE id = $1`,
    [ORG_A],
  );
  await assert.rejects(
    service.getOfficeConnections('Bearer valid', ORG_A),
    (error: unknown) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  await assertScopeReset();
});

test('office connections rejects invalid bearer token and unlinked identity before tenant read', async () => {
  await resetFixture();
  const validRead = new HumanSupervisionReadService(runtimePool, verifier());
  const validService = new HumanOfficeConnectionsReadService(runtimePool, validRead, true);
  await assert.rejects(
    validService.getOfficeConnections('Bearer invalid', ORG_A),
    (error: unknown) => error instanceof HumanAuthError && error.code === 'invalid-token',
  );

  const unlinkedRead = new HumanSupervisionReadService(runtimePool, verifier('unknown-office-subject'));
  const unlinkedService = new HumanOfficeConnectionsReadService(runtimePool, unlinkedRead, true);
  await assert.rejects(
    unlinkedService.getOfficeConnections('Bearer valid', ORG_A),
    (error: unknown) => error instanceof HumanAccessError && error.code === 'identity-unlinked',
  );
  await assertScopeReset();
});
