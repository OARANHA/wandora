import assert from 'node:assert/strict';
import test from 'node:test';

import { signStripePayload, verifyStripeSignature } from '../src/stripe.mjs';
import {
  ELUS360_PLUGIN_KEY,
  ELUS360_READ_TOOL_NAMES,
  ELUS360_WRITE_TOOL_NAMES,
  ActivationError,
  activateElus360ForCompany,
} from '../src/paperclip.mjs';
import {
  createStripeActivationService,
  extractCompanyIdFromEvent,
} from '../src/handler.mjs';

const COMPANY = 'b98e1128-54df-42ce-ac38-823162af3741';
const AGENT = '96aa56f8-2b85-4585-92ce-540d5e890daf';
const OTHER_AGENT = '55053206-823e-4dc2-be61-23e1722af630';
const SECRET_ID = '57d347a9-bd5d-43ce-aa16-d7a7f34d0384';
const PLUGIN_ID = '11111111-1111-4111-8111-111111111111';
const GALLERY_SLUG = 'plugin-77616e646f72612e656c75733336302d7631-elus360';
const WEBHOOK_SECRET = 'whsec_test_only';
const NOW = 1_790_000_000;

function guid(n) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function catalog() {
  const reads = ELUS360_READ_TOOL_NAMES.map((name, index) => ({
    id: guid(index + 1),
    toolName: name,
    name,
    riskLevel: 'read',
    isReadOnly: true,
    isWrite: false,
    isDestructive: false,
  }));
  const writes = ELUS360_WRITE_TOOL_NAMES.map((name, index) => ({
    id: guid(reads.length + index + 1),
    toolName: name,
    name,
    riskLevel: 'write',
    isReadOnly: false,
    isWrite: true,
    isDestructive: false,
  }));
  return [...reads, ...writes];
}

function stripeEvent(overrides = {}) {
  return {
    id: 'evt_test_activation_1',
    object: 'event',
    type: 'checkout.session.completed',
    livemode: false,
    created: NOW,
    data: {
      object: {
        id: 'cs_test_1',
        mode: 'subscription',
        payment_status: 'paid',
        client_reference_id: COMPANY,
        metadata: { paperclip_company_id: COMPANY, product: 'elus360' },
        customer_details: { email: 'cliente.teste@example.com' },
      },
    },
    ...overrides,
  };
}

function signed(event, { secret = WEBHOOK_SECRET, timestamp = NOW } = {}) {
  const rawBody = JSON.stringify(event);
  return {
    rawBody,
    signatureHeader: signStripePayload({ rawBody, secret, timestamp }),
  };
}

function makeFakeApi({
  pluginStatus = 'ready',
  secrets = [{ id: SECRET_ID, key: 'wandora.elus360.bridge-token', status: 'active' }],
  connections = [],
  catalogEntries = catalog(),
  config = null,
  agents = [
    { id: AGENT, role: 'ceo', status: 'idle' },
    { id: OTHER_AGENT, role: 'general', status: 'paused' },
  ],
} = {}) {
  const calls = [];
  const state = { connections: [...connections], config, catalogEntries };
  const api = {
    async get(path) {
      calls.push({ method: 'GET', path });
      if (path === '/api/plugins') {
        return [{ id: PLUGIN_ID, pluginKey: ELUS360_PLUGIN_KEY, status: pluginStatus, version: '0.1.0' }];
      }
      if (path === `/api/plugins/${PLUGIN_ID}/config?companyId=${COMPANY}`) return state.config;
      if (path === `/api/companies/${COMPANY}/tools/gallery`) {
        return {
          pluginApps: [{
            slug: GALLERY_SLUG,
            plugin: { pluginKey: ELUS360_PLUGIN_KEY, appSlug: 'elus360' },
            methods: [{ key: 'bridge', transport: 'plugin', auth: 'none' }],
          }],
        };
      }
      if (path === `/api/companies/${COMPANY}/secrets`) return secrets;
      if (path === `/api/companies/${COMPANY}/agents`) return agents;
      if (path === `/api/companies/${COMPANY}/tools/connections`) return { connections: state.connections };
      const catalogMatch = path.match(/^\/api\/tool-connections\/([^/]+)\/catalog$/);
      if (catalogMatch) return { catalog: state.catalogEntries };
      const profileMatch = path.match(/^\/api\/tool-connections\/([^/]+)\/profile-configuration$/);
      if (profileMatch) {
        const connectionId = profileMatch[1];
        return {
          profiles: [{
            id: 'prof1',
            defaultAction: 'deny',
            entries: state.catalogEntries.map((entry) => ({ catalogEntryId: entry.id })),
            bindings: [{ targetType: 'agent', targetId: AGENT }],
            metadata: { connectionId },
          }],
        };
      }
      throw new Error(`unexpected GET ${path}`);
    },
    async post(path, body) {
      calls.push({ method: 'POST', path, body });
      if (path === `/api/plugins/${PLUGIN_ID}/config`) {
        state.config = { configJson: body.configJson };
        return { id: 'cfg1', configJson: body.configJson };
      }
      if (path === `/api/companies/${COMPANY}/tools/apps/connect`) {
        const connectionId = guid(900);
        state.connections.push({
          id: connectionId,
          status: 'active',
          enabled: true,
          config: { sourceTemplateKey: GALLERY_SLUG },
          transportConfig: { sourceTemplateKey: GALLERY_SLUG },
        });
        return { connectionId, connection: { id: connectionId, status: 'active' }, catalog: state.catalogEntries };
      }
      const finishMatch = path.match(/^\/api\/companies\/[^/]+\/tools\/apps\/([^/]+)\/finish$/);
      if (finishMatch) {
        return { connection: { id: finishMatch[1], status: 'active' }, profile: { id: 'prof1' } };
      }
      throw new Error(`unexpected POST ${path}`);
    },
  };
  return { api, calls, state };
}

test('assinatura Stripe: aceita HMAC valido e rejeita corpo, segredo ou tempo errados', () => {
  const event = stripeEvent();
  const rawBody = JSON.stringify(event);
  const header = signStripePayload({ rawBody, secret: WEBHOOK_SECRET, timestamp: NOW });
  assert.equal(verifyStripeSignature({ rawBody, signatureHeader: header, secret: WEBHOOK_SECRET, nowSeconds: NOW }), true);
  assert.equal(verifyStripeSignature({ rawBody: `${rawBody} `, signatureHeader: header, secret: WEBHOOK_SECRET, nowSeconds: NOW }), false);
  assert.equal(verifyStripeSignature({ rawBody, signatureHeader: header, secret: 'whsec_wrong', nowSeconds: NOW }), false);
  assert.equal(verifyStripeSignature({ rawBody, signatureHeader: header, secret: WEBHOOK_SECRET, nowSeconds: NOW + 301 }), false);
  const multiple = `${header},v1=${'0'.repeat(64)}`;
  assert.equal(verifyStripeSignature({ rawBody, signatureHeader: multiple, secret: WEBHOOK_SECRET, nowSeconds: NOW }), true);
});

test('evento de teste assinado: salva secret_ref, conecta, 8 leituras + 4 escritas com Ask first e instala na Ana', async () => {
  const { api, calls } = makeFakeApi();
  const service = createStripeActivationService({
    api,
    webhookSecret: WEBHOOK_SECRET,
    nowSeconds: () => NOW,
  });
  const result = await service.handleRawEvent(signed(stripeEvent()));
  assert.equal(result.status, 'processed');
  assert.equal(result.companyId, COMPANY);
  assert.equal(result.activation.status, 'activated');
  assert.equal(result.activation.connectionId, guid(900));
  assert.equal(result.activation.agentId, AGENT);
  assert.equal(result.activation.secretId, SECRET_ID);

  const configCall = calls.find((call) => call.method === 'POST' && call.path === `/api/plugins/${PLUGIN_ID}/config`);
  assert.deepEqual(configCall.body, {
    companyId: COMPANY,
    configJson: { bridgeToken: { type: 'secret_ref', secretId: SECRET_ID } },
  });
  const connectCall = calls.find((call) => call.path === `/api/companies/${COMPANY}/tools/apps/connect`);
  assert.deepEqual(connectCall.body, {
    galleryKey: GALLERY_SLUG,
    connectionMethodKey: 'bridge',
    name: 'ELUS360',
  });
  const finishCall = calls.find((call) => call.path.endsWith('/finish'));
  const readIds = ELUS360_READ_TOOL_NAMES.map((_, index) => guid(index + 1));
  const writeIds = ELUS360_WRITE_TOOL_NAMES.map((_, index) => guid(ELUS360_READ_TOOL_NAMES.length + index + 1));
  assert.deepEqual(finishCall.body.enabledCatalogEntryIds, [...readIds, ...writeIds]);
  assert.deepEqual(finishCall.body.askFirstCatalogEntryIds, writeIds);
  assert.equal(finishCall.body.reviewedCatalogEntryIds, undefined);
  assert.deepEqual(finishCall.body.access, { agentIds: [AGENT] });
  assert.ok(!JSON.stringify({ result, calls }).includes('dsk_'));
});

test('replay do mesmo evento e idempotente: nao duplica Connection nem install', async () => {
  const { api, calls, state } = makeFakeApi();
  const service = createStripeActivationService({
    api,
    webhookSecret: WEBHOOK_SECRET,
    nowSeconds: () => NOW,
  });
  const first = await service.handleRawEvent(signed(stripeEvent()));
  assert.equal(first.status, 'processed');
  const postsAfterFirst = calls.filter((call) => call.method === 'POST').length;
  const second = await service.handleRawEvent(signed(stripeEvent()));
  assert.equal(second.status, 'duplicate-event');
  assert.equal(calls.filter((call) => call.method === 'POST').length, postsAfterFirst);
  assert.equal(state.connections.length, 1);

  const service2 = createStripeActivationService({
    api,
    webhookSecret: WEBHOOK_SECRET,
    nowSeconds: () => NOW,
  });
  const replay = await service2.handleRawEvent(signed(stripeEvent({ id: 'evt_test_activation_2' })));
  assert.equal(replay.status, 'processed');
  assert.equal(replay.activation.status, 'already_active');
  assert.equal(state.connections.length, 1);
  assert.equal(calls.filter((call) => call.method === 'POST').length, postsAfterFirst);
});

test('live mode e rejeitado antes de qualquer chamada ao Paperclip', async () => {
  const { api, calls } = makeFakeApi();
  const service = createStripeActivationService({
    api,
    webhookSecret: WEBHOOK_SECRET,
    nowSeconds: () => NOW,
  });
  await assert.rejects(
    service.handleRawEvent(signed(stripeEvent({ livemode: true }))),
    (error) => error instanceof ActivationError && error.code === 'live-mode-rejected' && error.status === 403,
  );
  assert.equal(calls.length, 0);
});

test('sem segredo custodiado falha fechado sem criar config, Connection ou instalar', async () => {
  const { api, calls } = makeFakeApi({ secrets: [] });
  await assert.rejects(
    activateElus360ForCompany(api, { companyId: COMPANY, agentId: AGENT }),
    (error) => error.code === 'secret-missing',
  );
  assert.equal(calls.filter((call) => call.method === 'POST').length, 0);
});

test('catalogo inesperado, destrutivo ou incompleto falha fechado', async () => {
  const missing = catalog().slice(0, 11);
  let fake = makeFakeApi({ catalogEntries: missing });
  await assert.rejects(
    activateElus360ForCompany(fake.api, { companyId: COMPANY, agentId: AGENT }),
    (error) => error.code === 'catalog-incomplete',
  );
  assert.equal(fake.calls.filter((call) => call.path.endsWith('/finish')).length, 0);

  const destructive = catalog();
  destructive[0] = { ...destructive[0], riskLevel: 'destructive' };
  fake = makeFakeApi({ catalogEntries: destructive });
  await assert.rejects(
    activateElus360ForCompany(fake.api, { companyId: COMPANY, agentId: AGENT }),
    (error) => error.code === 'catalog-destructive-tool',
  );

  const extra = [...catalog(), { id: guid(99), toolName: 'elus360_refund_payment', riskLevel: 'write' }];
  fake = makeFakeApi({ catalogEntries: extra });
  await assert.rejects(
    activateElus360ForCompany(fake.api, { companyId: COMPANY, agentId: AGENT }),
    (error) => error.code === 'catalog-unexpected-tool',
  );
});

test('plugin ausente/nao pronto, evento desconhecido e empresa ausente sao tratados sem ativar', async () => {
  let fake = makeFakeApi({ pluginStatus: 'error' });
  await assert.rejects(
    activateElus360ForCompany(fake.api, { companyId: COMPANY, agentId: AGENT }),
    (error) => error.code === 'plugin-not-ready',
  );

  fake = makeFakeApi();
  let service = createStripeActivationService({ api: fake.api, webhookSecret: WEBHOOK_SECRET, nowSeconds: () => NOW });
  const ignored = await service.handleRawEvent(signed(stripeEvent({ type: 'customer.created' })));
  assert.equal(ignored.status, 'ignored');
  assert.equal(fake.calls.length, 0);

  const noCompany = stripeEvent();
  noCompany.data.object.client_reference_id = null;
  noCompany.data.object.metadata = {};
  await assert.rejects(
    service.handleRawEvent(signed(noCompany)),
    (error) => error.code === 'company-reference-missing',
  );
  assert.equal(fake.calls.length, 0);
});

test('empresa extraida de checkout, invoice e subscription', () => {
  assert.equal(extractCompanyIdFromEvent({
    data: { object: { client_reference_id: COMPANY, metadata: {} } },
  }), COMPANY);
  assert.equal(extractCompanyIdFromEvent({
    data: { object: { subscription_details: { metadata: { paperclip_company_id: COMPANY } } } },
  }), COMPANY);
  assert.equal(extractCompanyIdFromEvent({
    data: { object: { parent: { subscription_details: { metadata: { paperclip_company_id: COMPANY } } } } },
  }), COMPANY);
  assert.equal(extractCompanyIdFromEvent({ data: { object: { metadata: { paperclip_company_id: 'not-a-uuid' } } } }), null);
});

import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileStateStore, createMemoryStateStore } from '../src/state.mjs';
import { createSupabaseInviteClient, normalizeInviteEmail } from '../src/invite.mjs';
import { createActivationHttpServer } from '../src/server.mjs';
import { loadActivationConfig } from '../src/config.mjs';

function withEmail(event, email = 'Cliente.Teste@Example.com') {
  return { ...event, data: { ...event.data, object: { ...event.data.object, customer_details: { email } } } };
}

test('convite e enviado uma unica vez por empresa e estado duravel bloqueia reenvio', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'elus-activation-'));
  const stateFile = join(dir, 'activation-state.json');
  const invites = [];
  const inviteClient = {
    async invite({ email }) {
      invites.push(email);
      return { status: 'sent', httpStatus: 200, userId: 'user-1', invitedAt: '2026-12-27T10:00:00.000Z' };
    },
  };
  const store = createFileStateStore(stateFile);
  const fake = makeFakeApi();
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient,
    stateStore: store,
    nowSeconds: () => NOW,
  });
  const first = await service.handleRawEvent(signed(withEmail(stripeEvent())));
  assert.equal(first.status, 'processed');
  assert.equal(first.invite.status, 'sent');
  assert.equal(first.invite.emailHash.length, 16);
  assert.equal(invites.length, 1);
  assert.equal(invites[0], 'cliente.teste@example.com');

  const replay = await service.handleRawEvent(signed(withEmail(stripeEvent())));
  assert.equal(replay.status, 'duplicate-event');
  assert.equal(invites.length, 1);

  // New event for the same company: activation is idempotent and invite is not resent.
  const second = await service2Replay(stateFile, inviteClient);
  assert.equal(second.length, 1);

  const raw = await readFile(stateFile, 'utf8');
  assert.equal(raw.includes('cliente.teste@example.com'), false, 'state must not persist raw email');
  const mode = (await stat(stateFile)).mode & 0o777;
  assert.equal(mode, 0o600);
});

async function service2Replay(stateFile, inviteClient) {
  const fake = makeFakeApi();
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient,
    stateStore: createFileStateStore(stateFile),
    nowSeconds: () => NOW,
  });
  const event = stripeEvent({ id: 'evt_test_activation_invoice_1', type: 'invoice.paid' });
  event.data.object = {
    id: 'in_1',
    customer_details: { email: 'cliente.teste@example.com' },
    metadata: { paperclip_company_id: COMPANY, product: 'elus360' },
    parent: { subscription_details: { metadata: { paperclip_company_id: COMPANY, product: 'elus360' } } },
  };
  const result = await service.handleRawEvent(signed(event));
  assert.equal(result.status, 'processed');
  assert.equal(result.invite.status, 'already-sent');
  return result.invite.emailHash ? [result.invite.emailHash] : [];
}

test('falha de convite e registrada sem reenvio automatico e ambiguidade nao repete', async () => {
  for (const [errorFactory, expected] of [
    [() => Object.assign(new Error('exists'), { code: 'invite-user-exists', status: 409, ambiguous: false }), 'failed'],
    [() => Object.assign(new Error('timeout'), { code: 'invite-ambiguous', ambiguous: true }), 'ambiguous'],
  ]) {
    let calls = 0;
    const fake = makeFakeApi();
    const service = createStripeActivationService({
      api: fake.api,
      webhookSecret: WEBHOOK_SECRET,
      inviteClient: { async invite() { calls += 1; throw errorFactory(); } },
      stateStore: createMemoryStateStore(),
      nowSeconds: () => NOW,
    });
    const first = await service.handleRawEvent(signed(withEmail(stripeEvent({ id: `evt_${expected}` }))));
    assert.equal(first.invite.status, expected);
    assert.equal(calls, 1);
    const replay = await service.handleRawEvent(signed(withEmail(stripeEvent({ id: `evt_${expected}` }))));
    assert.equal(replay.status, 'duplicate-event');
    const next = await service.handleRawEvent(signed(withEmail(stripeEvent({ id: `evt_${expected}_2`, type: 'invoice.paid' }))));
    assert.equal(next.status, 'processed');
    assert.equal(next.invite.status, expected);
    assert.equal(calls, 1, 'must not resend after a prior invite attempt');
  }
});

test('checkout nao pago, produto errado e email ausente falham fechado sem ativacao indevida', async () => {
  const unpaid = stripeEvent();
  unpaid.data.object.payment_status = 'unpaid';
  let fake = makeFakeApi();
  let service = createStripeActivationService({ api: fake.api, webhookSecret: WEBHOOK_SECRET, nowSeconds: () => NOW });
  const ignored = await service.handleRawEvent(signed(unpaid));
  assert.equal(ignored.status, 'ignored');
  assert.equal(ignored.reason, 'checkout-not-paid');
  assert.equal(fake.calls.length, 0);

  const wrongProduct = stripeEvent();
  wrongProduct.data.object.metadata = { paperclip_company_id: COMPANY, product: 'funcionario-digital' };
  await assert.rejects(
    service.handleRawEvent(signed(wrongProduct)),
    (error) => error instanceof ActivationError && error.code === 'product-not-eligible',
  );
  assert.equal(fake.calls.length, 0);

  fake = makeFakeApi();
  const invites = [];
  service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite(args) { invites.push(args); return { status: 'sent', httpStatus: 200 }; } },
    nowSeconds: () => NOW,
  });
  const noEmail = stripeEvent();
  delete noEmail.data.object.customer_details;
  const result = await service.handleRawEvent(signed(noEmail));
  assert.equal(result.status, 'processed');
  assert.equal(result.invite.status, 'skipped-no-email');
  assert.equal(invites.length, 0);
});

test('cliente Supabase de convite envia redirect_to exato e trata erros sem vazar segredo', async () => {
  assert.equal(normalizeInviteEmail(' A@B.COM '), 'a@b.com');
  assert.equal(normalizeInviteEmail('not-an-email'), null);
  const calls = [];
  const client = createSupabaseInviteClient({
    authUrl: 'https://supabase.example.test/',
    secretKey: 'sb_secret_test_placeholder_key',
    redirectTo: 'https://app.example.test/accept-invite',
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: 'u1', invited_at: '2026-12-27T10:00:00Z' }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  const res = await client.invite({ email: 'Pessoa@Example.com' });
  assert.equal(res.status, 'sent');
  assert.equal(res.userId, 'u1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://supabase.example.test/auth/v1/invite?redirect_to=https%3A%2F%2Fapp.example.test%2Faccept-invite');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.apikey, 'sb_secret_test_placeholder_key');
  const sentBody = JSON.parse(calls[0].init.body);
  assert.equal(sentBody.email, 'pessoa@example.com');

  const unauthorized = createSupabaseInviteClient({
    authUrl: 'https://supabase.example.test',
    secretKey: 'sb_secret_test_placeholder_key',
    redirectTo: 'https://app.example.test/accept-invite',
    fetchImpl: async () => new Response(JSON.stringify({ msg: 'bad key' }), { status: 401 }),
  });
  await assert.rejects(
    unauthorized.invite({ email: 'pessoa@example.com' }),
    (error) => error.code === 'invite-unauthorized' && error.status === 401 && !error.message.includes('placeholder'),
  );
});

test('servidor HTTP de ativacao expoe health, valida assinatura e sanitiza secretId', async () => {
  const fake = makeFakeApi();
  let invited = 0;
  const server = createActivationHttpServer({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    stateStore: createMemoryStateStore(),
    nowSeconds: () => NOW,
    inviteClient: { async invite() { invited += 1; return { status: 'sent', httpStatus: 200, userId: 'u1' }; } },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.mode, 'stripe-test-only');
    assert.equal(healthBody.inviteConfigured, true);

    const bad = await fetch(`http://127.0.0.1:${port}/internal/stripe/elus360-activation`, { method: 'POST', body: '{}', headers: { 'stripe-signature': 't=1,v1=0' } });
    assert.equal(bad.status, 400);

    const signedEvent = signed(withEmail(stripeEvent({ id: 'evt_http_1' })));
    const ok = await fetch(`http://127.0.0.1:${port}/internal/stripe/elus360-activation`, {
      method: 'POST',
      body: signedEvent.rawBody,
      headers: { 'stripe-signature': signedEvent.signatureHeader, 'content-type': 'application/json' },
    });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.status, 'processed');
    assert.equal(body.invite.status, 'sent');
    assert.equal(invited, 1);
    assert.equal(JSON.stringify(body).includes(SECRET_ID), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('config de ativacao exige arquivos de segredo e modo teste', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'elus-config-'));
  const webhook = join(dir, 'webhook');
  const supabaseKey = join(dir, 'supabase');
  await writeFile(webhook, 'whsec_test_placeholder\n', { mode: 0o600 });
  await writeFile(supabaseKey, 'sb_secret_test_placeholder_key\n', { mode: 0o600 });
  const config = await loadActivationConfig({
    PORT: '8787',
    HOST: '0.0.0.0',
    STRIPE_WEBHOOK_SECRET_FILE: webhook,
    PAPERCLIP_API_BASE_URL: 'http://wandora-paperclip:3100',
    PAPERCLIP_API_TOKEN: 'operator-token-placeholder',
    SUPABASE_SECRET_KEY_FILE: supabaseKey,
    SUPABASE_AUTH_URL: 'https://supabase.wandora.com.br',
    INVITE_REDIRECT_TO: 'https://app.wandora.com.br/accept-invite',
    ACTIVATION_STATE_FILE: join(dir, 'state.json'),
  });
  assert.equal(config.port, 8787);
  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.paperclip.apiBase, 'http://wandora-paperclip:3100');
  assert.equal(config.invite.redirectTo, 'https://app.wandora.com.br/accept-invite');

  await assert.rejects(
    loadActivationConfig({ STRIPE_MODE: 'production' }),
    /STRIPE_MODE must be test/,
  );
});
