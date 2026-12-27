import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { MastraSupervisedModelAgentRuntime } from '../src/agent-runtime/mastra-supervised-model.js';
import type { PlannerInput } from '../src/ana/contracts.js';

const ORG = '00000000-0000-0000-0000-0000000000a1';
const EMP = '30000000-0000-0000-0000-0000000000a1';

const plannerInput = (): PlannerInput => ({
  organizationId: ORG,
  employee: {
    id: EMP,
    organizationId: ORG,
    name: 'Ana',
    role: 'commercial-assistant',
    autonomyMode: 'supervised',
  },
  customerText: 'Quero saber mais.',
  customerAddress: '+5551999999999',
});

async function listen(handler: http.RequestListener): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing server address');
  return { server, baseUrl: `http://127.0.0.1:${address.port}/v1` };
}

const config = (baseUrl: string, timeout = 1_000) => ({
  providerId: 'mistral',
  modelId: 'mistral-small-2603',
  baseUrl,
  apiKey: 'synthetic-model-key-never-real',
  maxOutputTokens: 128,
  requestTimeoutMs: timeout,
  logicalModel: 'wandora-supervised-v1',
});

test('mastra supervised model runtime keeps inbound deterministic and model work narrow', async () => {
  const requests: Array<{
    path: string | undefined;
    authorization: string | undefined;
    body: Record<string, unknown>;
  }> = [];
  const { server, baseUrl } = await listen(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests.push({
      path: req.url,
      authorization: req.headers.authorization,
      body: JSON.parse(raw) as Record<string, unknown>,
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-test',
      object: 'chat.completion',
      created: 1,
      model: 'mistral-small-2603',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: '{"summary":"Resumo interno supervisionado."}' },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 13, completion_tokens: 7, total_tokens: 20 },
    }));
  });

  try {
    const runtime = new MastraSupervisedModelAgentRuntime(config(baseUrl));

    const proposal = await runtime.proposeCommercialReply(plannerInput());
    assert.equal(requests.length, 0, 'inbound proposal must not call the external model');
    assert.equal(proposal.commitment, 'none');
    assert.match(proposal.text, /Obrigado pelo contato/);

    const result = await runtime.executeAssignedTask({
      organizationId: ORG,
      employee: plannerInput().employee,
      task: {
        title: 'Preparar resumo comercial',
        description: 'Organize os próximos passos para revisão do owner.',
      },
      grounding: {
        officialFacts: [{
          content: 'A empresa atende somente com informações confirmadas.',
          provenance: { type: 'approved_source', sourceLabel: 'Perfil oficial' },
        }],
        houseRules: [{
          content: 'Quando não souber, declarar desconhecido.',
          provenance: { type: 'owner_statement', sourceLabel: null },
        }],
        employeeGuidance: [],
        workContext: {
          title: 'Preparar resumo comercial',
          description: 'Organize os próximos passos para revisão do owner.',
        },
      },
    });

    assert.deepEqual(result, {
      model: 'wandora-supervised-v1',
      summary: 'Resumo interno supervisionado.',
      usage: { inputTokens: 13, outputTokens: 7, cachedInputTokens: 0, totalTokens: 20 },
    });
    assert.equal(requests.length, 1);

    const request = requests[0]!;
    assert.equal(request.path, '/v1/chat/completions');
    assert.equal(request.authorization, 'Bearer synthetic-model-key-never-real');
    assert.equal(request.body.model, 'mistral-small-2603');
    assert.equal(request.body.max_tokens, 128);
    assert.equal(request.body.temperature, 0.2);

    const responseFormat = request.body.response_format as Record<string, unknown>;
    assert.equal(responseFormat.type, 'json_schema');

    const serialized = JSON.stringify(request.body);
    assert.equal(serialized.includes(ORG), false);
    assert.equal(serialized.includes(EMP), false);
    assert.equal(serialized.includes('+5551'), false);
    assert.equal(serialized.includes('paperclip'), false);
    assert.equal(serialized.includes('synthetic-model-key-never-real'), false);

    const messages = request.body.messages as Array<Record<string, unknown>>;
    const userMessage = String(messages.find((message) => message.role === 'user')?.content ?? '');
    assert.deepEqual(JSON.parse(userMessage), {
      officialFacts: [{
        content: 'A empresa atende somente com informações confirmadas.',
        provenance: { type: 'approved_source', sourceLabel: 'Perfil oficial' },
      }],
      houseRules: [{
        content: 'Quando não souber, declarar desconhecido.',
        provenance: { type: 'owner_statement', sourceLabel: null },
      }],
      employeeGuidance: [],
      workContext: {
        title: 'Preparar resumo comercial',
        description: 'Organize os próximos passos para revisão do owner.',
      },
    });
  } finally {
    server.close();
  }
});

test('mastra supervised model runtime aborts before the Paperclip bridge timeout', async () => {
  let requests = 0;
  const { server, baseUrl } = await listen(async (_req, res) => {
    requests += 1;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    if (!res.headersSent) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'late',
        object: 'chat.completion',
        created: 1,
        model: 'mistral-small-2603',
        choices: [{
          index: 0,
          message: { role: 'assistant', content: '{"summary":"late"}' },
          finish_reason: 'stop',
        }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }));
    }
  });

  try {
    const runtime = new MastraSupervisedModelAgentRuntime(config(baseUrl, 500));
    await assert.rejects(
      runtime.executeAssignedTask({
        organizationId: ORG,
        employee: plannerInput().employee,
        task: { title: 'Timeout proof', description: 'Do not wait forever.' },
        grounding: {
          officialFacts: [],
          houseRules: [],
      employeeGuidance: [],
          workContext: { title: 'Timeout proof', description: 'Do not wait forever.' },
        },
      }),
    );
    assert.equal(requests, 1);
  } finally {
    server.close();
  }
});


test('mastra supervised runtime exposes only supplied read tools without leaking gateway credentials', async () => {
  const requests: Array<Record<string, unknown>> = [];
  const { server, baseUrl } = await listen(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests.push(JSON.parse(raw) as Record<string, unknown>);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-tools',
      object: 'chat.completion',
      created: 1,
      model: 'mistral-small-2603',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: '{"summary":"Consulta disponível para uso supervisionado."}' },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 17, completion_tokens: 9, total_tokens: 26 },
    }));
  });

  try {
    let toolCalls = 0;
    const runtime = new MastraSupervisedModelAgentRuntime(config(baseUrl));
    const result = await runtime.executeAssignedTask({
      organizationId: ORG,
      employee: plannerInput().employee,
      task: { title: 'Consultar catálogo', description: 'Use leitura se necessário.' },
      grounding: {
        officialFacts: [],
        houseRules: [],
          employeeGuidance: [],
        workContext: { title: 'Consultar catálogo', description: 'Use leitura se necessário.' },
      },
      readTools: [{
        name: 'vendaerp_search_products',
        title: 'VendaERP Search Products',
        description: 'Consulta produtos sem alterar o ERP.',
        inputSchema: {
          type: 'object',
          properties: { name: { type: 'string' } },
          additionalProperties: false,
        },
        execute: async () => {
          toolCalls += 1;
          return { items: [] };
        },
      }],
    });

    assert.equal(result.summary, 'Consulta disponível para uso supervisionado.');
    assert.equal(toolCalls, 0);
    assert.equal(requests.length, 1);

    const serialized = JSON.stringify(requests[0]);
    assert.equal(serialized.includes('vendaerp_search_products'), true);
    assert.equal(serialized.includes('Consulta produtos sem alterar o ERP.'), true);
    assert.equal(requests[0]!.response_format, undefined);
    assert.equal(Array.isArray(requests[0]!.tools), true);
    assert.equal(serialized.includes('chame-as antes de responder'), true);
    assert.equal(serialized.includes('opaque-run-token'), false);
    assert.equal(serialized.includes('gateway-token'), false);
    assert.equal(serialized.includes(ORG), false);
    assert.equal(serialized.includes(EMP), false);
  } finally {
    server.close();
  }
});

test('mastra supervised runtime cannot turn a read-tool failure into textual success', async () => {
  let requests = 0;
  let toolCalls = 0;
  const { server, baseUrl } = await listen(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    if (requests === 1) {
      res.end(JSON.stringify({
        id: 'chatcmpl-tool-error',
        object: 'chat.completion',
        created: 1,
        model: 'mistral-small-2603',
        choices: [{
          index: 0,
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'call-product',
              type: 'function',

              function: {
                name: 'vendaerp_search_products',
                arguments: '{"pageSize":5,"skip":0}',
              },
            }],
          },
          finish_reason: 'tool_calls',
        }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }));
      return;
    }
    res.end(JSON.stringify({
      id: 'chatcmpl-after-tool-error',
      object: 'chat.completion',
      created: 2,
      model: 'mistral-small-2603',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: '{"summary":"Não deveria virar sucesso."}' },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
    }));
  });

  try {
    const runtime = new MastraSupervisedModelAgentRuntime(config(baseUrl));
    await assert.rejects(
      runtime.executeAssignedTask({
        organizationId: ORG,
        employee: plannerInput().employee,
        task: { title: 'Consultar produto', description: 'Faça uma leitura apenas.' },
        grounding: {
          officialFacts: [],
          houseRules: [],
      employeeGuidance: [],
          workContext: { title: 'Consultar produto', description: 'Faça uma leitura apenas.' },
        },
        readTools: [{
          name: 'vendaerp_search_products',
          title: 'VendaERP Search Products',
          description: 'Consulta produtos sem alterar o ERP.',
          inputSchema: { type: 'object', properties: {}, additionalProperties: true },
          execute: async () => {
            toolCalls += 1;
            throw new Error('synthetic-read-tool-failed');
          },
        }],
      }),
      /synthetic-read-tool-failed/,
    );

    assert.equal(toolCalls, 1);
    assert.ok(requests >= 1);
  } finally {
    server.close();
  }
});


test('mastra supervised runtime rejects false pending-authorization claims after authorized read execution', async () => {
  let requests = 0;
  let toolCalls = 0;
  const { server, baseUrl } = await listen(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests += 1;

    res.writeHead(200, { 'content-type': 'application/json' });
    if (requests === 1) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const serialized = JSON.stringify(parsed);
      assert.equal(
        serialized.includes('Nunca diga que precisa aguardar, solicitar ou obter nova autorização'),
        true,
      );
      assert.equal(
        serialized.includes('nenhum registro correspondente foi encontrado'),
        true,
      );

      res.end(JSON.stringify({
        id: 'chatcmpl-empty-product-search',
        object: 'chat.completion',
        created: 1,
        model: 'mistral-small-2603',
        choices: [{
          index: 0,
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'call-product-empty',
              type: 'function',
              function: {
                name: 'vendaerp_search_products',
                arguments: '{"name":"Desenvolvimento Web","pageSize":10}',
              },
            }],
          },
          finish_reason: 'tool_calls',
        }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }));
      return;
    }

    res.end(JSON.stringify({
      id: 'chatcmpl-false-authorization',
      object: 'chat.completion',
      created: 2,
      model: 'mistral-small-2603',
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: '{"summary":"Próximos passos: aguardar autorização para executar a busca no ERP."}',
        },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 14, completion_tokens: 8, total_tokens: 22 },
    }));
  });

  try {
    const runtime = new MastraSupervisedModelAgentRuntime(config(baseUrl));
    await assert.rejects(
      runtime.executeAssignedTask({
        organizationId: ORG,
        employee: plannerInput().employee,
        task: {
          title: 'Qual o valor do Desenvolvimento Web?',
          description: 'Qual o valor do Desenvolvimento Web?',
        },
        grounding: {
          officialFacts: [],
          houseRules: [],
          employeeGuidance: [],
          workContext: {
            title: 'Qual o valor do Desenvolvimento Web?',
            description: 'Qual o valor do Desenvolvimento Web?',
          },
        },
        readTools: [{
          name: 'vendaerp_search_products',
          title: 'VendaERP Search Products',
          description: 'Consulta produtos sem alterar o ERP.',
          inputSchema: {
            type: 'object',
            properties: { name: { type: 'string' }, pageSize: { type: 'integer' } },
            additionalProperties: false,
          },
          execute: async () => {
            toolCalls += 1;
            return [];
          },
        }],
      }),
      /claimed read authorization was pending/,
    );

    assert.equal(toolCalls, 1);
    assert.equal(requests, 2);
  } finally {
    server.close();
  }
});

test('mastra supervised runtime allows truthful no-match closure after an authorized read', async () => {
  let requests = 0;
  let toolCalls = 0;
  const { server, baseUrl } = await listen(async (_req, res) => {
    requests += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    if (requests === 1) {
      res.end(JSON.stringify({
        id: 'chatcmpl-empty-product-search-2',
        object: 'chat.completion',
        created: 1,
        model: 'mistral-small-2603',
        choices: [{
          index: 0,
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'call-product-empty-2',
              type: 'function',
              function: {
                name: 'vendaerp_search_products',
                arguments: '{"name":"Desenvolvimento Web","pageSize":10}',
              },
            }],
          },
          finish_reason: 'tool_calls',
        }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }));
      return;
    }

    res.end(JSON.stringify({
      id: 'chatcmpl-truthful-empty',
      object: 'chat.completion',
      created: 2,
      model: 'mistral-small-2603',
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: '{"summary":"Consultei o ERP, mas nenhum produto correspondente foi encontrado com os critérios usados."}',
        },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 14, completion_tokens: 8, total_tokens: 22 },
    }));
  });

  try {
    const runtime = new MastraSupervisedModelAgentRuntime(config(baseUrl));
    const result = await runtime.executeAssignedTask({
      organizationId: ORG,
      employee: plannerInput().employee,
      task: {
        title: 'Qual o valor do Desenvolvimento Web?',
        description: 'Qual o valor do Desenvolvimento Web?',
      },
      grounding: {
        officialFacts: [],
        houseRules: [],
        employeeGuidance: [],
        workContext: {
          title: 'Qual o valor do Desenvolvimento Web?',
          description: 'Qual o valor do Desenvolvimento Web?',
        },
      },
      readTools: [{
        name: 'vendaerp_search_products',
        title: 'VendaERP Search Products',
        description: 'Consulta produtos sem alterar o ERP.',
        inputSchema: {
          type: 'object',
          properties: { name: { type: 'string' }, pageSize: { type: 'integer' } },
          additionalProperties: false,
        },
        execute: async () => {
          toolCalls += 1;
          return [];
        },
      }],
    });

    assert.equal(toolCalls, 1);
    assert.match(result.summary, /nenhum produto correspondente foi encontrado/);
  } finally {
    server.close();
  }
});

test('deepinfra supervised runtime uses per-execution key and disables DeepSeek reasoning', async () => {
  const requests: Array<{
    path: string | undefined;
    authorization: string | undefined;
    body: Record<string, unknown>;
  }> = [];
  const { server, baseUrl } = await listen(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests.push({
      path: req.url,
      authorization: req.headers.authorization,
      body: JSON.parse(raw) as Record<string, unknown>,
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-deepinfra',
      object: 'chat.completion',
      created: 1,
      model: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: '{"summary":"Relato gerado pelo modelo da Ana."}' },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 21, completion_tokens: 11, total_tokens: 32 },
    }));
  });

  try {
    const runtime = new MastraSupervisedModelAgentRuntime({
      providerId: 'deepinfra',
      modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
      baseUrl,
      maxOutputTokens: 256,
      requestTimeoutMs: 2_000,
      logicalModel: 'wandora-supervised-v1',
    });

    await assert.rejects(
      runtime.executeAssignedTask({
        organizationId: ORG,
        employee: plannerInput().employee,
        task: { title: 'Relato', description: 'Gere o relato interno.' },
        grounding: {
          officialFacts: [],
          houseRules: [],
          employeeGuidance: [],
          workContext: { title: 'Relato', description: 'Gere o relato interno.' },
        },
      }),
      (error: unknown) => error instanceof Error && error.name === 'ModelCredentialUnavailableError',
    );
    assert.equal(requests.length, 0);

    const executionKey = 'synthetic-deepinfra-execution-key-0123456789';
    const result = await runtime.executeAssignedTask({
      organizationId: ORG,
      employee: plannerInput().employee,
      task: { title: 'Relato', description: 'Gere o relato interno.' },
      grounding: {
        officialFacts: [],
        houseRules: [],
        employeeGuidance: [],
        workContext: { title: 'Relato', description: 'Gere o relato interno.' },
      },
      modelApiKey: executionKey,
    });

    assert.equal(result.summary, 'Relato gerado pelo modelo da Ana.');
    assert.deepEqual(result.usage, { inputTokens: 21, outputTokens: 11, cachedInputTokens: 0, totalTokens: 32 });
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.path, '/v1/chat/completions');
    assert.equal(requests[0]!.authorization, `Bearer ${executionKey}`);
    assert.equal(requests[0]!.body.model, 'deepseek-ai/DeepSeek-V4.1-Flash-1017');
    assert.equal(requests[0]!.body.reasoning_effort, 'none');
    assert.equal(requests[0]!.body.max_tokens, 256);
    assert.equal(JSON.stringify(requests[0]!.body).includes(executionKey), false);
  } finally {
    server.close();
  }
});

test('mastra supervised runtime aliases long namespaced read tools without collisions', async () => {
  const requests: Array<Record<string, unknown>> = [];
  let requestsCount = 0;
  const { server, baseUrl } = await listen(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    requests.push(parsed);
    requestsCount += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    if (requestsCount === 1) {
      const tools = parsed.tools as Array<{ function: { name: string } }>;
      const names = tools.map((tool) => tool.function.name);
      assert.deepEqual(names, ['stripe_api_details', 'stripe_api_read']);
      assert.equal(names.every((name) => /^[A-Za-z0-9_-]{1,64}$/.test(name)), true);
      res.end(JSON.stringify({
        id: 'chatcmpl-tool-alias',
        object: 'chat.completion',
        created: 1,
        model: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
        choices: [{
          index: 0,
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'call-alias',
              type: 'function',
              function: { name: 'stripe_api_read', arguments: '{}' },
            }],
          },
          finish_reason: 'tool_calls',
        }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }));
      return;
    }
    res.end(JSON.stringify({
      id: 'chatcmpl-tool-alias-final',
      object: 'chat.completion',
      created: 2,
      model: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: '{"summary":"Leitura concluída pelo alias."}' },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
    }));
  });

  try {
    const called: string[] = [];
    const runtime = new MastraSupervisedModelAgentRuntime({
      providerId: 'deepinfra',
      modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
      baseUrl,
      maxOutputTokens: 256,
      requestTimeoutMs: 2_000,
      logicalModel: 'wandora-supervised-v1',
    });
    const prefix = 'mcp.app-gallery-stripe-919e758c-305d-4a7c-af02-2cea2577aeb4-c86944f4';
    const result = await runtime.executeAssignedTask({
      organizationId: ORG,
      employee: plannerInput().employee,
      task: { title: 'Consultar', description: 'Leia os dados.' },
      grounding: {
        officialFacts: [],
        houseRules: [],
        employeeGuidance: [],
        workContext: { title: 'Consultar', description: 'Leia os dados.' },
      },
      modelApiKey: 'synthetic-deepinfra-execution-key-0123456789',
      readTools: [
        {
          name: `${prefix}:stripe_api_details`,
          title: 'Stripe API Details',
          description: 'Detalhes read-only.',
          inputSchema: { type: 'object', properties: {}, additionalProperties: false },
          execute: async () => {
            called.push('details');
            return { details: true };
          },
        },
        {
          name: `${prefix}:stripe_api_read`,
          title: 'Stripe API Read',
          description: 'Leitura read-only.',
          inputSchema: { type: 'object', properties: {}, additionalProperties: false },
          execute: async () => {
            called.push('read');
            return { ok: true };
          },
        },
      ],
    });
    assert.equal(result.summary, 'Leitura concluída pelo alias.');
    assert.deepEqual(called, ['read']);
    assert.equal(requestsCount, 2);
  } finally {
    server.close();
  }
});

test('per-agent model selection uses the selected provider/model and requires the execution key', async () => {
  const requests: Array<{ authorization: string | undefined; body: Record<string, unknown> }> = [];
  const { server, baseUrl } = await listen(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests.push({
      authorization: req.headers.authorization,
      body: JSON.parse(raw) as Record<string, unknown>,
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-selected',
      object: 'chat.completion',
      created: 3,
      model: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: '{"summary":"Relato com modelo por agente."}' },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13 },
    }));
  });

  try {
    const selected = {
      providerId: 'deepinfra',
      modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214',
      baseUrl,
    };
    const runtime = new MastraSupervisedModelAgentRuntime(
      {
        providerId: 'deepinfra',
        modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1017',
        baseUrl: 'https://api.deepinfra.com/v1/openai',
        apiKey: 'synthetic-global-legacy-key-0123456789',
        maxOutputTokens: 256,
        requestTimeoutMs: 2_000,
        logicalModel: 'wandora-supervised-v1',
      },
      [selected],
    );
    const baseInput = {
      organizationId: ORG,
      employee: plannerInput().employee,
      task: { title: 'Relato', description: 'Gere o relato interno.' },
      grounding: {
        officialFacts: [],
        houseRules: [],
        employeeGuidance: [],
        workContext: { title: 'Relato', description: 'Gere o relato interno.' },
      },
      model: { providerId: 'deepinfra', modelId: 'deepseek-ai/DeepSeek-V4.1-Flash-1214' },
    };

    await assert.rejects(
      runtime.executeAssignedTask(baseInput),
      (error: unknown) => error instanceof Error && error.name === 'ModelCredentialUnavailableError',
    );
    assert.equal(requests.length, 0, 'per-agent selection must not fall back to the global key');

    const executionKey = 'synthetic-per-agent-key-0123456789abcdef';
    const result = await runtime.executeAssignedTask({ ...baseInput, modelApiKey: executionKey });
    assert.equal(result.summary, 'Relato com modelo por agente.');
    assert.deepEqual(result.usage, { inputTokens: 9, outputTokens: 4, cachedInputTokens: 0, totalTokens: 13 });
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.authorization, `Bearer ${executionKey}`);
    assert.equal(requests[0]!.body.model, 'deepseek-ai/DeepSeek-V4.1-Flash-1214');
    assert.equal(requests[0]!.body.reasoning_effort, 'none');
    assert.equal(JSON.stringify(requests[0]!.body).includes(executionKey), false);
  } finally {
    server.close();
  }
});
