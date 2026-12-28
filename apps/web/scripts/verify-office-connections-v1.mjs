import { readFile } from 'node:fs/promises';
import ts from 'typescript';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function expectRejects(promise, pattern, message) {
  let thrown = null;
  try {
    await promise;
  } catch (error) {
    thrown = error;
  }
  if (!(thrown instanceof Error) || !pattern.test(thrown.message)) throw new Error(message);
}

const ORG_A = '00000000-0000-0000-0000-0000000000a1';
const ORG_B = '00000000-0000-0000-0000-0000000000b1';

const shell = await readFile(new URL('../src/components/AppShell.tsx', import.meta.url), 'utf8');
const router = await readFile(new URL('../src/router.tsx', import.meta.url), 'utf8');
const page = await readFile(new URL('../src/pages/OfficePage.tsx', import.meta.url), 'utf8');
const helperSource = await readFile(new URL('../src/officeConnections.ts', import.meta.url), 'utf8');
const nginx = await readFile(new URL('../nginx.conf', import.meta.url), 'utf8');

assert(shell.includes('MEU ESCRITÓRIO'), 'office_sidebar_section_missing');
assert(shell.includes("to: '/office'"), 'office_sidebar_route_missing');
assert(shell.includes('Meu Escritório'), 'office_sidebar_label_missing');
assert(shell.includes('aria-label="Meu Escritório"'), 'office_sidebar_accessible_name_missing');
assert(router.includes("path: '/office'"), 'office_route_missing');
assert(router.includes('component: OfficePage'), 'office_page_component_missing');

for (const forbidden of ['method: \'POST\'', 'method: "POST"', 'method: \'PUT\'', 'method: "PUT"', 'method: \'PATCH\'', 'method: "PATCH"', 'method: \'DELETE\'', 'method: "DELETE"']) {
  assert(!helperSource.includes(forbidden), `office_connections_writes_forbidden:${forbidden}`);
}
for (const forbidden of ['<form', 'type="submit"', 'useMutation', 'authFetch(\'/api', 'fetch(\'/api']) {
  assert(!page.includes(forbidden), `office_connections_write_surface_forbidden:${forbidden}`);
}

const compiledHelper = ts.transpileModule(helperSource, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  },
}).outputText;
const helper = await import(
  `data:text/javascript;base64,${Buffer.from(compiledHelper).toString('base64')}`
);
const { loadOfficeConnections, normalizeOfficeConnections } = helper;

function jsonResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() { return body; },
  };
}

function payloadFor(orgId, state = 'not-configured') {
  return {
    company: { id: orgId, name: 'Empresa A', role: 'owner' },
    whatsapp: { state },
    email: { state: 'not-configured' },
    personalAssistant: { state: 'not-configured' },
    otherApps: { state: 'not-configured' },
  };
}

const calls = [];
const data = await loadOfficeConnections(async (url, init) => {
  calls.push({ url, method: init?.method ?? 'GET' });
  if (!url.includes(ORG_A) || url.includes(ORG_B)) throw new Error(`wrong_company_request:${url}`);
  return jsonResponse(200, payloadFor(ORG_A, 'simulated'));
}, ORG_A);
assert(calls.length === 1, 'office_connections_single_request_expected');
assert(calls[0]?.url === `/api/v1/organizations/${ORG_A}/office-connections`, 'office_connections_route_mismatch');
assert(calls[0]?.method === 'GET', 'office_connections_must_be_get');
assert(data.company.id === ORG_A, 'office_connections_company_mismatch');
assert(data.whatsapp.state === 'simulated', 'office_connections_whatsapp_state_missing');
assert(data.email.state === 'not-configured', 'office_connections_email_state_missing');
assert(data.personalAssistant.state === 'not-configured', 'office_connections_assistant_state_missing');
assert(data.otherApps.state === 'not-configured', 'office_connections_other_apps_state_missing');

await expectRejects(
  loadOfficeConnections(async () => jsonResponse(401, { error: 'unauthorized' }), ORG_A),
  /sessão expirou/i,
  'office_connections_401_must_fail_closed',
);
const forbiddenCalls = [];
await expectRejects(
  loadOfficeConnections(async (url, init) => {
    forbiddenCalls.push({ url, method: init?.method ?? 'GET' });
    return jsonResponse(403, { error: 'forbidden' });
  }, ORG_B),
  /acesso a esta empresa não está ativo/i,
  'office_connections_403_must_fail_closed',
);
assert(forbiddenCalls.length === 1 && forbiddenCalls[0]?.url.includes(ORG_B), 'office_connections_403_must_not_fan_out');
assert(!forbiddenCalls[0].url.includes(ORG_A), 'office_connections_403_must_not_request_other_company');

let mismatchThrown = false;
try {
  await loadOfficeConnections(async () => jsonResponse(200, payloadFor(ORG_B, 'simulated')), ORG_A);
} catch (error) {
  mismatchThrown = error instanceof Error && /não pertencem à empresa selecionada/i.test(error.message);
}
assert(mismatchThrown, 'office_connections_wrong_company_payload_must_fail_closed');

let invalidStateThrown = false;
try {
  normalizeOfficeConnections({
    ...payloadFor(ORG_A),
    whatsapp: { state: 'pretend-connected' },
  }, ORG_A);
} catch (error) {
  invalidStateThrown = error instanceof Error && /não pôde ser lido com segurança/i.test(error.message);
}
assert(invalidStateThrown, 'office_connections_unknown_state_must_fail_closed');

let missingCardThrown = false;
try {
  const missing = payloadFor(ORG_A);
  delete missing.otherApps;
  normalizeOfficeConnections(missing, ORG_A);
} catch (error) {
  missingCardThrown = error instanceof Error && /não pôde ser lido com segurança/i.test(error.message);
}
assert(missingCardThrown, 'office_connections_missing_card_must_fail_closed');

const connectedPayload = normalizeOfficeConnections(payloadFor(ORG_A, 'connected'), ORG_A);
assert(connectedPayload.whatsapp.state === 'connected', 'office_connections_connected_state_must_be_accepted');

for (const required of [
  'meu escritório · suas conexões',
  'SUAS CONEXÕES, NUM',
  'WHATSAPP DO DONO',
  'E-MAIL / GMAIL',
  'ASSISTENTE PESSOAL (EX.: MUSE)',
  'OUTROS APLICATIVOS DO PACOTE',
  'Abrir Conversas',
  'CONECTAR XXXX-XXXX',
  'APROVAR &lt;código&gt;',
  'RECUSAR &lt;código&gt;',
  'Ainda não configurado',
  'Modo simulado',
  'Conectado',
  'Não configurado',
  'Simulado',
  'Leitura primeiro',
  'Nenhum número real está vinculado',
  'Só o dono da empresa pode conectar ou revogar serviços',
  'esta tela nada é enviado',
  'Esta tela só informa: não conecta, não envia mensagens e não altera dados',
  'loadOfficeConnections(authFetch, activeOrganization!.id)',
  'to="/conversations"',
  'WhatsApp',
]) {
  assert(page.includes(required), `office_connections_required_copy_missing:${required}`);
}

for (const forbidden of [
  'contrato atual',
  'estado canônico',
  'idempotência',
  'snapshot',
  'reconciliação',
  'Aprovar e enviar',
  'Pagar',
  'Assinar',
  'métricas comerciais',
  'Sem dados fictícios',
]) {
  assert(!page.includes(forbidden), `office_connections_forbidden_term:${forbidden}`);
}

const bridge = /location ~ "\^\/api\/v1\/organizations\/\[0-9A-Fa-f\]\{8\}-\[0-9A-Fa-f\]\{4\}-\[0-9A-Fa-f\]\{4\}-\[0-9A-Fa-f\]\{4\}-\[0-9A-Fa-f\]\{12\}\/office-connections\$" \{([\s\S]*?)\n  \}/.exec(nginx)?.[1];
assert(Boolean(bridge), 'office_connections_bridge_missing');
assert(bridge.includes('proxy_pass http://wandora-core:8788;'), 'office_connections_core_proxy_missing');
assert(bridge.includes('proxy_set_header Authorization $http_authorization;'), 'office_connections_authorization_forwarding_missing');
assert(bridge.includes('proxy_set_header Cookie "";'), 'office_connections_cookie_stripping_missing');
assert(!bridge.includes('Idempotency-Key'), 'office_connections_get_bridge_must_not_forward_idempotency');
assert(nginx.includes('location /api/ {\n    return 404;\n  }'), 'office_connections_generic_api_boundary_not_closed');

console.log('WANDORA_WEB_OFFICE_CONNECTIONS_V1_OK');
