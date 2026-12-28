import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { Pool } from 'pg';
import { HumanAuthError, type HumanTokenVerifier } from '../src/human-auth/es256-jwks.js';
import { HumanAccessError, HumanSupervisionReadService } from '../src/supervision/human-read.js';
import { HumanOwnerConsoleReadService } from '../src/supervision/human-owner-console.js';
import { createOwnerConsoleServicesProjection } from '../src/supervision/owner-console-services.js';

const ORG_A = '00000000-0000-4000-8000-0000000000a1';
const ORG_B = '00000000-0000-4000-8000-0000000000b1';
const USER_A = '10000000-0000-4000-8000-0000000000a1';
const EMP_A = '30000000-0000-4000-8000-0000000000a1';
const EMP_B = '30000000-0000-4000-8000-0000000000b1';
const CONN_A = '20000000-0000-4000-8000-0000000000a1';
const CONN_B = '20000000-0000-4000-8000-0000000000b1';
const CONTACT_A = '40000000-0000-4000-8000-0000000000a1';
const CONTACT_B = '40000000-0000-4000-8000-0000000000b1';
const CONV_A = '50000000-0000-4000-8000-0000000000a1';
const CONV_B = '50000000-0000-4000-8000-0000000000b1';
const WORK_A = '60000000-0000-4000-8000-0000000000a1';
const WORK_B = '60000000-0000-4000-8000-0000000000b1';
const OPERATION_A = '70000000-0000-4000-8000-0000000000a1';
const OPERATION_B = '70000000-0000-4000-8000-0000000000b1';
const SUBJECT = 'supabase-owner-console-subject-a';
const NOW = new Date('2026-12-28T12:00:00.000Z');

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
    wandora_private.digital_employee_work_operations,
    wandora_private.outbound_attempts,
    wandora_private.inbound_event_receipts,
    wandora_private.control_plane_provider_bindings,
    wandora.audit_records, wandora.approvals, wandora.work_proposals,
    wandora.messages, wandora.work_items, wandora.conversations, wandora.contacts,
    wandora.digital_employees, wandora.messaging_connections,
    wandora.memberships, wandora.user_identities, wandora.users,
    wandora.organizations RESTART IDENTITY CASCADE`);

  await fixturePool.query(
    `INSERT INTO wandora.organizations (id, slug, display_name, status)
     VALUES ($1, 'console-a', 'Empresa A', 'active'), ($2, 'console-b', 'Empresa B', 'active')`,
    [ORG_A, ORG_B],
  );
  await fixturePool.query(
    `INSERT INTO wandora.users (id, display_name) VALUES ($1, 'Gestor A')`,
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
  await fixturePool.query(
    `INSERT INTO wandora.digital_employees (id, organization_id, display_name, role, status, autonomy_mode)
     VALUES ($1, $2, 'Ana A', 'commercial-assistant', 'active', 'supervised'),
            ($3, $4, 'Ana B', 'commercial-assistant', 'active', 'supervised')`,
    [EMP_A, ORG_A, EMP_B, ORG_B],
  );
  await fixturePool.query(
    `INSERT INTO wandora_private.control_plane_provider_bindings
       (organization_id, provider, provider_company_ref)
     VALUES ($1, 'paperclip', 'company-a'), ($2, 'paperclip', 'company-b')`,
    [ORG_A, ORG_B],
  );
  await fixturePool.query(
    `INSERT INTO wandora_private.digital_employee_work_operations
       (id, organization_id, employee_id, created_by_user_id, idempotency_key, request_hash,
        title, description, provider, catalog_key, provider_company_ref, provider_agent_ref,
        status, provider_run_ref, execution_id, result_model, result_summary,
        submitted_at, result_recorded_at, created_at, updated_at)
     VALUES
       ($1, $2, $3, $4, 'console-work-a', $5, 'Resumo da empresa A', 'Pedido A', 'paperclip',
        'ana-commercial-v1', 'company-a', 'agent-a', 'result_recorded', 'run-a', 'exec-a',
        'modelo-a', 'Resultado seguro da empresa A', $9, $9, $9, $9),
       ($6, $7, $8, $4, 'console-work-b', $5, 'Resumo da empresa B', 'Pedido B', 'paperclip',
        'ana-commercial-v1', 'company-b', 'agent-b', 'result_recorded', 'run-b', 'exec-b',
        'modelo-b', 'Segredo da empresa B', $9, $9, $9, $9)`,
    [OPERATION_A, ORG_A, EMP_A, USER_A, 'a'.repeat(64), OPERATION_B, ORG_B, EMP_B, NOW],
  );
  await fixturePool.query(
    `INSERT INTO wandora.messaging_connections (id, organization_id, channel, label)
     VALUES ($1, $3, 'whatsapp', 'WhatsApp A'), ($2, $4, 'whatsapp', 'WhatsApp B')`,
    [CONN_A, CONN_B, ORG_A, ORG_B],
  );
  await fixturePool.query(
    `INSERT INTO wandora.contacts (id, organization_id, channel, channel_address, display_name)
     VALUES ($1, $3, 'whatsapp', '+5551999990001', 'Cliente A'),
            ($2, $4, 'whatsapp', '+5551999990002', 'Cliente B')`,
    [CONTACT_A, CONTACT_B, ORG_A, ORG_B],
  );
  await fixturePool.query(
    `INSERT INTO wandora.conversations (id, organization_id, messaging_connection_id, contact_id)
     VALUES ($1, $3, $5, $7), ($2, $4, $6, $8)`,
    [CONV_A, CONV_B, ORG_A, ORG_B, CONN_A, CONN_B, CONTACT_A, CONTACT_B],
  );
  await fixturePool.query(
    `INSERT INTO wandora.work_items (id, organization_id, employee_id, conversation_id, kind, status, updated_at)
     VALUES ($1, $3, $5, $7, 'qualify-new-contact', 'attention-required', $9),
            ($2, $4, $6, $8, 'qualify-new-contact', 'attention-required', $9)`,
    [WORK_A, WORK_B, ORG_A, ORG_B, EMP_A, EMP_B, CONV_A, CONV_B, NOW],
  );
  await fixturePool.query(
    `INSERT INTO wandora.work_proposals
       (organization_id, employee_id, work_item_id, conversation_id, source_event_id,
        kind, proposed_text, commitment, rationale, created_at)
     VALUES ($1, $3, $5, $7, 'evt_console_aaaaaaaaaaaaaaaaaaaaaaaa',
             'send-text', 'Resposta segura da empresa A', 'none', 'Explicação A', $9),
            ($2, $4, $6, $8, 'evt_console_bbbbbbbbbbbbbbbbbbbbbbbb',
             'send-text', 'Segredo da empresa B', 'none', 'Explicação B', $9)`,
    [ORG_A, ORG_B, EMP_A, EMP_B, WORK_A, WORK_B, CONV_A, CONV_B, NOW],
  );
}

async function assertScopeReset(): Promise<void> {
  const result = await runtimePool.query<{ scope: string | null }>(
    `SELECT wandora.current_core_organization_id()::text AS scope`,
  );
  assert.equal(result.rows[0]?.scope, null);
}

test('owner console returns only the selected company and never invents plan or sensitive fields', async () => {
  await resetFixture();
  const humanRead = new HumanSupervisionReadService(runtimePool, verifier());
  const servicesProjection = createOwnerConsoleServicesProjection({
    mailboxSource: {
      listSimulatedMailboxes: () => [
        { organizationId: ORG_A, employeeId: EMP_A, address: 'ana@simulado.wandora.invalid', status: 'simulated' },
        { organizationId: ORG_B, employeeId: EMP_B, address: 'segredo@simulado.wandora.invalid', status: 'simulated' },
        { organizationId: ORG_A, employeeId: EMP_B, address: 'vazamento@simulado.wandora.invalid', status: 'simulated' },
      ],
    },
    ownerChannelSource: { listActiveSimulatedOrganizationIds: () => [ORG_A] },
  });
  const service = new HumanOwnerConsoleReadService(runtimePool, humanRead, undefined, servicesProjection);
  const snapshot = await service.getOwnerConsole('Bearer valid', ORG_A);

  assert.deepEqual(snapshot.company, { id: ORG_A, name: 'Empresa A', role: 'owner' });
  assert.deepEqual(snapshot.employees, [{
    id: EMP_A,
    name: 'Ana A',
    role: 'commercial-assistant',
    status: 'active',
    autonomy: 'supervised',
    approvalRequiredFor: [
      'discount',
      'special-price',
      'delivery-deadline',
      'payment-terms',
      'contractual',
    ],
    mailbox: { state: 'simulated', address: 'ana@simulado.wandora.invalid' },
  }]);
  assert.equal(snapshot.recentWork.length, 1);
  assert.equal(snapshot.recentWork[0]?.title, 'Resumo da empresa A');
  assert.equal(snapshot.recentWork[0]?.state, 'review-ready');
  assert.deepEqual(snapshot.recentWork[0]?.result, { summary: 'Resultado seguro da empresa A' });
  assert.equal(snapshot.pendingApprovals.length, 1);
  assert.equal(snapshot.pendingApprovals[0]?.employeeName, 'Ana A');
  assert.equal(snapshot.pendingApprovals[0]?.contactLabel, 'Cliente A');
  assert.equal(snapshot.pendingApprovals[0]?.proposalSummary, 'Resposta segura da empresa A');
  assert.deepEqual(snapshot.plan, { state: 'not-configured' });
  assert.deepEqual(snapshot.ownerWhatsappChannel, { state: 'simulated' });

  const encoded = JSON.stringify(snapshot);
  for (const forbidden of [
    'Empresa B', 'Ana B', 'Segredo da empresa B', 'Cliente B', 'company-b', 'agent-b',
    'run-b', 'exec-b', 'Stripe', 'stripe', 'secret', 'token', 'paperclip',
    'segredo@simulado', 'vazamento@simulado', '+55',
  ]) {
    assert.equal(encoded.includes(forbidden), false, `owner console leaked ${forbidden}`);
  }
  await assertScopeReset();
});

test('cross-company owner console access is forbidden and returns no data', async () => {
  await resetFixture();
  const humanRead = new HumanSupervisionReadService(runtimePool, verifier());
  const service = new HumanOwnerConsoleReadService(runtimePool, humanRead);

  await assert.rejects(
    service.getOwnerConsole('Bearer valid', ORG_B),
    (error: unknown) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  await assertScopeReset();

  await fixturePool.query(
    `UPDATE wandora.memberships SET status = 'suspended' WHERE organization_id = $1 AND user_id = $2`,
    [ORG_A, USER_A],
  );
  await assert.rejects(
    service.getOwnerConsole('Bearer valid', ORG_A),
    (error: unknown) => error instanceof HumanAccessError && error.code === 'forbidden',
  );
  await assertScopeReset();
});

test('invalid bearer token and unlinked identity fail before any tenant read', async () => {
  await resetFixture();
  const validRead = new HumanSupervisionReadService(runtimePool, verifier());
  const validService = new HumanOwnerConsoleReadService(runtimePool, validRead);
  await assert.rejects(
    validService.getOwnerConsole('Bearer invalid', ORG_A),
    (error: unknown) => error instanceof HumanAuthError && error.code === 'invalid-token',
  );

  const unlinkedRead = new HumanSupervisionReadService(runtimePool, verifier('unknown-owner-console-subject'));
  const unlinkedService = new HumanOwnerConsoleReadService(runtimePool, unlinkedRead);
  await assert.rejects(
    unlinkedService.getOwnerConsole('Bearer valid', ORG_A),
    (error: unknown) => error instanceof HumanAccessError && error.code === 'identity-unlinked',
  );
  await assertScopeReset();
});
