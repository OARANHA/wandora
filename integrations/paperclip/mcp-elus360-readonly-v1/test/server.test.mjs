import assert from 'node:assert/strict';
import test from 'node:test';

import {
  TOOL_DEFINITIONS,
  executeElus360Tool,
  handleMessage,
} from '../server.mjs';

const ENV = { ELUS360_BRIDGE_TOKEN: 'dsk_test_only' };
const UUID = '123e4567-e89b-12d3-a456-426614174000';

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

test('catalogo exato: 8 tools read-only, nenhuma de escrita', () => {
  assert.equal(TOOL_DEFINITIONS.length, 8);
  for (const tool of TOOL_DEFINITIONS) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.match(tool.name, /^elus360_(count|list|get)_/);
  }
});

test('tool desconhecida e recusada sem chamar o ELUS360', async () => {
  const { fetch, calls } = fakeFetch(rpcWith({}));
  await assert.rejects(
    executeElus360Tool('crm_send_whatsapp_message', {}, { fetch, env: ENV }),
    /Unknown ELUS360 tool/,
  );
  assert.equal(calls.length, 0);
});

test('chamada leva Accept json+SSE, Bearer e nome upstream da tabela fixa', async () => {
  const { fetch, calls } = fakeFetch(rpcWith({ total: 3, por_status: { open: 2, closed: 1 } }));
  const result = await executeElus360Tool('elus360_count_conversations', {}, { fetch, env: ENV });
  assert.deepEqual(result, { total: 3, por_status: { open: 2, closed: 1 } });
  assert.equal(calls[0].url, 'https://elus.wandora.com.br/api/mcp');
  assert.equal(calls[0].init.headers.Accept, 'application/json, text/event-stream');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer dsk_test_only');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.params.name, 'crm_count_conversations');
});

test('resposta SSE e parseada', async () => {
  const { fetch } = fakeFetch(rpcWith({ total: 1 }), { contentType: 'text/event-stream' });
  const result = await executeElus360Tool('elus360_count_leads', {}, { fetch, env: ENV });
  assert.deepEqual(result, { total: 1 });
});

test('historico: media assinada nao atravessa e corpo e truncado', async () => {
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
    { fetch, env: ENV },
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
  const result = await executeElus360Tool('elus360_list_conversations', {}, { fetch, env: ENV });
  assert.equal(result.conversations[0].last_message_preview.length, 160);
  assert.ok(!('contact_id' in result.conversations[0]));
  assert.ok(!('assigned_to_user_id' in result.conversations[0]));
  assert.equal(result.has_more, true);
});

test('leads: custom_fields e contact_id ficam fora', async () => {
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
  const result = await executeElus360Tool('elus360_list_leads', {}, { fetch, env: ENV });
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes('custom_fields'));
  assert.ok(!serialized.includes('telefone'));
  assert.equal(result.leads[0].stage_name, 'Novo');
});

test('tetos do adapter: limit e uuid invalidos sao recusados antes da rede', async () => {
  const { fetch, calls } = fakeFetch(rpcWith({}));
  await assert.rejects(
    executeElus360Tool('elus360_list_conversations', { limit: 21 }, { fetch, env: ENV }),
    /limit/,
  );
  await assert.rejects(
    executeElus360Tool('elus360_get_conversation', { conversation_id: 'nao-e-uuid' }, { fetch, env: ENV }),
    /uuid/,
  );
  await assert.rejects(
    executeElus360Tool('elus360_count_leads', { contact_id: UUID }, { fetch, env: ENV }),
    /Unknown argument/,
  );
  assert.equal(calls.length, 0);
});

test('sem token: erro normalizado, sem rede', async () => {
  const { fetch, calls } = fakeFetch(rpcWith({}));
  await assert.rejects(
    executeElus360Tool('elus360_count_conversations', {}, { fetch, env: {} }),
    (error) => error.code === 'missing-credential',
  );
  assert.equal(calls.length, 0);
});

test('401 vira provider-unauthorized sem vazar corpo nem token', async () => {
  const { fetch } = fakeFetch({ error: 'dsk_test_only vazou?' }, { status: 401 });
  await assert.rejects(
    executeElus360Tool('elus360_count_conversations', {}, { fetch, env: ENV }),
    (error) => error.code === 'provider-unauthorized' && !error.message.includes('dsk_'),
  );
});

test('stdio: initialize, tools/list e tools/call', async () => {
  const { fetch } = fakeFetch(rpcWith({ cases: [], open_count: 0 }));
  const init = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize' }, { fetch, env: ENV });
  assert.equal(init.result.serverInfo.name, 'wandora-elus360-readonly');
  const list = await handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { fetch, env: ENV });
  assert.equal(list.result.tools.length, 8);
  const call = await handleMessage(
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'elus360_list_human_cases', arguments: {} } },
    { fetch, env: ENV },
  );
  assert.deepEqual(call.result.structuredContent.data, { cases: [], open_count: 0 });
});
