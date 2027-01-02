import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  createPaperclipExecutionHandler,
  signPaperclipExecutionRequest,
} from '../src/paperclip-execution/handler.js';
import {
  createPaperclipRunIdentityClient,
  PaperclipRunIdentityError,
} from '../src/paperclip-execution/paperclip-run-identity.js';
import { PaperclipToolGatewayReadBridgeError } from '../src/paperclip-execution/tool-gateway-read-bridge.js';
import { ModelCredentialUnavailableError } from '../src/agent-runtime/task-runtime.js';

const SECRET = 'synthetic-paperclip-bridge-secret-0123456789abcdef';
const NOW = 1_789_770_000_000;
const COMPANY = 'a63f27a8-dbac-4552-a456-b3a21302226b';
const AGENT = 'da6cfc6b-e16f-483a-95f1-bacee8e54365';
const RUN = '71111111-1111-4111-8111-111111111111';
const WORK = '72222222-2222-4222-8222-222222222222';

const body = JSON.stringify({
  paperclipAgentId: AGENT,
  paperclipCompanyId: COMPANY,
  paperclipRunId: RUN,
  task: {
    issueId: 'issue-1',
    identifier: 'MED-1',
    workId: WORK,
    title: 'Qualificar contato',
    description: 'Entender a necessidade do contato.',
    workMode: 'standard',
    wakeReason: 'issue_assigned',
  },
});

test('Paperclip execution handler fails closed before runtime and forwards only reviewed task content', async () => {
  let verifyCalls = 0;
  let executionInput: unknown;
  const verifyRunIdentity = async () => {
    verifyCalls += 1;
    return {
      paperclipAgentId: AGENT,
      paperclipCompanyId: COMPANY,
      catalogKey: 'ana-commercial-v1' as const,
    };
  };
  const service = {
    execute: async (input: unknown) => {
      executionInput = input;
      return { executionId: 'exec_abc', model: 'wandora-supervised-v1', summary: 'accepted', usage: { inputTokens: 11, outputTokens: 7, cachedInputTokens: 2, totalTokens: 18 } };
    },
  };
  const handler = createPaperclipExecutionHandler({
    secret: SECRET,
    verifyRunIdentity,
    service,
    now: () => NOW,
  });
  const timestamp = String(Math.floor(NOW / 1000));

  const unauthorized = await handler({
    rawBody: body,
    timestamp,
    signature: 'sha256=' + '0'.repeat(64),
    runToken: 'opaque-run-token',
  });
  assert.equal(unauthorized.status, 401);
  assert.equal(verifyCalls, 0);

  const stale = await handler({
    rawBody: body,
    timestamp: String(Number(timestamp) - 301),
    signature: signPaperclipExecutionRequest(SECRET, String(Number(timestamp) - 301), body),
    runToken: 'opaque-run-token',
  });
  assert.equal(stale.status, 401);
  assert.equal(verifyCalls, 0);

  const missingToken = await handler({
    rawBody: body,
    timestamp,
    signature: signPaperclipExecutionRequest(SECRET, timestamp, body),
    runToken: undefined,
  });
  assert.equal(missingToken.status, 401);
  assert.equal(verifyCalls, 0);

  const ok = await handler({
    rawBody: body,
    timestamp,
    signature: signPaperclipExecutionRequest(SECRET, timestamp, body),
    runToken: 'opaque-run-token',
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, {
    executionId: 'exec_abc',
    model: 'wandora-supervised-v1',
    summary: 'accepted',
    usage: { inputTokens: 11, outputTokens: 7, cachedInputTokens: 2, totalTokens: 18 },
  });
  assert.equal(verifyCalls, 1);
  assert.deepEqual(executionInput, {
    identity: {
      paperclipAgentId: AGENT,
      paperclipCompanyId: COMPANY,
      catalogKey: 'ana-commercial-v1',
    },
    runToken: 'opaque-run-token',
    paperclipRunId: RUN,
    workId: WORK,
    task: {
      title: 'Qualificar contato',
      description: 'Entender a necessidade do contato.',
    },
  });
  assert.equal(JSON.stringify(executionInput).includes('opaque-run-token'), true);
  assert.equal(JSON.stringify(executionInput).includes('issue-1'), false);
  assert.equal(JSON.stringify(executionInput).includes('MED-1'), false);
});

test('Paperclip run identity is independently checked through the run-scoped token', async () => {
  let seenAuthorization = '';
  let seenRunId = '';
  const client = createPaperclipRunIdentityClient({
    agentMeUrl: 'http://wandora-paperclip:3100/api/agents/me',
    fetchImpl: async (_url, init) => {
      const headers = init?.headers as Record<string, string>;
      seenAuthorization = headers.authorization ?? '';
      seenRunId = headers['x-paperclip-run-id'] ?? '';
      return new Response(JSON.stringify({
        id: AGENT,
        companyId: COMPANY,
        name: 'Ana',
        role: 'ceo',
        status: 'running',
        metadata: {
          pluginManagedAgent: {
            pluginKey: 'wandora.organization-adapter-v1',
            agentKey: 'ana-commercial-v1',
          },
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });

  const identity = await client({
    runToken: 'opaque-run-token',
    paperclipRunId: RUN,
    paperclipAgentId: AGENT,
    paperclipCompanyId: COMPANY,
  });
  assert.equal(seenAuthorization, 'Bearer opaque-run-token');
  assert.equal(seenRunId, RUN);
  assert.deepEqual(identity, {
    paperclipAgentId: AGENT,
    paperclipCompanyId: COMPANY,
    catalogKey: 'ana-commercial-v1',
  });

  const wrongAgent = createPaperclipRunIdentityClient({
    agentMeUrl: 'http://wandora-paperclip:3100/api/agents/me',
    fetchImpl: async () => new Response(JSON.stringify({
      id: '81111111-1111-4111-8111-111111111111',
      companyId: COMPANY,
      name: 'Ana',
      role: 'commercial-assistant',
      metadata: { pluginManagedAgent: { pluginKey: 'wandora.organization-adapter-v1', agentKey: 'ana-commercial-v1' } },
    }), { status: 200 }),
  });
  await assert.rejects(
    wrongAgent({
      runToken: 'opaque-run-token',
      paperclipRunId: RUN,
      paperclipAgentId: AGENT,
      paperclipCompanyId: COMPANY,
    }),
    (error: unknown) => error instanceof PaperclipRunIdentityError && error.code === 'invalid',
  );

  const wrongRole = createPaperclipRunIdentityClient({
    agentMeUrl: 'http://wandora-paperclip:3100/api/agents/me',
    fetchImpl: async () => new Response(JSON.stringify({
      id: AGENT,
      companyId: COMPANY,
      name: 'Ana',
      role: 'cto',
      metadata: { pluginManagedAgent: { pluginKey: 'wandora.organization-adapter-v1', agentKey: 'ana-commercial-v1' } },
    }), { status: 200 }),
  });
  await assert.rejects(
    wrongRole({
      runToken: 'opaque-run-token',
      paperclipRunId: RUN,
      paperclipAgentId: AGENT,
      paperclipCompanyId: COMPANY,
    }),
    (error: unknown) => error instanceof PaperclipRunIdentityError && error.code === 'invalid',
  );
});

test('Paperclip run identity accepts the legacy commercial-assistant role during tenant migration', async () => {
  const client = createPaperclipRunIdentityClient({
    agentMeUrl: 'http://wandora-paperclip:3100/api/agents/me',
    fetchImpl: async () => new Response(JSON.stringify({
      id: AGENT,
      companyId: COMPANY,
      name: 'Ana',
      role: 'commercial-assistant',
      metadata: { pluginManagedAgent: { pluginKey: 'wandora.organization-adapter-v1', agentKey: 'ana-commercial-v1' } },
    }), { status: 200 }),
  });
  const identity = await client({
    runToken: 'opaque-run-token',
    paperclipRunId: RUN,
    paperclipAgentId: AGENT,
    paperclipCompanyId: COMPANY,
  });
  assert.equal(identity.paperclipAgentId, AGENT);
  assert.equal(identity.paperclipCompanyId, COMPANY);
});


test('execution handler rejects malformed Wandora work correlation before identity/runtime', async () => {
  let verifyCalls = 0;
  let executeCalls = 0;
  const invalidBody = JSON.stringify({
    paperclipAgentId: AGENT,
    paperclipCompanyId: COMPANY,
    paperclipRunId: RUN,
    task: {
      workId: 'provider-controlled-not-a-uuid',
      title: 'Qualificar contato',
      description: 'Entender a necessidade.',
    },
  });
  const timestamp = String(Math.floor(NOW / 1000));
  const handler = createPaperclipExecutionHandler({
    secret: SECRET,
    verifyRunIdentity: async () => {
      verifyCalls += 1;
      throw new Error('must not run');
    },
    service: {
      execute: async () => {
        executeCalls += 1;
        throw new Error('must not run');
      },
    },
    now: () => NOW,
  });
  const response = await handler({
    rawBody: invalidBody,
    timestamp,
    signature: signPaperclipExecutionRequest(SECRET, timestamp, invalidBody),
    runToken: 'opaque-run-token',
  });
  assert.deepEqual(response, { status: 400, body: { error: 'invalid-execution-request' } });
  assert.equal(verifyCalls, 0);
  assert.equal(executeCalls, 0);
});

test('Paperclip execution handler exposes a bounded code for read-tool failure', async () => {
  const timestamp = String(Math.floor(NOW / 1000));
  const handler = createPaperclipExecutionHandler({
    secret: SECRET,
    verifyRunIdentity: async () => ({
      paperclipAgentId: AGENT,
      paperclipCompanyId: COMPANY,
      catalogKey: 'ana-commercial-v1' as const,
    }),
    service: {
      execute: async () => {
        throw new PaperclipToolGatewayReadBridgeError('tool-failed');
      },
    },
    now: () => NOW,
  });
  const response = await handler({
    rawBody: body,
    timestamp,
    signature: signPaperclipExecutionRequest(SECRET, timestamp, body),
    runToken: 'opaque-run-token',
  });
  assert.deepEqual(response, { status: 422, body: { error: 'read-tool-failed' } });
});

test('Paperclip execution handler forwards only an allow-listed per-agent model selection', async () => {
  const timestamp = String(Math.floor(NOW / 1000));
  const received: unknown[] = [];
  const handler = createPaperclipExecutionHandler({
    secret: SECRET,
    verifyRunIdentity: async () => ({
      paperclipAgentId: AGENT,
      paperclipCompanyId: COMPANY,
      catalogKey: 'ana-commercial-v1' as const,
    }),
    service: {
      execute: async (input: unknown) => {
        received.push(input);
        return { executionId: 'exec_model', model: 'wandora-supervised-v1', summary: 'ok', usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, totalTokens: 2 } };
      },
    },
    now: () => NOW,
  });

  const withModel = JSON.stringify({
    paperclipAgentId: AGENT,
    paperclipCompanyId: COMPANY,
    paperclipRunId: RUN,
    task: { title: 'Ler conversas', description: null },
    model: { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
  });
  const ok = await handler({
    rawBody: withModel,
    timestamp,
    signature: signPaperclipExecutionRequest(SECRET, timestamp, withModel),
    runToken: 'opaque-run-token',
  });
  assert.equal(ok.status, 200);
  assert.equal(received.length, 1);
  assert.deepEqual((received[0] as { model?: unknown }).model, {
    providerId: 'deepinfra',
    modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
  });

  for (const model of [
    { providerId: 'deepinfra', modelId: 'not-approved' },
    { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214', baseUrl: 'https://evil.invalid/v1' },
    { providerId: 'other', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
    'deepinfra/deepseek-ai/DeepSeek-V4.1-Flash-1214',
  ]) {
    const invalid = JSON.stringify({
      paperclipAgentId: AGENT,
      paperclipCompanyId: COMPANY,
      paperclipRunId: RUN,
      task: { title: 'Ler conversas', description: null },
      model,
    });
    const rejected = await handler({
      rawBody: invalid,
      timestamp,
      signature: signPaperclipExecutionRequest(SECRET, timestamp, invalid),
      runToken: 'opaque-run-token',
    });
    assert.deepEqual(rejected, { status: 400, body: { error: 'invalid-execution-request' } });
  }
  assert.equal(received.length, 1);
});


test('Paperclip execution handler missing model key returns 409 and supplied model key is admitted', async () => {
  const timestamp = String(Math.floor(NOW / 1000));
  const received: Array<{ modelApiKey?: string }> = [];
  const handler = createPaperclipExecutionHandler({
    secret: SECRET,
    verifyRunIdentity: async () => ({
      paperclipAgentId: AGENT,
      paperclipCompanyId: COMPANY,
      catalogKey: 'ana-commercial-v1' as const,
    }),
    service: {
      execute: async (input: { modelApiKey?: string }) => {
        if (!input.modelApiKey) throw new ModelCredentialUnavailableError();
        received.push(input);
        return { executionId: 'exec_credential_ok', model: 'wandora-supervised-v1', summary: 'ok', usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, totalTokens: 2 } };
      },
    },
    now: () => NOW,
  });
  const missing = await handler({
    rawBody: body,
    timestamp,
    signature: signPaperclipExecutionRequest(SECRET, timestamp, body),
    runToken: 'opaque-run-token',
  });
  assert.deepEqual(missing, { status: 409, body: { error: 'model-credential-unavailable' } });
  assert.equal(received.length, 0);

  const modelKey = 'synthetic-deepinfra-execution-key-0123456789';
  const withCredentialBody = JSON.stringify({
    ...JSON.parse(body),
    modelApiKey: modelKey,
  });
  const admitted = await handler({
    rawBody: withCredentialBody,
    timestamp,
    signature: signPaperclipExecutionRequest(SECRET, timestamp, withCredentialBody),
    runToken: 'opaque-run-token',
  });
  assert.equal(admitted.status, 200);
  assert.equal(received.length, 1);
  assert.equal(received[0]?.modelApiKey, modelKey);
});


test('Paperclip execution handler validates and forwards released company skills with integrity hash', async () => {
  const timestamp = String(Math.floor(NOW / 1000));
  const content = '# Conversa WhatsApp\n[RASCUNHO — AGUARDANDO APROVAÇÃO DO DONO]\n';
  const sha256 = createHash('sha256').update(content, 'utf8').digest('hex');
  const skill = {
    key: `company/${COMPANY}/conversa-whatsapp`,
    runtimeName: 'conversa-whatsapp',
    versionId: '77777777-7777-4777-8777-777777777777',
    sha256,
    content,
  };
  const received: Array<{ skills?: unknown }> = [];
  const handler = createPaperclipExecutionHandler({
    secret: SECRET,
    verifyRunIdentity: async () => ({
      paperclipAgentId: AGENT,
      paperclipCompanyId: COMPANY,
      catalogKey: 'ana-commercial-v1' as const,
    }),
    service: {
      execute: async (input: { skills?: unknown }) => {
        received.push(input);
        return { executionId: 'exec_skill_ok', model: 'wandora-supervised-v1', summary: 'ok', usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, totalTokens: 2 } };
      },
    },
    now: () => NOW,
  });
  const withSkills = JSON.stringify({
    ...JSON.parse(body),
    skills: [skill],
  });
  const ok = await handler({
    rawBody: withSkills,
    timestamp,
    signature: signPaperclipExecutionRequest(SECRET, timestamp, withSkills),
    runToken: 'opaque-run-token',
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(received[0]?.skills, [skill]);
});

test('tampered skill payload is refused by HMAC before identity or runtime', async () => {
  const timestamp = String(Math.floor(NOW / 1000));
  const content = '# Conversa\nRascunho.';
  const skill = {
    key: `company/${COMPANY}/conversa-whatsapp`,
    runtimeName: 'conversa-whatsapp',
    versionId: null,
    sha256: createHash('sha256').update(content, 'utf8').digest('hex'),
    content,
  };
  const signedBody = JSON.stringify({ ...JSON.parse(body), skills: [skill] });
  const tamperedBody = signedBody.replace('Rascunho.', 'Enviar agora.');
  let verifyCalls = 0;
  let serviceCalls = 0;
  const handler = createPaperclipExecutionHandler({
    secret: SECRET,
    verifyRunIdentity: async () => {
      verifyCalls += 1;
      return {
        paperclipAgentId: AGENT,
        paperclipCompanyId: COMPANY,
        catalogKey: 'ana-commercial-v1' as const,
      };
    },
    service: {
      execute: async () => {
        serviceCalls += 1;
        return { executionId: 'must_not_run', model: 'wandora-supervised-v1', summary: 'must not run', usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, totalTokens: 0 } };
      },
    },
    now: () => NOW,
  });
  const refused = await handler({
    rawBody: tamperedBody,
    timestamp,
    signature: signPaperclipExecutionRequest(SECRET, timestamp, signedBody),
    runToken: 'opaque-run-token',
  });
  assert.deepEqual(refused, { status: 401, body: { error: 'unauthorized' } });
  assert.equal(verifyCalls, 0);
  assert.equal(serviceCalls, 0);
});

test('signed skill with mismatched hash or foreign company scope is refused before runtime', async () => {
  const timestamp = String(Math.floor(NOW / 1000));
  const content = '# Conversa\nRascunho.';
  const validHash = createHash('sha256').update(content, 'utf8').digest('hex');
  let verifyCalls = 0;
  let serviceCalls = 0;
  const handler = createPaperclipExecutionHandler({
    secret: SECRET,
    verifyRunIdentity: async () => {
      verifyCalls += 1;
      return {
        paperclipAgentId: AGENT,
        paperclipCompanyId: COMPANY,
        catalogKey: 'ana-commercial-v1' as const,
      };
    },
    service: {
      execute: async () => {
        serviceCalls += 1;
        return { executionId: 'must_not_run', model: 'wandora-supervised-v1', summary: 'must not run', usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, totalTokens: 0 } };
      },
    },
    now: () => NOW,
  });

  const mismatched = JSON.stringify({
    ...JSON.parse(body),
    skills: [{
      key: `company/${COMPANY}/conversa-whatsapp`,
      runtimeName: 'conversa-whatsapp',
      versionId: null,
      sha256: '0'.repeat(64),
      content,
    }],
  });
  const integrityRefused = await handler({
    rawBody: mismatched,
    timestamp,
    signature: signPaperclipExecutionRequest(SECRET, timestamp, mismatched),
    runToken: 'opaque-run-token',
  });
  assert.deepEqual(integrityRefused, { status: 400, body: { error: 'invalid-skill-integrity' } });

  const foreign = JSON.stringify({
    ...JSON.parse(body),
    skills: [{
      key: 'company/99999999-9999-4999-8999-999999999999/conversa-whatsapp',
      runtimeName: 'conversa-whatsapp',
      versionId: null,
      sha256: validHash,
      content,
    }],
  });
  const scopeRefused = await handler({
    rawBody: foreign,
    timestamp,
    signature: signPaperclipExecutionRequest(SECRET, timestamp, foreign),
    runToken: 'opaque-run-token',
  });
  assert.deepEqual(scopeRefused, { status: 400, body: { error: 'invalid-execution-request' } });
  assert.equal(verifyCalls, 0);
  assert.equal(serviceCalls, 0);
});
