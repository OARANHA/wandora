import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Pool } from 'pg';
import { HumanAuthError, type HumanTokenVerifier } from '../src/human-auth/es256-jwks.js';
import {
  OfficeWhatsappError,
  type Elus360WhatsappSession,
  type OfficeWhatsappProvider,
} from '../src/elus360-whatsapp/client.js';
import { HumanAccessError, HumanSupervisionReadService } from '../src/supervision/human-read.js';
import { HumanOfficeConnectionsReadService } from '../src/supervision/human-office-connections.js';
import {
  OfficeWhatsappConnectionService,
  OfficeWhatsappServiceError,
  PostgresOfficeWhatsappStore,
} from '../src/supervision/human-office-whatsapp.js';

const ORG_A = '00000000-0000-4000-8000-0000000000a1';
const ORG_B = '00000000-0000-4000-8000-0000000000b1';
const USER_A = '10000000-0000-4000-8000-0000000000a1';
const CHANNEL_A = '20000000-0000-4000-8000-0000000000a1';
const SUBJECT = 'supabase-office-whatsapp-subject-a';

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
    wandora.office_whatsapp_connections,
    wandora.memberships, wandora.user_identities, wandora.users,
    wandora.audit_records, wandora.organizations RESTART IDENTITY CASCADE`);
  await fixturePool.query(
    `INSERT INTO wandora.organizations (id, slug, display_name, status)
     VALUES ($1, 'whatsapp-a', 'Empresa A', 'active'), ($2, 'whatsapp-b', 'Empresa B', 'active')`,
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

async function auditRows(action?: string): Promise<Array<Record<string, unknown>>> {
  const result = action
    ? await fixturePool.query(
        `SELECT actor_type::text AS actor_type, actor_id, action::text AS action,
                subject_type, subject_id, correlation_id, occurred_at
           FROM wandora.audit_records
          WHERE organization_id = $1 AND action = $2::wandora.audit_action
          ORDER BY created_at, id`,
        [ORG_A, action],
      )
    : await fixturePool.query(
        `SELECT actor_type::text AS actor_type, actor_id, action::text AS action,
                subject_type, subject_id, correlation_id, occurred_at
           FROM wandora.audit_records
          WHERE organization_id = $1
          ORDER BY created_at, id`,
        [ORG_A],
      );
  return result.rows as Array<Record<string, unknown>>;
}

async function bindingRows(): Promise<Array<Record<string, unknown>>> {
  const result = await fixturePool.query(
    `SELECT provider, provider_channel_ref, connected_at, connected_by_user_id::text AS connected_by_user_id,
            revoked_at, revoked_by_user_id::text AS revoked_by_user_id, revoke_reason
       FROM wandora.office_whatsapp_connections
      WHERE organization_id = $1`,
    [ORG_A],
  );
  return result.rows as Array<Record<string, unknown>>;
}

async function assertScopeReset(): Promise<void> {
  const result = await runtimePool.query<{ scope: string | null }>(
    `SELECT wandora.current_core_organization_id()::text AS scope`,
  );
  assert.equal(result.rows[0]?.scope, null);
}

function fakeProvider() {
  let status: Elus360WhatsappSession = { status: 'SCAN_QR_CODE', channelSessionId: null };
  let statusError: OfficeWhatsappError | null = null;
  let disconnectConfirmed = true;
  const calls: string[] = [];
  const provider: OfficeWhatsappProvider = {
    configured: true,
    async status() {
      calls.push('status');
      if (statusError) throw statusError;
      return status;
    },
    async start() {
      calls.push('start');
      return status;
    },
    async qrImage() {
      calls.push('qr');
      return { imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
    },
    async disconnect() {
      calls.push('disconnect');
      return { providerConfirmed: disconnectConfirmed };
    },
  };
  return {
    provider,
    calls,
    setStatus(next: Elus360WhatsappSession) {
      status = next;
      statusError = null;
    },
    setStatusError(error: OfficeWhatsappError | null) {
      statusError = error;
    },
    setDisconnectConfirmed(value: boolean) {
      disconnectConfirmed = value;
    },
  };
}

test('WhatsApp binding is only persisted on ELUS360 WORKING, revoked on disconnect and fully audited', async () => {
  await resetFixture();
  const humanRead = new HumanSupervisionReadService(runtimePool, verifier());
  const store = new PostgresOfficeWhatsappStore(runtimePool);
  const fake = fakeProvider();
  const service = new OfficeWhatsappConnectionService(humanRead, store, fake.provider);

  const officeRead = new HumanOfficeConnectionsReadService(
    runtimePool,
    humanRead,
    false,
    (organizationId) => service.getOfficeState(organizationId),
  );

  const pending = await service.getStatus('Bearer valid', ORG_A);
  assert.equal(pending.state, 'pending');
  assert.equal(pending.qrAvailable, true);
  assert.equal(pending.binding, null);
  assert.equal((await bindingRows()).length, 0);
  assert.equal((await auditRows()).length, 0);

  const started = await service.start('Bearer valid', ORG_A, {
    ok: true,
    riskVersion: 'qr-ban-risk-v1',
  });
  assert.equal(started.state, 'pending');
  assert.equal(started.qrAvailable, true);
  assert.equal((await bindingRows()).length, 0);
  const requestedAudit = await auditRows('office-whatsapp-connect-requested');
  assert.equal(requestedAudit.length, 1);
  assert.equal(requestedAudit[0]?.actor_type, 'human');
  assert.equal(requestedAudit[0]?.actor_id, USER_A);
  assert.equal(requestedAudit[0]?.subject_type, 'office-connection');
  assert.equal(requestedAudit[0]?.subject_id, ORG_A);
  assert.match(String(requestedAudit[0]?.correlation_id), /qr-ban-risk-v1/);

  fake.setStatus({ status: 'WORKING', channelSessionId: CHANNEL_A });
  const connected = await service.getStatus('Bearer valid', ORG_A);
  assert.equal(connected.state, 'connected');
  assert.equal(connected.binding?.connectedByUserId, USER_A);
  let rows = await bindingRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.provider, 'elus360');
  assert.equal(rows[0]?.provider_channel_ref, CHANNEL_A);
  assert.equal(rows[0]?.connected_by_user_id, USER_A);
  assert.equal(rows[0]?.revoked_at, null);
  const connectedAudits = await auditRows('office-whatsapp-connected');
  assert.equal(connectedAudits.length, 1);
  assert.equal(connectedAudits[0]?.actor_type, 'human');
  assert.equal(connectedAudits[0]?.actor_id, USER_A);
  assert.equal((await officeRead.getOfficeConnections('Bearer valid', ORG_A)).whatsapp.state, 'connected');

  await service.getStatus('Bearer valid', ORG_A);
  assert.equal((await bindingRows()).length, 1);
  assert.equal((await auditRows('office-whatsapp-connected')).length, 1);

  fake.setStatusError(new OfficeWhatsappError('provider-timeout', 'slow'));
  const unavailable = await service.getStatus('Bearer valid', ORG_A);
  assert.equal(unavailable.state, 'unavailable');
  assert.equal(unavailable.binding, null);
  assert.equal((await officeRead.getOfficeConnections('Bearer valid', ORG_A)).whatsapp.state, 'unavailable');

  fake.setStatus({ status: 'STOPPED', channelSessionId: CHANNEL_A });
  const disconnected = await service.getStatus('Bearer valid', ORG_A);
  assert.equal(disconnected.state, 'disconnected');
  assert.equal(disconnected.binding, null);
  rows = await bindingRows();
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0]?.revoked_at, null);
  assert.equal(rows[0]?.revoke_reason, 'provider-disconnected');
  assert.equal(rows[0]?.revoked_by_user_id, null);
  const disconnectAudits = await auditRows('office-whatsapp-disconnected');
  assert.equal(disconnectAudits.length, 1);
  assert.equal(disconnectAudits[0]?.actor_type, 'system');
  assert.equal(disconnectAudits[0]?.actor_id, 'wandora-core');
  assert.equal((await officeRead.getOfficeConnections('Bearer valid', ORG_A)).whatsapp.state, 'not-configured');

  fake.setStatus({ status: 'WORKING', channelSessionId: CHANNEL_A });
  const reconnected = await service.getStatus('Bearer valid', ORG_A);
  assert.equal(reconnected.state, 'connected');
  rows = await bindingRows();
  assert.equal(rows[0]?.revoked_at, null);
  assert.equal((await auditRows('office-whatsapp-connected')).length, 2);

  const revoked = await service.revoke('Bearer valid', ORG_A);
  assert.deepEqual(revoked, { organizationId: ORG_A, state: 'disconnected', providerConfirmed: true });
  rows = await bindingRows();
  assert.notEqual(rows[0]?.revoked_at, null);
  assert.equal(rows[0]?.revoke_reason, 'owner');
  assert.equal(rows[0]?.revoked_by_user_id, USER_A);
  const revokedAudits = await auditRows('office-whatsapp-revoked');
  assert.equal(revokedAudits.length, 1);
  assert.equal(revokedAudits[0]?.actor_type, 'human');
  assert.equal(revokedAudits[0]?.actor_id, USER_A);
  assert.equal((await officeRead.getOfficeConnections('Bearer valid', ORG_A)).whatsapp.state, 'not-configured');
  const afterRevoke = await service.getStatus('Bearer valid', ORG_A);
  assert.equal(afterRevoke.state, 'disconnected');
  assert.equal(afterRevoke.binding, null);
  assert.equal((await auditRows('office-whatsapp-connected')).length, 2);
  rows = await bindingRows();
  assert.equal(rows[0]?.revoke_reason, 'owner');
  await assertScopeReset();
});

test('WhatsApp store enforces owner/admin mutation, active membership and tenant scope', async () => {
  await resetFixture();
  const humanRead = new HumanSupervisionReadService(runtimePool, verifier());
  const store = new PostgresOfficeWhatsappStore(runtimePool);
  const fake = fakeProvider();
  const service = new OfficeWhatsappConnectionService(humanRead, store, fake.provider);

  await fixturePool.query(
    `UPDATE wandora.memberships SET role = 'member' WHERE organization_id = $1 AND user_id = $2`,
    [ORG_A, USER_A],
  );
  await assert.rejects(
    service.getStatus('Bearer valid', ORG_A),
    (error: unknown) => error instanceof OfficeWhatsappServiceError && error.code === 'forbidden',
  );
  await assert.rejects(
    store.recordBinding({
      organizationId: ORG_A,
      actorUserId: USER_A,
      providerChannelRef: CHANNEL_A,
      correlationId: 'whatsapp-connected:test-member',
      occurredAt: new Date().toISOString(),
    }),
    (error: unknown) => error instanceof OfficeWhatsappServiceError && error.code === 'forbidden',
  );
  assert.equal((await auditRows()).length, 0);

  await fixturePool.query(
    `UPDATE wandora.memberships SET role = 'owner', status = 'suspended'
      WHERE organization_id = $1 AND user_id = $2`,
    [ORG_A, USER_A],
  );
  await assert.rejects(
    service.getStatus('Bearer valid', ORG_A),
    (error: unknown) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  await fixturePool.query(
    `UPDATE wandora.memberships SET status = 'active'
      WHERE organization_id = $1 AND user_id = $2`,
    [ORG_A, USER_A],
  );

  await assert.rejects(
    service.getStatus('Bearer valid', ORG_B),
    (error: unknown) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  assert.equal(await store.getActiveMembershipRole(ORG_B, USER_A), null);
  await assertScopeReset();
});
