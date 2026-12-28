import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  fetchCoreIdentityServices,
  mergeCoreIdentityServices,
  normalizeCoreIdentityProjection,
} from '../src/core-identity-services.mjs';
import { loadConfig } from '../src/config.mjs';
import { loadOfficeSnapshot } from '../src/office.mjs';
import { createOfficeRefresher } from '../src/refresh.mjs';

const COMPANY_A = 'b98e1128-54df-42ce-ac38-823162af3741';
const COMPANY_B = 'a63f27a8-dbac-4552-a456-b3a21302226b';
const AGENT_A = '96aa56f8-2b85-4585-92ce-540d5e890daf';
const AGENT_B = 'da6cfc6b-e16f-483a-95f1-bacee8e54365';
const CORE_TOKEN = 'core-identity-projection-token-0123456789';
const CORE_URL = 'http://wandora-core:8788/internal/v1/office/identity-services';

function rawCompany(id, name, agentId, agentKey = 'ana-commercial-v1') {
  return {
    id,
    name,
    status: 'active',
    packages: ['funcionario-digital'],
    hierarchyObservable: true,
    agents: [{
      id: agentId,
      name: 'Ana',
      role: 'ceo',
      status: 'idle',
      adapterType: 'wandora_mastra',
      reportsTo: null,
      identitySource: 'core',
      model: null,
      keyCustody: 'not_applicable',
      signals: { agentKey },
    }],
    connectors: [],
    workHistory: [],
    approvals: [],
  };
}

function rawSnapshot() {
  return {
    generatedAt: '2026-12-28T15:00:00.000Z',
    clients: [],
    plugins: [],
    companies: [
      rawCompany(COMPANY_A, 'Wandora', AGENT_A),
      rawCompany(COMPANY_B, 'MEDICSPRO', AGENT_B),
    ],
  };
}

const validProjection = {
  generatedAt: '2026-12-28T15:00:01.000Z',
  organizations: [
    {
      providerCompanyRef: COMPANY_A,
      employeeMailbox: {
        state: 'simulated',
        mailboxes: [{ employeeId: 'emp-a', catalogKey: 'ana-commercial-v1', address: 'ana@simulado.wandora.invalid' }],
      },
      ownerWhatsappChannel: { state: 'simulated' },
    },
    {
      providerCompanyRef: COMPANY_B,
      employeeMailbox: { state: 'not-configured', mailboxes: [] },
      ownerWhatsappChannel: { state: 'not-configured' },
    },
  ],
};

test('projeção do Core valida contrato estrito e rejeita dado fora dele', () => {
  assert.ok(normalizeCoreIdentityProjection(validProjection));

  const invalidCases = [
    { ...validProjection, extra: true },
    { generatedAt: 'not-a-date', organizations: [] },
    {
      generatedAt: '2026-12-28T15:00:01.000Z',
      organizations: [{
        providerCompanyRef: COMPANY_A,
        employeeMailbox: { state: 'simulated', mailboxes: [{ employeeId: 'emp-a', catalogKey: 'ana-commercial-v1', address: 'ana@example.com' }] },
        ownerWhatsappChannel: { state: 'not-configured' },
      }],
    },
    {
      generatedAt: '2026-12-28T15:00:01.000Z',
      organizations: [{
        providerCompanyRef: COMPANY_A,
        employeeMailbox: { state: 'simulated', mailboxes: [{ employeeId: 'emp-a', catalogKey: 'ana-commercial-v1', address: 'ana@simulado.wandora.invalid', phone: '+5511900000001' }] },
        ownerWhatsappChannel: { state: 'not-configured' },
      }],
    },
    {
      generatedAt: '2026-12-28T15:00:01.000Z',
      organizations: [{
        providerCompanyRef: COMPANY_A,
        employeeMailbox: { state: 'simulated', mailboxes: [] },
        ownerWhatsappChannel: { state: 'simulated', phone: '+5511900000001' },
      }],
    },
    {
      generatedAt: '2026-12-28T15:00:01.000Z',
      organizations: [{
        providerCompanyRef: COMPANY_A,
        employeeMailbox: {
          state: 'simulated',
          mailboxes: [
            { employeeId: 'emp-a', catalogKey: 'ana-commercial-v1', address: 'ana@simulado.wandora.invalid' },
            { employeeId: 'emp-b', catalogKey: 'ana-commercial-v1', address: 'bia@simulado.wandora.invalid' },
          ],
        },
        ownerWhatsappChannel: { state: 'not-configured' },
      }],
    },
  ];
  for (const value of invalidCases) {
    assert.equal(normalizeCoreIdentityProjection(value), null, JSON.stringify(value).slice(0, 160));
  }
});

test('busca no Core envia Bearer e falha fechado em 401, 403, 500 e resposta inválida', async () => {
  let seen = null;
  const ok = await fetchCoreIdentityServices({
    url: 'http://wandora-core:8788/internal/v1/office/identity-services',
    token: CORE_TOKEN,
    fetchImpl: async (url, init) => {
      seen = { url: String(url), authorization: init.headers.authorization };
      return new Response(JSON.stringify(validProjection), { status: 200 });
    },
  });
  assert.equal(seen.url, 'http://wandora-core:8788/internal/v1/office/identity-services');
  assert.equal(seen.authorization, `Bearer ${CORE_TOKEN}`);
  assert.equal(ok.organizations.length, 2);

  for (const status of [401, 403, 500]) {
    const result = await fetchCoreIdentityServices({
      url: 'http://wandora-core:8788/internal/v1/office/identity-services',
      token: CORE_TOKEN,
      fetchImpl: async () => new Response(JSON.stringify({ error: 'denied' }), { status }),
    });
    assert.equal(result, null, `status ${status}`);
  }
  assert.equal(await fetchCoreIdentityServices({
    url: 'http://wandora-core:8788/internal/v1/office/identity-services',
    token: CORE_TOKEN,
    fetchImpl: async () => new Response('not-json', { status: 200 }),
  }), null);
  assert.equal(await fetchCoreIdentityServices({
    url: 'http://wandora-core:8788/internal/v1/office/identity-services',
    token: 'short',
    fetchImpl: async () => new Response(JSON.stringify(validProjection), { status: 200 }),
  }), null);
});

test('merge mapeia empresa/agente por catálogo contratado, isola empresas e ignora mapeamento ambíguo', () => {
  const snapshot = rawSnapshot();
  // Agente duplicado com a mesma catalogKey na empresa B: ambíguo, não pode presumir dono.
  snapshot.companies[1].agents.push({
    ...snapshot.companies[1].agents[0],
    id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  });
  const merged = mergeCoreIdentityServices(snapshot, normalizeCoreIdentityProjection({
    generatedAt: '2026-12-28T15:00:01.000Z',
    organizations: [
      validProjection.organizations[0],
      {
        providerCompanyRef: COMPANY_B,
        employeeMailbox: {
          state: 'simulated',
          mailboxes: [{ employeeId: 'emp-b', catalogKey: 'ana-commercial-v1', address: 'bia@simulado.wandora.invalid' }],
        },
        ownerWhatsappChannel: { state: 'simulated' },
      },
    ],
  }));
  const companyA = merged.companies.find((company) => company.id === COMPANY_A);
  const companyB = merged.companies.find((company) => company.id === COMPANY_B);
  assert.deepEqual(companyA.identityServices, {
    employeeMailbox: { state: 'simulated', mailboxes: [{ agentId: AGENT_A, address: 'ana@simulado.wandora.invalid' }] },
    ownerWhatsappChannel: { state: 'simulated' },
  });
  assert.deepEqual(companyB.identityServices, {
    employeeMailbox: { state: 'not-configured' },
    ownerWhatsappChannel: { state: 'simulated' },
  });
  assert.equal(JSON.stringify(companyA).includes('bia@simulado'), false);
  assert.equal(JSON.stringify(companyB).includes('ana@simulado'), false);
});

test('cadeia coletor -> Core -> snapshot do Escritório mostra simulado somente no contrato e falha fechado sem Core', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-core-identity-refresh-'));
  const paperclipAuth = join(dir, 'paperclip-auth.json');
  const coreTokenFile = join(dir, 'core-token');
  await writeFile(paperclipAuth, JSON.stringify({
    credentials: { 'http://paperclip.test': { token: 'paperclip-operator-token-0123456789' } },
  }), { mode: 0o600 });
  await writeFile(coreTokenFile, `${CORE_TOKEN}\n`, { mode: 0o600 });

  let coreMode = 'ok';
  const fetchImpl = async (url, init) => {
    const parsed = new URL(String(url));
    if (parsed.origin === 'http://paperclip.test') {
      assert.equal(init.headers.authorization, 'Bearer paperclip-operator-token-0123456789');
      if (parsed.pathname === '/api/companies') {
        return new Response(JSON.stringify([
          { id: COMPANY_A, name: 'Wandora', issuePrefix: 'WANAA', status: 'active' },
          { id: COMPANY_B, name: 'MEDICSPRO', issuePrefix: 'MED', status: 'active' },
        ]), { status: 200 });
      }
      if (parsed.pathname === `/api/companies/${COMPANY_A}/agents`) {
        return new Response(JSON.stringify([{
          id: AGENT_A, name: 'Ana', title: 'Comercial Digital', role: 'ceo', status: 'idle',
          adapterType: 'wandora_mastra', reportsTo: null, metadata: {},
        }]), { status: 200 });
      }
      if (parsed.pathname === `/api/companies/${COMPANY_B}/agents`) {
        return new Response(JSON.stringify([{
          id: AGENT_B, name: 'Ana', title: 'Comercial Digital', role: 'ceo', status: 'idle',
          adapterType: 'wandora_mastra', reportsTo: null, metadata: {},
        }]), { status: 200 });
      }
      if (parsed.pathname === `/api/agents/${AGENT_A}` || parsed.pathname === `/api/agents/${AGENT_B}`) {
        return new Response(JSON.stringify({
          id: parsed.pathname.endsWith(AGENT_A) ? AGENT_A : AGENT_B,
          metadata: {
            pluginManagedAgent: {
              pluginKey: 'wandora.organization-adapter-v1',
              agentKey: 'ana-commercial-v1',
            },
          },
        }), { status: 200 });
      }
      if (parsed.pathname.endsWith('/tools/connections')) {
        return new Response(JSON.stringify({ connections: [] }), { status: 200 });
      }
      if (parsed.pathname === '/api/plugins') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }
    if (parsed.origin === 'http://wandora-core:8788') {
      if (coreMode === 'ok') {
        assert.equal(init.headers.authorization, `Bearer ${CORE_TOKEN}`);
        return new Response(JSON.stringify(validProjection), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 });
    }
    throw new Error(`unexpected URL ${String(url)}`);
  };

  const config = {
    dataDir: dir,
    paperclip: { apiBase: 'http://paperclip.test', authFile: paperclipAuth },
    coreIdentity: { url: CORE_URL, tokenFile: coreTokenFile },
    refreshMs: 60_000,
  };
  const refresher = createOfficeRefresher(config, {
    fetchImpl,
    now: () => new Date('2026-12-28T15:00:00.000Z'),
    logger: { error() {} },
  });
  const ok = await refresher.refresh();
  assert.equal(ok.ok, true);
  const raw = JSON.parse(await readFile(join(dir, 'office-snapshot.json'), 'utf8'));
  assert.equal(raw.companies.find((company) => company.id === COMPANY_A).identityServices.employeeMailbox.state, 'simulated');
  const loaded = await loadOfficeSnapshot(join(dir, 'office-snapshot.json'));
  const companyA = loaded.companies.find((company) => company.id === COMPANY_A);
  const companyB = loaded.companies.find((company) => company.id === COMPANY_B);
  assert.equal(companyA.agents[0].identity.services.mailbox.state, 'simulated');
  assert.equal(companyA.agents[0].identity.services.mailbox.address, 'ana@simulado.wandora.invalid');
  assert.equal(companyA.agents[0].identity.services.mailbox.realMailbox, false);
  assert.equal(companyA.agents[0].identity.services.mailbox.realSend, false);
  assert.equal(companyA.agents[0].identity.services.mailbox.enabled, false);
  assert.equal(companyA.agents[0].identity.services.ownerWhatsapp.state, 'simulated');
  assert.equal(companyA.agents[0].identity.services.ownerWhatsapp.realBinding, false);
  assert.equal(companyB.agents[0].identity.services.mailbox.state, 'not-configured');
  assert.equal(JSON.stringify(companyB).includes('ana@simulado'), false);

  coreMode = 'forbidden';
  const refresh2 = await createOfficeRefresher(config, {
    fetchImpl,
    now: () => new Date('2026-12-28T15:01:00.000Z'),
    logger: { error() {} },
  }).refresh();
  assert.equal(refresh2.ok, true);
  const raw2 = JSON.parse(await readFile(join(dir, 'office-snapshot.json'), 'utf8'));
  assert.equal(raw2.companies.every((company) => company.identityServices === undefined), true);
});

test('configuração exige URL canônica do Core e arquivo de token em par', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-platform-core-config-'));
  const tokenFile = join(dir, 'core-token');
  await writeFile(tokenFile, `${CORE_TOKEN}\n`, { mode: 0o600 });
  const config = await loadConfig({
    WANDORA_CORE_IDENTITY_SERVICES_URL: CORE_URL,
    WANDORA_CORE_IDENTITY_SERVICES_TOKEN_FILE: tokenFile,
  });
  assert.deepEqual(config.coreIdentity, { url: CORE_URL, tokenFile });

  const without = await loadConfig({});
  assert.equal(without.coreIdentity, undefined);

  await assert.rejects(
    loadConfig({ WANDORA_CORE_IDENTITY_SERVICES_URL: CORE_URL }),
    /must be set together/,
  );
  await assert.rejects(
    loadConfig({
      WANDORA_CORE_IDENTITY_SERVICES_URL: 'http://127.0.0.1:8788/internal/v1/office/identity-services',
      WANDORA_CORE_IDENTITY_SERVICES_TOKEN_FILE: tokenFile,
    }),
    /private canonical Core Office projection route/,
  );
  await assert.rejects(
    loadConfig({
      WANDORA_CORE_IDENTITY_SERVICES_URL: 'http://wandora-core:8788/internal/v1/office/identity-services',
      WANDORA_CORE_IDENTITY_SERVICES_TOKEN_FILE: 'relative/token',
    }),
    /absolute mounted file/,
  );
});
