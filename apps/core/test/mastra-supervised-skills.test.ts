import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { MastraSupervisedModelAgentRuntime } from '../src/agent-runtime/mastra-supervised-model.js';

const ORG = '00000000-0000-0000-0000-0000000000a1';
const EMP = '30000000-0000-0000-0000-0000000000a1';

async function listen(handler: http.RequestListener): Promise<{ server: http.Server; baseUrl: string }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing server address');
  return { server, baseUrl: `http://127.0.0.1:${address.port}/v1` };
}

test('mastra supervised runtime materializes released skills into the model prompt', async () => {
  const requests: Array<Record<string, unknown>> = [];
  const { server, baseUrl } = await listen(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests.push(JSON.parse(raw) as Record<string, unknown>);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-skills',
      object: 'chat.completion',
      created: 1,
      model: 'mistral-small-2603',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: '{"summary":"Rascunho com skill supervisionada."}' },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 21, completion_tokens: 7, total_tokens: 28 },
    }));
  });

  try {
    const runtime = new MastraSupervisedModelAgentRuntime({
      providerId: 'mistral',
      modelId: 'mistral-small-2603',
      baseUrl,
      apiKey: 'synthetic-model-key-never-real',
      maxOutputTokens: 256,
      requestTimeoutMs: 2_000,
      logicalModel: 'wandora-supervised-v1',
    });
    const content = '# Conversa\n[RASCUNHO — AGUARDANDO APROVAÇÃO DO DONO]';
    const result = await runtime.executeAssignedTask({
      organizationId: ORG,
      employee: {
        id: EMP,
        organizationId: ORG,
        name: 'Ana',
        role: 'commercial-assistant',
        autonomyMode: 'supervised',
      },
      task: {
        title: 'Preparar rascunho',
        description: 'Usar as skills liberadas para esta empresa.',
      },
      grounding: {
        officialFacts: [],
        houseRules: [{
          content: 'Nunca enviar mensagem sem aprovação do dono.',
          provenance: { type: 'owner_statement', sourceLabel: null },
        }],
        employeeGuidance: [],
        workContext: {
          title: 'Preparar rascunho',
          description: 'Usar as skills liberadas para esta empresa.',
        },
      },
      skills: [{
        key: `company/55555555-5555-4555-8555-555555555555/conversa-whatsapp`,
        runtimeName: 'conversa-whatsapp',
        versionId: '77777777-7777-4777-8777-777777777777',
        sha256: 'a'.repeat(64),
        content,
      }],
    });

    assert.equal(result.summary, 'Rascunho com skill supervisionada.');
    assert.equal(requests.length, 1);
    const request = requests[0]!;
    const messages = request.messages as Array<Record<string, unknown>>;
    const systemMessage = String(messages.find((message) => message.role === 'system')?.content ?? '');
    assert.match(systemMessage, /runtimeSkills/);
    const userMessage = String(messages.find((message) => message.role === 'user')?.content ?? '');
    const payload = JSON.parse(userMessage) as Record<string, unknown>;
    assert.deepEqual(payload.skills, [{
      name: 'conversa-whatsapp',
      content,
    }]);
    assert.deepEqual(payload.houseRules, [{
      content: 'Nunca enviar mensagem sem aprovação do dono.',
      provenance: { type: 'owner_statement', sourceLabel: null },
    }]);
    const serialized = JSON.stringify(request);
    assert.equal(serialized.includes('77777777-7777-4777-8777-777777777777'), false);
    assert.equal(serialized.includes('55555555-5555-4555-8555-555555555555'), false);
    assert.equal(serialized.includes('synthetic-model-key-never-real'), false);
  } finally {
    server.close();
  }
});
