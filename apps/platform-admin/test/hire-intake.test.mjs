import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPlatformAdminServer } from '../src/server.mjs';
import { loadConfig } from '../src/config.mjs';

const COMPANY_ID = 'b98e1128-54df-42ce-ac38-823162af3741';
const SECRET_ID = '57d347a9-bd5d-43ce-aa16-d7a7f34d0384';
const REQUEST_KEY = '6f1c6a1e-5d8e-4d2a-9a03-1f7f1a2b3c4d';
const INTAKE_TOKEN = 'site-intake-test-token-1234567890abcdef';
const BRIDGE_TOKEN = 'dsk_test_bridge_token_1234567890abcdef';
const STRIPE_KEY = 'sk_test_1234567890abcdef';
const BRIDGE_SECRET_KEY = 'wandora.elus360.bridge-token';
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status });

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
async function close(server) { await new Promise((resolve) => server.close(resolve)); }

function fullProfile(email = 'maria@padariaaurora.example') {
  return {
    organizationDisplayName: 'Padaria Aurora',
    entityType: 'pj',
    legalName: 'Padaria Aurora Ltda',
    taxId: '11222333000181',
    responsibleName: 'Maria Souza',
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
  };
}

function makeConfig(dir, overrides = {}) {
  const authFile = overrides.authFile ?? join(dir, 'operator-auth.json');
  const bridgeToken = overrides.bridgeToken === undefined ? BRIDGE_TOKEN : overrides.bridgeToken;
  return {
    port: 8790,
    dataDir: overrides.dataDir ?? join(dir, 'data'),
    paperclip: { apiBase: 'http://paperclip.test', authFile },
    stripe: {
      secretKey: STRIPE_KEY,
      apiBase: 'https://stripe.test',
      elus360PriceId: 'price_elus360test',
      funcionarioPriceId: 'price_funcionario297',
      successUrl: 'https://control.wandora.test/escritorio/?ok=1',
      cancelUrl: 'https://control.wandora.test/escritorio/?cancel=1',
    },
    hireIntake: { token: overrides.token ?? INTAKE_TOKEN },
    ...(bridgeToken ? { elusBridgeToken: bridgeToken } : {}),
    auth: {
      jwksUrl: 'https://supabase.wandora.test/auth/v1/.well-known/jwks.json',
      issuer: 'https://supabase.wandora.test/auth/v1',
      audience: 'authenticated',
      subjects: new Set(['platform-operator']),
      publishableKey: 'sb_publishable_test_key_123456',
      tokenUrl: 'https://supabase.wandora.test/auth/v1/token?grant_type=password',
      fetchImpl: async () => jsonResponse({ keys: [] }),
    },
  };
}

function makeMock({
  priceAmount = 29700,
  priceInterval = 'month',
  productName = 'Funcionário Digital',
  existingSecret = false,
  secretCreateStatus = 200,
} = {}) {
  const calls = {
    paperclipCreate: [],
    paymentLinkForms: [],
    priceLookups: [],
    secretGets: [],
    secretCreates: [],
  };
  const state = {
    secrets: existingSecret ? [{ id: SECRET_ID, key: BRIDGE_SECRET_KEY, status: 'active' }] : [],
  };
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(String(url));
    const path = parsed.pathname;
    if (parsed.origin === 'https://stripe.test') {
      if (path === '/v1/prices/price_funcionario297') {
        calls.priceLookups.push(path);
        return jsonResponse({
          id: 'price_funcionario297',
          active: true,
          livemode: false,
          unit_amount: priceAmount,
          currency: 'brl',
          recurring: { interval: priceInterval },
          product: { id: 'prod_funcionario', name: productName, livemode: false },
        });
      }
      if (path === '/v1/payment_links' && init.method === 'POST') {
        calls.paymentLinkForms.push(String(init.body ?? ''));
        return jsonResponse({ id: 'plink_test_hire_1', livemode: false, active: true, url: 'https://buy.stripe.com/test_hire_link' });
      }
      return jsonResponse({}, 404);
    }
    if (parsed.origin === 'http://paperclip.test') {
      if (path === '/api/companies' && init.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}'));
        calls.paperclipCreate.push(body);
        return jsonResponse({ id: COMPANY_ID, name: body.name, status: 'active' });
      }
      if (path === `/api/companies/${COMPANY_ID}` && init.method === 'GET') {
        return jsonResponse({ id: COMPANY_ID, status: 'active' });
      }
      if (path === `/api/companies/${COMPANY_ID}/secrets` && init.method === 'GET') {
        calls.secretGets.push(path);
        return jsonResponse({ secrets: state.secrets });
      }
      if (path === `/api/companies/${COMPANY_ID}/secrets` && init.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}'));
        calls.secretCreates.push(body);
        if (secretCreateStatus >= 400) {
          return jsonResponse({ error: 'paperclip-secret-failed' }, secretCreateStatus);
        }
        const created = { id: SECRET_ID, key: body.key, status: 'active' };
        state.secrets.push(created);
        return jsonResponse({ secret: created });
      }
      return jsonResponse({}, 404);
    }
    return jsonResponse({}, 404);
  };
  return { calls, state, fetchImpl };
}

function assertProfileMetadata(form, profile) {
  assert.equal(form.get('metadata[provisioning_version]'), 'elus360-v1');
  assert.equal(form.get('subscription_data[metadata][provisioning_version]'), 'elus360-v1');
  const expected = {
    org: profile.organizationDisplayName,
    entity: profile.entityType,
    legal: profile.legalName,
    tax: profile.taxId,
    resp: profile.responsibleName,
    email: profile.contactEmail,
    phone: profile.phone,
    postal: profile.postalCode,
    line1: profile.addressLine1,
    number: profile.addressNumber,
    district: profile.district,
    city: profile.city,
    state: profile.stateCode,
    timezone: profile.timezone,
    segment: profile.businessSegment,
  };
  for (const [shortKey, value] of Object.entries(expected)) {
    assert.equal(form.get(`metadata[prov_${shortKey}]`), value);
    assert.equal(form.get(`subscription_data[metadata][prov_${shortKey}]`), value);
  }
}

test('cadastro guiado da Ana custodia o segredo do bridge e gera link R$ 297/mes com perfil completo', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-hire-intake-'));
  const dataDir = join(dir, 'data');
  const authFile = join(dir, 'operator-auth.json');
  await writeFile(authFile, JSON.stringify({ credentials: { 'http://paperclip.test': { token: 'operator-token-123456' } } }));
  const mock = makeMock();
  const server = createPlatformAdminServer(makeConfig(dir, { dataDir, authFile }), {
    fetchImpl: mock.fetchImpl,
    refreshEnabled: false,
    refreshAfterAction: false,
    logger: { error() {} },
  });
  const base = await listen(server);
  const profile = fullProfile('maria@padariaaurora.example');
  const payload = {
    requestKey: REQUEST_KEY,
    name: 'Maria Souza',
    companyName: 'Padaria Aurora Ltda',
    email: 'Maria@PadariaAurora.example',
    website: '',
    companyProfile: profile,
  };
  try {
    const first = await fetch(`${base}/internal/v1/platform/intake/elus360-hire`, {
      method: 'POST',
      headers: { authorization: `Bearer ${INTAKE_TOKEN}`, 'content-type': 'application/json', 'idempotency-key': REQUEST_KEY },
      body: JSON.stringify(payload),
    });
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.ok, true);
    assert.equal(firstBody.replayed, false);
    assert.equal(firstBody.result.company.id, COMPANY_ID);
    assert.equal(firstBody.result.paymentLink.id, 'plink_test_hire_1');
    assert.equal(firstBody.result.paymentLink.url, `https://buy.stripe.com/test_hire_link?client_reference_id=${COMPANY_ID}`);
    assert.equal(firstBody.result.paymentLink.amountCents, 29700);
    assert.equal(firstBody.result.paymentLink.currency, 'brl');
    assert.equal(firstBody.result.paymentLink.billingCycle, 'monthly');
    assert.equal(firstBody.result.paymentLink.productName, 'Funcionário Digital');
    assert.equal(firstBody.result.paymentLink.testMode, true);
    assert.equal(firstBody.result.paymentLink.provisioningProfile, true);

    assert.equal(mock.calls.paperclipCreate.length, 1);
    assert.deepEqual(mock.calls.paperclipCreate[0], { name: 'Padaria Aurora Ltda' });
    assert.equal(mock.calls.secretGets.length, 1);
    assert.equal(mock.calls.secretCreates.length, 1);
    assert.equal(mock.calls.secretCreates[0].key, BRIDGE_SECRET_KEY);
    assert.equal(mock.calls.secretCreates[0].value, BRIDGE_TOKEN);
    assert.equal(mock.calls.secretCreates[0].provider, 'local_encrypted');
    assert.equal(mock.calls.secretCreates[0].managedMode, 'paperclip_managed');
    assert.equal(mock.state.secrets.length, 1);

    assert.equal(mock.calls.paymentLinkForms.length, 1);
    const form = new URLSearchParams(mock.calls.paymentLinkForms[0]);
    assert.equal(form.get('line_items[0][price]'), 'price_funcionario297');
    assert.equal(form.get('line_items[0][quantity]'), '1');
    assert.equal(form.get('metadata[paperclip_company_id]'), COMPANY_ID);
    assert.equal(form.get('metadata[product]'), 'elus360');
    assert.equal(form.get('subscription_data[metadata][paperclip_company_id]'), COMPANY_ID);
    assert.equal(form.get('subscription_data[metadata][product]'), 'elus360');
    assertProfileMetadata(form, profile);
    assert.equal(form.get('client_reference_id'), null);
    assert.equal(form.get('customer_email'), null);

    const responseRaw = JSON.stringify(firstBody);
    const ledgerRaw = await readFile(join(dataDir, 'hire-intake.json'), 'utf8');
    const auditRaw = await readFile(join(dataDir, 'audit.jsonl'), 'utf8');
    for (const secret of [BRIDGE_TOKEN, STRIPE_KEY, INTAKE_TOKEN]) {
      assert.equal(responseRaw.includes(secret), false, 'resposta nao pode conter segredo');
      assert.equal(auditRaw.includes(secret), false, 'auditoria nao pode conter segredo');
      assert.equal(ledgerRaw.includes(secret), false, 'ledger nao pode conter segredo');
      assert.equal(form.toString().includes(secret), false, 'metadados nao podem conter segredo');
    }
    for (const pii of ['Maria Souza', 'Maria@PadariaAurora.example', 'maria@padariaaurora.example', 'Padaria Aurora Ltda', '11222333000181', 'Praca da Se', '11999999999']) {
      assert.equal(responseRaw.includes(pii), false, `resposta nao pode conter ${pii}`);
      assert.equal(auditRaw.includes(pii), false, `auditoria nao pode conter ${pii}`);
      assert.equal(ledgerRaw.includes(pii), false, `ledger nao pode conter ${pii}`);
    }
    const entries = auditRaw.trim().split('\n').map((line) => JSON.parse(line));
    assert.ok(entries.some((entry) => entry.action === 'company.hire.elus360' && entry.target.id === COMPANY_ID && entry.after.plan === 'funcionario'));
    const linkAudit = entries.find((entry) => entry.action === 'company.payment-link.elus360');
    assert.ok(linkAudit);
    assert.equal(linkAudit.after.amountCents, 29700);
    assert.equal(linkAudit.after.plan, 'funcionario');
    assert.equal(linkAudit.after.provisioningProfile, true);
    assert.equal(linkAudit.after.bridgeSecretCustodied, true);
    assert.equal(linkAudit.after.bridgeSecretCreated, true);
    assert.ok(entries.every((entry) => entry.actor.subject === 'wandora-site-intake'));

    const replay = await fetch(`${base}/internal/v1/platform/intake/elus360-hire`, {
      method: 'POST',
      headers: { authorization: `Bearer ${INTAKE_TOKEN}`, 'content-type': 'application/json', 'idempotency-key': REQUEST_KEY },
      body: JSON.stringify(payload),
    });
    assert.equal(replay.status, 200);
    const replayBody = await replay.json();
    assert.equal(replayBody.replayed, true);
    assert.deepEqual(replayBody.result, firstBody.result);
    assert.equal(mock.calls.paperclipCreate.length, 1, 'replay nao pode criar outra empresa');
    assert.equal(mock.calls.secretCreates.length, 1, 'replay nao pode custodiar outro segredo');
    assert.equal(mock.calls.secretGets.length, 1, 'replay nao pode consultar segredos de novo');
    assert.equal(mock.calls.paymentLinkForms.length, 1, 'replay nao pode gerar outro link');
  } finally {
    await close(server);
  }
});

test('intake reutiliza segredo do bridge ja ativo sem recriar e registra custodia sem valor', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-hire-intake-secret-'));
  const dataDir = join(dir, 'data');
  const authFile = join(dir, 'operator-auth.json');
  await writeFile(authFile, JSON.stringify({ credentials: { 'http://paperclip.test': { token: 'operator-token-123456' } } }));
  const mock = makeMock({ existingSecret: true });
  const server = createPlatformAdminServer(makeConfig(dir, { dataDir, authFile }), {
    fetchImpl: mock.fetchImpl,
    refreshEnabled: false,
    refreshAfterAction: false,
    logger: { error() {} },
  });
  const base = await listen(server);
  try {
    const response = await fetch(`${base}/internal/v1/platform/intake/elus360-hire`, {
      method: 'POST',
      headers: { authorization: `Bearer ${INTAKE_TOKEN}`, 'content-type': 'application/json', 'idempotency-key': REQUEST_KEY },
      body: JSON.stringify({
        requestKey: REQUEST_KEY,
        name: 'Maria Souza',
        companyName: 'Padaria Aurora Ltda',
        email: 'maria@padariaaurora.example',
        website: '',
        companyProfile: fullProfile(),
      }),
    });
    assert.equal(response.status, 200);
    assert.equal(mock.calls.secretGets.length, 1);
    assert.equal(mock.calls.secretCreates.length, 0);
    assert.equal(mock.calls.paymentLinkForms.length, 1);
    const auditRaw = await readFile(join(dataDir, 'audit.jsonl'), 'utf8');
    const linkAudit = auditRaw.trim().split('\n').map((line) => JSON.parse(line))
      .find((entry) => entry.action === 'company.payment-link.elus360');
    assert.equal(linkAudit.after.bridgeSecretCustodied, true);
    assert.equal(linkAudit.after.bridgeSecretCreated, false);
  } finally {
    await close(server);
  }
});

test('intake recusa token ausente/errado, payload invalido, honeypot, perfil ausente/invalido, preco divergente e ledger ambiguo sem efeito', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-hire-intake-red-'));
  const dataDir = join(dir, 'data');
  const authFile = join(dir, 'operator-auth.json');
  await writeFile(authFile, JSON.stringify({ credentials: { 'http://paperclip.test': { token: 'operator-token-123456' } } }));

  const makeServer = (mock, overrides = {}) => createPlatformAdminServer(makeConfig(dir, { dataDir, authFile, ...overrides }), {
    fetchImpl: mock.fetchImpl,
    refreshEnabled: false,
    refreshAfterAction: false,
    logger: { error() {} },
  });
  const payload = {
    requestKey: REQUEST_KEY,
    name: 'Maria Souza',
    companyName: 'Padaria Aurora Ltda',
    email: 'maria@padariaaurora.example',
    companyProfile: fullProfile(),
  };

  let mock = makeMock();
  let server = makeServer(mock);
  let base = await listen(server);
  try {
    assert.equal((await fetch(`${base}/internal/v1/platform/intake/elus360-hire`, { method: 'POST' })).status, 401);
    assert.equal((await fetch(`${base}/internal/v1/platform/intake/elus360-hire`, {
      method: 'POST', headers: { authorization: 'Bearer token-errado', 'content-type': 'application/json' }, body: JSON.stringify(payload),
    })).status, 401);
    assert.equal((await fetch(`${base}/internal/v1/platform/intake/elus360-hire`, {
      method: 'GET', headers: { authorization: `Bearer ${INTAKE_TOKEN}` },
    })).status, 405);

    const send = (body, headers = {}) => fetch(`${base}/internal/v1/platform/intake/elus360-hire`, {
      method: 'POST',
      headers: { authorization: `Bearer ${INTAKE_TOKEN}`, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });

    let response = await send({ ...payload, email: 'email-invalido' });
    assert.equal(response.status, 400);
    response = await send({ ...payload, website: 'http://spam.example' });
    assert.equal(response.status, 400);
    response = await send({ ...payload, requestKey: 'curto' });
    assert.equal(response.status, 400);

    const { companyProfile: _omitted, ...withoutProfile } = payload;
    response = await send(withoutProfile);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'stripe-profile-invalid');
    response = await send({ ...payload, companyProfile: { ...payload.companyProfile, legalName: '' } });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'stripe-profile-invalid');
    response = await send({ ...payload, companyProfile: { ...payload.companyProfile, contactEmail: 'outro@example.test' } });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'stripe-profile-invalid');
    assert.equal(mock.calls.paperclipCreate.length, 0);
    assert.equal(mock.calls.secretGets.length, 0);
    assert.equal(mock.calls.secretCreates.length, 0);
    assert.equal(mock.calls.paymentLinkForms.length, 0);
  } finally {
    await close(server);
  }

  // Sem segredo do bridge configurado falha antes de criar empresa ou cobrar.
  mock = makeMock();
  server = makeServer(mock, { bridgeToken: null });
  base = await listen(server);
  try {
    const response = await fetch(`${base}/internal/v1/platform/intake/elus360-hire`, {
      method: 'POST',
      headers: { authorization: `Bearer ${INTAKE_TOKEN}`, 'content-type': 'application/json', 'idempotency-key': REQUEST_KEY },
      body: JSON.stringify(payload),
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, 'bridge-token-unavailable');
    assert.equal(mock.calls.paperclipCreate.length, 0);
    assert.equal(mock.calls.secretCreates.length, 0);
    assert.equal(mock.calls.paymentLinkForms.length, 0);
  } finally {
    await close(server);
  }

  // Preço divergente falha antes de criar empresa.
  mock = makeMock({ priceAmount: 21900 });
  server = makeServer(mock);
  base = await listen(server);
  try {
    const response = await fetch(`${base}/internal/v1/platform/intake/elus360-hire`, {
      method: 'POST',
      headers: { authorization: `Bearer ${INTAKE_TOKEN}`, 'content-type': 'application/json', 'idempotency-key': REQUEST_KEY },
      body: JSON.stringify(payload),
    });
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.error, 'stripe-price-amount-mismatch');
    assert.equal(mock.calls.paperclipCreate.length, 0, 'preco divergente nao pode criar empresa');
    assert.equal(mock.calls.secretCreates.length, 0);
    assert.equal(mock.calls.paymentLinkForms.length, 0);
  } finally {
    await close(server);
  }

  // Ledger com criação ambígua não repete POST de empresa.
  await mkdir(dataDir, { recursive: true });
  await writeFile(join(dataDir, 'hire-intake.json'), JSON.stringify({
    version: 1,
    requests: { [REQUEST_KEY]: { status: 'creating', startedAt: '2027-01-02T03:00:00.000Z' } },
  }));
  mock = makeMock();
  server = makeServer(mock);
  base = await listen(server);
  try {
    const response = await fetch(`${base}/internal/v1/platform/intake/elus360-hire`, {
      method: 'POST',
      headers: { authorization: `Bearer ${INTAKE_TOKEN}`, 'content-type': 'application/json', 'idempotency-key': REQUEST_KEY },
      body: JSON.stringify(payload),
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, 'hire-intake-in-progress');
    assert.equal(mock.calls.paperclipCreate.length, 0);
    assert.equal(mock.calls.paymentLinkForms.length, 0);
  } finally {
    await close(server);
  }
});

test('falha na custodia do segredo do bridge nao gera link e o retry reusa a empresa sem cobrar duas vezes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-hire-intake-custody-'));
  const dataDir = join(dir, 'data');
  const authFile = join(dir, 'operator-auth.json');
  await writeFile(authFile, JSON.stringify({ credentials: { 'http://paperclip.test': { token: 'operator-token-123456' } } }));
  const payload = {
    requestKey: REQUEST_KEY,
    name: 'Maria Souza',
    companyName: 'Padaria Aurora Ltda',
    email: 'maria@padariaaurora.example',
    companyProfile: fullProfile(),
  };
  const makeServer = (mock) => createPlatformAdminServer(makeConfig(dir, { dataDir, authFile }), {
    fetchImpl: mock.fetchImpl,
    refreshEnabled: false,
    refreshAfterAction: false,
    logger: { error() {} },
  });

  let mock = makeMock({ secretCreateStatus: 500 });
  let server = makeServer(mock);
  let base = await listen(server);
  try {
    const response = await fetch(`${base}/internal/v1/platform/intake/elus360-hire`, {
      method: 'POST',
      headers: { authorization: `Bearer ${INTAKE_TOKEN}`, 'content-type': 'application/json', 'idempotency-key': REQUEST_KEY },
      body: JSON.stringify(payload),
    });
    assert.equal(response.status, 502);
    const body = await response.json();
    assert.equal(body.error, 'bridge-secret-custody-failed');
    assert.equal(mock.calls.paperclipCreate.length, 1);
    assert.equal(mock.calls.secretCreates.length, 1);
    assert.equal(mock.calls.paymentLinkForms.length, 0, 'sem custodia nao pode existir link para cobrar');
    assert.equal(JSON.stringify(body).includes(BRIDGE_TOKEN), false);
    const ledger = JSON.parse(await readFile(join(dataDir, 'hire-intake.json'), 'utf8'));
    assert.equal(ledger.requests[REQUEST_KEY].status, 'company-created');
    assert.equal(ledger.requests[REQUEST_KEY].companyId, COMPANY_ID);
  } finally {
    await close(server);
  }

  mock = makeMock();
  server = makeServer(mock);
  base = await listen(server);
  try {
    const retry = await fetch(`${base}/internal/v1/platform/intake/elus360-hire`, {
      method: 'POST',
      headers: { authorization: `Bearer ${INTAKE_TOKEN}`, 'content-type': 'application/json', 'idempotency-key': REQUEST_KEY },
      body: JSON.stringify(payload),
    });
    assert.equal(retry.status, 200);
    const body = await retry.json();
    assert.equal(body.result.company.id, COMPANY_ID);
    assert.equal(mock.calls.paperclipCreate.length, 0, 'retry nao pode criar segunda empresa');
    assert.equal(mock.calls.secretCreates.length, 1);
    assert.equal(mock.calls.paymentLinkForms.length, 1);
    const form = new URLSearchParams(mock.calls.paymentLinkForms[0]);
    assertProfileMetadata(form, payload.companyProfile);
  } finally {
    await close(server);
  }
});

test('config aceita preco do Funcionario Digital, token de intake e segredo do bridge apenas por arquivo valido', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-hire-config-'));
  const tokenFile = join(dir, 'intake-token');
  const bridgeFile = join(dir, 'bridge-token');
  const publishable = join(dir, 'publishable');
  const subjects = join(dir, 'subjects');
  const auth = join(dir, 'auth.json');
  const stripe = join(dir, 'stripe-key');
  const clients = join(dir, 'clients.json');
  await writeFile(tokenFile, `${INTAKE_TOKEN}\n`);
  await writeFile(bridgeFile, `${BRIDGE_TOKEN}\n`);
  await writeFile(publishable, 'sb_publishable_test_key_123456\n');
  await writeFile(subjects, 'platform-operator\n');
  await writeFile(auth, JSON.stringify({ credentials: { 'http://paperclip.test': { token: 'operator-token-123456' } } }));
  await writeFile(stripe, `${STRIPE_KEY}\n`);
  await writeFile(clients, JSON.stringify({ generatedAt: '2027-01-02T00:00:00.000Z', clients: [] }));
  const env = {
    PORT: '8790',
    WANDORA_PLATFORM_ADMIN_AUTH_ENABLED: 'true',
    WANDORA_AUTH_JWKS_URL: 'https://supabase.wandora.test/auth/v1/.well-known/jwks.json',
    WANDORA_AUTH_ISSUER: 'https://supabase.wandora.test/auth/v1',
    WANDORA_AUTH_AUDIENCE: 'authenticated',
    WANDORA_AUTH_PUBLISHABLE_KEY_FILE: publishable,
    WANDORA_PLATFORM_OPERATOR_SUBJECTS_FILE: subjects,
    WANDORA_PLATFORM_ADMIN_CLIENTS_FILE: clients,
    WANDORA_OFFICE_DATA_DIR: join(dir, 'data'),
    WANDORA_PAPERCLIP_API_BASE: 'http://paperclip.test',
    WANDORA_PAPERCLIP_AUTH_FILE: auth,
    WANDORA_STRIPE_TEST_SECRET_KEY_FILE: stripe,
    WANDORA_STRIPE_ELUS360_PRICE_ID: 'price_elus360test',
    WANDORA_STRIPE_FUNCIONARIO_PRICE_ID: 'price_funcionario297',
    WANDORA_HIRE_INTAKE_TOKEN_FILE: tokenFile,
    WANDORA_ELUS360_BRIDGE_TOKEN_FILE: bridgeFile,
  };
  const config = await loadConfig(env);
  assert.equal(config.stripe.funcionarioPriceId, 'price_funcionario297');
  assert.equal(config.hireIntake.token, INTAKE_TOKEN);
  assert.equal(config.elusBridgeToken, BRIDGE_TOKEN);

  await writeFile(tokenFile, 'curto\n');
  await assert.rejects(() => loadConfig(env), /Hire intake token is invalid/);
  await writeFile(tokenFile, `${INTAKE_TOKEN}\n`);
  await assert.rejects(() => loadConfig({ ...env, WANDORA_HIRE_INTAKE_TOKEN_FILE: 'relativo/token' }), /absolute mounted file/);

  await writeFile(bridgeFile, 'curto\n');
  await assert.rejects(() => loadConfig(env), /ELUS360 bridge token is invalid/);
  await writeFile(bridgeFile, `${BRIDGE_TOKEN}\n`);
  await assert.rejects(() => loadConfig({ ...env, WANDORA_ELUS360_BRIDGE_TOKEN_FILE: 'relativo/bridge' }), /absolute mounted file/);
  await assert.rejects(() => loadConfig({ ...env, WANDORA_ELUS360_BRIDGE_TOKEN_FILE: join(dir, 'nao-existe') }), /bridge token file could not be read/);
  assert.equal(createHash('sha256').update(INTAKE_TOKEN).digest('hex').length, 64);
});
