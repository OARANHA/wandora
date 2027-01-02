import assert from 'node:assert/strict';
import test from 'node:test';

import { signStripePayload, verifyStripeSignature } from '../src/stripe.mjs';
import {
  ELUS360_PLUGIN_KEY,
  ELUS360_READ_TOOL_NAMES,
  ELUS360_WRITE_TOOL_NAMES,
  MODEL_CREDENTIAL_SECRET_KEY,
  ORGANIZATION_ADAPTER_PLUGIN_KEY,
  ORGANIZATION_ADAPTER_SECRET_KEY,
  ActivationError,
  activateElus360ForCompany,
} from '../src/paperclip.mjs';
import {
  createStripeActivationService,
  extractCompanyIdFromEvent,
  isElus360ProductEvent,
} from '../src/handler.mjs';
import {
  ProvisioningClientError,
  createCoreProvisioningClient,
  deriveOrganizationAdapterHmacSecret,
  extractProvisioningMetadata,
  signElus360ProvisioningRequest,
} from '../src/provisioning.mjs';

const COMPANY = 'b98e1128-54df-42ce-ac38-823162af3741';
const AGENT = '96aa56f8-2b85-4585-92ce-540d5e890daf';
const OTHER_AGENT = '55053206-823e-4dc2-be61-23e1722af630';
const SECRET_ID = '57d347a9-bd5d-43ce-aa16-d7a7f34d0384';
const PLUGIN_ID = '11111111-1111-4111-8111-111111111111';
const ORG_PLUGIN_ID = '22222222-2222-4222-8222-222222222222';
const ORG_SECRET_ID = '33333333-3333-4333-8333-333333333333';
const MODEL_SECRET_ID = '44444444-4444-4444-8444-444444444444';
const PROVISIONING_SECRET = 's'.repeat(64);
const INVITED_USER = 'f667bf86-1111-4111-8111-111111111111';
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
  orgPluginStatus = 'ready',
  secrets = [
    { id: SECRET_ID, key: 'wandora.elus360.bridge-token', status: 'active' },
    { id: MODEL_SECRET_ID, key: MODEL_CREDENTIAL_SECRET_KEY, status: 'active' },
  ],
  connections = [],
  catalogEntries = catalog(),
  config = null,
  profileBindings = [{ targetType: 'agent', targetId: AGENT }],
  agentPatchFailures = 0,
  secretCreateError = null,
  hideCreatedSecretOnReadback = false,
  agents = [
    { id: AGENT, role: 'ceo', status: 'idle' },
    { id: OTHER_AGENT, role: 'general', status: 'paused' },
  ],
} = {}) {
  const calls = [];
  let remainingPatchFailures = agentPatchFailures;
  const state = {
    connections: [...connections], config, catalogEntries, secrets: [...secrets], orgConfig: null,
    agents, hideCreatedSecretOnReadback,
    profileBindings: profileBindings.map((binding) => ({ ...binding })),
  };
  let createdSecretSequence = 0;
  const api = {
    async get(path) {
      calls.push({ method: 'GET', path });
      if (path === '/api/plugins') {
        return [
          { id: PLUGIN_ID, pluginKey: ELUS360_PLUGIN_KEY, status: pluginStatus, version: '0.1.0' },
          { id: ORG_PLUGIN_ID, pluginKey: ORGANIZATION_ADAPTER_PLUGIN_KEY, status: orgPluginStatus, version: '0.6.2' },
        ];
      }
      if (path === `/api/plugins/${PLUGIN_ID}/config?companyId=${COMPANY}`) return state.config;
      if (path === `/api/plugins/${ORG_PLUGIN_ID}/config?companyId=${COMPANY}`) return state.orgConfig;
      if (path === `/api/companies/${COMPANY}/tools/gallery`) {
        return {
          pluginApps: [{
            slug: GALLERY_SLUG,
            plugin: { pluginKey: ELUS360_PLUGIN_KEY, appSlug: 'elus360' },
            methods: [{ key: 'bridge', transport: 'plugin', auth: 'none' }],
          }],
        };
      }
      if (path === `/api/companies/${COMPANY}/secrets`) {
        return state.hideCreatedSecretOnReadback
          ? state.secrets.filter((secret) => !secret.createdInTest)
          : state.secrets;
      }
      if (path === `/api/companies/${COMPANY}/agents`) return agents;
      const agentMatch = path.match(/^\/api\/agents\/([^/]+)$/);
      if (agentMatch) {
        const agent = agents.find((candidate) => candidate.id === agentMatch[1]);
        if (agent) return agent;
      }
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
            bindings: state.profileBindings.map((binding) => ({ ...binding })),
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
      if (path === `/api/companies/${COMPANY}/secrets`) {
        if (secretCreateError) throw secretCreateError;
        if (body.key === MODEL_CREDENTIAL_SECRET_KEY) {
          createdSecretSequence += 1;
          const secretId = guid(780 + createdSecretSequence);
          state.secrets.push({ id: secretId, key: body.key, status: 'active', createdInTest: true });
          return { secret: { id: secretId, key: body.key, status: 'active' } };
        }
        state.secrets.push({ id: ORG_SECRET_ID, key: body.key, status: 'active' });
        return { secret: { id: ORG_SECRET_ID, key: body.key, status: 'active' } };
      }
      if (path === `/api/plugins/${ORG_PLUGIN_ID}/config`) {
        state.orgConfig = { configJson: body.configJson };
        return { id: 'orgcfg1', configJson: body.configJson };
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
        const agentIds = Array.isArray(body?.access?.agentIds) ? body.access.agentIds : [];
        state.profileBindings = agentIds.map((agentId) => ({ targetType: 'agent', targetId: agentId }));
        return { connection: { id: finishMatch[1], status: 'active' }, profile: { id: 'prof1' } };
      }
      throw new Error(`unexpected POST ${path}`);
    },
    async patch(path, body) {
      calls.push({ method: 'PATCH', path, body });
      const agentMatch = path.match(/^\/api\/agents\/([^/]+)$/);
      if (!agentMatch) throw new Error(`unexpected PATCH ${path}`);
      const agent = agents.find((candidate) => candidate.id === agentMatch[1]);
      if (!agent) throw new Error(`unexpected PATCH ${path}`);
      if (remainingPatchFailures > 0) {
        remainingPatchFailures -= 1;
        return agent;
      }
      if (body && typeof body === 'object' && body.adapterConfig !== undefined) {
        agent.adapterConfig = body.adapterConfig;
      }
      return agent;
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

const ANA_AGENT = '00000000-0000-4000-8000-000000000500';
const ACTIVE_CONNECTION_ID = '00000000-0000-4000-8000-000000000901';
const NEW_AGENT = '00000000-0000-4000-8000-000000000600';

function fakeActiveConnection(options = {}) {
  return makeFakeApi({
    connections: [{
      id: ACTIVE_CONNECTION_ID,
      status: 'active',
      enabled: true,
      config: { sourceTemplateKey: GALLERY_SLUG },
      transportConfig: { sourceTemplateKey: GALLERY_SLUG },
    }],
    config: { configJson: { bridgeToken: { type: 'secret_ref', secretId: SECRET_ID } } },
    agents: [
      { id: AGENT, role: 'ceo', status: 'idle' },
      { id: ANA_AGENT, role: 'ceo', status: 'idle' },
    ],
    profileBindings: [{ targetType: 'agent', targetId: AGENT }],
    ...options,
  });
}

test('dois ceo e conexao ativa com binding: segundo evento retorna already_active sem POST finish e preserva binding', async () => {
  const fake = fakeActiveConnection();
  const result = await activateElus360ForCompany(fake.api, { companyId: COMPANY, resolveAgent: true });
  assert.equal(result.status, 'already_active');
  assert.equal(result.agentId, AGENT);
  assert.deepEqual(result.agentIds, [AGENT]);
  assert.equal(fake.calls.some((call) => call.method === 'POST'), false);
});

test('varios bindings existentes sao reportados sem remover nenhum', async () => {
  const fake = fakeActiveConnection({
    profileBindings: [
      { targetType: 'agent', targetId: AGENT },
      { targetType: 'agent', targetId: ANA_AGENT },
    ],
  });
  const result = await activateElus360ForCompany(fake.api, { companyId: COMPANY, resolveAgent: true });
  assert.equal(result.status, 'already_active');
  assert.deepEqual(result.agentIds, [AGENT, ANA_AGENT]);
  assert.equal(result.agentId, [...result.agentIds].sort()[0]);
  assert.equal(fake.calls.some((call) => call.method === 'POST'), false);
});

test('agentId explicito novo em conexao ativa faz finish aditivo com os bindings existentes', async () => {
  const fake = fakeActiveConnection();
  const result = await activateElus360ForCompany(fake.api, {
    companyId: COMPANY,
    agentId: NEW_AGENT,
    resolveAgent: false,
  });
  assert.equal(result.status, 'active_configured');
  assert.equal(result.agentId, NEW_AGENT);
  assert.deepEqual(result.agentIds, [AGENT, NEW_AGENT]);
  const posts = fake.calls.filter((call) => call.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, `/api/companies/${COMPANY}/tools/apps/${ACTIVE_CONNECTION_ID}/finish`);
  assert.deepEqual(posts[0].body.access, { agentIds: [AGENT, NEW_AGENT] });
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

function profileMetadata(email = 'cliente.provisioning@example.test') {
  return {
    paperclip_company_id: COMPANY,
    product: 'elus360',
    provisioning_version: 'elus360-v1',
    prov_org: 'Wandora Provisioning E2E',
    prov_entity: 'pj',
    prov_legal: 'Wandora Provisioning E2E LTDA',
    prov_tax: '11222333000181',
    prov_resp: 'Responsavel Teste',
    prov_email: email,
    prov_phone: '11999999999',
    prov_postal: '01001000',
    prov_line1: 'Praca da Se',
    prov_number: '1',
    prov_district: 'Se',
    prov_city: 'Sao Paulo',
    prov_state: 'SP',
    prov_timezone: 'America/Sao_Paulo',
  };
}

function realisticInvoicePaidEvent(overrides = {}, metadataPatch = {}) {
  const metadata = { ...profileMetadata('cliente.provisioning@example.test'), ...metadataPatch };
  return {
    id: 'evt_test_invoice_nested_1',
    object: 'event',
    type: 'invoice.paid',
    livemode: false,
    created: NOW,
    data: {
      object: {
        id: 'in_test_nested_1',
        customer_email: 'cliente.provisioning@example.test',
        metadata: {},
        subscription_details: { metadata },
        parent: { subscription_details: { metadata } },
        lines: { data: [{ id: 'il_test_1', metadata }] },
      },
    },
    ...overrides,
  };
}

test('produto e provisioning são reconhecidos com metadata vazio no topo e rico em subscription_details/lines', () => {
  const checkout = { data: { object: { metadata: { ...profileMetadata(), product: 'elus360' } } } };
  assert.equal(isElus360ProductEvent(checkout), true);
  assert.equal(extractProvisioningMetadata(checkout).profile.organizationDisplayName, 'Wandora Provisioning E2E');

  const invoice = realisticInvoicePaidEvent();
  assert.equal(isElus360ProductEvent(invoice), true);
  assert.equal(extractProvisioningMetadata(invoice).profile.contactEmail, 'cliente.provisioning@example.test');
  assert.equal(extractCompanyIdFromEvent(invoice), COMPANY);
});

test('metadata vazio ou produto divergente continua fail-closed', () => {
  assert.equal(isElus360ProductEvent({ data: { object: { metadata: {} } } }), false);
  assert.equal(isElus360ProductEvent({ data: { object: { metadata: {}, subscription_details: { metadata: {} } } } }), false);
  assert.equal(isElus360ProductEvent({ data: { object: { metadata: { product: 'funcionario-digital' } } } }), false);
  assert.equal(isElus360ProductEvent({
    data: {
      object: {
        metadata: { product: 'elus360' },
        subscription_details: { metadata: { product: 'funcionario-digital' } },
      },
    },
  }), false);
  assert.equal(isElus360ProductEvent(realisticInvoicePaidEvent({}, { product: 'outro' })), false);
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

function provisioningEvent(id = 'evt_test_provisioning_1', email = 'cliente.provisioning@example.test') {
  const event = withEmail(stripeEvent({ id }), email);
  event.data.object.metadata = profileMetadata(email);
  return event;
}

function managedAnaAgent() {
  return {
    id: ANA_AGENT,
    name: 'Ana',
    role: 'ceo',
    status: 'idle',
    lifecycleState: 'ready',
    adapterType: 'wandora_mastra',
    adapterConfig: {},
    metadata: {
      pluginManagedAgent: { pluginKey: ORGANIZATION_ADAPTER_PLUGIN_KEY, agentKey: 'ana-commercial-v1' },
      paperclipManagedResource: {
        pluginKey: ORGANIZATION_ADAPTER_PLUGIN_KEY,
        resourceKind: 'agent',
        resourceKey: 'ana-commercial-v1',
      },
    },
  };
}

function makeFakeProvisioningClient({ onProvision = null, onActivate = null } = {}) {
  const calls = [];
  const prepareCalls = [];
  return {
    calls,
    prepareCalls,
    deriveOrganizationAdapterSecret(companyId) {
      return deriveOrganizationAdapterHmacSecret(PROVISIONING_SECRET, companyId);
    },
    async prepare(input) {
      prepareCalls.push(input);
      if (onProvision) onProvision(input);
      return {
        requestKey: input.requestKey,
        organizationId: '00000000-0000-4000-8000-0000000000a1',
        userId: input.supabaseUserId,
        employeeId: '00000000-0000-4000-8000-0000000000c1',
        employeeStatus: 'paused',
        paperclipCompanyId: input.paperclipCompanyId,
        status: 'prepared',
      };
    },
    async provision(input) {
      calls.push(input);
      if (onProvision) onProvision(input);
      if (onActivate) onActivate(input);
      return {
        requestKey: input.requestKey,
        organizationId: '00000000-0000-4000-8000-0000000000a1',
        userId: input.supabaseUserId,
        employeeId: '00000000-0000-4000-8000-0000000000c1',
        employeeStatus: 'active',
        paperclipCompanyId: input.paperclipCompanyId,
        status: 'completed',
      };
    },
  };
}

test('checkout de teste com perfil cria núcleo pelo Core, vincula a Ana gerenciada e é idempotente em replay e novo evento', async () => {
  const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }, { id: OTHER_AGENT, role: 'general', status: 'paused' }];
  const fake = makeFakeApi({ agents });
  let invites = 0;
  const store = createMemoryStateStore();
  const client = makeFakeProvisioningClient({
    onProvision: () => { if (!agents.some((agent) => agent.id === ANA_AGENT)) agents.push(managedAnaAgent()); },
  });
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { invites += 1; return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: store,
    provisioningClient: client,
    nowSeconds: () => NOW,
  });

  const first = await service.handleRawEvent(signed(provisioningEvent()));
  assert.equal(first.status, 'processed');
  assert.equal(first.provisioning.status, 'completed');
  assert.equal(first.provisioning.organizationId, '00000000-0000-4000-8000-0000000000a1');
  assert.equal(first.provisioning.userId, INVITED_USER);
  assert.equal(first.provisioning.employeeId, '00000000-0000-4000-8000-0000000000c1');
  assert.equal(first.provisioning.employeeStatus, 'active');
  assert.equal(first.provisioning.managedAgentId, ANA_AGENT);
  assert.deepEqual(first.provisioning.agentIds, [AGENT, ANA_AGENT]);
  assert.equal(first.activation.status, 'active_configured');
  assert.deepEqual(first.activation.agentIds, [AGENT, ANA_AGENT]);
  assert.equal(invites, 1);
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].paperclipCompanyId, COMPANY);
  assert.equal(client.calls[0].supabaseUserId, INVITED_USER);
  assert.equal(client.calls[0].profile.contactEmail, 'cliente.provisioning@example.test');
  const secretCreate = fake.calls.find((call) => call.method === 'POST' && call.path === `/api/companies/${COMPANY}/secrets`);
  assert.equal(secretCreate.body.key, ORGANIZATION_ADAPTER_SECRET_KEY);
  assert.equal(secretCreate.body.value, deriveOrganizationAdapterHmacSecret(PROVISIONING_SECRET, COMPANY));
  assert.deepEqual(fake.state.orgConfig.configJson, {
    hmacSecret: { type: 'secret_ref', secretId: ORG_SECRET_ID },
  });
  const postsAfterFirst = fake.calls.filter((call) => call.method === 'POST').length;

  const replay = await service.handleRawEvent(signed(provisioningEvent()));
  assert.equal(replay.status, 'duplicate-event');
  assert.equal(invites, 1);
  assert.equal(client.calls.length, 1);
  assert.equal(fake.calls.filter((call) => call.method === 'POST').length, postsAfterFirst);

  const second = await service.handleRawEvent(signed(provisioningEvent('evt_test_provisioning_2')));
  assert.equal(second.status, 'processed');
  assert.equal(second.invite.status, 'already-sent');
  assert.equal(second.provisioning.status, 'completed');
  assert.equal(second.activation.status, 'already_active');
  assert.deepEqual(second.activation.agentIds, [AGENT, ANA_AGENT]);
  assert.equal(invites, 1);
  assert.equal(client.calls.length, 1);
  assert.equal(fake.calls.filter((call) => call.method === 'POST').length, postsAfterFirst);

  const state = await store.load();
  const serialized = JSON.stringify(state);
  assert.equal(serialized.includes('cliente.provisioning@example.test'), false);
  assert.equal(serialized.includes('Praca da Se'), false);
  assert.equal(serialized.includes(PROVISIONING_SECRET), false);
  assert.equal(Object.keys(state.provisioning).length, 1);
  assert.equal(state.provisioning[`elus360:provision:${COMPANY}`].status, 'completed');
});

test('invoice.paid com metadata vazio no topo e rico em subscription_details é aceito e não duplica no segundo evento', async () => {
  const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }, { id: OTHER_AGENT, role: 'general', status: 'paused' }];
  const fake = makeFakeApi({ agents });
  let invites = 0;
  const store = createMemoryStateStore();
  const client = makeFakeProvisioningClient({
    onProvision: () => { if (!agents.some((agent) => agent.id === ANA_AGENT)) agents.push(managedAnaAgent()); },
  });
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { invites += 1; return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: store,
    provisioningClient: client,
    nowSeconds: () => NOW,
  });
  const first = await service.handleRawEvent(signed(provisioningEvent('evt_test_provisioning_checkout')));
  assert.equal(first.status, 'processed');
  assert.equal(first.provisioning.status, 'completed');
  assert.equal(invites, 1);
  assert.equal(client.calls.length, 1);
  const postsAfterFirst = fake.calls.filter((call) => call.method === 'POST').length;

  const invoice = await service.handleRawEvent(signed(realisticInvoicePaidEvent({ id: 'evt_test_invoice_nested_2' })));
  assert.equal(invoice.status, 'processed');
  assert.equal(invoice.activation.status, 'already_active');
  assert.deepEqual(invoice.activation.agentIds, [AGENT, ANA_AGENT]);
  assert.equal(invoice.invite.status, 'already-sent');
  assert.equal(invoice.provisioning.status, 'completed');
  assert.equal(invites, 1, 'invoice.paid não pode reenviar convite');
  assert.equal(client.calls.length, 1, 'invoice.paid não pode repetir o Core');
  assert.equal(fake.calls.filter((call) => call.method === 'POST').length, postsAfterFirst);
});

test('invoice.paid como segundo evento com dois ceo não chama finish e preserva o binding existente', async () => {
  const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }];
  const fake = makeFakeApi({
    agents,
    profileBindings: [{ targetType: 'agent', targetId: AGENT }],
  });
  let invites = 0;
  const store = createMemoryStateStore();
  const client = makeFakeProvisioningClient({
    onProvision: () => { if (!agents.some((agent) => agent.id === ANA_AGENT)) agents.push(managedAnaAgent()); },
  });
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { invites += 1; return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: store,
    provisioningClient: client,
    nowSeconds: () => NOW,
  });
  const first = await service.handleRawEvent(signed(provisioningEvent('evt_test_two_ceo_checkout')));
  assert.equal(first.status, 'processed');
  assert.equal(first.activation.status, 'active_configured');
  assert.deepEqual(first.activation.agentIds, [AGENT, ANA_AGENT]);
  assert.equal(first.provisioning.status, 'completed');
  assert.equal(first.provisioning.managedAgentId, ANA_AGENT);
  const finishPostsAfterFirst = fake.calls.filter((call) => call.method === 'POST' && call.path.endsWith('/finish')).length;
  assert.equal(finishPostsAfterFirst, 2, 'finish inicial da Diretoria + finish aditivo da Ana');
  const postsAfterFirst = fake.calls.filter((call) => call.method === 'POST').length;
  assert.equal(agents.filter((agent) => agent.role === 'ceo').length, 2);

  const second = await service.handleRawEvent(signed(realisticInvoicePaidEvent({ id: 'evt_test_two_ceo_invoice' }, { paperclip_company_id: COMPANY })));
  assert.equal(second.status, 'processed');
  assert.equal(second.activation.status, 'already_active');
  assert.deepEqual(second.activation.agentIds, [AGENT, ANA_AGENT]);
  assert.equal(second.activation.agentId, [...second.activation.agentIds].sort()[0]);
  assert.equal(second.invite.status, 'already-sent');
  assert.equal(second.provisioning.status, 'completed');
  assert.equal(invites, 1);
  assert.equal(client.calls.length, 1);
  assert.equal(fake.calls.filter((call) => call.method === 'POST').length, postsAfterFirst);
  assert.equal(fake.calls.filter((call) => call.method === 'POST' && call.path.endsWith('/finish')).length, finishPostsAfterFirst);
});

test('Ana gerenciada ausente no primeiro instante aparece no retry e converge vinculada', async () => {
  const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }];
  const fake = makeFakeApi({
    agents,
    profileBindings: [{ targetType: 'agent', targetId: AGENT }],
  });
  const sleeps = [];
  let invites = 0;
  const client = makeFakeProvisioningClient();
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { invites += 1; return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: createMemoryStateStore(),
    provisioningClient: client,
    nowSeconds: () => NOW,
    managedAgentLinkAttempts: 3,
    managedAgentLinkDelayMs: 50,
    sleep: async (delayMs) => {
      sleeps.push(delayMs);
      if (sleeps.length === 1) agents.push(managedAnaAgent());
    },
  });
  const result = await service.handleRawEvent(signed(provisioningEvent('evt_test_ana_late')));
  assert.equal(result.status, 'processed');
  assert.equal(result.provisioning.status, 'completed');
  assert.equal(result.provisioning.managedAgentId, ANA_AGENT);
  assert.deepEqual(result.provisioning.agentIds, [AGENT, ANA_AGENT]);
  assert.deepEqual(sleeps, [50]);
  assert.equal(invites, 1);
  assert.equal(client.calls.length, 1);
});

test('Ana gerenciada ainda inexistente fica pending reconciliável e converge no replay sem repetir Core', async () => {
  const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }];
  const fake = makeFakeApi({
    agents,
    profileBindings: [{ targetType: 'agent', targetId: AGENT }],
  });
  let invites = 0;
  const store = createMemoryStateStore();
  const client = makeFakeProvisioningClient();
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { invites += 1; return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: store,
    provisioningClient: client,
    nowSeconds: () => NOW,
    managedAgentLinkAttempts: 2,
    managedAgentLinkDelayMs: 0,
    sleep: async () => {},
  });
  await assert.rejects(
    service.handleRawEvent(signed(provisioningEvent('evt_test_ana_pending'))),
    (error) => error instanceof ActivationError && error.code === 'provisioning-failed' && error.status === 503,
  );
  assert.equal(invites, 1);
  assert.equal(client.prepareCalls.length, 1);
  assert.equal(client.calls.length, 0);
  let state = await store.load();
  const pending = state.provisioning[`elus360:provision:${COMPANY}`];
  assert.equal(pending.status, 'pending_managed_agent');
  assert.equal(pending.errorCode, 'managed-agent-pending');
  assert.equal(pending.organizationId, '00000000-0000-4000-8000-0000000000a1');
  assert.equal(state.events.evt_test_ana_pending.status, 'activated');
  const finishPostsBeforeReplay = fake.calls.filter((call) => call.method === 'POST' && call.path.endsWith('/finish')).length;

  agents.push(managedAnaAgent());
  const retry = await service.handleRawEvent(signed(provisioningEvent('evt_test_ana_pending')));
  assert.equal(retry.status, 'processed');
  assert.equal(retry.provisioning.status, 'completed');
  assert.equal(retry.provisioning.managedAgentId, ANA_AGENT);
  assert.deepEqual(retry.activation.agentIds, [AGENT, ANA_AGENT]);
  assert.equal(invites, 1);
  assert.equal(client.calls.length, 1, 'replay do pending não repete o provisionamento Core');
  assert.equal(
    fake.calls.filter((call) => call.method === 'POST' && call.path.endsWith('/finish')).length,
    finishPostsBeforeReplay + 1,
  );
  state = await store.load();
  assert.equal(state.provisioning[`elus360:provision:${COMPANY}`].status, 'completed');
  assert.equal(state.events.evt_test_ana_pending.status, 'processed');

  const third = await service.handleRawEvent(signed(provisioningEvent('evt_test_ana_pending')));
  assert.equal(third.status, 'duplicate-event');
  assert.equal(client.calls.length, 1);
  assert.equal(
    fake.calls.filter((call) => call.method === 'POST' && call.path.endsWith('/finish')).length,
    finishPostsBeforeReplay + 1,
  );
});

test('invoice.paid com produto divergente continua rejeitado sem chamar Paperclip', async () => {
  const fake = makeFakeApi();
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    nowSeconds: () => NOW,
  });
  const bad = realisticInvoicePaidEvent({ id: 'evt_test_invoice_wrong_product' }, { product: 'outro' });
  await assert.rejects(
    service.handleRawEvent(signed(bad)),
    (error) => error instanceof ActivationError && error.code === 'product-not-eligible' && error.status === 422,
  );
  assert.equal(fake.calls.length, 0);
});

test('falha de provisionamento preserva ativação/convite e só repete o passo pendente no mesmo evento', async () => {
  const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }];
  const fake = makeFakeApi({ agents });
  let invites = 0;
  const store = createMemoryStateStore();
  let fail = true;
  const client = {
    deriveOrganizationAdapterSecret(companyId) {
      return deriveOrganizationAdapterHmacSecret(PROVISIONING_SECRET, companyId);
    },
    async prepare(input) {
      if (fail) throw new ProvisioningClientError('provisioning-unavailable', 'down', { status: 502, retryable: true });
      if (!agents.some((agent) => agent.id === ANA_AGENT)) agents.push(managedAnaAgent());
      return {
        requestKey: input.requestKey,
        organizationId: '00000000-0000-4000-8000-0000000000a1',
        userId: input.supabaseUserId,
        employeeId: '00000000-0000-4000-8000-0000000000c1',
        employeeStatus: 'paused',
        paperclipCompanyId: input.paperclipCompanyId,
        status: 'prepared',
      };
    },
    async provision(input) {
      return {
        requestKey: input.requestKey,
        organizationId: '00000000-0000-4000-8000-0000000000a1',
        userId: input.supabaseUserId,
        employeeId: '00000000-0000-4000-8000-0000000000c1',
        employeeStatus: 'active',
        paperclipCompanyId: input.paperclipCompanyId,
        status: 'completed',
      };
    },
  };
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { invites += 1; return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: store,
    provisioningClient: client,
    nowSeconds: () => NOW,
  });
  await assert.rejects(
    service.handleRawEvent(signed(provisioningEvent())),
    (error) => error instanceof ActivationError && error.code === 'provisioning-failed' && error.status === 503,
  );
  assert.equal(invites, 1);
  let state = await store.load();
  assert.equal(state.events.evt_test_provisioning_1.status, 'activated');
  assert.equal(state.provisioning[`elus360:provision:${COMPANY}`].status, 'uncertain');
  const postsAfterFailure = fake.calls.filter((call) => call.method === 'POST').length;
  const configPostsBeforeRetry = fake.calls.filter((call) => call.method === 'POST'
    && (call.path.includes('/secrets') || call.path.endsWith('/config'))).length;

  fail = false;
  const retry = await service.handleRawEvent(signed(provisioningEvent()));
  assert.equal(retry.status, 'processed');
  assert.equal(retry.provisioning.status, 'completed');
  assert.equal(retry.provisioning.managedAgentId, ANA_AGENT);
  assert.deepEqual(retry.activation.agentIds, [AGENT, ANA_AGENT]);
  assert.equal(invites, 1, 'convite não pode ser reenviado no retry');
  const postsAfterRetry = fake.calls.filter((call) => call.method === 'POST');
  assert.equal(postsAfterRetry.length, postsAfterFailure + 1, 'retry só cria o finish aditivo do vínculo da Ana');
  assert.equal(postsAfterRetry.filter((call) => call.path.endsWith('/finish')).length, 2);
  assert.equal(
    postsAfterRetry.filter((call) => call.path.includes('/secrets') || call.path.endsWith('/config')).length,
    configPostsBeforeRetry,
    'config/segredos da ativação e do adapter não se repetem',
  );
  state = await store.load();
  assert.equal(state.events.evt_test_provisioning_1.status, 'processed');
  assert.equal(state.provisioning[`elus360:provision:${COMPANY}`].status, 'completed');
  assert.equal(state.provisioning[`elus360:provision:${COMPANY}`].managedAgentId, ANA_AGENT);
});

test('provisionamento falha fechado antes de escrever quando perfil é inválido ou cliente não está configurado', async () => {
  const event = provisioningEvent();
  event.data.object.metadata.prov_email = 'outro@example.test';
  let fake = makeFakeApi();
  let service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    provisioningClient: makeFakeProvisioningClient(),
    nowSeconds: () => NOW,
  });
  await assert.rejects(
    service.handleRawEvent(signed(event)),
    (error) => error instanceof ActivationError && error.code === 'provisioning-profile-invalid' && error.status === 422,
  );
  assert.equal(fake.calls.length, 0);

  fake = makeFakeApi();
  service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    nowSeconds: () => NOW,
  });
  await assert.rejects(
    service.handleRawEvent(signed(provisioningEvent())),
    (error) => error instanceof ActivationError && error.code === 'provisioning-not-configured' && error.status === 503,
  );
  assert.equal(fake.calls.length, 0);
});

test('cliente Core de provisionamento assina HMAC no formato esperado e sanitiza erro', async () => {
  const seen = [];
  const client = createCoreProvisioningClient({
    url: 'http://wandora-core:8788/internal/v1/provisioning/elus360',
    secret: PROVISIONING_SECRET,
    now: () => NOW,
    fetchImpl: async (url, init) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({
        status: 'completed',
        provisioning: {
          requestKey: `elus360:provision:${COMPANY}`,
          organizationId: '00000000-0000-4000-8000-0000000000a1',
          userId: INVITED_USER,
          employeeId: '00000000-0000-4000-8000-0000000000c1',
          employeeStatus: 'active',
          paperclipCompanyId: COMPANY,
          status: 'completed',
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  const provisioned = await client.provision({
    requestKey: `elus360:provision:${COMPANY}`,
    paperclipCompanyId: COMPANY,
    supabaseUserId: INVITED_USER,
    profile: {
      organizationDisplayName: 'Wandora Provisioning E2E',
      entityType: 'pj', legalName: 'Wandora Provisioning E2E LTDA', taxId: '11222333000181',
      responsibleName: 'Responsavel Teste', contactEmail: 'cliente.provisioning@example.test',
      phone: '11999999999', postalCode: '01001000', addressLine1: 'Praca da Se',
      addressNumber: '1', addressComplement: null, district: 'Se', city: 'Sao Paulo',
      stateCode: 'SP', website: null, businessSegment: 'servicos', timezone: 'America/Sao_Paulo',
    },
  });
  assert.equal(provisioned.status, 'completed');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, 'http://wandora-core:8788/internal/v1/provisioning/elus360');
  assert.equal(seen[0].init.headers['x-wandora-provisioning-timestamp'], String(NOW));
  assert.equal(
    seen[0].init.headers['x-wandora-provisioning-signature'],
    signElus360ProvisioningRequest(PROVISIONING_SECRET, String(NOW), seen[0].init.body),
  );
  assert.equal(String(seen[0].init.body).includes(PROVISIONING_SECRET), false);

  const conflict = createCoreProvisioningClient({
    url: 'http://wandora-core:8788/internal/v1/provisioning/elus360',
    secret: PROVISIONING_SECRET,
    now: () => NOW,
    fetchImpl: async () => new Response(JSON.stringify({ error: 'provisioning-conflict' }), { status: 409 }),
  });
  await assert.rejects(
    () => conflict.provision({
      requestKey: `elus360:provision:${COMPANY}`, paperclipCompanyId: COMPANY, supabaseUserId: INVITED_USER,
      profile: {
        organizationDisplayName: 'Wandora Provisioning E2E', entityType: 'pj',
        legalName: 'Wandora Provisioning E2E LTDA', taxId: '11222333000181', responsibleName: 'Responsavel Teste',
        contactEmail: 'cliente.provisioning@example.test', phone: '11999999999', postalCode: '01001000',
        addressLine1: 'Praca da Se', addressNumber: '1', addressComplement: null, district: 'Se',
        city: 'Sao Paulo', stateCode: 'SP', website: null, businessSegment: 'servicos', timezone: 'America/Sao_Paulo',
      },
    }),
    (error) => error instanceof ProvisioningClientError && error.code === 'provisioning-conflict' && error.status === 409,
  );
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
  assert.equal(config.provisioning, undefined);

  const provisioningSecret = join(dir, 'provisioning');
  await writeFile(provisioningSecret, `${'s'.repeat(64)}\n`, { mode: 0o600 });
  const withProvisioning = await loadActivationConfig({
    PORT: '8787',
    HOST: '0.0.0.0',
    STRIPE_WEBHOOK_SECRET_FILE: webhook,
    PAPERCLIP_API_BASE_URL: 'http://wandora-paperclip:3100',
    PAPERCLIP_API_TOKEN: 'operator-token-placeholder',
    SUPABASE_SECRET_KEY_FILE: supabaseKey,
    SUPABASE_AUTH_URL: 'https://supabase.wandora.com.br',
    INVITE_REDIRECT_TO: 'https://app.wandora.com.br/accept-invite',
    ACTIVATION_STATE_FILE: join(dir, 'state.json'),
    WANDORA_CORE_PROVISIONING_URL: 'http://wandora-core:8788/internal/v1/provisioning/elus360',
    WANDORA_ELUS360_PROVISIONING_SECRET_FILE: provisioningSecret,
  });
  assert.deepEqual(withProvisioning.provisioning, {
    url: 'http://wandora-core:8788/internal/v1/provisioning/elus360',
    secret: 's'.repeat(64),
  });
  await assert.rejects(
    loadActivationConfig({
      PORT: '8787', STRIPE_WEBHOOK_SECRET_FILE: webhook,
      PAPERCLIP_API_BASE_URL: 'http://wandora-paperclip:3100', PAPERCLIP_API_TOKEN: 'operator-token-placeholder',
      SUPABASE_SECRET_KEY_FILE: supabaseKey, WANDORA_CORE_PROVISIONING_URL: 'http://wandora-core:8788/internal/v1/provisioning/elus360',
    }),
    /must be set together/,
  );
  await assert.rejects(
    loadActivationConfig({
      PORT: '8787', STRIPE_WEBHOOK_SECRET_FILE: webhook,
      PAPERCLIP_API_BASE_URL: 'http://wandora-paperclip:3100', PAPERCLIP_API_TOKEN: 'operator-token-placeholder',
      SUPABASE_SECRET_KEY_FILE: supabaseKey, WANDORA_CORE_PROVISIONING_URL: 'http://wandora-core:8788/internal/v1/provisioning/other',
      WANDORA_ELUS360_PROVISIONING_SECRET_FILE: provisioningSecret,
    }),
    /must target \/internal\/v1\/provisioning\/elus360/,
  );

  const modelSource = join(dir, 'model-source');
  await writeFile(modelSource, 'synthetic-controlled-model-source-key-0123456789\n', { mode: 0o600 });
  const withModelSource = await loadActivationConfig({
    PORT: '8787', HOST: '0.0.0.0', STRIPE_WEBHOOK_SECRET_FILE: webhook,
    PAPERCLIP_API_BASE_URL: 'http://wandora-paperclip:3100', PAPERCLIP_API_TOKEN: 'operator-token-placeholder',
    SUPABASE_SECRET_KEY_FILE: supabaseKey, ACTIVATION_STATE_FILE: join(dir, 'state.json'),
    WANDORA_MODEL_SOURCE_KEY_FILE: modelSource,
  });
  assert.equal(withModelSource.modelSourceKey, 'synthetic-controlled-model-source-key-0123456789');
  await assert.rejects(
    loadActivationConfig({
      PORT: '8787', STRIPE_WEBHOOK_SECRET_FILE: webhook,
      PAPERCLIP_API_BASE_URL: 'http://wandora-paperclip:3100', PAPERCLIP_API_TOKEN: 'operator-token-placeholder',
      SUPABASE_SECRET_KEY_FILE: supabaseKey, WANDORA_MODEL_SOURCE_KEY_FILE: join(dir, 'missing'),
    }),
    /WANDORA_MODEL_SOURCE_KEY file could not be read/,
  );
  const shortSource = join(dir, 'short-source');
  await writeFile(shortSource, 'short\n', { mode: 0o600 });
  await assert.rejects(
    loadActivationConfig({
      PORT: '8787', STRIPE_WEBHOOK_SECRET_FILE: webhook,
      PAPERCLIP_API_BASE_URL: 'http://wandora-paperclip:3100', PAPERCLIP_API_TOKEN: 'operator-token-placeholder',
      SUPABASE_SECRET_KEY_FILE: supabaseKey, WANDORA_MODEL_SOURCE_KEY_FILE: shortSource,
    }),
    /WANDORA_MODEL_SOURCE_KEY is invalid/,
  );

  await assert.rejects(
    loadActivationConfig({ STRIPE_MODE: 'production' }),
    /STRIPE_MODE must be test/,
  );
});

test('empresa sem credencial de modelo falha fechado antes de preparar ou ativar a Ana', async () => {
  const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }];
  const fake = makeFakeApi({
    agents,
    secrets: [{ id: SECRET_ID, key: 'wandora.elus360.bridge-token', status: 'active' }],
  });
  const client = makeFakeProvisioningClient({
    onProvision: () => { if (!agents.some((agent) => agent.id === ANA_AGENT)) agents.push(managedAnaAgent()); },
  });
  const store = createMemoryStateStore();
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: store,
    provisioningClient: client,
    nowSeconds: () => NOW,
  });
  await assert.rejects(
    service.handleRawEvent(signed(provisioningEvent('evt_test_no_model_secret'))),
    (error) => error instanceof ActivationError && error.code === 'provisioning-failed' && error.status === 409,
  );
  assert.equal(client.prepareCalls.length, 0);
  assert.equal(client.calls.length, 0);
  assert.equal(agents.some((agent) => agent.id === ANA_AGENT), false);
  assert.equal(fake.calls.some((call) => call.method === 'PATCH'), false);
  assert.equal(fake.calls.some((call) => call.path === `/api/plugins/${ORG_PLUGIN_ID}/config`), false);
  const state = await store.load();
  const failed = state.provisioning[`elus360:provision:${COMPANY}`];
  assert.equal(failed.status, 'failed');
  assert.equal(failed.errorCode, 'model-credential-missing');
});

test('provisionamento com fonte controlada copia a credencial de modelo para o cofre da empresa antes de ativar', async () => {
  const SOURCE_KEY = 'synthetic-controlled-model-source-key-0123456789';
  const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }];
  const fake = makeFakeApi({
    agents,
    secrets: [{ id: SECRET_ID, key: 'wandora.elus360.bridge-token', status: 'active' }],
  });
  let copiedSecretId = null;
  const client = makeFakeProvisioningClient({
    onProvision: () => { if (!agents.some((agent) => agent.id === ANA_AGENT)) agents.push(managedAnaAgent()); },
    onActivate: () => {
      const ana = agents.find((agent) => agent.id === ANA_AGENT);
      copiedSecretId = ana.adapterConfig.env.WANDORA_MODEL_API_KEY.secretId;
      assert.notEqual(copiedSecretId, MODEL_SECRET_ID);
      assert.equal(ana.adapterConfig.env.WANDORA_MODEL_API_KEY.type, 'secret_ref');
      assert.equal(ana.adapterConfig.env.WANDORA_MODEL_API_KEY.version, 'latest');
    },
  });
  const store = createMemoryStateStore();
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: store,
    provisioningClient: client,
    modelSourceKey: SOURCE_KEY,
    nowSeconds: () => NOW,
  });
  const result = await service.handleRawEvent(signed(provisioningEvent('evt_test_controlled_model_copy')));
  assert.equal(result.status, 'processed');
  assert.equal(result.provisioning.status, 'completed');
  assert.ok(copiedSecretId);
  const modelCreate = fake.calls.find((call) => call.method === 'POST'
    && call.path === `/api/companies/${COMPANY}/secrets`
    && call.body?.key === MODEL_CREDENTIAL_SECRET_KEY);
  assert.ok(modelCreate);
  assert.equal(modelCreate.body.value, SOURCE_KEY);
  assert.equal(modelCreate.body.provider, 'local_encrypted');
  assert.equal(modelCreate.body.managedMode, 'paperclip_managed');
  const state = await store.load();
  assert.equal(JSON.stringify(state).includes(SOURCE_KEY), false);
  assert.equal(JSON.stringify(result).includes(SOURCE_KEY), false);
  assert.equal(JSON.stringify(state).includes(copiedSecretId), false);
  assert.equal(JSON.stringify(result).includes(copiedSecretId), false);
});

test('provisionamento não duplica credencial de modelo quando a empresa já tem uma ativa', async () => {
  const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }];
  const fake = makeFakeApi({ agents });
  const client = makeFakeProvisioningClient({
    onProvision: () => { if (!agents.some((agent) => agent.id === ANA_AGENT)) agents.push(managedAnaAgent()); },
    onActivate: () => {
      const ana = agents.find((agent) => agent.id === ANA_AGENT);
      assert.equal(ana.adapterConfig.env.WANDORA_MODEL_API_KEY.secretId, MODEL_SECRET_ID);
    },
  });
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: createMemoryStateStore(),
    provisioningClient: client,
    modelSourceKey: 'synthetic-controlled-model-source-key-should-not-be-used',
    nowSeconds: () => NOW,
  });
  const result = await service.handleRawEvent(signed(provisioningEvent('evt_test_existing_model_no_copy')));
  assert.equal(result.status, 'processed');
  assert.equal(fake.calls.some((call) => call.method === 'POST'
    && call.path === `/api/companies/${COMPANY}/secrets`
    && call.body?.key === MODEL_CREDENTIAL_SECRET_KEY), false);
});

test('falha ao copiar ou confirmar a credencial de modelo bloqueia a ativação e não vaza o valor', async () => {
  const SOURCE_KEY = 'synthetic-controlled-model-source-key-0123456789';
  for (const scenario of ['create-failure', 'readback-missing']) {
    const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }];
    const fake = makeFakeApi({
      agents,
      secrets: [{ id: SECRET_ID, key: 'wandora.elus360.bridge-token', status: 'active' }],
      ...(scenario === 'create-failure'
        ? { secretCreateError: new Error(`paperclip rejected ${SOURCE_KEY}`) }
        : { hideCreatedSecretOnReadback: true }),
    });
    const client = makeFakeProvisioningClient({
      onProvision: () => { if (!agents.some((agent) => agent.id === ANA_AGENT)) agents.push(managedAnaAgent()); },
    });
    const store = createMemoryStateStore();
    const service = createStripeActivationService({
      api: fake.api,
      webhookSecret: WEBHOOK_SECRET,
      inviteClient: { async invite() { return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
      stateStore: store,
      provisioningClient: client,
      modelSourceKey: SOURCE_KEY,
      nowSeconds: () => NOW,
    });
    const eventId = `evt_test_model_copy_${scenario}`;
    let caught = null;
    try {
      await service.handleRawEvent(signed(provisioningEvent(eventId)));
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof ActivationError);
    assert.equal(caught.code, 'provisioning-failed');
    assert.equal(String(caught.message).includes(SOURCE_KEY), false);
    assert.equal(client.prepareCalls.length, 0);
    assert.equal(client.calls.length, 0);
    assert.equal(agents.some((agent) => agent.id === ANA_AGENT), false);
    const state = await store.load();
    const failed = state.provisioning[`elus360:provision:${COMPANY}`];
    assert.equal(failed.status, 'failed');
    assert.equal(
      failed.errorCode,
      scenario === 'create-failure' ? 'model-credential-copy-failed' : 'model-credential-copy-unconfirmed',
    );
    assert.equal(JSON.stringify(state).includes(SOURCE_KEY), false);
  }
});

test('fonte controlada inválida falha fechado antes de criar ou ativar a Ana', async () => {
  const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }];
  const fake = makeFakeApi({
    agents,
    secrets: [{ id: SECRET_ID, key: 'wandora.elus360.bridge-token', status: 'active' }],
  });
  const client = makeFakeProvisioningClient();
  const store = createMemoryStateStore();
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: store,
    provisioningClient: client,
    modelSourceKey: 'short',
    nowSeconds: () => NOW,
  });
  await assert.rejects(
    service.handleRawEvent(signed(provisioningEvent('evt_test_invalid_model_source'))),
    (error) => error instanceof ActivationError && error.code === 'provisioning-failed' && error.status === 503,
  );
  assert.equal(client.prepareCalls.length, 0);
  assert.equal(fake.calls.some((call) => call.method === 'POST' && call.path.endsWith('/secrets')), false);
  const failed = (await store.load()).provisioning[`elus360:provision:${COMPANY}`];
  assert.equal(failed.errorCode, 'model-credential-source-invalid');
});

test('provisionamento vincula secret_ref de modelo na Ana antes de ativar e não persiste secretId no estado', async () => {
  const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }];
  const fake = makeFakeApi({ agents });
  let activatedOnlyAfterBinding = false;
  const client = makeFakeProvisioningClient({
    onProvision: () => { if (!agents.some((agent) => agent.id === ANA_AGENT)) agents.push(managedAnaAgent()); },
    onActivate: () => {
      const ana = agents.find((agent) => agent.id === ANA_AGENT);
      assert.deepEqual(ana.adapterConfig.env.WANDORA_MODEL_API_KEY, {
        type: 'secret_ref',
        secretId: MODEL_SECRET_ID,
        version: 'latest',
      });
      activatedOnlyAfterBinding = true;
    },
  });
  const store = createMemoryStateStore();
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: store,
    provisioningClient: client,
    nowSeconds: () => NOW,
  });
  const result = await service.handleRawEvent(signed(provisioningEvent('evt_test_model_binding')));
  assert.equal(result.status, 'processed');
  assert.equal(result.provisioning.status, 'completed');
  assert.equal(activatedOnlyAfterBinding, true);
  assert.equal(client.prepareCalls.length, 1);
  assert.equal(client.calls.length, 1);
  const patchCall = fake.calls.find((call) => call.method === 'PATCH' && call.path === `/api/agents/${ANA_AGENT}`);
  assert.ok(patchCall);
  assert.deepEqual(patchCall.body.adapterConfig.env.WANDORA_MODEL_API_KEY, {
    type: 'secret_ref',
    secretId: MODEL_SECRET_ID,
    version: 'latest',
  });
  const state = await store.load();
  assert.equal(JSON.stringify(state).includes(MODEL_SECRET_ID), false);
  assert.equal(JSON.stringify(result).includes(MODEL_SECRET_ID), false);
});

test('falha ao vincular credencial mantém Ana sem ativação no Core e converge no retry', async () => {
  const agents = [{ id: AGENT, role: 'ceo', status: 'idle' }];
  const fake = makeFakeApi({ agents, agentPatchFailures: 1 });
  const client = makeFakeProvisioningClient({
    onProvision: () => { if (!agents.some((agent) => agent.id === ANA_AGENT)) agents.push(managedAnaAgent()); },
  });
  const store = createMemoryStateStore();
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: store,
    provisioningClient: client,
    nowSeconds: () => NOW,
  });
  await assert.rejects(
    service.handleRawEvent(signed(provisioningEvent('evt_test_bind_retry'))),
    (error) => error instanceof ActivationError && error.code === 'provisioning-failed' && error.status === 503,
  );
  assert.equal(client.prepareCalls.length, 1);
  assert.equal(client.calls.length, 0);
  let state = await store.load();
  const pending = state.provisioning[`elus360:provision:${COMPANY}`];
  assert.equal(pending.status, 'pending_model_credential');
  assert.equal(pending.errorCode, 'model-credential-bind-failed');
  assert.equal(pending.employeeStatus, 'paused');

  const retry = await service.handleRawEvent(signed(provisioningEvent('evt_test_bind_retry')));
  assert.equal(retry.status, 'processed');
  assert.equal(retry.provisioning.status, 'completed');
  assert.equal(client.prepareCalls.length, 1);
  assert.equal(client.calls.length, 1);
  const ana = agents.find((agent) => agent.id === ANA_AGENT);
  assert.equal(ana.adapterConfig.env.WANDORA_MODEL_API_KEY.secretId, MODEL_SECRET_ID);
  state = await store.load();
  assert.equal(state.provisioning[`elus360:provision:${COMPANY}`].status, 'completed');
});

test('cliente Core prepare envia deferActivation assinado e aceita prepared pausado', async () => {
  const seen = [];
  const profile = {
    organizationDisplayName: 'Wandora Provisioning E2E',
    entityType: 'pj', legalName: 'Wandora Provisioning E2E LTDA', taxId: '11222333000181',
    responsibleName: 'Responsavel Teste', contactEmail: 'cliente.provisioning@example.test',
    phone: '11999999999', postalCode: '01001000', addressLine1: 'Praca da Se',
    addressNumber: '1', addressComplement: null, district: 'Se', city: 'Sao Paulo',
    stateCode: 'SP', website: null, businessSegment: 'servicos', timezone: 'America/Sao_Paulo',
  };
  const client = createCoreProvisioningClient({
    url: 'http://wandora-core:8788/internal/v1/provisioning/elus360',
    secret: PROVISIONING_SECRET,
    now: () => NOW,
    fetchImpl: async (url, init) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({
        status: 'prepared',
        provisioning: {
          requestKey: `elus360:provision:${COMPANY}`,
          organizationId: '00000000-0000-4000-8000-0000000000a1',
          userId: INVITED_USER,
          employeeId: '00000000-0000-4000-8000-0000000000c1',
          employeeStatus: 'paused',
          paperclipCompanyId: COMPANY,
          status: 'prepared',
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  const prepared = await client.prepare({
    requestKey: `elus360:provision:${COMPANY}`,
    paperclipCompanyId: COMPANY,
    supabaseUserId: INVITED_USER,
    profile,
  });
  assert.equal(prepared.status, 'prepared');
  assert.equal(prepared.employeeStatus, 'paused');
  assert.equal(seen.length, 1);
  const sent = JSON.parse(seen[0].init.body);
  assert.equal(sent.deferActivation, true);
  assert.equal(
    seen[0].init.headers['x-wandora-provisioning-signature'],
    signElus360ProvisioningRequest(PROVISIONING_SECRET, String(NOW), seen[0].init.body),
  );
});
