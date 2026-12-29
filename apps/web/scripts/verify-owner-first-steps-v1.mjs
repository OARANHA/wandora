import { readFile } from 'node:fs/promises';
import ts from 'typescript';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const ORG_A = '00000000-0000-0000-4000-8000-0000000000a1';
const ORG_B = '00000000-0000-0000-4000-8000-0000000000b1';
const EMP_A = '30000000-0000-0000-4000-8000-0000000000a1';
const EMP_B = '30000000-0000-0000-4000-8000-0000000000b1';

const helperSource = await readFile(new URL('../src/ownerFirstSteps.ts', import.meta.url), 'utf8');
const card = await readFile(new URL('../src/components/OwnerFirstStepsCard.tsx', import.meta.url), 'utf8');
const dashboard = await readFile(new URL('../src/pages/DashboardPage.tsx', import.meta.url), 'utf8');
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

const compiled = ts.transpileModule(helperSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const helper = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const {
  buildOwnerFirstSteps,
  normalizeFirstStepsProfile,
  normalizeFirstStepsEmployees,
  loadFirstStepsProfile,
  loadFirstStepsEmployees,
} = helper;

// ---- Leituras: mesmas rotas existentes, GET, fail-closed ----
assert(!helperSource.includes("method: 'POST'"), 'first_steps_helper_writes_forbidden');
assert(!helperSource.includes("method: 'PUT'"), 'first_steps_helper_writes_forbidden');
assert(!helperSource.includes("method: 'PATCH'"), 'first_steps_helper_writes_forbidden');
assert(!helperSource.includes("method: 'DELETE'"), 'first_steps_helper_writes_forbidden');

function jsonResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() { return body; },
  };
}

// profile: pronto somente com organizationId exato e completedAt legível
assert(normalizeFirstStepsProfile({ profile: { organizationId: ORG_A, completedAt: '2026-12-28T12:00:00.000Z' } }, ORG_A) === 'ready', 'profile_ready_expected');
assert(normalizeFirstStepsProfile({ profile: null }, ORG_A) === 'missing', 'profile_missing_expected');
for (const [payload, label] of [
  [{ profile: { organizationId: ORG_B, completedAt: '2026-12-28T12:00:00.000Z' } }, 'wrong_company'],
  [{ profile: { organizationId: ORG_A } }, 'missing_completed_at'],
  [{}, 'missing_profile_key'],
  [null, 'not_object'],
  [{ profile: { organizationId: ORG_A, completedAt: 'nao-e-data' } }, 'invalid_completed_at'],
]) {
  let threw = false;
  try { normalizeFirstStepsProfile(payload, ORG_A); } catch { threw = true; }
  assert(threw, `profile_malformed_must_fail_closed:${label}`);
}

// digital-employees: estado de trabalho precisa ser booleano; auxiliares internos não aparecem
const normalizedEmployees = normalizeFirstStepsEmployees({
  items: [
    { id: EMP_A, name: 'Ana', role: 'commercial-assistant', status: 'active', autonomy: 'supervised', activation: { available: true, state: 'active' }, work: { available: true, state: 'available' } },
    { id: '30000000-0000-0000-4000-8000-0000000000c1', name: 'Auxiliar interno', role: 'auxiliary', status: 'active', work: { available: true } },
  ],
});
assert(normalizedEmployees.length === 1 && normalizedEmployees[0].id === EMP_A, 'auxiliary_must_not_appear_in_first_steps');
assert(normalizedEmployees[0].workAvailable === true && normalizedEmployees[0].status === 'active', 'employee_work_flag_missing');

for (const [payload, label] of [
  [{ items: 'nao-e-lista' }, 'items_not_array'],
  [{ items: [{ id: EMP_A, name: 'Ana', status: 'active' }] }, 'work_missing'],
  [{ items: [{ id: EMP_A, name: 'Ana', status: 'ligada', work: { available: true } }] }, 'unknown_status'],
  [{ items: [{ id: '', name: 'Ana', status: 'active', work: { available: true } }] }, 'missing_id'],
  [null, 'not_object'],
]) {
  let threw = false;
  try { normalizeFirstStepsEmployees(payload); } catch { threw = true; }
  assert(threw, `employees_malformed_must_fail_closed:${label}`);
}

const profileCalls = [];
assert(await loadFirstStepsProfile(async (url, init) => {
  profileCalls.push({ url, method: init?.method ?? 'GET' });
  return jsonResponse(200, { profile: { organizationId: ORG_A, completedAt: '2026-12-28T12:00:00.000Z' } });
}, ORG_A) === 'ready', 'load_profile_ready_expected');
assert(profileCalls.length === 1 && profileCalls[0].url === `/api/v1/organizations/${ORG_A}/profile` && profileCalls[0].method === 'GET', 'load_profile_route_mismatch');
assert(await loadFirstStepsProfile(async () => jsonResponse(403, { error: 'forbidden' }), ORG_A) === 'forbidden', 'load_profile_403_forbidden_expected');
assert(await loadFirstStepsProfile(async () => jsonResponse(404, { error: 'not-found' }), ORG_A) === 'missing', 'load_profile_404_missing_expected');
let profileRejected = false;
try { await loadFirstStepsProfile(async () => jsonResponse(503, { error: 'unavailable' }), ORG_A); } catch { profileRejected = true; }
assert(profileRejected, 'load_profile_503_must_throw_unavailable');

const employeeCalls = [];
const loadedEmployees = await loadFirstStepsEmployees(async (url, init) => {
  employeeCalls.push({ url, method: init?.method ?? 'GET' });
  return jsonResponse(200, { items: [{ id: EMP_A, name: 'Ana', role: 'commercial-assistant', status: 'paused', work: { available: false } }], hire: { state: 'already-hired' } });
}, ORG_A);
assert(employeeCalls.length === 1 && employeeCalls[0].url === `/api/v1/organizations/${ORG_A}/digital-employees` && employeeCalls[0].method === 'GET', 'load_employees_route_mismatch');
assert(loadedEmployees.length === 1 && loadedEmployees[0].workAvailable === false, 'load_employees_work_flag_mismatch');

// ---- Construtor: estado honesto, nunca "pronto" sem evidência ----
const EMPLOYEE_ACTIVE = {
  id: EMP_A, name: 'Ana', role: 'commercial-assistant', status: 'active', autonomy: 'supervised',
  approvalRequiredFor: [], mailbox: { state: 'not-configured', address: null },
};

function input(overrides = {}) {
  return {
    role: 'owner',
    employees: [EMPLOYEE_ACTIVE],
    pendingApprovalsCount: 0,
    profile: 'ready',
    officeConnections: { state: 'ready', whatsapp: 'connected' },
    talkToAna: { state: 'ready', employees: [{ id: EMP_A, name: 'Ana', status: 'active', workAvailable: true }] },
    ...overrides,
  };
}
function byKey(result, key) {
  return result.steps.find((step) => step.key === key);
}

// Caso realista de hoje: sem funcionária, sem perfil, WhatsApp não configurado, e-mail não configurado.
const early = buildOwnerFirstSteps(input({
  employees: [],
  profile: 'missing',
  officeConnections: { state: 'ready', whatsapp: 'not-configured' },
  talkToAna: { state: 'ready', employees: [] },
}));
assert(early.steps.length === 7, 'first_steps_must_have_seven_steps');
assert(byKey(early, 'company-profile').status === 'pendente', 'missing_profile_must_be_pending');
assert(byKey(early, 'employee-hired').status === 'pendente', 'no_employee_must_be_pending');
assert(byKey(early, 'employee-active').status === 'pendente', 'no_employee_active_must_be_pending');
assert(byKey(early, 'talk-to-ana').status === 'pendente', 'no_employee_talk_must_be_pending');
assert(byKey(early, 'owner-whatsapp').status === 'pendente', 'whatsapp_not_configured_must_be_pending');
assert(byKey(early, 'employee-email').status === 'pendente', 'email_not_configured_must_be_pending');
assert(byKey(early, 'pending-approvals').status === 'pronto', 'zero_pending_approvals_is_ready');
assert(early.counts.pronto === 1 && early.counts.pendente === 6 && early.counts.indisponivel === 0, 'early_counts_mismatch');
assert(early.allReady === false, 'early_must_not_be_all_ready');
assert(/1 de 7 passos prontos/.test(early.summary), 'early_summary_must_show_counts');
assert(!/Tudo pronto/.test(early.summary), 'early_summary_must_not_claim_all_ready');

// Simulado não é conectado; caixa simulada não é caixa real.
const simulated = buildOwnerFirstSteps(input({
  employees: [{ ...EMPLOYEE_ACTIVE, mailbox: { state: 'simulated', address: 'ana@simulado.wandora.invalid' } }],
  officeConnections: { state: 'ready', whatsapp: 'simulated' },
}));
assert(byKey(simulated, 'owner-whatsapp').status === 'pendente' && /teste/i.test(byKey(simulated, 'owner-whatsapp').detail), 'simulated_whatsapp_must_be_pending_test');
assert(byKey(simulated, 'employee-email').status === 'pendente' && /teste/i.test(byKey(simulated, 'employee-email').detail), 'simulated_mailbox_must_be_pending_test');
assert(simulated.counts.pronto === 5 && simulated.counts.pendente === 2, 'simulated_counts_mismatch');
assert(simulated.allReady === false, 'simulated_must_not_be_all_ready');

// Funcionária pausada: contratada pronta, ativa pendente, falar com a Ana depende da admissão real.
const paused = buildOwnerFirstSteps(input({
  employees: [{ ...EMPLOYEE_ACTIVE, status: 'paused' }],
  talkToAna: { state: 'ready', employees: [{ id: EMP_A, name: 'Ana', status: 'paused', workAvailable: false }] },
}));
assert(byKey(paused, 'employee-hired').status === 'pronto', 'hired_employee_must_be_ready');
assert(byKey(paused, 'employee-active').status === 'pendente', 'paused_employee_must_be_pending');
assert(byKey(paused, 'talk-to-ana').status === 'pendente', 'work_unavailable_must_be_pending');

// Leituras que falharam nunca viram "pronto".
const partial = buildOwnerFirstSteps(input({
  employees: [{ ...EMPLOYEE_ACTIVE, mailbox: { state: 'unavailable', address: null } }],
  profile: 'unavailable',
  officeConnections: { state: 'unavailable' },
  talkToAna: { state: 'unavailable' },
  pendingApprovalsCount: 2,
}));
for (const key of ['company-profile', 'owner-whatsapp', 'employee-email', 'talk-to-ana']) {
  assert(byKey(partial, key).status === 'indisponivel', `unavailable_source_must_be_indisponivel:${key}`);
  assert(!/^pronto$/i.test(byKey(partial, key).detail), `unavailable_source_detail_must_not_claim_ready:${key}`);
}
assert(byKey(partial, 'pending-approvals').status === 'pendente' && /2/.test(byKey(partial, 'pending-approvals').detail), 'pending_approvals_must_be_pending_with_count');
assert(partial.counts.indisponivel === 4, 'partial_indisponivel_count_mismatch');
assert(partial.allReady === false, 'partial_must_not_be_all_ready');
assert(/sem confirmação/.test(partial.summary), 'partial_summary_must_mention_unconfirmed');

// Leitura da equipe indisponível: nenhum passo de funcionária vira "pendente" nem "pronto".
const employeesUnavailable = buildOwnerFirstSteps(input({
  employees: null,
  profile: 'missing',
  officeConnections: { state: 'ready', whatsapp: 'not-configured' },
  talkToAna: { state: 'unavailable', employees: [] },
}));
for (const key of ['employee-hired', 'employee-active', 'employee-email', 'talk-to-ana']) {
  assert(byKey(employeesUnavailable, key).status === 'indisponivel', `unknown_employees_must_be_indisponivel:${key}`);
}
assert(byKey(employeesUnavailable, 'pending-approvals').status === 'pronto', 'unknown_employees_must_not_hide_approvals_step');
assert(employeesUnavailable.counts.pronto === 1 && employeesUnavailable.counts.indisponivel === 4, 'unknown_employees_counts_mismatch');

// Membro: não vê dados cadastrais nem ativa; nada é marcado pronto por isso.
const member = buildOwnerFirstSteps(input({ role: 'member', profile: 'forbidden', employees: [{ ...EMPLOYEE_ACTIVE, status: 'paused' }] }));
assert(byKey(member, 'company-profile').status === 'indisponivel', 'member_profile_forbidden_must_be_indisponivel');
assert(byKey(member, 'employee-active').status === 'pendente' && /dono ou administrador/.test(byKey(member, 'employee-active').detail), 'member_activation_detail_must_name_role');
assert(byKey(member, 'company-profile').actionLabel === null, 'member_profile_must_not_offer_edit_action');

// Todas as fontes prontas (com caixa conectada só se um dia existir): único caso allReady.
const complete = buildOwnerFirstSteps(input({
  employees: [{ ...EMPLOYEE_ACTIVE, mailbox: { state: 'simulated', address: 'ana@simulado.wandora.invalid' } }],
}));
assert(complete.allReady === false, 'simulated_mailbox_keeps_all_ready_false');
assert(/Tudo pronto/.test(buildOwnerFirstSteps(input({
  employees: [{ ...EMPLOYEE_ACTIVE, mailbox: { state: 'connected', address: null } }],
})).summary), 'all_ready_summary_expected_when_every_step_ready');

// Aprovações do passo 7 pela fila real: limite vira "N ou mais"; fonte indisponível vira "Não confirmado", nunca zero.
const atLimitApprovals = buildOwnerFirstSteps(input({ pendingApprovals: { kind: 'parcial', min: 100 } }));
assert(byKey(atLimitApprovals, 'pending-approvals').status === 'pendente' && byKey(atLimitApprovals, 'pending-approvals').detail === '100 ou mais aprovações aguardam a sua decisão.', 'first_steps_partial_approvals_must_show_minimum');
const unavailableApprovals = buildOwnerFirstSteps(input({ pendingApprovals: { kind: 'nao-confirmado' } }));
assert(byKey(unavailableApprovals, 'pending-approvals').status === 'indisponivel', 'first_steps_unconfirmed_approvals_must_be_indisponivel');
const realQueueOne = buildOwnerFirstSteps(input({ pendingApprovals: { kind: 'confirmado', count: 1 } }));
assert(byKey(realQueueOne, 'pending-approvals').status === 'pendente' && /1 aprovação aguarda/.test(byKey(realQueueOne, 'pending-approvals').detail), 'first_steps_real_queue_count_used');
const realQueueZero = buildOwnerFirstSteps(input({ pendingApprovals: { kind: 'confirmado', count: 0 }, pendingApprovalsCount: 9 }));
assert(byKey(realQueueZero, 'pending-approvals').status === 'pronto' && byKey(realQueueZero, 'pending-approvals').detail === 'Nenhuma aprovação pendente agora.', 'first_steps_real_queue_overrides_console_count');

// ---- Tela: cartão somente leitura, reusa as leituras existentes, sem rota nova ----
assert(dashboard.includes('OwnerFirstStepsCard'), 'dashboard_must_render_first_steps_card');
assert(card.includes("queryKey: ['office-connections'"), 'card_must_reuse_office_connections_query');
assert(card.includes("queryKey: ['organization-profile'"), 'card_must_reuse_profile_query');
assert(card.includes("queryKey: ['digital-employees'"), 'card_must_reuse_digital_employees_query');
assert(card.includes('loadOfficeConnections'), 'card_must_reuse_office_connections_loader');
assert(card.includes('loadFirstStepsProfile'), 'card_must_reuse_profile_loader');
assert(card.includes('loadFirstStepsEmployees'), 'card_must_reuse_employees_loader');
assert(card.includes('loadDaySummaryApprovals'), 'card_must_reuse_real_approvals_queue');
assert(card.includes("queryKey: ['approvals-summary'"), 'card_must_reuse_real_approvals_query');
assert(card.includes('buildOwnerFirstSteps'), 'card_must_use_steps_builder');

for (const forbidden of ['useMutation', '<form', 'type="submit"', "method: 'POST'", "method: 'PUT'", "method: 'PATCH'", "method: 'DELETE'", 'fetch(']) {
  assert(!card.includes(forbidden), `first_steps_card_write_or_raw_fetch_forbidden:${forbidden}`);
}

for (const required of [
  'primeiros passos',
  'O QUE JÁ ESTÁ PRONTO E O QUE FALTA',
  'Conferindo o que já está pronto',
  'Não foi possível confirmar tudo agora. Nada foi marcado como pronto sem confirmação.',
  'Abrir Meu Escritório',
  'Abrir Equipe',
  'Abrir Empresa',
  'Ver Aprovações',
  'Esta visão só mostra o que já existe no sistema: não envia, não aprova e não altera nada.',
]) {
  assert(card.includes(required), `first_steps_required_copy_missing:${required}`);
}

assert(pkg.scripts.build.includes('verify-owner-first-steps-v1.mjs'), 'first_steps_verifier_must_run_in_build');

// ---- Copy visível sem jargão de bastidor (mesmo padrão do ADR 0457/0460) ----
function userVisibleCopy(source) {
  const copy = [];
  const literal = /'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
  for (const match of source.matchAll(literal)) {
    const value = match[1] ?? match[2] ?? match[3] ?? '';
    if (/[A-Za-zÀ-ÿ]/.test(value) && (/\s/.test(value) || /[À-ÿ]/.test(value))) copy.push(value);
  }
  for (const match of source.matchAll(/>([^<>{}]+)</g)) {
    const value = match[1];
    if (/[A-Za-zÀ-ÿ]/.test(value)) copy.push(value);
  }
  return copy;
}
const jargon = /\b(paperclip|mastra|owner|admin|canônic[oa]s?|reconcilia\w*|modelo|provedor|servidor|core|plugin|token|llm|tenant\w*|webhook\w*|api|stack|deploy\w*|endpoint\w*|payload\w*|journal|polic(?:y|ies)|prompt\w*|embedding\w*|rag|build|provisionad\w*)\b/i;
for (const [label, source] of [['OwnerFirstStepsCard.tsx', card], ['ownerFirstSteps.ts', helperSource]]) {
  for (const copy of userVisibleCopy(source)) {
    const hit = jargon.exec(copy);
    if (hit) throw new Error(`first_steps_jargon_leaked:${label}:${hit[0]}:${copy.trim().slice(0, 80)}`);
  }
}

console.log('WANDORA_WEB_OWNER_FIRST_STEPS_V1_OK');
