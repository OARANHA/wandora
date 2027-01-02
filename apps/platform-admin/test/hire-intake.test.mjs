import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPlatformAdminServer } from '../src/server.mjs';
import { loadConfig } from '../src/config.mjs';

const COMPANY_ID = 'b98e1128-54df-42ce-ac38-823162af3741';
const REQUEST_KEY = '6f1c6a1e-5d8e-4d2a-9a03-1f7f1a2b3c4d';
const INTAKE_TOKEN = 'site-intake-test-token-1234567890abcdef';
const STRIPE_KEY = 'sk_test_1234567890abcdef';
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status });

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
async function close(server) { await new Promise((resolve) => server.close(resolve)); }

function makeConfig(dir, overrides = {}) {
  const authFile = overrides.authFile ?? join(dir, 'operator-auth.json');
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

function makeMock({ priceAmount = 29700, priceInterval = 'month', productName = 'Funcionário Digital' } = {}) {
  const calls = { paperclipCreate: [], paymentLinkForms: [], priceLookups: [] };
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
      if (path === `/api/companies/${COMPANY_ID}`) {
        return jsonResponse({ id: COMPANY_ID, status: 'active' });
      }
      return jsonResponse({}, 404);
    }
    return jsonResponse({}, 404);
  };
  return { calls, fetchImpl };
}

test('cadastro guiado da Ana cria empresa, gera link R$ 297/mes amarrado e replay e idempotente sem PII', async () => {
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
  try {
    const payload = {
      requestKey: REQUEST_KEY,
      name: 'Maria Souza',
      companyName: 'Padaria Aurora Ltda',
      email: 'Maria@PadariaAurora.example',
      website: '',
    };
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

    assert.equal(mock.calls.paperclipCreate.length, 1);
    assert.deepEqual(mock.calls.paperclipCreate[0], { name: 'Padaria Aurora Ltda' });
    assert.equal(mock.calls.paymentLinkForms.length, 1);
    const form = new URLSearchParams(mock.calls.paymentLinkForms[0]);
    assert.equal(form.get('line_items[0][price]'), 'price_funcionario297');
    assert.equal(form.get('line_items[0][quantity]'), '1');
    assert.equal(form.get('metadata[paperclip_company_id]'), COMPANY_ID);
    assert.equal(form.get('metadata[product]'), 'elus360');
    assert.equal(form.get('subscription_data[metadata][paperclip_company_id]'), COMPANY_ID);
    assert.equal(form.get('subscription_data[metadata][product]'), 'elus360');
    assert.equal(form.get('client_reference_id'), null);
    assert.equal(form.get('customer_email'), null);

    const responseRaw = JSON.stringify(firstBody);
    for (const pii of ['Maria Souza', 'Maria@PadariaAurora.example', 'Padaria Aurora Ltda', INTAKE_TOKEN, STRIPE_KEY]) {
      assert.equal(responseRaw.includes(pii), false, `resposta nao pode conter ${pii}`);
    }
    const auditRaw = await readFile(join(dataDir, 'audit.jsonl'), 'utf8');
    for (const pii of ['Maria Souza', 'Maria@PadariaAurora.example', 'Padaria Aurora Ltda', INTAKE_TOKEN, STRIPE_KEY]) {
      assert.equal(auditRaw.includes(pii), false, `auditoria nao pode conter ${pii}`);
    }
    const entries = auditRaw.trim().split('\n').map((line) => JSON.parse(line));
    assert.ok(entries.some((entry) => entry.action === 'company.hire.elus360' && entry.target.id === COMPANY_ID && entry.after.plan === 'funcionario'));
    assert.ok(entries.some((entry) => entry.action === 'company.payment-link.elus360' && entry.after.amountCents === 29700 && entry.after.plan === 'funcionario'));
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
    assert.equal(mock.calls.paymentLinkForms.length, 1, 'replay nao pode gerar outro link');
  } finally {
    await close(server);
  }
});

test('intake recusa token ausente/errado, payload invalido, honeypot, preco divergente e ledger ambiguo sem efeito', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-hire-intake-red-'));
  const dataDir = join(dir, 'data');
  const authFile = join(dir, 'operator-auth.json');
  await writeFile(authFile, JSON.stringify({ credentials: { 'http://paperclip.test': { token: 'operator-token-123456' } } }));

  const makeServer = (mock) => createPlatformAdminServer(makeConfig(dir, { dataDir, authFile }), {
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
    assert.equal(mock.calls.paperclipCreate.length, 0);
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
  } finally {
    await close(server);
  }
});

test('config aceita preco do Funcionario Digital e token de intake apenas por arquivo valido', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-hire-config-'));
  const tokenFile = join(dir, 'intake-token');
  const publishable = join(dir, 'publishable');
  const subjects = join(dir, 'subjects');
  const auth = join(dir, 'auth.json');
  const stripe = join(dir, 'stripe-key');
  const clients = join(dir, 'clients.json');
  await writeFile(tokenFile, `${INTAKE_TOKEN}\n`);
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
  };
  const config = await loadConfig(env);
  assert.equal(config.stripe.funcionarioPriceId, 'price_funcionario297');
  assert.equal(config.hireIntake.token, INTAKE_TOKEN);

  await writeFile(tokenFile, 'curto\n');
  await assert.rejects(() => loadConfig(env), /Hire intake token is invalid/);
  await writeFile(tokenFile, `${INTAKE_TOKEN}\n`);
  await assert.rejects(() => loadConfig({ ...env, WANDORA_HIRE_INTAKE_TOKEN_FILE: 'relativo/token' }), /absolute mounted file/);
  assert.equal(createHash('sha256').update(INTAKE_TOKEN).digest('hex').length, 64);
});
