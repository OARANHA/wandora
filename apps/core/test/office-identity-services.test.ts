import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  createEmployeeMailboxAdapter,
  createSimulatedEmployeeMailboxProvider,
} from '../src/employee-mailbox/adapter.js';
import {
  createOfficeIdentityServicesHandler,
} from '../src/office-identity-services/handler.js';
import {
  createOfficeIdentityServicesProjectionService,
} from '../src/office-identity-services/projection.js';
import {
  createOwnerWhatsappChannelAdapter,
  createSimulatedOwnerApprovalDecider,
  createSimulatedOwnerChannelDirectory,
  createSimulatedOwnerWhatsappProvider,
} from '../src/owner-whatsapp-channel/adapter.js';
import { loadRuntimeConfig } from '../src/runtime/config.js';
import { createRuntimeServer } from '../src/runtime/server.js';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const EMP_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EMP_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_OWNER_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const USER_OWNER_B = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PHONE_A = '+5511900000001';
const PHONE_B = '+5511900000002';
const NOW = '2026-12-28T15:00:00.000Z';
const TOKEN = 'office-projection-token-0123456789abcdef';

function mailboxAdapter(env = {
  WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true',
  WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'simulated',
}) {
  let counter = 0;
  return createEmployeeMailboxAdapter({
    audit: () => {},
    ...(env ? {} : { provider: null, unavailable: 'provider-disabled' as const }),
    ...(env ? { provider: createSimulatedEmployeeMailboxProvider() } : {}),
    now: () => NOW,
    generateId: () => `id-${String(++counter).padStart(4, '0')}`,
  });
}

function ownerHarness(providerEnabled = true) {
  const directory = createSimulatedOwnerChannelDirectory();
  for (const [org, user] of [[ORG_A, USER_OWNER_A], [ORG_B, USER_OWNER_B]] as const) {
    directory.setUserActive(user, true);
    directory.setOrganizationActive(org, true);
    directory.setMembership({ organizationId: org, userId: user, role: 'owner', active: true });
  }
  let counter = 0;
  const adapter = createOwnerWhatsappChannelAdapter({
    audit: () => {},
    provider: providerEnabled ? createSimulatedOwnerWhatsappProvider() : null,
    unavailable: providerEnabled ? 'provider-not-configured' : 'provider-disabled',
    decider: createSimulatedOwnerApprovalDecider(),
    directory,
    now: () => NOW,
    generateId: () => `id-${String(++counter).padStart(4, '0')}`,
    generateCode: () => 'ABCD-2345',
  });
  return adapter;
}

async function bindOwner(
  adapter: ReturnType<typeof ownerHarness>,
  organizationId: string,
  userId: string,
  phone: string,
  messageId: string,
): Promise<void> {
  const created = await adapter.createBindingCode({ organizationId, userId });
  await adapter.bindFromMessage({
    messageId,
    fromPhone: phone,
    kind: 'text',
    text: `CONECTAR ${created.code}`,
  });
}

test('adapter read projections expose only simulated identities and never provider or phone data', async () => {
  const mailboxes = mailboxAdapter();
  const provisioned = await mailboxes.provisionSimulatedMailbox({
    organizationId: ORG_A,
    employeeId: EMP_A,
    localPart: 'ana',
  });
  const listed = mailboxes.listSimulatedMailboxes();
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.address, 'ana@simulado.wandora.invalid');
  assert.equal(listed[0]?.status, 'simulated');
  const serializedMailbox = JSON.stringify(listed);
  assert.equal(serializedMailbox.includes('providerMailboxRef'), false);
  assert.equal(serializedMailbox.includes('sim-'), false);
  assert.equal(provisioned.mailbox.address.endsWith('@simulado.wandora.invalid'), true);

  const disabledMailbox = createEmployeeMailboxAdapter({
    audit: () => {},
    provider: null,
    unavailable: 'provider-disabled',
  });
  assert.deepEqual(disabledMailbox.listSimulatedMailboxes(), []);

  const owner = ownerHarness();
  await bindOwner(owner, ORG_A, USER_OWNER_A, PHONE_A, 'msg-a-1');
  const activeOrgs = owner.listActiveSimulatedOrganizationIds();
  assert.deepEqual(activeOrgs, [ORG_A]);
  const serializedOwner = JSON.stringify(activeOrgs);
  for (const forbidden of [PHONE_A, USER_OWNER_A, 'obind-', 'sha256:']) {
    assert.equal(serializedOwner.includes(forbidden), false, `leaked ${forbidden}`);
  }
  const disabledOwner = ownerHarness(false);
  assert.deepEqual(disabledOwner.listActiveSimulatedOrganizationIds(), []);
});

test('projection isolates organizations, maps only hired catalog agents and fail-closes invalid data', async () => {
  const mailboxes = mailboxAdapter();
  await mailboxes.provisionSimulatedMailbox({ organizationId: ORG_A, employeeId: EMP_A, localPart: 'ana' });
  await mailboxes.provisionSimulatedMailbox({ organizationId: ORG_B, employeeId: EMP_B, localPart: 'vendas' });
  const owner = ownerHarness();
  await bindOwner(owner, ORG_B, USER_OWNER_B, PHONE_B, 'msg-b-1');

  const projectionService = createOfficeIdentityServicesProjectionService({
    mailboxSource: {
      listSimulatedMailboxes: () => [
        ...mailboxes.listSimulatedMailboxes(),
        // Fora do contrato: domínio real, id inválido e endereço duplicado.
        { organizationId: ORG_A, employeeId: EMP_A, address: 'ana@example.com', status: 'simulated' },
        { organizationId: ORG_A, employeeId: 'bad id', address: 'bad@simulado.wandora.invalid', status: 'simulated' },
        { organizationId: ORG_A, employeeId: EMP_B, address: 'ana@simulado.wandora.invalid', status: 'simulated' },
      ],
    },
    ownerChannelSource: owner,
    scopeRepository: {
      async resolveOrganizationScope(organizationId) {
        if (organizationId === ORG_A) {
          return {
            providerCompanyRef: 'b98e1128-54df-42ce-ac38-823162af3741',
            catalogKeysByEmployee: { [EMP_A]: 'ana-commercial-v1' },
          };
        }
        if (organizationId === ORG_B) {
          return {
            providerCompanyRef: 'a63f27a8-dbac-4552-a456-b3a21302226b',
            // Sem catalog key contratada para EMP_B: e-mail não pode ser presumido.
            catalogKeysByEmployee: {},
          };
        }
        return null;
      },
    },
    now: () => NOW,
  });

  const projection = await projectionService.build();
  assert.equal(projection.generatedAt, NOW);
  assert.equal(projection.organizations.length, 2);

  const companyA = projection.organizations.find((item) => item.providerCompanyRef === 'b98e1128-54df-42ce-ac38-823162af3741');
  const companyB = projection.organizations.find((item) => item.providerCompanyRef === 'a63f27a8-dbac-4552-a456-b3a21302226b');
  assert.ok(companyA);
  assert.ok(companyB);
  assert.deepEqual(companyA.employeeMailbox, {
    state: 'simulated',
    mailboxes: [{ employeeId: EMP_A, catalogKey: 'ana-commercial-v1', address: 'ana@simulado.wandora.invalid' }],
  });
  assert.deepEqual(companyA.ownerWhatsappChannel, { state: 'not-configured' });
  assert.deepEqual(companyB.employeeMailbox, { state: 'not-configured', mailboxes: [] });
  assert.deepEqual(companyB.ownerWhatsappChannel, { state: 'simulated' });

  const serialized = JSON.stringify(projection);
  for (const forbidden of [PHONE_A, PHONE_B, USER_OWNER_A, USER_OWNER_B, 'obind-', 'phoneHash', 'phoneMasked', 'example.com']) {
    assert.equal(serialized.includes(forbidden), false, `projection leaked ${forbidden}`);
  }
  assert.equal(JSON.stringify(companyA).includes('vendas@simulado'), false);
  assert.equal(JSON.stringify(companyB).includes('ana@simulado'), false);
});

test('projection omits an organization when scope resolution fails closed', async () => {
  const mailboxes = mailboxAdapter();
  await mailboxes.provisionSimulatedMailbox({ organizationId: ORG_A, employeeId: EMP_A, localPart: 'ana' });
  const projection = await createOfficeIdentityServicesProjectionService({
    mailboxSource: mailboxes,
    ownerChannelSource: { listActiveSimulatedOrganizationIds: () => [] },
    scopeRepository: {
      async resolveOrganizationScope() {
        throw new Error('database unavailable');
      },
    },
    now: () => NOW,
  }).build();
  assert.deepEqual(projection, { generatedAt: NOW, organizations: [] });
});

test('Office identity projection handler requires the service bearer token and fails closed', async () => {
  assert.throws(
    () => createOfficeIdentityServicesHandler({
      token: 'too-short',
      service: { async build() { return { generatedAt: NOW, organizations: [] }; } },
    }),
    /token_invalid/,
  );

  const handler = createOfficeIdentityServicesHandler({
    token: TOKEN,
    service: { async build() { return { generatedAt: NOW, organizations: [] }; } },
  });
  assert.deepEqual(await handler({ authorization: undefined }), { status: 401, body: { error: 'unauthorized' } });
  assert.deepEqual(await handler({ authorization: 'Bearer wrong-token' }), { status: 401, body: { error: 'unauthorized' } });
  assert.deepEqual(
    await handler({ authorization: `Bearer ${'z'.repeat(TOKEN.length)}` }),
    { status: 401, body: { error: 'unauthorized' } },
  );
  assert.deepEqual(
    await handler({ authorization: `Bearer ${TOKEN}` }),
    { status: 200, body: { generatedAt: NOW, organizations: [] } },
  );

  const failing = createOfficeIdentityServicesHandler({
    token: TOKEN,
    service: { async build() { throw new Error('projection failed'); } },
  });
  assert.deepEqual(
    await failing({ authorization: `Bearer ${TOKEN}` }),
    { status: 503, body: { error: 'projection-unavailable' } },
  );
});

test('runtime route is absent when not configured and enforces GET + 401 without token', async () => {
  const checkReady = async () => ({ ready: true as const });
  const withoutRoute = createRuntimeServer({ mode: 'standby', checkReady });
  withoutRoute.listen(0, '127.0.0.1');
  await once(withoutRoute, 'listening');
  try {
    const address = withoutRoute.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    const response = await fetch(`http://127.0.0.1:${address.port}/internal/v1/office/identity-services`);
    assert.equal(response.status, 404);
  } finally {
    await new Promise<void>((resolve) => withoutRoute.close(() => resolve()));
  }

  const handler = createOfficeIdentityServicesHandler({
    token: TOKEN,
    service: { async build() { return { generatedAt: NOW, organizations: [] }; } },
  });
  const withRoute = createRuntimeServer({
    mode: 'standby',
    checkReady,
    handleOfficeIdentityServices: handler,
  });
  withRoute.listen(0, '127.0.0.1');
  await once(withRoute, 'listening');
  try {
    const address = withRoute.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    const base = `http://127.0.0.1:${address.port}/internal/v1/office/identity-services`;
    assert.equal((await fetch(base)).status, 401);
    assert.equal((await fetch(base, { headers: { authorization: 'Bearer nope' } })).status, 401);
    assert.equal((await fetch(base, { method: 'POST' })).status, 405);
    const allowed = await fetch(base, { headers: { authorization: `Bearer ${TOKEN}` } });
    assert.equal(allowed.status, 200);
    assert.deepEqual(await allowed.json(), { generatedAt: NOW, organizations: [] });
  } finally {
    await new Promise<void>((resolve) => withRoute.close(() => resolve()));
  }
});

test('runtime config keeps the projection off by default and requires a distinct mounted token', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-office-projection-'));
  const dbSecret = join(dir, 'db-password');
  const tokenFile = join(dir, 'office-projection-token');
  try {
    await writeFile(dbSecret, 'synthetic-test-password\n', { mode: 0o600 });
    await writeFile(tokenFile, `${TOKEN}\n`, { mode: 0o600 });
    const config = await loadRuntimeConfig({
      WANDORA_CORE_MODE: 'database',
      WANDORA_CORE_DB_PASSWORD_FILE: dbSecret,
      WANDORA_OFFICE_IDENTITY_PROJECTION_ENABLED: 'true',
      WANDORA_OFFICE_IDENTITY_PROJECTION_TOKEN_FILE: tokenFile,
    });
    assert.deepEqual(config.officeIdentityProjection, { token: TOKEN });

    const disabled = await loadRuntimeConfig({
      WANDORA_CORE_MODE: 'database',
      WANDORA_CORE_DB_PASSWORD_FILE: dbSecret,
    });
    assert.equal(disabled.officeIdentityProjection, undefined);

    await assert.rejects(
      loadRuntimeConfig({
        WANDORA_CORE_MODE: 'standby',
        WANDORA_OFFICE_IDENTITY_PROJECTION_ENABLED: 'true',
        WANDORA_OFFICE_IDENTITY_PROJECTION_TOKEN_FILE: tokenFile,
      }),
      /cannot be enabled while Wandora Core is in standby/,
    );
    await assert.rejects(
      loadRuntimeConfig({
        WANDORA_CORE_MODE: 'database',
        WANDORA_CORE_DB_PASSWORD_FILE: dbSecret,
        WANDORA_OFFICE_IDENTITY_PROJECTION_ENABLED: 'true',
        WANDORA_OFFICE_IDENTITY_PROJECTION_TOKEN_FILE: join(dir, 'missing'),
      }),
      /mounted regular file/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
