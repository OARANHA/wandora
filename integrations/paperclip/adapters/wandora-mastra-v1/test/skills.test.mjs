import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createServerAdapter } from '../index.mjs';

const BRIDGE_URL = 'http://wandora-core:8788/internal/v1/paperclip/execution';
const SECRET = 'synthetic-bridge-secret-0123456789abcdef0123456789abcdef';
const COMPANY = '55555555-5555-4555-8555-555555555555';
const OTHER_COMPANY = '66666666-6666-4666-8666-666666666666';
const AGENT = '44444444-4444-4444-8444-444444444444';
const RUN = '33333333-3333-4333-8333-333333333333';
const VERSION_A = '77777777-7777-4777-8777-777777777777';

function key(companyId, slug) {
  return `company/${companyId}/${slug}`;
}

async function withAdapterEnvironment(run) {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-mastra-skills-'));
  const secretFile = join(dir, 'bridge.hmac');
  const originalFetch = globalThis.fetch;
  const old = {
    url: process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_URL,
    secret: process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_SECRET_FILE,
    timeout: process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_TIMEOUT_MS,
    listenHost: process.env.PAPERCLIP_LISTEN_HOST,
    listenPort: process.env.PAPERCLIP_LISTEN_PORT,
  };
  try {
    await writeFile(secretFile, `${SECRET}\n`);
    process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_URL = BRIDGE_URL;
    process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_SECRET_FILE = secretFile;
    process.env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_TIMEOUT_MS = '60000';
    process.env.PAPERCLIP_LISTEN_HOST = '0.0.0.0';
    process.env.PAPERCLIP_LISTEN_PORT = '3100';
    await run(dir);
  } finally {
    globalThis.fetch = originalFetch;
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

async function createSkill(root, slug, content) {
  const source = join(root, slug);
  await mkdir(source, { recursive: true });
  await writeFile(join(source, 'SKILL.md'), content);
  return { key: key(COMPANY, slug), runtimeName: slug, source, versionId: VERSION_A, sourceStatus: 'available' };
}

function executionContext(config) {
  return {
    runId: RUN,
    authToken: 'opaque-run-token-never-in-body',
    agent: {
      id: AGENT,
      companyId: COMPANY,
      name: 'Ana',
      adapterType: 'wandora_mastra',
      adapterConfig: {},
    },
    runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: null },
    config,
    context: {
      paperclipIssue: {
        id: '22222222-2222-4222-8222-222222222222',
        identifier: 'SKILL-1',
        title: 'Usar skill liberada',
        description: 'Tarefa interna de teste.',
        workMode: 'standard',
      },
      wakeReason: 'issue_assigned',
    },
    onLog: async () => {},
  };
}

test('wandora_mastra declares truthful ephemeral skill sync for company skills', async () => {
  await withAdapterEnvironment(async (root) => {
    const a = await createSkill(root, 'conversa-whatsapp', '# Conversa\nRascunho.');
    const config = {
      paperclipSkillSync: { desiredSkills: [a.key] },
      paperclipRuntimeSkills: [a],
    };
    const adapter = createServerAdapter();
    const snapshot = await adapter.listSkills({
      agentId: AGENT,
      companyId: COMPANY,
      adapterType: 'wandora_mastra',
      config,
    });
    assert.equal(snapshot.supported, true);
    assert.equal(snapshot.mode, 'ephemeral');
    assert.deepEqual(snapshot.desiredSkills, [a.key]);
    assert.equal(snapshot.entries.length, 1);
    assert.equal(snapshot.entries[0].state, 'configured');
    assert.equal(snapshot.entries[0].desired, true);
    assert.equal(snapshot.entries[0].origin, 'company_managed');
    assert.equal(snapshot.entries[0].detail.includes('próxima execução'), true);

    const synced = await adapter.syncSkills({
      agentId: AGENT,
      companyId: COMPANY,
      adapterType: 'wandora_mastra',
      config,
    }, [a.key]);
    assert.equal(synced.supported, true);
    assert.deepEqual(synced.desiredSkills, [a.key]);
  });
});

test('execute forwards only released company skills in the signed bridge body', async () => {
  await withAdapterEnvironment(async (root) => {
    const released = await createSkill(root, 'conversa-whatsapp', '# Conversa\nRascunho liberado.');
    const revoked = await createSkill(root, 'calculadora-falta-clinica', '# Falta\nNunca deve chegar.');
    const bundled = {
      key: 'paperclipai/paperclip/paperclip',
      runtimeName: 'paperclip',
      source: join(root, 'bundled'),
      versionId: null,
      sourceStatus: 'available',
    };
    const config = {
      paperclipSkillSync: {
        desiredSkills: [released.key, bundled.key],
      },
      paperclipRuntimeSkills: [released, revoked, bundled],
    };
    const requests = [];
    globalThis.fetch = async (url, init = {}) => {
      requests.push({ url: String(url), init });
      assert.equal(String(url), BRIDGE_URL);
      return new Response(JSON.stringify({
        executionId: 'exec_skill_1',
        model: 'wandora-supervised-v1',
        summary: 'Skill aplicada.',
        usage: { inputTokens: null, outputTokens: null, cachedInputTokens: null, totalTokens: null },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const result = await createServerAdapter().execute(executionContext(config));
    assert.equal(result.exitCode, 0);
    assert.equal(requests.length, 1);

    const bridge = requests[0];
    const rawBody = String(bridge.init.body);
    const parsed = JSON.parse(rawBody);
    assert.equal(Array.isArray(parsed.skills), true);
    assert.equal(parsed.skills.length, 1);
    assert.deepEqual(parsed.skills[0], {
      key: released.key,
      runtimeName: released.runtimeName,
      versionId: VERSION_A,
      sha256: createHash('sha256').update('# Conversa\nRascunho liberado.', 'utf8').digest('hex'),
      content: '# Conversa\nRascunho liberado.',
    });
    assert.equal(rawBody.includes('Nunca deve chegar.'), false);
    assert.equal(rawBody.includes('paperclipai/paperclip/paperclip'), false);
    assert.equal(rawBody.includes('opaque-run-token-never-in-body'), false);

    const timestamp = bridge.init.headers['x-wandora-paperclip-timestamp'];
    const expected = createHmac('sha256', SECRET).update(`${timestamp}.${rawBody}`).digest('hex');
    assert.equal(bridge.init.headers['x-wandora-paperclip-signature'], `sha256=${expected}`);
  });
});

test('execute fails closed when a desired skill is missing instead of silently dropping it', async () => {
  await withAdapterEnvironment(async (root) => {
    const missing = {
      key: key(COMPANY, 'conversa-whatsapp'),
      runtimeName: 'conversa-whatsapp',
      source: join(root, 'does-not-exist'),
      versionId: VERSION_A,
      sourceStatus: 'missing',
    };
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new Error('bridge must not be called');
    };
    await assert.rejects(
      createServerAdapter().execute(executionContext({
        paperclipSkillSync: { desiredSkills: [missing.key] },
        paperclipRuntimeSkills: [missing],
      })),
      /wandora_skill_unavailable/,
    );
    assert.equal(calls, 0);
  });
});

test('execute rejects cross-company and unassigned runtime skill entries before the bridge', async () => {
  await withAdapterEnvironment(async (root) => {
    const own = await createSkill(root, 'conversa-whatsapp', '# Conversa');
    const foreign = {
      key: key(OTHER_COMPANY, 'calculadora-falta-clinica'),
      runtimeName: 'calculadora-falta-clinica',
      source: root,
      versionId: VERSION_A,
      sourceStatus: 'available',
    };
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new Error('bridge must not be called');
    };
    await assert.rejects(
      createServerAdapter().execute(executionContext({
        paperclipSkillSync: { desiredSkills: [foreign.key] },
        paperclipRuntimeSkills: [own, foreign],
      })),
      /wandora_skill_scope_invalid/,
    );
    await assert.rejects(
      createServerAdapter().execute(executionContext({
        paperclipRuntimeSkills: [own],
      })),
      /wandora_skill_assignment_required/,
    );
    assert.equal(calls, 0);
  });
});
