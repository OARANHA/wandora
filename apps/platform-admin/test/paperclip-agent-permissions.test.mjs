import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  applyPermissionRemediation,
  buildRollbackPlan,
  PermissionRemediationError,
  planPermissionRemediation,
  readPermissionPolicyState,
  validatePermissionPolicyConfig,
} from '../src/paperclip-agent-permissions.mjs';

const CONFIG_PATH = new URL('../../../integrations/paperclip/agent-permissions/wandora-internal-sectors-v1.json', import.meta.url);
const COMPANY = 'b98e1128-54df-42ce-ac38-823162af3741';
const ANA = '96aa56f8-2b85-4585-92ce-540d5e890daf';
const GENERAL = '55053206-823e-4dc2-be61-23e1722af630';
const VENDAS = 'f3436782-2f14-4c7d-8c0b-08927c122c01';
const TOKEN = 'synthetic-operator-token-never-printed';

function config() {
  return {
    schemaVersion: 1,
    companyId: COMPANY,
    agents: [
      { name: 'Vendas', agentId: VENDAS, desired: { canCreateAgents: false, canAssignTasks: false } },
      { name: 'General', agentId: GENERAL, desired: { canCreateAgents: false, canAssignTasks: false } },
    ],
    protectedAgents: [{
      name: 'Ana', agentId: ANA,
      expected: { role: 'ceo', canCreateAgents: true, canAssignTasks: true, taskAssignSource: 'ceo_role' },
    }],
  };
}

function detail(name, id, overrides = {}) {
  return {
    id, companyId: COMPANY, name, role: name === 'Ana' ? 'ceo' : 'general', status: name === 'Ana' ? 'idle' : 'paused',
    permissions: { canCreateAgents: name === 'Ana', canCreateSkills: true, storedCanAssignTasks: undefined },
    access: {
      canAssignTasks: name === 'Ana', taskAssignSource: name === 'Ana' ? 'ceo_role' : 'none',
      grants: [],
    },
    grants: [],
    updatedAt: '2026-12-28T10:00:00.000Z',
    ...overrides,
  };
}

function beforeDetails() {
  const ana = detail('Ana', ANA);
  const vendas = detail('Vendas', VENDAS, {
    permissions: { canCreateAgents: true, canCreateSkills: true, storedCanAssignTasks: undefined },
    access: {
      canAssignTasks: true, taskAssignSource: 'agent_creator',
      grants: ['agents:configure', 'tasks:assign', 'tasks:assign_scope'],
    },
    grants: ['agents:configure', 'tasks:assign', 'tasks:assign_scope'],
  });
  const general = detail('General', GENERAL, {
    permissions: { canCreateAgents: true, canCreateSkills: true, storedCanAssignTasks: undefined },
    access: { canAssignTasks: true, taskAssignSource: 'agent_creator', grants: [] },
  });
  return { [VENDAS]: vendas, [GENERAL]: general, [ANA]: ana };
}

function apiDetail(current) {
  const permissions = {
    canCreateAgents: current.permissions.canCreateAgents,
    canCreateSkills: current.permissions.canCreateSkills,
  };
  if (typeof current.permissions.storedCanAssignTasks === 'boolean') {
    permissions.canAssignTasks = current.permissions.storedCanAssignTasks;
  }
  return {
    ...current,
    permissions,
    access: {
      ...current.access,
      grants: current.access.grants.map((permissionKey) => (
        typeof permissionKey === 'string' ? { permissionKey } : permissionKey
      )),
    },
  };
}

function wireSnapshot(details) {
  const state = new Map(Object.entries(details).map(([id, value]) => [id, structuredClone(value)]));
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const method = options.method ?? 'GET';
    calls.push({ method, path: parsed.pathname, body: options.body ? JSON.parse(options.body) : null });
    const match = parsed.pathname.match(/^\/api\/agents\/([^/]+)(\/permissions)?$/);
    if (match) {
      const id = match[1];
      const current = state.get(id);
      if (!current) return new Response('{}', { status: 404 });
      if (method === 'PATCH' && match[2] === '/permissions') {
        const body = JSON.parse(options.body);
        current.permissions = {
          ...current.permissions,
          canCreateAgents: body.canCreateAgents,
          canCreateSkills: body.canCreateSkills ?? current.permissions.canCreateSkills,
          storedCanAssignTasks: body.canAssignTasks,
        };
        const isCeo = current.role === 'ceo';
        current.access = isCeo
          ? { canAssignTasks: true, taskAssignSource: 'ceo_role', grants: current.access.grants }
          : {
              canAssignTasks: true,
              taskAssignSource: 'simple_default',
              grants: current.access.grants.filter((grant) => (typeof grant === 'string' ? grant : grant.permissionKey) !== 'tasks:assign'),
            };
        current.updatedAt = '2026-12-28T10:09:19.952Z';
        return new Response(JSON.stringify({ id }), { status: 200 });
      }
      if (method === 'GET') {
        return new Response(JSON.stringify(apiDetail(current)), { status: 200 });
      }
    }
    if (method === 'PATCH' && parsed.pathname.endsWith('/permission-grants')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  return { state, calls, fetchImpl };
}

test('config versionada do repositório é estrita e válida', async () => {
  const raw = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  const parsed = validatePermissionPolicyConfig(raw);
  assert.equal(parsed.companyId, COMPANY);
  assert.deepEqual(parsed.agents.map((agent) => agent.name), ['Vendas', 'General']);
  assert.deepEqual(parsed.protectedAgents.map((agent) => agent.name), ['Ana']);
  assert.throws(() => validatePermissionPolicyConfig({ ...raw, schemaVersion: 2 }), /schemaVersion/);
  assert.throws(() => validatePermissionPolicyConfig({ ...raw, agents: [...raw.agents, raw.agents[0]] }), /repeats/);
  assert.throws(() => validatePermissionPolicyConfig({ ...raw, agents: [{ ...raw.agents[0], desired: { canCreateAgents: 'no', canAssignTasks: false } }] }), /boolean/);
});

test('plano sem escrita preserva Ana e aponta resíduo simple_default do Paperclip', () => {
  const policy = validatePermissionPolicyConfig(config());
  const details = beforeDetails();
  const plan = planPermissionRemediation({
    policy,
    details: { [VENDAS]: details[VENDAS], [GENERAL]: details[GENERAL] },
    protectedDetails: { [ANA]: details[ANA] },
  });
  assert.deepEqual(plan.steps.map((step) => step.name), ['Vendas', 'General']);
  assert.deepEqual(plan.steps[0].patch, { canCreateAgents: false, canAssignTasks: false });
  assert.deepEqual(plan.protectedAgents, [{ name: 'Ana', agentId: ANA, preserved: true }]);
  assert.equal(plan.residuals.length, 2);
  assert.equal(plan.residuals[0].code, 'assignment-residual');
  assert.equal(plan.steps.some((step) => step.agentId === ANA), false);
});

test('apply escreve só Vendas e General via PATCH oficial, relê e detecta resíduo sem token', async () => {
  const { calls, fetchImpl } = wireSnapshot(beforeDetails());
  const result = await applyPermissionRemediation({
    config: config(),
    apiBase: 'http://paperclip.test',
    token: TOKEN,
    fetchImpl,
    apply: true,
    now: () => new Date('2026-12-28T10:09:20.000Z'),
  });
  const patches = calls.filter((call) => call.method === 'PATCH');
  assert.deepEqual(patches.map((call) => call.path), [
    `/api/agents/${VENDAS}/permissions`,
    `/api/agents/${GENERAL}/permissions`,
  ]);
  assert.ok(patches.every((call) => call.body.canCreateAgents === false && call.body.canAssignTasks === false));
  assert.equal(calls.some((call) => call.path.startsWith(`/api/agents/${ANA}`) && call.method !== 'GET'), false);
  assert.equal(result.applied, true);
  assert.equal(result.after.targets[VENDAS].permissions.canCreateAgents, false);
  assert.equal(result.after.targets[VENDAS].access.canAssignTasks, true);
  assert.equal(result.after.targets[VENDAS].access.taskAssignSource, 'simple_default');
  assert.equal(result.after.targets[VENDAS].grants.includes('tasks:assign'), false);
  assert.equal(result.after.protected[ANA].permissions.canCreateAgents, true);
  assert.equal(result.residuals.length, 2);
  assert.equal(JSON.stringify(result).includes(TOKEN), false);
  assert.equal(JSON.stringify(result).includes('authorization'), false);
});

test('segunda execução é idempotente e não reescreve quando o estado desejado já está persistido', async () => {
  const after = beforeDetails();
  for (const id of [VENDAS, GENERAL]) {
    after[id].permissions = { canCreateAgents: false, canCreateSkills: true, storedCanAssignTasks: false };
    after[id].access = { canAssignTasks: true, taskAssignSource: 'simple_default', grants: id === VENDAS ? ['agents:configure'] : [] };
  }
  const { calls, fetchImpl } = wireSnapshot(after);
  const result = await applyPermissionRemediation({
    config: config(), apiBase: 'http://paperclip.test', token: TOKEN, fetchImpl, apply: true,
  });
  assert.equal(calls.filter((call) => call.method === 'PATCH').length, 0);
  assert.equal(result.applied, false);
  assert.equal(result.plan.steps.length, 0);
  assert.equal(result.residuals.length, 2);
});

test('isolamento entre empresas: detalhe de outra empresa falha fechado antes de qualquer escrita', async () => {
  const details = beforeDetails();
  details[VENDAS] = { ...details[VENDAS], companyId: '00000000-0000-4000-8000-000000000001' };
  const { calls, fetchImpl } = wireSnapshot(details);
  await assert.rejects(
    () => applyPermissionRemediation({ config: config(), apiBase: 'http://paperclip.test', token: TOKEN, fetchImpl, apply: true }),
    (error) => error instanceof PermissionRemediationError && error.code === 'cross-company',
  );
  assert.equal(calls.filter((call) => call.method === 'PATCH').length, 0);
});

test('permissão não legível ou agente ausente falha fechado', async () => {
  const details = beforeDetails();
  details[GENERAL] = { ...details[GENERAL], permissions: { canCreateAgents: null } };
  const { fetchImpl } = wireSnapshot(details);
  await assert.rejects(
    () => readPermissionPolicyState({ config: config(), apiBase: 'http://paperclip.test', token: TOKEN, fetchImpl }),
    (error) => error instanceof PermissionRemediationError && error.code === 'permission-unreadable',
  );
  const missing = wireSnapshot({ [ANA]: detail('Ana', ANA) });
  await assert.rejects(
    () => readPermissionPolicyState({ config: config(), apiBase: 'http://paperclip.test', token: TOKEN, fetchImpl: missing.fetchImpl }),
    (error) => error instanceof PermissionRemediationError && error.code === 'permission-unreadable',
  );
});

test('deriva de Ana bloqueia a escrita antes de qualquer PATCH', () => {
  const policy = validatePermissionPolicyConfig(config());
  const details = beforeDetails();
  const anaDrifted = { ...details[ANA], permissions: { ...details[ANA].permissions, canCreateAgents: false } };
  assert.throws(
    () => planPermissionRemediation({
      policy,
      details: { [VENDAS]: details[VENDAS], [GENERAL]: details[GENERAL] },
      protectedDetails: { [ANA]: anaDrifted },
    }),
    (error) => error instanceof PermissionRemediationError && error.code === 'protected-agent-drift',
  );
});

test('rollback restaura o estado anterior e remove grant recriado só quando ele não existia antes', () => {
  const details = beforeDetails();
  const rollback = buildRollbackPlan({
    config: config(),
    before: {
      targets: { [VENDAS]: details[VENDAS], [GENERAL]: details[GENERAL] },
      protected: { [ANA]: details[ANA] },
    },
  });
  const vendas = rollback.steps.find((step) => step.name === 'Vendas');
  const general = rollback.steps.find((step) => step.name === 'General');
  assert.deepEqual(vendas.body, { canCreateAgents: true, canAssignTasks: true, canCreateSkills: true });
  assert.equal(vendas.followUps.length, 0);
  assert.equal(general.followUps.length, 1);
  assert.deepEqual(general.followUps[0].body, { permissionKey: 'tasks:assign', enabled: false });
  assert.equal(rollback.steps.some((step) => step.agentId === ANA), false);
});
