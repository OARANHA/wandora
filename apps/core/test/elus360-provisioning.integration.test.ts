import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { OrganizationAdapterProvider } from '../src/organization-adapter/contracts.js';
import { paperclipManagedAgentRef } from '../src/organization-adapter/paperclip-provider.js';
import { OrganizationAdapterService } from '../src/organization-adapter/service.js';
import { Elus360ProvisioningError, Elus360ProvisioningService } from '../src/provisioning/elus360-provisioning.js';
import { createRuntimeReadinessChecker } from '../src/runtime/readiness.js';

const runtimePool = new Pool({ connectionString: process.env.DATABASE_URL });
const fixturePool = new Pool({ connectionString: process.env.FIXTURE_DATABASE_URL });
const readinessAdminPool = new Pool({ connectionString: process.env.READINESS_ADMIN_DATABASE_URL });

after(async () => {
  await Promise.all([runtimePool.end(), fixturePool.end(), readinessAdminPool.end()]);
});

class MemoryProvider implements OrganizationAdapterProvider {
  readonly provider = 'paperclip' as const;
  reconcileCalls = 0;
  activateCalls = 0;
  activateFailures = 0;
  private readonly resources = new Map<string, string>();

  async reconcileCatalogEmployee(input: { providerCompanyRef: string; catalogKey: string }) {
    this.reconcileCalls += 1;
    const key = `${input.providerCompanyRef}:${input.catalogKey}`;
    let ref = this.resources.get(key);
    if (!ref) {
      ref = paperclipManagedAgentRef(input.providerCompanyRef, input.catalogKey);
      this.resources.set(key, ref);
    }
    return { providerAgentRef: ref };
  }

  async activateCatalogEmployee(input: { providerCompanyRef: string; catalogKey: string }) {
    this.activateCalls += 1;
    if (this.activateFailures > 0) {
      this.activateFailures -= 1;
      throw new Error('synthetic_agent_preparing');
    }
    const key = `${input.providerCompanyRef}:${input.catalogKey}`;
    const ref = this.resources.get(key) ?? paperclipManagedAgentRef(input.providerCompanyRef, input.catalogKey);
    this.resources.set(key, ref);
    return { providerAgentRef: ref };
  }
}

const profile = (email: string, name = 'Wandora Provisioning E2E') => ({
  organizationDisplayName: name,
  entityType: 'pj' as const,
  legalName: `${name} LTDA`,
  taxId: '11222333000181',
  responsibleName: 'Responsavel Teste',
  contactEmail: email,
  phone: '11999999999',
  postalCode: '01001000',
  addressLine1: 'Praca da Se',
  addressNumber: '1',
  addressComplement: null,
  district: 'Se',
  city: 'Sao Paulo',
  stateCode: 'SP',
  website: null,
  businessSegment: 'servicos',
  timezone: 'America/Sao_Paulo',
});

async function reset(): Promise<void> {
  await fixturePool.query(`TRUNCATE
    wandora_private.elus360_provisioning_requests,
    wandora_private.digital_employee_work_operations,
    wandora_private.digital_employee_provider_bindings,
    wandora_private.digital_employee_hire_operations,
    wandora_private.control_plane_provider_bindings,
    wandora_private.digital_employee_catalog_hire_eligibility,
    wandora.organization_profiles,
    wandora.digital_employees,
    wandora.memberships, wandora.user_identities, wandora.users,
    wandora.organizations RESTART IDENTITY CASCADE`);
}

async function counts() {
  const result = await fixturePool.query(`SELECT
    (SELECT count(*)::int FROM wandora.organizations) AS organizations,
    (SELECT count(*)::int FROM wandora.memberships) AS memberships,
    (SELECT count(*)::int FROM wandora.organization_profiles) AS profiles,
    (SELECT count(*)::int FROM wandora.digital_employees) AS employees,
    (SELECT count(*)::int FROM wandora_private.control_plane_provider_bindings) AS mappings,
    (SELECT count(*)::int FROM wandora_private.digital_employee_provider_bindings) AS employee_bindings,
    (SELECT count(*)::int FROM wandora_private.digital_employee_hire_operations WHERE status='completed') AS hire_operations,
    (SELECT count(*)::int FROM wandora_private.elus360_provisioning_requests WHERE status='completed') AS provisioning_requests`);
  return result.rows[0];
}

test('provisionamento de teste é idempotente, cria organização/perfil/Ana ativa e registra vínculo Paperclip↔Core sem duplicar', async () => {
  await reset();
  const provider = new MemoryProvider();
  const adapter = new OrganizationAdapterService(runtimePool, provider, undefined, undefined, () => new Date().toISOString());
  const service = new Elus360ProvisioningService(runtimePool, adapter);
  const companyId = randomUUID();
  const supabaseUserId = randomUUID();
  const requestKey = `elus360:provision:${companyId}`;
  const input = {
    requestKey,
    paperclipCompanyId: companyId,
    supabaseUserId,
    profile: profile('provisioning.e2e@example.test'),
  };

  const first = await service.provision(input);
  assert.equal(first.status, 'completed');
  assert.equal(first.employeeStatus, 'active');
  assert.equal(first.requestKey, requestKey);
  assert.equal(first.paperclipCompanyId, companyId);
  assert.deepEqual(await counts(), {
    organizations: 1, memberships: 1, profiles: 1, employees: 1,
    mappings: 1, employee_bindings: 1, hire_operations: 1, provisioning_requests: 1,
  });
  assert.equal(provider.reconcileCalls, 1);
  assert.equal(provider.activateCalls, 1);

  const replay = await service.provision(input);
  assert.deepEqual(replay, first);
  assert.deepEqual(await counts(), {
    organizations: 1, memberships: 1, profiles: 1, employees: 1,
    mappings: 1, employee_bindings: 1, hire_operations: 1, provisioning_requests: 1,
  });
  assert.equal(provider.reconcileCalls, 1, 'replay não pode chamar o Paperclip de novo');
  assert.equal(provider.activateCalls, 1, 'replay não pode reativar de novo');

  await assert.rejects(
    () => service.provision({ ...input, profile: { ...input.profile, responsibleName: 'Outro Responsavel' } }),
    (error: unknown) => error instanceof Elus360ProvisioningError && error.code === 'provisioning-conflict' && error.status === 409,
  );
  assert.deepEqual(await counts(), {
    organizations: 1, memberships: 1, profiles: 1, employees: 1,
    mappings: 1, employee_bindings: 1, hire_operations: 1, provisioning_requests: 1,
  });

  const secondCompany = randomUUID();
  const secondUser = randomUUID();
  const second = await service.provision({
    requestKey: `elus360:provision:${secondCompany}`,
    paperclipCompanyId: secondCompany,
    supabaseUserId: secondUser,
    profile: profile('second.provisioning@example.test', 'Segunda Empresa'),
  });
  assert.equal(second.status, 'completed');
  assert.notEqual(second.employeeId, first.employeeId);
  assert.notEqual(second.organizationId, first.organizationId);
  assert.deepEqual(await counts(), {
    organizations: 2, memberships: 2, profiles: 2, employees: 2,
    mappings: 2, employee_bindings: 2, hire_operations: 2, provisioning_requests: 2,
  });
  assert.equal(provider.reconcileCalls, 2);

  // The runtime role cannot read the private provisioning journal directly.
  await assert.rejects(
    () => runtimePool.query('SELECT * FROM wandora_private.elus360_provisioning_requests'),
    /permission denied/,
  );
});

test('preparo pausado adia a ativação da Ana até o segundo passo e preserva a idempotência', async () => {
  await reset();
  const provider = new MemoryProvider();
  const adapter = new OrganizationAdapterService(runtimePool, provider, undefined, undefined, () => new Date().toISOString());
  const service = new Elus360ProvisioningService(runtimePool, adapter);
  const companyId = randomUUID();
  const supabaseUserId = randomUUID();
  const input = {
    requestKey: `elus360:provision:${companyId}`,
    paperclipCompanyId: companyId,
    supabaseUserId,
    profile: profile('prepare.deferred@example.test'),
  };

  const prepared = await service.provision({ ...input, deferActivation: true });
  assert.equal(prepared.status, 'prepared');
  assert.equal(prepared.employeeStatus, 'paused');
  assert.equal(provider.reconcileCalls, 1);
  assert.equal(provider.activateCalls, 0);
  const afterPrepare = await counts();
  assert.equal(afterPrepare.organizations, 1);
  assert.equal(afterPrepare.employees, 1);
  assert.equal(afterPrepare.hire_operations, 1);
  assert.equal(afterPrepare.provisioning_requests, 0);
  const pausedRow = await fixturePool.query<{ status: string }>(
    `SELECT status::text AS status FROM wandora.digital_employees
      WHERE organization_id=$1 AND id=$2`,
    [prepared.organizationId, prepared.employeeId],
  );
  assert.equal(pausedRow.rows[0]?.status, 'paused');

  const replayPrepared = await service.provision({ ...input, deferActivation: true });
  assert.equal(replayPrepared.status, 'prepared');
  assert.equal(replayPrepared.employeeId, prepared.employeeId);
  assert.equal(provider.reconcileCalls, 1, 'replay do preparo não chama o Paperclip de novo');
  assert.equal(provider.activateCalls, 0);

  const activated = await service.provision(input);
  assert.equal(activated.status, 'completed');
  assert.equal(activated.employeeStatus, 'active');
  assert.equal(activated.employeeId, prepared.employeeId);
  assert.equal(provider.reconcileCalls, 1);
  assert.equal(provider.activateCalls, 1);
  assert.deepEqual(await counts(), {
    organizations: 1, memberships: 1, profiles: 1, employees: 1,
    mappings: 1, employee_bindings: 1, hire_operations: 1, provisioning_requests: 1,
  });

  const replayActivated = await service.provision(input);
  assert.deepEqual(replayActivated, activated);
  assert.equal(provider.activateCalls, 1, 'replay da ativação não reativa de novo');
});

test('readiness de provisionamento fica pronta com o papel wandora_core_runtime sem SELECT direto na tabela', async () => {
  const checkReady = createRuntimeReadinessChecker(runtimePool, { elus360ProvisioningEnabled: true });
  assert.deepEqual(await checkReady(), { ready: true });
});

test('readiness de provisionamento falha fechada quando falta EXECUTE em uma função e volta ao normal ao restaurar', async () => {
  const checkReady = createRuntimeReadinessChecker(runtimePool, { elus360ProvisioningEnabled: true });
  await readinessAdminPool.query(
    'REVOKE EXECUTE ON FUNCTION wandora_private.finalize_elus360_provisioning_v1(text,uuid) FROM wandora_core_runtime',
  );
  try {
    assert.deepEqual(await checkReady(), {
      ready: false,
      reason: 'elus360-provisioning-database-boundary-unavailable',
    });
  } finally {
    await readinessAdminPool.query(
      'GRANT EXECUTE ON FUNCTION wandora_private.finalize_elus360_provisioning_v1(text,uuid) TO wandora_core_runtime',
    );
  }
  assert.deepEqual(await checkReady(), { ready: true });
});

test('Ana em preparing converge por retry limitado até idle sem registrar incerteza final', async () => {
  await reset();
  const provider = new MemoryProvider();
  provider.activateFailures = 2;
  const adapter = new OrganizationAdapterService(runtimePool, provider, undefined, undefined, () => new Date().toISOString());
  const sleeps: number[] = [];
  const service = new Elus360ProvisioningService(runtimePool, adapter, {
    activationAttempts: 3,
    activationDelayMs: 250,
    sleep: async (delayMs) => { sleeps.push(delayMs); },
  });
  const companyId = randomUUID();
  const supabaseUserId = randomUUID();
  const result = await service.provision({
    requestKey: `elus360:provision:${companyId}`,
    paperclipCompanyId: companyId,
    supabaseUserId,
    profile: profile('prepare.retry@example.test'),
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.employeeStatus, 'active');
  assert.equal(provider.activateCalls, 3);
  assert.deepEqual(sleeps, [250]);
  assert.deepEqual(await counts(), {
    organizations: 1, memberships: 1, profiles: 1, employees: 1,
    mappings: 1, employee_bindings: 1, hire_operations: 1, provisioning_requests: 1,
  });
});

test('Ana que permanece em preparing falha fechada após tentativas limitadas e continua recuperável', async () => {
  await reset();
  const provider = new MemoryProvider();
  provider.activateFailures = 99;
  const adapter = new OrganizationAdapterService(runtimePool, provider, undefined, undefined, () => new Date().toISOString());
  const sleeps: number[] = [];
  const service = new Elus360ProvisioningService(runtimePool, adapter, {
    activationAttempts: 2,
    activationDelayMs: 10,
    sleep: async (delayMs) => { sleeps.push(delayMs); },
  });
  const companyId = randomUUID();
  const requestKey = `elus360:provision:${companyId}`;
  await assert.rejects(
    () => service.provision({
      requestKey,
      paperclipCompanyId: companyId,
      supabaseUserId: randomUUID(),
      profile: profile('prepare.exhausted@example.test'),
    }),
    (error: unknown) => error instanceof Elus360ProvisioningError
      && error.code === 'provider-operation-uncertain'
      && error.status === 503,
  );
  assert.equal(provider.activateCalls, 4, 'duas tentativas do serviço, cada uma com até duas chamadas do adapter');
  assert.deepEqual(sleeps, [10]);
  const requestRow = await fixturePool.query<{ status: string; organization_id: string }>(
    'SELECT status, organization_id::text FROM wandora_private.elus360_provisioning_requests WHERE request_key=$1',
    [requestKey],
  );
  assert.equal(requestRow.rows[0]?.status, 'core_ready');
  const employeeRow = await fixturePool.query<{ status: string }>(
    `SELECT status::text AS status FROM wandora.digital_employees
      WHERE organization_id=$1 AND display_name='Ana'`,
    [requestRow.rows[0]?.organization_id],
  );
  assert.equal(employeeRow.rows[0]?.status, 'paused');
});
