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

const helperSource = await readFile(new URL('../src/ownerConsole.ts', import.meta.url), 'utf8');
const dashboard = await readFile(new URL('../src/pages/DashboardPage.tsx', import.meta.url), 'utf8');
const nginx = await readFile(new URL('../nginx.conf', import.meta.url), 'utf8');

for (const forbidden of ['method: \'POST\'', 'method: "POST"', 'method: \'PUT\'', 'method: \'PATCH\'', 'method: \'DELETE\'']) {
  assert(!helperSource.includes(forbidden), `owner_console_writes_forbidden:${forbidden}`);
}
assert(!dashboard.includes('type="submit"'), 'owner_console_form_submit_forbidden');
assert(!/onClick=\{\(\) => [^}]*mutate/.test(dashboard), 'owner_console_write_mutation_forbidden');

const compiledHelper = ts.transpileModule(helperSource, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  },
}).outputText;
const helper = await import(
  `data:text/javascript;base64,${Buffer.from(compiledHelper).toString('base64')}`
);
const { loadOwnerConsole, normalizeOwnerConsole } = helper;

function jsonResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() { return body; },
  };
}

function payloadFor(orgId, label) {
  return {
    company: { id: orgId, name: `Empresa ${label}`, role: 'owner' },
    employees: [{
      id: `30000000-0000-0000-0000-0000000000${label.toLowerCase()}1`,
      name: `Ana ${label}`,
      role: 'commercial-assistant',
      status: 'active',
      autonomy: 'supervised',
      approvalRequiredFor: [
        'discount',
        'special-price',
        'delivery-deadline',
        'payment-terms',
        'contractual',
      ],
      mailbox: { state: 'simulated', address: `ana-${label.toLowerCase()}@simulado.wandora.invalid` },
    }],
    recentWork: [{
      id: `40000000-0000-0000-0000-0000000000${label.toLowerCase()}1`,
      employeeId: `30000000-0000-0000-0000-0000000000${label.toLowerCase()}1`,
      employeeName: `Ana ${label}`,
      title: `Trabalho ${label}`,
      state: 'review-ready',
      result: { summary: `Resumo ${label}` },
      updatedAt: '2026-12-28T12:00:00.000Z',
    }],
    pendingApprovals: [{
      workItemId: `50000000-0000-0000-0000-0000000000${label.toLowerCase()}1`,
      employeeName: `Ana ${label}`,
      contactLabel: `Cliente ${label}`,
      proposalSummary: `Resposta ${label}`,
      updatedAt: '2026-12-28T12:00:00.000Z',
    }],
    plan: { state: 'not-configured' },
    ownerWhatsappChannel: { state: 'simulated' },
  };
}

const calls = [];
const data = await loadOwnerConsole(async (url, init) => {
  calls.push({ url, method: init?.method ?? 'GET' });
  if (!url.includes(ORG_A) || url.includes(ORG_B)) throw new Error(`wrong_company_request:${url}`);
  return jsonResponse(200, payloadFor(ORG_A, 'A'));
}, ORG_A);
assert(calls.length === 1, 'owner_console_single_request_expected');
assert(calls[0]?.url === `/api/v1/organizations/${ORG_A}/owner-console`, 'owner_console_route_mismatch');
assert(calls[0]?.method === 'GET', 'owner_console_must_be_get');
assert(data.company.id === ORG_A, 'owner_console_company_mismatch');
assert(data.employees.length === 1 && data.employees[0]?.name === 'Ana A', 'owner_console_employee_missing');
assert(data.recentWork.length === 1 && data.recentWork[0]?.title === 'Trabalho A', 'owner_console_work_missing');
assert(data.pendingApprovals.length === 1 && data.pendingApprovals[0]?.contactLabel === 'Cliente A', 'owner_console_approval_missing');
assert(data.plan.state === 'not-configured', 'owner_console_plan_must_fail_closed');
assert(data.employees[0]?.approvalRequiredFor?.length === 5, 'owner_console_approval_requirements_missing');
assert(data.employees[0]?.mailbox?.state === 'simulated', 'owner_console_mailbox_state_missing');
assert(data.ownerWhatsappChannel.state === 'simulated', 'owner_console_channel_state_missing');
assert(!JSON.stringify(data).includes('Empresa B'), 'owner_console_cross_company_leak');

await expectRejects(
  loadOwnerConsole(async () => jsonResponse(401, { error: 'unauthorized' }), ORG_A),
  /sessão expirou/i,
  'owner_console_401_must_fail_closed',
);
const forbiddenCalls = [];
await expectRejects(
  loadOwnerConsole(async (url, init) => {
    forbiddenCalls.push({ url, method: init?.method ?? 'GET' });
    return jsonResponse(403, { error: 'forbidden' });
  }, ORG_B),
  /acesso a esta empresa não está ativo/i,
  'owner_console_403_must_fail_closed',
);
assert(forbiddenCalls.length === 1 && forbiddenCalls[0]?.url.includes(ORG_B), 'owner_console_403_must_not_fan_out');
assert(!forbiddenCalls[0].url.includes(ORG_A), 'owner_console_403_must_not_request_other_company');

let mismatchThrown = false;
try {
  await loadOwnerConsole(async () => jsonResponse(200, payloadFor(ORG_B, 'B')), ORG_A);
} catch (error) {
  mismatchThrown = error instanceof Error && /não pertencem à empresa selecionada/i.test(error.message);
}
assert(mismatchThrown, 'owner_console_wrong_company_payload_must_fail_closed');

const malformedPlan = normalizeOwnerConsole({ ...payloadFor(ORG_A, 'A'), plan: { state: 'real-plan' } }, ORG_A);
assert(malformedPlan.plan.state === 'unavailable', 'owner_console_unknown_plan_must_fail_closed');
const activePlan = normalizeOwnerConsole({ ...payloadFor(ORG_A, 'A'), plan: { state: 'active' } }, ORG_A);
assert(activePlan.plan.state === 'active', 'owner_console_active_plan_must_be_accepted');
const unavailablePlan = normalizeOwnerConsole({ ...payloadFor(ORG_A, 'A'), plan: { state: 'unavailable' } }, ORG_A);
assert(unavailablePlan.plan.state === 'unavailable', 'owner_console_unavailable_plan_must_be_accepted');
const inactivePlan = normalizeOwnerConsole({ ...payloadFor(ORG_A, 'A'), plan: { state: 'inactive' } }, ORG_A);
assert(inactivePlan.plan.state === 'inactive', 'owner_console_inactive_plan_must_be_accepted');

const missingServices = normalizeOwnerConsole({
  ...payloadFor(ORG_A, 'A'),
  employees: [{
    ...payloadFor(ORG_A, 'A').employees[0],
    approvalRequiredFor: undefined,
    mailbox: undefined,
  }],
  ownerWhatsappChannel: undefined,
}, ORG_A);
assert(missingServices.employees[0]?.approvalRequiredFor === null, 'owner_console_approval_missing_must_fail_closed');
assert(missingServices.employees[0]?.mailbox.state === 'unavailable', 'owner_console_mailbox_missing_must_fail_closed');
assert(missingServices.ownerWhatsappChannel.state === 'unavailable', 'owner_console_channel_missing_must_fail_closed');

const invalidServices = normalizeOwnerConsole({
  ...payloadFor(ORG_A, 'A'),
  employees: [{
    ...payloadFor(ORG_A, 'A').employees[0],
    approvalRequiredFor: ['discount', 'invented-commitment'],
    mailbox: { state: 'active', address: 'ana@example.com' },
  }],
  ownerWhatsappChannel: { state: 'connected' },
}, ORG_A);
assert(invalidServices.employees[0]?.approvalRequiredFor === null, 'owner_console_unknown_approval_must_fail_closed');
assert(invalidServices.employees[0]?.mailbox.state === 'unavailable', 'owner_console_real_mailbox_must_fail_closed');
assert(invalidServices.employees[0]?.mailbox.address === null, 'owner_console_real_mailbox_address_leak');
assert(invalidServices.ownerWhatsappChannel.state === 'unavailable', 'owner_console_connected_channel_must_fail_closed');

const simulatedRealDomain = normalizeOwnerConsole({
  ...payloadFor(ORG_A, 'A'),
  employees: [{
    ...payloadFor(ORG_A, 'A').employees[0],
    mailbox: { state: 'simulated', address: 'ana@example.com' },
  }],
}, ORG_A);
assert(simulatedRealDomain.employees[0]?.mailbox.state === 'unavailable', 'owner_console_simulated_real_domain_must_fail_closed');
assert(!JSON.stringify(simulatedRealDomain).includes('ana@example.com'), 'owner_console_real_domain_leak');

const auxiliaryDropped = normalizeOwnerConsole({
  ...payloadFor(ORG_A, 'A'),
  employees: [
    ...payloadFor(ORG_A, 'A').employees,
    {
      id: '30000000-0000-0000-0000-0000000000c1',
      name: 'Auxiliar interno',
      role: 'auxiliary',
      status: 'active',
      autonomy: 'supervised',
      approvalRequiredFor: [],
      mailbox: { state: 'not-configured', address: null },
    },
  ],
}, ORG_A);
assert(auxiliaryDropped.employees.length === 1, 'owner_console_auxiliary_must_not_appear');
assert(!JSON.stringify(auxiliaryDropped).includes('Auxiliar interno'), 'owner_console_auxiliary_leak');

const cleaned = normalizeOwnerConsole({
  ...payloadFor(ORG_A, 'A'),
  recentWork: [...payloadFor(ORG_A, 'A').recentWork, payloadFor(ORG_B, 'B').recentWork[0]],
  pendingApprovals: [...payloadFor(ORG_A, 'A').pendingApprovals, {
    ...payloadFor(ORG_B, 'B').pendingApprovals[0],
    workItemId: payloadFor(ORG_A, 'A').pendingApprovals[0].workItemId,
  }],
}, ORG_A);
assert(cleaned.employees.length === 1 && cleaned.employees[0]?.name === 'Ana A', 'owner_console_employee_contract_mismatch');
assert(cleaned.recentWork.length === 1 && cleaned.recentWork[0]?.title === 'Trabalho A', 'owner_console_work_scope_filter_missing');
assert(!JSON.stringify(cleaned.recentWork).includes('Trabalho B'), 'owner_console_work_cross_company_leak');
assert(cleaned.pendingApprovals.length <= 20, 'owner_console_approval_bounds_missing');

for (const required of [
  'painel do dono · somente leitura',
  'minha funcionária',
  'Trabalhando',
  'Pausada',
  'o que ela pode fazer',
  'o que ela não faz sem sua aprovação',
  'Dar desconto',
  'Fechar preço especial',
  'Prometer prazo de entrega',
  'Definir condição de pagamento',
  'Assumir compromisso contratual',
  'Em preparação',
  'e-mail da funcionária',
  'canal do dono no WhatsApp',
  'planSummaryLabel(data.plan.state)',
  'o que ela fez',
  'aprovações pendentes',
  'plano e ELUS360',
  'AINDA NÃO INFORMADO.',
  'ELUS360 ATIVO.',
  'ELUS360 DESATIVADO.',
  'ELUS360 está desativado nesta empresa',
  'ELUS360 está ativo nesta empresa',
  'O sistema ainda não guarda nem envia para este painel qual plano foi contratado nem se o ELUS360 está incluído',
  'não envia mensagens, não altera dados e não faz cobranças',
  'nenhum envio real é feito aqui',
  'não há valor de plano, botão de cobrança ou de pagamento nesta tela',
  'Visão somente leitura.',
  'workResultPlainText(latestWork.result.summary',
  'loadOwnerConsole(authFetch, activeOrganization!.id)',
]) {
  assert(dashboard.includes(required), `owner_console_required_copy_missing:${required}`);
}

assert((dashboard.match(/Em preparação/g) ?? []).length >= 2, 'owner_console_services_preparing_label_missing');
assert(!dashboard.toLowerCase().includes('auxiliar'), 'owner_console_auxiliary_section_forbidden');
assert(!dashboard.includes('>Conectado<'), 'owner_console_connected_label_forbidden');

for (const forbidden of [
  'contrato atual',
  'estado canônico',
  'idempotência',
  'snapshot',
  'reconciliação',
  'Aprovar e enviar',
  'Aprovar e gravar',
  'Pagar',
  'Assinar',
  'métricas comerciais',
  'Sem dados fictícios',
]) {
  assert(!dashboard.includes(forbidden), `owner_console_forbidden_term:${forbidden}`);
}

const bridge = /location ~ "\^\/api\/v1\/organizations\/\[0-9A-Fa-f\]\{8\}-\[0-9A-Fa-f\]\{4\}-\[0-9A-Fa-f\]\{4\}-\[0-9A-Fa-f\]\{4\}-\[0-9A-Fa-f\]\{12\}\/owner-console\$" \{([\s\S]*?)\n  \}/.exec(nginx)?.[1];
assert(Boolean(bridge), 'owner_console_bridge_missing');
assert(bridge.includes('proxy_set_header Authorization $http_authorization;'), 'owner_console_authorization_forwarding_missing');
assert(bridge.includes('proxy_set_header Cookie "";'), 'owner_console_cookie_stripping_missing');
assert(!bridge.includes('Idempotency-Key'), 'owner_console_get_bridge_must_not_forward_idempotency');
assert(nginx.includes('location /api/ {\n    return 404;\n  }'), 'owner_console_generic_api_boundary_not_closed');

console.log('WANDORA_WEB_OWNER_CONSOLE_V1_OK');
