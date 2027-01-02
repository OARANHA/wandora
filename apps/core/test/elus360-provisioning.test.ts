import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPaperclipOrganizationAdapterFileSecretResolver, derivePaperclipOrganizationAdapterHmacSecret } from '../src/organization-adapter/secret-custody.js';
import { loadRuntimeConfig } from '../src/runtime/config.js';
import { createElus360ProvisioningHandler, signElus360ProvisioningRequest } from '../src/provisioning/handler.js';
import { Elus360ProvisioningError, type Elus360ProvisioningInput } from '../src/provisioning/elus360-provisioning.js';

const NOW = 1_790_000_000;
const SECRET = 'p'.repeat(64);
const COMPANY = '32784eba-1410-4c8e-b271-ab0f828797a1';
const USER = 'f667bf86-1111-4111-8111-111111111111';

const profile = {
  organizationDisplayName: 'Wandora Provisioning E2E',
  entityType: 'pj' as const,
  legalName: 'Wandora Provisioning E2E LTDA',
  taxId: '11222333000181',
  responsibleName: 'Responsavel Teste',
  contactEmail: 'cliente.provisioning@example.test',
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
};
const input: Elus360ProvisioningInput = {
  requestKey: `elus360:provision:${COMPANY}`,
  paperclipCompanyId: COMPANY,
  supabaseUserId: USER,
  profile,
};

test('provisioning handler exige HMAC, timestamp e corpo exatos e sanitiza erros', async () => {
  const result = {
    requestKey: input.requestKey,
    organizationId: '00000000-0000-4000-8000-0000000000a1',
    userId: '00000000-0000-4000-8000-0000000000b1',
    employeeId: '00000000-0000-4000-8000-0000000000c1',
    employeeStatus: 'active' as const,
    paperclipCompanyId: COMPANY,
    status: 'completed' as const,
  };
  const handler = createElus360ProvisioningHandler({
    secret: SECRET,
    now: () => NOW * 1000,
    service: { async provision() { return result; } },
  });
  const rawBody = JSON.stringify({
    requestKey: input.requestKey,
    paperclipCompanyId: COMPANY,
    supabaseUserId: USER,
    profile,
  });
  const timestamp = String(NOW);
  const signature = signElus360ProvisioningRequest(SECRET, timestamp, rawBody);
  const ok = await handler({ rawBody, timestamp, signature });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { status: 'completed', provisioning: result });

  assert.deepEqual(await handler({ rawBody, timestamp, signature: `sha256=${'0'.repeat(64)}` }), {
    status: 401, body: { error: 'unauthorized' },
  });
  assert.deepEqual(await handler({ rawBody, timestamp: String(NOW - 301), signature }), {
    status: 401, body: { error: 'unauthorized' },
  });
  assert.deepEqual(await handler({
    rawBody: JSON.stringify({ ...JSON.parse(rawBody), extra: true }),
    timestamp,
    signature: signElus360ProvisioningRequest(SECRET, timestamp, JSON.stringify({ ...JSON.parse(rawBody), extra: true })),
  }), { status: 400, body: { error: 'invalid-provisioning-request' } });

  const conflictHandler = createElus360ProvisioningHandler({
    secret: SECRET,
    now: () => NOW * 1000,
    service: {
      async provision() {
        throw new Elus360ProvisioningError('provisioning-conflict', 409, 'conflict');
      },
    },
  });
  assert.deepEqual(await conflictHandler({ rawBody, timestamp, signature }), {
    status: 409, body: { error: 'provisioning-conflict' },
  });
});

test('derivação HMAC do organization adapter é determinística por empresa e arquivo existente tem precedência', async () => {
  const derivedA = derivePaperclipOrganizationAdapterHmacSecret(SECRET, COMPANY);
  const derivedB = derivePaperclipOrganizationAdapterHmacSecret(SECRET, COMPANY.toUpperCase());
  assert.equal(derivedA, derivedB);
  assert.equal(/^[0-9a-f]{64}$/.test(derivedA), true);
  assert.notEqual(derivedA, derivePaperclipOrganizationAdapterHmacSecret(SECRET, '11111111-1111-4111-8111-111111111111'));

  const resolver = createPaperclipOrganizationAdapterFileSecretResolver({
    secretDirectory: '/run/secrets/test',
    readSecretFile: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); },
    deriveSecret: (companyId) => derivePaperclipOrganizationAdapterHmacSecret(SECRET, companyId),
  });
  assert.equal(await resolver(COMPANY), derivedA);

  const fileResolver = createPaperclipOrganizationAdapterFileSecretResolver({
    secretDirectory: '/run/secrets/test',
    readSecretFile: async () => `${'f'.repeat(64)}\n`,
    deriveSecret: () => derivedA,
  });
  assert.equal(await fileResolver(COMPANY), 'f'.repeat(64));
  await assert.rejects(
    () => createPaperclipOrganizationAdapterFileSecretResolver({
      secretDirectory: '/run/secrets/test',
      readSecretFile: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); },
    })(COMPANY),
    /missing/,
  );
});

test('config de provisioning é opt-in e exige adapter, ativação e HMAC distinto', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wandora-elus360-provisioning-config-'));
  try {
    const db = join(root, 'db'); const ingress = join(root, 'ingress'); const bridge = join(root, 'bridge');
    const orgDir = join(root, 'org'); const provisioning = join(root, 'provisioning');
    await Promise.all([
      writeFile(db, 'synthetic-db-password\n', { mode: 0o600 }),
      writeFile(ingress, 'i'.repeat(40), { mode: 0o600 }),
      writeFile(bridge, 'b'.repeat(40), { mode: 0o600 }),
      writeFile(provisioning, 'p'.repeat(64), { mode: 0o600 }),
      mkdir(orgDir, { mode: 0o700 }),
    ]);
    const base: NodeJS.ProcessEnv = {
      WANDORA_CORE_MODE: 'database',
      WANDORA_CORE_DB_PASSWORD_FILE: db,
      WANDORA_HUMAN_API_ENABLED: 'true',
      WANDORA_AUTH_JWKS_URL: 'https://supabase.example/.well-known/jwks.json',
      WANDORA_AUTH_ISSUER: 'https://supabase.example/auth/v1',
      WANDORA_AUTH_AUDIENCE: 'authenticated',
      WANDORA_GATEWAY_INGRESS_ENABLED: 'true',
      WANDORA_GATEWAY_INGRESS_SECRET_FILE: ingress,
      WANDORA_AGENT_RUNTIME_MODE: 'mastra-deterministic',
      WANDORA_ORGANIZATION_ADAPTER_ENABLED: 'true',
      WANDORA_ORGANIZATION_ADAPTER_WEBHOOK_URL: 'http://wandora-paperclip:3100/api/plugins/wandora.organization-adapter-v1/webhooks/employee-reconcile',
      WANDORA_ORGANIZATION_ADAPTER_SECRET_DIRECTORY: orgDir,
      WANDORA_PAPERCLIP_EXECUTION_BRIDGE_ENABLED: 'true',
      WANDORA_PAPERCLIP_EXECUTION_BRIDGE_SECRET_FILE: bridge,
      WANDORA_HUMAN_DIGITAL_EMPLOYEE_ACTIVATION_ENABLED: 'true',
      WANDORA_ORGANIZATION_ADAPTER_ACTIVATION_WEBHOOK_URL: 'http://wandora-paperclip:3100/api/plugins/wandora.organization-adapter-v1/webhooks/employee-activate',
    };
    assert.equal((await loadRuntimeConfig(base)).elus360Provisioning, undefined);
    await assert.rejects(
      loadRuntimeConfig({ ...base, WANDORA_ELUS360_PROVISIONING_ENABLED: 'true' }),
      /WANDORA_ELUS360_PROVISIONING_SECRET_FILE is required/,
    );
    const configured = await loadRuntimeConfig({
      ...base,
      WANDORA_ELUS360_PROVISIONING_ENABLED: 'true',
      WANDORA_ELUS360_PROVISIONING_SECRET_FILE: provisioning,
    });
    assert.deepEqual(configured.elus360Provisioning, { secret: 'p'.repeat(64) });
    assert.equal(configured.organizationAdapter?.provisioningSecret, 'p'.repeat(64));
    await assert.rejects(
      loadRuntimeConfig({
        ...base,
        WANDORA_HUMAN_DIGITAL_EMPLOYEE_ACTIVATION_ENABLED: 'false',
        WANDORA_ORGANIZATION_ADAPTER_ACTIVATION_WEBHOOK_URL: undefined,
        WANDORA_ELUS360_PROVISIONING_ENABLED: 'true',
        WANDORA_ELUS360_PROVISIONING_SECRET_FILE: provisioning,
      }),
      /requires Digital Employee Activation/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('provisioning handler aceita deferActivation assinado e devolve prepared sem ativar a Ana', async () => {
  const prepared = {
    requestKey: input.requestKey,
    organizationId: '00000000-0000-4000-8000-0000000000a1',
    userId: '00000000-0000-4000-8000-0000000000b1',
    employeeId: '00000000-0000-4000-8000-0000000000c1',
    employeeStatus: 'paused' as const,
    paperclipCompanyId: COMPANY,
    status: 'prepared' as const,
  };
  let received: Elus360ProvisioningInput | undefined;
  const handler = createElus360ProvisioningHandler({
    secret: SECRET,
    now: () => NOW * 1000,
    service: {
      async provision(inputValue) {
        received = inputValue;
        return prepared;
      },
    },
  });
  const rawBody = JSON.stringify({
    requestKey: input.requestKey,
    paperclipCompanyId: COMPANY,
    supabaseUserId: USER,
    profile,
    deferActivation: true,
  });
  const timestamp = String(NOW);
  const signature = signElus360ProvisioningRequest(SECRET, timestamp, rawBody);
  const response = await handler({ rawBody, timestamp, signature });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { status: 'prepared', provisioning: prepared });
  assert.equal(received?.deferActivation, true);

  const invalidBody = JSON.stringify({
    requestKey: input.requestKey,
    paperclipCompanyId: COMPANY,
    supabaseUserId: USER,
    profile,
    deferActivation: 'yes',
  });
  const invalid = await handler({
    rawBody: invalidBody,
    timestamp,
    signature: signElus360ProvisioningRequest(SECRET, timestamp, invalidBody),
  });
  assert.deepEqual(invalid, { status: 400, body: { error: 'invalid-provisioning-request' } });
});
