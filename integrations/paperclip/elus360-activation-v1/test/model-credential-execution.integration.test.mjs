import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ELUS360_PLUGIN_KEY,
  ELUS360_READ_TOOL_NAMES,
  ELUS360_WRITE_TOOL_NAMES,
  MODEL_CREDENTIAL_SECRET_KEY,
  ORGANIZATION_ADAPTER_PLUGIN_KEY,
  ORGANIZATION_ADAPTER_SECRET_KEY,
} from '../src/paperclip.mjs';
import { createStripeActivationService } from '../src/handler.mjs';
import { signStripePayload } from '../src/stripe.mjs';
import { createMemoryStateStore } from '../src/state.mjs';
import { ProvisioningClientError, deriveOrganizationAdapterHmacSecret } from '../src/provisioning.mjs';
import { createServerAdapter } from '../../adapters/wandora-mastra-v1/index.mjs';

const COMPANY = '318f4cf8-f7ca-41f9-9a82-48be6050d777';
const AGENT = '96aa56f8-2b85-4585-92ce-540d5e890daf';
const ANA_AGENT = '8ea97947-60b6-41c4-8503-257e6b0e4107';
const ELUS_PLUGIN_ID = '11111111-1111-4111-8111-111111111111';
const ORG_PLUGIN_ID = '22222222-2222-4222-8222-222222222222';
const BRIDGE_SECRET_ID = '33333333-3333-4333-8333-333333333333';
const MODEL_SECRET_ID = '44444444-4444-4444-8444-444444444444';
const INVITED_USER = 'f667bf86-1111-4111-8111-111111111111';
const PROVISIONING_SECRET = 'p'.repeat(64);
const WEBHOOK_SECRET = 'whsec_test_only';
const NOW = 1_790_000_000;
const SYNTHETIC_MODEL_KEY = 'synthetic-test-model-key-0123456789abcdef';
const GALLERY_SLUG = 'plugin-77616e646f72612e656c75733336302d7631-elus360';
const BRIDGE_URL = 'http://wandora-core:8788/internal/v1/paperclip/execution';

function guid(n) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function catalog() {
  const reads = ELUS360_READ_TOOL_NAMES.map((name, index) => ({
    id: guid(index + 1), toolName: name, name,
    riskLevel: 'read', isReadOnly: true, isWrite: false, isDestructive: false,
  }));
  const writes = ELUS360_WRITE_TOOL_NAMES.map((name, index) => ({
    id: guid(reads.length + index + 1), toolName: name, name,
    riskLevel: 'write', isReadOnly: false, isWrite: true, isDestructive: false,
  }));
  return [...reads, ...writes];
}

function event() {
  const email = 'cliente.provisioning@example.test';
  const metadata = {
    paperclip_company_id: COMPANY,
    product: 'elus360',
    provisioning_version: 'elus360-v1',
    prov_org: 'Padaria Aurora Teste',
    prov_entity: 'pj',
    prov_legal: 'Padaria Aurora Teste LTDA',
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
    prov_segment: 'servicos',
    prov_timezone: 'America/Sao_Paulo',
  };
  return {
    id: 'evt_test_model_credential_integration',
    object: 'event',
    type: 'checkout.session.completed',
    livemode: false,
    created: NOW,
    data: {
      object: {
        id: 'cs_test_model_credential',
        mode: 'subscription',
        payment_status: 'paid',
        client_reference_id: COMPANY,
        metadata,
        customer_details: { email },
      },
    },
  };
}

function makeFakeApi() {
  const calls = [];
  const secrets = [
    { id: BRIDGE_SECRET_ID, key: 'wandora.elus360.bridge-token', status: 'active' },
    { id: MODEL_SECRET_ID, key: MODEL_CREDENTIAL_SECRET_KEY, status: 'active' },
  ];
  const agents = [
    { id: AGENT, companyId: COMPANY, role: 'ceo', status: 'idle', adapterType: 'process', adapterConfig: {} },
  ];
  const catalogEntries = catalog();
  const state = {
    config: null,
    orgConfig: null,
    profileBindings: [{ targetType: 'agent', targetId: AGENT }],
    connections: [],
  };
  const api = {
    async get(path) {
      calls.push({ method: 'GET', path });
      if (path === '/api/plugins') {
        return [
          { id: ELUS_PLUGIN_ID, pluginKey: ELUS360_PLUGIN_KEY, status: 'ready', version: '0.1.0' },
          { id: ORG_PLUGIN_ID, pluginKey: ORGANIZATION_ADAPTER_PLUGIN_KEY, status: 'ready', version: '0.4.1' },
        ];
      }
      if (path === `/api/plugins/${ELUS_PLUGIN_ID}/config?companyId=${COMPANY}`) return state.config;
      if (path === `/api/plugins/${ORG_PLUGIN_ID}/config?companyId=${COMPANY}`) return state.orgConfig;
      if (path === `/api/companies/${COMPANY}/secrets`) return secrets;
      if (path === `/api/companies/${COMPANY}/agents`) return agents;
      if (path === `/api/companies/${COMPANY}/tools/gallery`) {
        return {
          pluginApps: [{
            slug: GALLERY_SLUG,
            plugin: { pluginKey: ELUS360_PLUGIN_KEY, appSlug: 'elus360' },
            methods: [{ key: 'bridge', transport: 'plugin', auth: 'none' }],
          }],
        };
      }
      if (path === `/api/companies/${COMPANY}/tools/connections`) return { connections: state.connections };
      const catalogMatch = path.match(/^\/api\/tool-connections\/([^/]+)\/catalog$/);
      if (catalogMatch) return { catalog: catalogEntries };
      const profileMatch = path.match(/^\/api\/tool-connections\/([^/]+)\/profile-configuration$/);
      if (profileMatch) {
        return {
          profiles: [{
            id: 'prof1',
            defaultAction: 'deny',
            entries: catalogEntries.map((entry) => ({ catalogEntryId: entry.id })),
            bindings: state.profileBindings.map((binding) => ({ ...binding })),
          }],
        };
      }
      const agentMatch = path.match(/^\/api\/agents\/([^/]+)$/);
      if (agentMatch) {
        const agent = agents.find((candidate) => candidate.id === agentMatch[1]);
        if (agent) return agent;
      }
      throw new Error(`unexpected GET ${path}`);
    },
    async post(path, body) {
      calls.push({ method: 'POST', path, body });
      if (path === `/api/plugins/${ELUS_PLUGIN_ID}/config`) {
        state.config = { configJson: body.configJson };
        return { configJson: body.configJson };
      }
      if (path === `/api/plugins/${ORG_PLUGIN_ID}/config`) {
        state.orgConfig = { configJson: body.configJson };
        return { configJson: body.configJson };
      }
      if (path === `/api/companies/${COMPANY}/secrets`) {
        secrets.push({ id: guid(777), key: body.key, status: 'active' });
        return { secret: { id: guid(777), key: body.key, status: 'active' } };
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
        return { connectionId, catalog: catalogEntries };
      }
      const finishMatch = path.match(/^\/api\/companies\/[^/]+\/tools\/apps\/([^/]+)\/finish$/);
      if (finishMatch) {
        const agentIds = Array.isArray(body?.access?.agentIds) ? body.access.agentIds : [];
        state.profileBindings = agentIds.map((agentId) => ({ targetType: 'agent', targetId: agentId }));
        return { connection: { id: finishMatch[1], status: 'active' } };
      }
      throw new Error(`unexpected POST ${path}`);
    },
    async patch(path, body) {
      calls.push({ method: 'PATCH', path, body });
      const agentMatch = path.match(/^\/api\/agents\/([^/]+)$/);
      if (!agentMatch) throw new Error(`unexpected PATCH ${path}`);
      const agent = agents.find((candidate) => candidate.id === agentMatch[1]);
      if (!agent) throw new Error(`unexpected PATCH ${path}`);
      if (body?.adapterConfig !== undefined) agent.adapterConfig = body.adapterConfig;
      return agent;
    },
  };
  return { api, calls, state, agents };
}

function managedAnaAgent(status) {
  return {
    id: ANA_AGENT,
    companyId: COMPANY,
    name: 'Ana',
    role: 'ceo',
    status,
    adapterType: 'wandora_mastra',
    adapterConfig: {},
    metadata: {
      pluginManagedAgent: { pluginKey: ORGANIZATION_ADAPTER_PLUGIN_KEY, agentKey: 'ana-commercial-v1' },
    },
  };
}

function makeProvisioningClient(agents) {
  const secretIdByCompany = new Map();
  return {
    prepareCalls: 0,
    activateCalls: 0,
    deriveOrganizationAdapterSecret(companyId) {
      return deriveOrganizationAdapterHmacSecret(PROVISIONING_SECRET, companyId);
    },
    async prepare(input) {
      this.prepareCalls += 1;
      if (!agents.some((agent) => agent.id === ANA_AGENT)) {
        agents.push(managedAnaAgent('paused'));
      }
      secretIdByCompany.set(input.paperclipCompanyId, MODEL_SECRET_ID);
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
      this.activateCalls += 1;
      const ana = agents.find((agent) => agent.id === ANA_AGENT);
      const ref = ana?.adapterConfig?.env?.WANDORA_MODEL_API_KEY;
      if (!ref || ref.type !== 'secret_ref' || ref.secretId !== secretIdByCompany.get(input.paperclipCompanyId)) {
        throw new ProvisioningClientError('model-credential-unavailable', 'Ana sem credencial de modelo vinculada.', { status: 409 });
      }
      ana.status = 'idle';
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

async function withAdapterEnvironment(run) {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-model-credential-integration-'));
  const secretFile = join(dir, 'bridge.hmac');
  const old = {
    url: process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_URL,
    secret: process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_SECRET_FILE,
    timeout: process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_TIMEOUT_MS,
    listenHost: process.env.PAPERCLIP_LISTEN_HOST,
    listenPort: process.env.PAPERCLIP_LISTEN_PORT,
    fetch: globalThis.fetch,
  };
  try {
    await writeFile(secretFile, 'synthetic-bridge-secret-0123456789abcdef0123456789abcdef\n');
    process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_URL = BRIDGE_URL;
    process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_SECRET_FILE = secretFile;
    process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_TIMEOUT_MS = '60000';
    process.env.PAPERCLIP_LISTEN_HOST = '0.0.0.0';
    process.env.PAPERCLIP_LISTEN_PORT = '3100';
    await run();
  } finally {
    globalThis.fetch = old.fetch;
    if (old.url === undefined) delete process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_URL;
    else process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_URL = old.url;
    if (old.secret === undefined) delete process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_SECRET_FILE;
    else process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_SECRET_FILE = old.secret;
    if (old.timeout === undefined) delete process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_TIMEOUT_MS;
    else process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_TIMEOUT_MS = old.timeout;
    if (old.listenHost === undefined) delete process.env.PAPERCLIP_LISTEN_HOST;
    else process.env.PAPERCLIP_LISTEN_HOST = old.listenHost;
    if (old.listenPort === undefined) delete process.env.PAPERCLIP_LISTEN_PORT;
    else process.env.PAPERCLIP_LISTEN_PORT = old.listenPort;
    await rm(dir, { recursive: true, force: true });
  }
}

function executionContext(config) {
  return {
    runId: '33333333-3333-4333-8333-333333333333',
    authToken: 'opaque-run-token-never-in-body',
    agent: { id: ANA_AGENT, companyId: COMPANY, name: 'Ana', adapterType: 'wandora_mastra' },
    runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: null },
    config,
    context: {
      paperclipIssue: {
        id: '22222222-2222-4222-8222-222222222222',
        identifier: 'PADA-1',
        title: 'Responder cliente sobre horário de sábado',
        description: 'Pergunta fictícia de cliente: Vocês abrem no sábado?',
        workMode: 'standard',
      },
      wakeReason: 'issue_assigned',
    },
    onLog: async () => {},
  };
}

test('provisionamento com mocks: Ana nasce com secret_ref e execução é admitida sem 409 de credencial', async () => {
  const fake = makeFakeApi();
  const provisioningClient = makeProvisioningClient(fake.agents);
  const service = createStripeActivationService({
    api: fake.api,
    webhookSecret: WEBHOOK_SECRET,
    inviteClient: { async invite() { return { status: 'sent', httpStatus: 200, userId: INVITED_USER }; } },
    stateStore: createMemoryStateStore(),
    provisioningClient,
    nowSeconds: () => NOW,
  });
  const rawBody = JSON.stringify(event());
  const signatureHeader = signStripePayload({ rawBody, secret: WEBHOOK_SECRET, timestamp: NOW });
  const result = await service.handleRawEvent({ rawBody, signatureHeader });
  assert.equal(result.status, 'processed');
  assert.equal(result.provisioning.status, 'completed');
  assert.equal(provisioningClient.prepareCalls, 1);
  assert.equal(provisioningClient.activateCalls, 1);

  const ana = fake.agents.find((agent) => agent.id === ANA_AGENT);
  assert.deepEqual(ana.adapterConfig.env.WANDORA_MODEL_API_KEY, {
    type: 'secret_ref',
    secretId: MODEL_SECRET_ID,
    version: 'latest',
  });
  assert.equal(JSON.stringify(result).includes(MODEL_SECRET_ID), false);

  // Simula a resolução do secret_ref pelo Paperclip apenas em memória e executa o adapter real.
  const resolvedConfig = {
    ...ana.adapterConfig,
    env: { ...ana.adapterConfig.env, WANDORA_MODEL_API_KEY: SYNTHETIC_MODEL_KEY },
  };
  await withAdapterEnvironment(async () => {
    const seen = [];
    let admissionGate = (body) => {
      if (!body.modelApiKey) {
        return new Response(JSON.stringify({ error: 'model-credential-unavailable' }), {
          status: 409, headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({
        executionId: 'exec_model_credential_admitted',
        model: 'wandora-supervised-v1',
        summary: 'Resposta pronta para revisão.',
        usage: { inputTokens: 5, outputTokens: 3, cachedInputTokens: 0, totalTokens: 8 },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    globalThis.fetch = async (url, init = {}) => {
      assert.equal(String(url), BRIDGE_URL);
      seen.push({ init });
      return admissionGate(JSON.parse(String(init.body)));
    };

    const admitted = await createServerAdapter().execute(executionContext(resolvedConfig));
    assert.equal(admitted.exitCode, 0);
    assert.equal(admitted.resultJson.executionId, 'exec_model_credential_admitted');
    assert.equal(seen.length, 1);
    const sent = JSON.parse(String(seen[0].init.body));
    assert.equal(sent.modelApiKey, SYNTHETIC_MODEL_KEY);
    assert.equal(JSON.stringify(seen[0].init.headers).includes(SYNTHETIC_MODEL_KEY), false);
    assert.equal(JSON.stringify(admitted).includes(SYNTHETIC_MODEL_KEY), false);

    // Contraprova do RED: sem o vínculo (adapterConfig={}) o bridge responde 409.
    await assert.rejects(
      createServerAdapter().execute(executionContext({})),
      /wandora_execution_failed_409/,
    );
    assert.equal(seen.length, 2);
    assert.equal(JSON.parse(String(seen[1].init.body)).modelApiKey, undefined);
  });
});
