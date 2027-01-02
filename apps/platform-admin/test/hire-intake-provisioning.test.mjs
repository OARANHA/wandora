import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createPlatformAdminServer } from '../src/server.mjs';
import { PaperclipApi } from '../../../integrations/paperclip/elus360-activation-v1/src/paperclip.mjs';
import {
  ELUS360_PLUGIN_KEY,
  ELUS360_READ_TOOL_NAMES,
  ELUS360_WRITE_TOOL_NAMES,
  MODEL_CREDENTIAL_SECRET_KEY,
  ORGANIZATION_ADAPTER_PLUGIN_KEY,
  ORGANIZATION_ADAPTER_SECRET_KEY,
} from '../../../integrations/paperclip/elus360-activation-v1/src/paperclip.mjs';
import { createStripeActivationService } from '../../../integrations/paperclip/elus360-activation-v1/src/handler.mjs';
import { createMemoryStateStore } from '../../../integrations/paperclip/elus360-activation-v1/src/state.mjs';
import { deriveOrganizationAdapterHmacSecret } from '../../../integrations/paperclip/elus360-activation-v1/src/provisioning.mjs';
import { signStripePayload } from '../../../integrations/paperclip/elus360-activation-v1/src/stripe.mjs';

const COMPANY_ID = 'b98e1128-54df-42ce-ac38-823162af3741';
const AGENT = '96aa56f8-2b85-4585-92ce-540d5e890daf';
const ANA_AGENT = '11111111-1111-4111-8111-111111111111';
const PLUGIN_ID = '22222222-2222-4222-8222-222222222222';
const ORG_PLUGIN_ID = '33333333-3333-4333-8333-333333333333';
const BRIDGE_SECRET_ID = '44444444-4444-4444-8444-444444444444';
const ORG_SECRET_ID = '55555555-5555-4555-8555-555555555555';
const MODEL_SECRET_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONNECTION_ID = '66666666-6666-4666-8666-666666666666';
const INVITED_USER = '77777777-7777-4777-8777-777777777777';
const ORG_ID = '88888888-8888-4888-8888-888888888888';
const EMPLOYEE_ID = '99999999-9999-4999-8999-999999999999';
const REQUEST_KEY = '6f1c6a1e-5d8e-4d2a-9a03-1f7f1a2b3c4d';
const INTAKE_TOKEN = 'site-intake-test-token-1234567890abcdef';
const BRIDGE_TOKEN = 'dsk_test_bridge_token_1234567890abcdef';
const PROVISIONING_SECRET = 'p'.repeat(64);
const STRIPE_KEY = 'sk_test_1234567890abcdef';
const WEBHOOK_SECRET = 'whsec_test_only';
const NOW = 1_790_000_000;
const GALLERY_SLUG = 'plugin-77616e646f72612e656c75733336302d7631-elus360';
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status });
const guid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function catalog() {
  const reads = ELUS360_READ_TOOL_NAMES.map((name, index) => ({
    id: guid(index + 1), toolName: name, name, riskLevel: 'read', isReadOnly: true, isWrite: false, isDestructive: false,
  }));
  const writes = ELUS360_WRITE_TOOL_NAMES.map((name, index) => ({
    id: guid(reads.length + index + 1), toolName: name, name, riskLevel: 'write', isReadOnly: false, isWrite: true, isDestructive: false,
  }));
  return [...reads, ...writes];
}

function fullProfile() {
  return {
    organizationDisplayName: 'Padaria Aurora',
    entityType: 'pj',
    legalName: 'Padaria Aurora Ltda',
    taxId: '11222333000181',
    responsibleName: 'Maria Souza',
    contactEmail: 'teste@equipe.wandora.com.br',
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

function managedAnaAgent() {
  return {
    id: ANA_AGENT,
    companyId: COMPANY_ID,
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

function makeFake({ priceAmount = 29700 } = {}) {
  const state = {
    secrets: [{ id: MODEL_SECRET_ID, key: MODEL_CREDENTIAL_SECRET_KEY, status: 'active' }],
    agents: [{ id: AGENT, role: 'ceo', status: 'idle' }],
    connections: [],
    config: null,
    orgConfig: null,
    catalogEntries: catalog(),
    profileBindings: [{ targetType: 'agent', targetId: AGENT }],
  };
  const calls = { paymentLinkForms: [], secretCreates: [], companyCreates: [] };
  const fakeFetch = async (url, init = {}) => {
    const parsed = new URL(String(url));
    const path = parsed.pathname;
    const method = init.method ?? 'GET';
    let body = null;
    if (init.body) {
      try { body = JSON.parse(String(init.body)); } catch { body = null; }
    }
    if (parsed.origin === 'https://stripe.test') {
      if (path === '/v1/prices/price_funcionario297') {
        return jsonResponse({
          id: 'price_funcionario297', active: true, livemode: false, unit_amount: priceAmount,
          currency: 'brl', recurring: { interval: 'month' },
          product: { id: 'prod_funcionario', name: 'Funcionário Digital', livemode: false },
        });
      }
      if (path === '/v1/payment_links' && method === 'POST') {
        calls.paymentLinkForms.push(String(init.body ?? ''));
        return jsonResponse({ id: 'plink_test_hire_1', livemode: false, active: true, url: 'https://buy.stripe.com/test_hire_link' });
      }
      return jsonResponse({}, 404);
    }
    if (parsed.origin !== 'http://paperclip.test') return jsonResponse({}, 404);

    if (path === '/api/companies' && method === 'POST') {
      calls.companyCreates.push(body);
      return jsonResponse({ id: COMPANY_ID, name: body?.name, status: 'active' });
    }
    if (path === `/api/companies/${COMPANY_ID}`) {
      return jsonResponse({ id: COMPANY_ID, status: 'active' });
    }
    if (path === `/api/companies/${COMPANY_ID}/secrets`) {
      if (method === 'GET') return jsonResponse({ secrets: state.secrets });
      if (method === 'POST') {
        calls.secretCreates.push(body);
        const id = body.key === ORGANIZATION_ADAPTER_SECRET_KEY ? ORG_SECRET_ID : BRIDGE_SECRET_ID;
        const created = { id, key: body.key, status: 'active' };
        state.secrets.push(created);
        return jsonResponse({ secret: created });
      }
    }
    if (path === '/api/plugins') {
      return jsonResponse([
        { id: PLUGIN_ID, pluginKey: ELUS360_PLUGIN_KEY, status: 'ready', version: '0.1.0' },
        { id: ORG_PLUGIN_ID, pluginKey: ORGANIZATION_ADAPTER_PLUGIN_KEY, status: 'ready', version: '0.6.2' },
      ]);
    }
    if (path === `/api/plugins/${PLUGIN_ID}/config` && method === 'GET') return jsonResponse(state.config);
    if (path === `/api/plugins/${PLUGIN_ID}/config` && method === 'POST') {
      state.config = { configJson: body.configJson };
      return jsonResponse({ id: 'cfg1', configJson: body.configJson });
    }
    if (path === `/api/plugins/${ORG_PLUGIN_ID}/config` && method === 'GET') return jsonResponse(state.orgConfig);
    if (path === `/api/plugins/${ORG_PLUGIN_ID}/config` && method === 'POST') {
      state.orgConfig = { configJson: body.configJson };
      return jsonResponse({ id: 'orgcfg1', configJson: body.configJson });
    }
    if (path === `/api/companies/${COMPANY_ID}/tools/gallery`) {
      return jsonResponse({
        pluginApps: [{
          slug: GALLERY_SLUG,
          plugin: { pluginKey: ELUS360_PLUGIN_KEY, appSlug: 'elus360' },
          methods: [{ key: 'bridge', transport: 'plugin', auth: 'none' }],
        }],
      });
    }
    if (path === `/api/companies/${COMPANY_ID}/agents`) return jsonResponse({ agents: state.agents });
    const agentMatch = path.match(/^\/api\/agents\/([^/]+)$/);
    if (agentMatch && method === 'GET') {
      const agent = state.agents.find((candidate) => candidate.id === agentMatch[1]);
      return agent ? jsonResponse(agent) : jsonResponse({}, 404);
    }
    if (agentMatch && method === 'PATCH') {
      const agent = state.agents.find((candidate) => candidate.id === agentMatch[1]);
      if (!agent) return jsonResponse({}, 404);
      if (body?.adapterConfig !== undefined) agent.adapterConfig = body.adapterConfig;
      return jsonResponse(agent);
    }
    if (path === `/api/companies/${COMPANY_ID}/tools/connections`) return jsonResponse({ connections: state.connections });
    const catalogMatch = path.match(/^\/api\/tool-connections\/([^/]+)\/catalog$/);
    if (catalogMatch) return jsonResponse({ catalog: state.catalogEntries });
    const profileMatch = path.match(/^\/api\/tool-connections\/([^/]+)\/profile-configuration$/);
    if (profileMatch) {
      return jsonResponse({
        profiles: [{
          id: 'prof1',
          defaultAction: 'deny',
          entries: state.catalogEntries.map((entry) => ({ catalogEntryId: entry.id })),
          bindings: state.profileBindings.map((binding) => ({ ...binding })),
          metadata: { connectionId: profileMatch[1] },
        }],
      });
    }
    if (path === `/api/companies/${COMPANY_ID}/tools/apps/connect` && method === 'POST') {
      state.connections.push({
        id: CONNECTION_ID,
        status: 'active',
        enabled: true,
        config: { sourceTemplateKey: GALLERY_SLUG },
        transportConfig: { sourceTemplateKey: GALLERY_SLUG },
      });
      return jsonResponse({
        connectionId: CONNECTION_ID,
        connection: { id: CONNECTION_ID, status: 'active' },
        catalog: state.catalogEntries,
      });
    }
    const finishMatch = path.match(/^\/api\/companies\/[^/]+\/tools\/apps\/([^/]+)\/finish$/);
    if (finishMatch && method === 'POST') {
      const agentIds = Array.isArray(body?.access?.agentIds) ? body.access.agentIds : [];
      state.profileBindings = agentIds.map((agentId) => ({ targetType: 'agent', targetId: agentId }));
      return jsonResponse({ connection: { id: finishMatch[1], status: 'active' }, profile: { id: 'prof1' } });
    }
    return jsonResponse({}, 404);
  };
  return { state, calls, fakeFetch };
}

test('intake com perfil completo + segredo custodiado -> webhook sem 409 -> provisionamento cria a Ana e vincula ao ELUS360', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-hire-provisioning-'));
  const dataDir = join(dir, 'data');
  const authFile = join(dir, 'operator-auth.json');
  await writeFile(authFile, JSON.stringify({ credentials: { 'http://paperclip.test': { token: 'operator-token-123456' } } }));
  const fake = makeFake();
  const profile = fullProfile();
  const config = {
    port: 8790,
    dataDir,
    paperclip: { apiBase: 'http://paperclip.test', authFile },
    stripe: {
      secretKey: STRIPE_KEY,
      apiBase: 'https://stripe.test',
      elus360PriceId: 'price_elus360test',
      funcionarioPriceId: 'price_funcionario297',
      successUrl: 'https://control.wandora.test/escritorio/?ok=1',
      cancelUrl: 'https://control.wandora.test/escritorio/?cancel=1',
    },
    hireIntake: { token: INTAKE_TOKEN },
    elusBridgeToken: BRIDGE_TOKEN,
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
  const server = createPlatformAdminServer(config, {
    fetchImpl: fake.fakeFetch,
    refreshEnabled: false,
    refreshAfterAction: false,
    logger: { error() {} },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const intake = await fetch(`${base}/internal/v1/platform/intake/elus360-hire`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${INTAKE_TOKEN}`,
        'content-type': 'application/json',
        'idempotency-key': REQUEST_KEY,
      },
      body: JSON.stringify({
        requestKey: REQUEST_KEY,
        name: 'Maria Souza',
        companyName: 'Padaria Aurora Ltda',
        email: profile.contactEmail,
        website: '',
        companyProfile: profile,
      }),
    });
    assert.equal(intake.status, 200);
    const intakeBody = await intake.json();
    assert.equal(intakeBody.result.company.id, COMPANY_ID);
    assert.equal(intakeBody.result.paymentLink.provisioningProfile, true);
    const bridgeSecret = fake.state.secrets.find((secret) => secret.key === 'wandora.elus360.bridge-token' && secret.status === 'active');
    assert.ok(bridgeSecret, 'intake deve custodiar o segredo do bridge na empresa antes do link');
    assert.equal(bridgeSecret.value, undefined, 'custodia nao devolve valor');
    assert.equal(fake.calls.secretCreates.some((body) => body.key === 'wandora.elus360.bridge-token' && body.value === BRIDGE_TOKEN), true);

    const form = new URLSearchParams(fake.calls.paymentLinkForms[0]);
    assert.equal(form.get('metadata[provisioning_version]'), 'elus360-v1');
    assert.equal(form.get('metadata[prov_org]'), profile.organizationDisplayName);
    assert.equal(form.get('metadata[prov_entity]'), 'pj');
    assert.equal(form.get('metadata[prov_tax]'), profile.taxId);
    assert.equal(form.get('subscription_data[metadata][prov_timezone]'), profile.timezone);
    assert.equal(form.toString().includes(BRIDGE_TOKEN), false);

    const metadata = {};
    for (const [key, value] of form.entries()) {
      const match = key.match(/^metadata\[([^\]]+)\]$/);
      if (match) metadata[match[1]] = value;
    }
    assert.equal(metadata.product, 'elus360');
    assert.equal(metadata.paperclip_company_id, COMPANY_ID);
    assert.equal(metadata.provisioning_version, 'elus360-v1');

    const event = {
      id: 'evt_test_intake_e2e_1',
      object: 'event',
      type: 'checkout.session.completed',
      livemode: false,
      created: NOW,
      data: {
        object: {
          id: 'cs_test_intake_e2e_1',
          mode: 'subscription',
          payment_status: 'paid',
          client_reference_id: COMPANY_ID,
          metadata,
          customer_details: { email: profile.contactEmail },
        },
      },
    };
    const rawBody = JSON.stringify(event);
    const signatureHeader = signStripePayload({ rawBody, secret: WEBHOOK_SECRET, timestamp: NOW });

    const coreCalls = [];
    const invites = [];
    const provisioningClient = {
      deriveOrganizationAdapterSecret: (companyId) => deriveOrganizationAdapterHmacSecret(PROVISIONING_SECRET, companyId),
      async prepare(input) {
        if (!fake.state.agents.some((agent) => agent.id === ANA_AGENT)) {
          fake.state.agents.push(managedAnaAgent());
        }
        return {
          requestKey: input.requestKey,
          organizationId: ORG_ID,
          userId: input.supabaseUserId,
          employeeId: EMPLOYEE_ID,
          employeeStatus: 'paused',
          paperclipCompanyId: input.paperclipCompanyId,
          status: 'prepared',
        };
      },
      async provision(input) {
        coreCalls.push(input);
        const ana = fake.state.agents.find((agent) => agent.id === ANA_AGENT);
        const ref = ana?.adapterConfig?.env?.WANDORA_MODEL_API_KEY;
        assert.deepEqual(ref, {
          type: 'secret_ref',
          secretId: MODEL_SECRET_ID,
          version: 'latest',
        });
        return {
          requestKey: input.requestKey,
          organizationId: ORG_ID,
          userId: input.supabaseUserId,
          employeeId: EMPLOYEE_ID,
          employeeStatus: 'active',
          paperclipCompanyId: input.paperclipCompanyId,
          status: 'completed',
        };
      },
    };
    const store = createMemoryStateStore();
    const service = createStripeActivationService({
      api: new PaperclipApi({
        baseUrl: 'http://paperclip.test',
        token: 'operator-token-123456',
        fetchImpl: fake.fakeFetch,
      }),
      webhookSecret: WEBHOOK_SECRET,
      inviteClient: {
        async invite({ email }) {
          invites.push(email);
          return { status: 'sent', httpStatus: 200, userId: INVITED_USER };
        },
      },
      stateStore: store,
      provisioningClient,
      nowSeconds: () => NOW,
      sleep: async () => {},
    });

    const result = await service.handleRawEvent({ rawBody, signatureHeader });
    assert.equal(result.status, 'processed');
    assert.equal(result.activation.status, 'active_configured');
    assert.equal(result.invite.status, 'sent');
    assert.equal(result.provisioning.status, 'completed');
    assert.equal(result.provisioning.organizationId, ORG_ID);
    assert.equal(result.provisioning.userId, INVITED_USER);
    assert.equal(result.provisioning.employeeId, EMPLOYEE_ID);
    assert.equal(result.provisioning.employeeStatus, 'active');
    assert.equal(result.provisioning.managedAgentId, ANA_AGENT);
    assert.ok(result.activation.agentIds.includes(ANA_AGENT));
    assert.equal(invites.length, 1);
    assert.equal(invites[0], profile.contactEmail);
    assert.equal(coreCalls.length, 1);
    assert.equal(coreCalls[0].paperclipCompanyId, COMPANY_ID);
    assert.equal(coreCalls[0].supabaseUserId, INVITED_USER);
    assert.equal(coreCalls[0].profile.organizationDisplayName, profile.organizationDisplayName);
    assert.equal(coreCalls[0].profile.contactEmail, profile.contactEmail);
    assert.equal(fake.state.secrets.some((secret) => secret.key === ORGANIZATION_ADAPTER_SECRET_KEY && secret.status === 'active'), true);
    assert.deepEqual(fake.state.orgConfig.configJson, {
      hmacSecret: { type: 'secret_ref', secretId: ORG_SECRET_ID },
    });
    assert.ok(fake.state.profileBindings.some((binding) => binding.targetId === ANA_AGENT));
    assert.equal(fake.state.agents.some((agent) => agent.id === ANA_AGENT), true);
    assert.deepEqual(
      fake.state.agents.find((agent) => agent.id === ANA_AGENT)?.adapterConfig?.env?.WANDORA_MODEL_API_KEY,
      { type: 'secret_ref', secretId: MODEL_SECRET_ID, version: 'latest' },
    );

    const state = await store.load();
    const serialized = JSON.stringify(state);
    for (const secret of [BRIDGE_TOKEN, PROVISIONING_SECRET, STRIPE_KEY, INTAKE_TOKEN]) {
      assert.equal(serialized.includes(secret), false, 'estado da ativacao nao pode conter segredo');
    }
    for (const pii of [profile.contactEmail, profile.legalName, profile.taxId, profile.addressLine1]) {
      assert.equal(serialized.includes(pii), false, 'estado da ativacao nao pode conter PII');
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
