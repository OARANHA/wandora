import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ELUS360_ORIGIN,
  ELUS360_READ_TOOL_NAMES,
  ELUS360_WRITE_TOOL_NAMES,
  TOOL_CATALOG,
  TOOL_DEFINITIONS,
  executeElus360Tool,
} from '../.test-build/elus360.mjs';
import plugin from '../.test-build/worker.mjs';

const TOKEN = 'dsk_test_only';
const UUID = '123e4567-e89b-12d3-a456-426614174000';
const UUID2 = '223e4567-e89b-12d3-a456-426614174000';
const UUID3 = '323e4567-e89b-12d3-a456-426614174000';

function fakeFetch(payload, { contentType = 'application/json', status = 200 } = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    const body = contentType.includes('text/event-stream')
      ? `event: message\ndata: ${JSON.stringify(payload)}\n\n`
      : JSON.stringify(payload);
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (name) => (name === 'content-type' ? contentType : null) },
      text: async () => body,
    };
  };
  return { fetch, calls };
}

function rpcWith(structuredContent) {
  return { jsonrpc: '2.0', id: 1, result: { structuredContent } };
}

const READ_NAMES = [
  'elus360_count_conversations',
  'elus360_list_conversations',
  'elus360_get_conversation',
  'elus360_get_conversation_history',
  'elus360_count_leads',
  'elus360_list_leads',
  'elus360_list_human_cases',
  'elus360_get_human_case',
];
const WRITE_NAMES = [
  'elus360_assign_conversation',
  'elus360_create_task',
  'elus360_update_lead',
  'elus360_move_lead_stage',
];

test('catalogo exato: 8 leituras + 4 escritas supervisionadas, nenhuma financeira ou de mensagem', () => {
  assert.deepEqual([...ELUS360_READ_TOOL_NAMES], READ_NAMES);
  assert.deepEqual([...ELUS360_WRITE_TOOL_NAMES], WRITE_NAMES);
  assert.equal(TOOL_DEFINITIONS.length, 12);
  for (const tool of TOOL_DEFINITIONS) {
    assert.equal(tool.parametersSchema.type, 'object');
    assert.equal(tool.parametersSchema.additionalProperties, false);
    assert.ok(['read', 'write'].includes(tool.risk));
    assert.ok(!/finance|pagamento|comanda|cobranca|honorario|estorno|cancelar|send|whatsapp|publish/i.test(tool.name));
  }
  for (const name of WRITE_NAMES) {
    assert.equal(TOOL_CATALOG[name].risk, 'write');
    assert.ok(TOOL_CATALOG[name].description.includes('Requires owner approval'));
  }
});

test('tool desconhecida e recusada sem chamar o ELUS360', async () => {
  const { fetch, calls } = fakeFetch(rpcWith({}));
  await assert.rejects(
    executeElus360Tool('crm_send_whatsapp_message', {}, { fetch, token: TOKEN }),
    /Unknown ELUS360 tool/,
  );
  assert.equal(calls.length, 0);
});

test('chamada leva origem fixa, Accept json+SSE, Bearer e nome upstream da tabela fixa', async () => {
  const { fetch, calls } = fakeFetch(rpcWith({ total: 3, por_status: { open: 2, closed: 1 } }));
  const result = await executeElus360Tool('elus360_count_conversations', {}, { fetch, token: TOKEN });
  assert.deepEqual(result, { total: 3, por_status: { open: 2, closed: 1 } });
  assert.equal(calls[0].url, `${ELUS360_ORIGIN}/api/mcp`);
  assert.equal(calls[0].url, 'https://elus.wandora.com.br/api/mcp');
  assert.equal(calls[0].init.headers.Accept, 'application/json, text/event-stream');
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(calls[0].init.redirect, 'error');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.params.name, 'crm_count_conversations');
});

test('resposta SSE e conteudo texto JSON sao parseados', async () => {
  const { fetch } = fakeFetch(rpcWith({ total: 1 }), { contentType: 'text/event-stream' });
  const result = await executeElus360Tool('elus360_count_leads', {}, { fetch, token: TOKEN });
  assert.deepEqual(result, { total: 1 });

  const textFetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    text: async () => JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      result: { content: [{ type: 'text', text: JSON.stringify({ cases: [], open_count: 0 }) }] },
    }),
  });
  const cases = await executeElus360Tool('elus360_list_human_cases', {}, { fetch: textFetch, token: TOKEN });
  assert.deepEqual(cases, { cases: [], open_count: 0 });
});

test('historico: media assinada e ids pessoais nao atravessam e corpo e truncado', async () => {
  const { fetch } = fakeFetch(rpcWith({
    messages: [{
      id: 'm1',
      direction: 'inbound',
      type: 'image',
      body: 'x'.repeat(2000),
      media_url: 'https://internal.example/secret',
      media_signed_url: 'https://signed.example/secret?token=abc',
      media_mime: 'image/jpeg',
      media_status: 'ready',
      sent_via: 'whatsapp',
      sent_by_user_id: UUID,
      sent_at: '2026-12-26T05:00:00Z',
      status: 'received',
    }],
    cursor: null,
    has_more: false,
  }));
  const result = await executeElus360Tool(
    'elus360_get_conversation_history',
    { conversation_id: UUID },
    { fetch, token: TOKEN },
  );
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes('signed.example'));
  assert.ok(!serialized.includes('internal.example'));
  assert.ok(!serialized.includes(UUID));
  assert.equal(result.messages[0].body.length, 1000);
  assert.equal(result.messages[0].media_status, 'ready');
});

test('lista de conversas: sem contact_id e previa truncada em 160', async () => {
  const { fetch } = fakeFetch(rpcWith({
    conversations: [{
      id: UUID,
      contact_id: UUID,
      channel: 'whatsapp',
      status: 'open',
      assigned_to_user_id: UUID,
      assigned_to_user_name: 'Equipe',
      tags: ['novo'],
      queue_position: 2,
      last_message_preview: 'y'.repeat(500),
      last_message_at: '2026-12-26T05:00:00Z',
      unread_count: 1,
      is_group: false,
    }],
    cursor: 'abc',
    has_more: true,
  }));
  const result = await executeElus360Tool('elus360_list_conversations', {}, { fetch, token: TOKEN });
  assert.equal(result.conversations[0].last_message_preview.length, 160);
  assert.ok(!('contact_id' in result.conversations[0]));
  assert.ok(!('assigned_to_user_id' in result.conversations[0]));
  assert.equal(result.has_more, true);
});

test('leads: custom_fields, contact_id e campos fora da allowlist ficam fora', async () => {
  const { fetch } = fakeFetch(rpcWith({
    leads: [{
      id: UUID,
      contact_id: UUID,
      custom_fields: { cpf: '000', telefone: '5551' },
      title: 'Negocio',
      status: 'open',
      stage: { id: UUID, name: 'Novo' },
      owner_user_name: 'Equipe',
      tags: [],
      created_at: '2026-12-26T05:00:00Z',
    }],
    cursor: null,
    has_more: false,
  }));
  const result = await executeElus360Tool('elus360_list_leads', {}, { fetch, token: TOKEN });
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes('custom_fields'));
  assert.ok(!serialized.includes('telefone'));
  assert.equal(result.leads[0].stage_name, 'Novo');
});

test('tetos do adapter: limit, uuid e argumentos desconhecidos sao recusados antes da rede', async () => {
  const { fetch, calls } = fakeFetch(rpcWith({}));
  await assert.rejects(
    executeElus360Tool('elus360_list_conversations', { limit: 21 }, { fetch, token: TOKEN }),
    /limit/,
  );
  await assert.rejects(
    executeElus360Tool('elus360_get_conversation', { conversation_id: 'nao-e-uuid' }, { fetch, token: TOKEN }),
    /uuid/,
  );
  await assert.rejects(
    executeElus360Tool('elus360_count_leads', { contact_id: UUID }, { fetch, token: TOKEN }),
    /Unknown argument/,
  );
  assert.equal(calls.length, 0);
});

test('sem token e 401 sao erros normalizados sem vazar credencial', async () => {
  const { fetch, calls } = fakeFetch(rpcWith({}));
  await assert.rejects(
    executeElus360Tool('elus360_count_conversations', {}, { fetch }),
    (error) => error.code === 'missing-credential',
  );
  assert.equal(calls.length, 0);

  const denied = fakeFetch({ error: 'dsk_test_only vazou?' }, { status: 401 });
  await assert.rejects(
    executeElus360Tool('elus360_count_conversations', {}, { fetch: denied.fetch, token: TOKEN }),
    (error) => error.code === 'provider-unauthorized' && !error.message.includes('dsk_'),
  );
});

test('assign_conversation mapeia transfer/release e valida coerencia antes da rede', async () => {
  const { fetch, calls } = fakeFetch(rpcWith({
    assigned: true,
    conversation_id: UUID,
    assigned_to_user_id: UUID2,
    reason: 'transfer',
    idempotent: false,
  }));
  const result = await executeElus360Tool(
    'elus360_assign_conversation',
    { conversation_id: UUID, to_user_id: UUID2, reason: 'transfer' },
    { fetch, token: TOKEN },
  );
  assert.deepEqual(result, { assigned: true, conversation_id: UUID, reason: 'transfer', idempotent: false });
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.params.name, 'crm_assign_conversation');
  assert.deepEqual(sent.params.arguments, { conversation_id: UUID, to_user_id: UUID2, reason: 'transfer' });

  const release = fakeFetch(rpcWith({ assigned: true, conversation_id: UUID, reason: 'release', idempotent: true }));
  await executeElus360Tool(
    'elus360_assign_conversation',
    { conversation_id: UUID, reason: 'release' },
    { fetch: release.fetch, token: TOKEN },
  );
  assert.deepEqual(JSON.parse(release.calls[0].init.body).params.arguments, {
    conversation_id: UUID,
    to_user_id: null,
    reason: 'release',
  });

  await assert.rejects(
    executeElus360Tool('elus360_assign_conversation', { conversation_id: UUID, reason: 'release', to_user_id: UUID2 }, { fetch, token: TOKEN }),
    /release does not accept/,
  );
  await assert.rejects(
    executeElus360Tool('elus360_assign_conversation', { conversation_id: UUID, reason: 'transfer' }, { fetch, token: TOKEN }),
    /transfer requires/,
  );
});

test('create_task mapeia campos permitidos e projeta apenas dados seguros', async () => {
  const { fetch, calls } = fakeFetch(rpcWith({
    task: {
      id: UUID,
      title: 'Retornar ao cliente',
      description: 'detalhe interno',
      priority: 'high',
      status: 'pending',
      due_date: '2026-12-22T12:00:00-03:00',
      lead_id: UUID2,
      contact_id: UUID3,
      assigned_to: UUID3,
      created_by: UUID2,
    },
  }));
  const result = await executeElus360Tool(
    'elus360_create_task',
    {
      title: 'Retornar ao cliente',
      priority: 'high',
      due_date: '2026-12-22T12:00:00-03:00',
      lead_id: UUID2,
      assigned_to: UUID3,
    },
    { fetch, token: TOKEN },
  );
  assert.deepEqual(result, {
    id: UUID,
    title: 'Retornar ao cliente',
    priority: 'high',
    status: 'pending',
    due_date: '2026-12-22T12:00:00-03:00',
    lead_id: UUID2,
    has_assignee: true,
  });
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.params.name, 'crm_create_task');
  assert.equal(sent.params.arguments.lead_id, UUID2);
  await assert.rejects(
    executeElus360Tool('elus360_create_task', { title: 'x', due_date: '2026-12-22 12:00' }, { fetch, token: TOKEN }),
    /timezone offset/,
  );
});

test('update_lead aceita apenas campos comerciais limitados e recusa tags/custom_fields', async () => {
  const { fetch, calls } = fakeFetch(rpcWith({
    lead: {
      id: UUID,
      title: 'Negocio atualizado',
      status: 'open',
      stage: { id: UUID2, name: 'Negociacao' },
      owner_user_name: 'Equipe',
      value: 150000,
      contact_id: UUID3,
      custom_fields: { segredo: 'nao vaza' },
    },
  }));
  const result = await executeElus360Tool(
    'elus360_update_lead',
    {
      lead_id: UUID,
      title: 'Negocio atualizado',
      owner_user_id: UUID2,
      value_cents: 150000,
      tags_adicionar: ['vip'],
    },
    { fetch, token: TOKEN },
  );
  assert.equal(result.id, UUID);
  assert.equal(result.stage_name, 'Negociacao');
  assert.ok(!JSON.stringify(result).includes('segredo'));
  assert.ok(!('contact_id' in result));
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.params.name, 'crm_update_lead');
  assert.deepEqual(sent.params.arguments, {
    lead_id: UUID,
    title: 'Negocio atualizado',
    owner_user_id: UUID2,
    value_cents: 150000,
    tags_adicionar: ['vip'],
  });

  await assert.rejects(
    executeElus360Tool('elus360_update_lead', { lead_id: UUID, tags: ['apaga-tudo'] }, { fetch, token: TOKEN }),
    /Unknown argument: tags/,
  );
  await assert.rejects(
    executeElus360Tool('elus360_update_lead', { lead_id: UUID, custom_fields: { x: 'y' } }, { fetch, token: TOKEN }),
    /Unknown argument: custom_fields/,
  );
  await assert.rejects(
    executeElus360Tool('elus360_update_lead', { lead_id: UUID }, { fetch, token: TOKEN }),
    /At least one lead field/,
  );
});

test('move_lead_stage mapeia motivos e projeta o lead', async () => {
  const { fetch, calls } = fakeFetch(rpcWith({
    lead: { id: UUID, title: 'Negocio', status: 'lost', stage: { id: UUID2, name: 'Perdido' }, contact_id: UUID3 },
  }));
  const result = await executeElus360Tool(
    'elus360_move_lead_stage',
    { lead_id: UUID, to_stage_id: UUID2, lost_reason: 'price' },
    { fetch, token: TOKEN },
  );
  assert.equal(result.status, 'lost');
  assert.ok(!('contact_id' in result));
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.params.name, 'crm_move_lead_stage');
  assert.deepEqual(sent.params.arguments, { lead_id: UUID, to_stage_id: UUID2, lost_reason: 'price' });
});

test('worker registra as 12 tools no connector elus360 e audita escrita aprovada sem logar argumento', async () => {
  const registered = new Map();
  const logs = [];
  const fetches = [];
  const resolved = [];
  const fetch = async (url, init) => {
    fetches.push({ url, init });
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify(rpcWith({ assigned: true, conversation_id: UUID, reason: 'release', idempotent: false })),
    };
  };
  const ctx = {
    http: { fetch },
    activity: { log: async (entry) => { logs.push(entry); } },
    connectors: { register: (appSlug, name, fn) => registered.set(`${appSlug}:${name}`, fn) },
    config: { get: async (companyId) => {
      assert.equal(companyId, 'company-test');
      return { bridgeToken: { type: 'secret_ref', secretId: 'secret-test' } };
    } },
    secrets: { resolve: async (ref, options) => {
      resolved.push({ ref, options });
      return TOKEN;
    } },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  };
  await plugin.definition.setup(ctx);
  assert.equal(registered.size, 12);
  for (const tool of TOOL_DEFINITIONS) assert.ok(registered.has(`elus360:${tool.name}`));

  const runCtx = {
    companyId: 'company-test',
    agentId: 'agent-test',
    runId: 'run-test',
    projectId: '',
    connection: {
      id: 'conn-test',
      appSlug: 'elus360',
      methodKey: 'bridge',
      grantId: 'grant-test',
    },
  };
  const handler = registered.get('elus360:elus360_assign_conversation');
  const response = await handler({ conversation_id: UUID, reason: 'release' }, runCtx);
  assert.equal(response.data.assigned, true);
  assert.equal(JSON.parse(response.content).reason, 'release');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].companyId, 'company-test');
  assert.equal(logs[0].metadata.tool, 'elus360_assign_conversation');
  assert.ok(!JSON.stringify(logs[0]).includes(TOKEN));
  assert.ok(!JSON.stringify(logs[0]).includes(UUID));
  assert.equal(resolved.length, 1);
  assert.deepEqual(resolved[0].ref, { type: 'secret_ref', secretId: 'secret-test' });
  assert.deepEqual(resolved[0].options, { companyId: 'company-test', configPath: 'bridgeToken' });
  assert.ok(!fetches[0].url.includes(TOKEN));
  assert.ok(!String(fetches[0].init.body).includes(TOKEN));
  assert.equal(fetches[0].init.headers.Authorization, `Bearer ${TOKEN}`);

  const readHandler = registered.get('elus360:elus360_count_conversations');
  ctx.config.get = async () => ({});
  await assert.rejects(
    readHandler({}, runCtx),
    /elus360_missing-credential/,
  );
  assert.equal(logs.length, 1);

  ctx.config.get = async () => ({ bridgeToken: 'not-a-secret-ref-uuid' });
  await assert.rejects(
    readHandler({}, runCtx),
    /elus360_missing-credential/,
  );
  assert.equal(logs.length, 1);
  assert.ok(!JSON.stringify(logs).includes(TOKEN));
});
