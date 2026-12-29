import { readFile } from 'node:fs/promises';
import ts from 'typescript';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const ORG_A = '00000000-0000-0000-4000-8000-0000000000a1';
const ORG_B = '00000000-0000-0000-4000-8000-0000000000b1';

const helperSource = await readFile(new URL('../src/ownerDaySummary.ts', import.meta.url), 'utf8');
const card = await readFile(new URL('../src/components/OwnerDaySummaryCard.tsx', import.meta.url), 'utf8');
const dashboard = await readFile(new URL('../src/pages/DashboardPage.tsx', import.meta.url), 'utf8');
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

const compiled = ts.transpileModule(helperSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const helper = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const {
  buildOwnerDaySummary,
  countPendingApprovals,
  countRecentWork,
  formatRecentWorkTotal,
  loadDaySummaryApprovals,
  normalizeApprovalsQueue,
  OWNER_CONSOLE_RECENT_WORK_LIMIT,
  APPROVALS_QUEUE_LIMIT,
} = helper;

function jsonResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() { return body; },
  };
}

// ---- Somente leitura: nenhuma escrita no módulo nem no cartão ----
for (const forbidden of ["method: 'POST'", "method: 'PUT'", "method: 'PATCH'", "method: 'DELETE'", 'useMutation', '<form', 'type="submit"', 'fetch(']) {
  assert(!helperSource.includes(forbidden), `day_summary_helper_readonly_forbidden:${forbidden}`);
  assert(!card.includes(forbidden), `day_summary_card_readonly_forbidden:${forbidden}`);
}

assert(helperSource.includes("{ method: 'GET' }"), 'day_summary_read_must_be_get');

// ---- Limites reais das leituras existentes (Core) ----
assert(OWNER_CONSOLE_RECENT_WORK_LIMIT === 20, 'console_recent_work_limit_must_match_core_20');
assert(APPROVALS_QUEUE_LIMIT === 100, 'approvals_queue_limit_must_match_core_100');

// ---- Fila de aprovações: contagem só do que a leitura confirma ----
assert(countPendingApprovals({ items: [] }).kind === 'confirmado' && countPendingApprovals({ items: [] }).count === 0, 'empty_queue_is_confirmed_zero');
const proposalNoSource = {
  proposalId: '70000000-0000-0000-0000-0000000000a1',
  workItemId: '60000000-0000-0000-0000-0000000000a1',
  employeeName: 'Ana',
  contactLabel: 'Cliente A',
  text: 'Resposta segura',
  createdAt: '2026-12-29T10:00:00.000Z',
};
const paperclipItem = {
  source: 'paperclip',
  approvalId: '90000000-0000-0000-0000-0000000000a1',
  employeeName: 'Ana',
  summary: 'A funcionária digital pediu autorização para criar uma tarefa no CRM ELUS360.',
  createdAt: '2026-12-29T10:00:00.000Z',
};
// O Core devolve propostas SEM `source` (ApprovalsPage trata o campo como opcional).
{
  const queue = normalizeApprovalsQueue({ items: [proposalNoSource] });
  assert(queue.count.kind === 'confirmado' && queue.count.count === 1, 'proposal_without_source_must_be_counted');
  assert(queue.items.length === 1 && queue.items[0].kind === 'proposal' && queue.items[0].title === 'Ana aguarda sua decisão', 'proposal_item_normalized');
  assert(queue.items[0].detail.includes('Cliente A') && queue.items[0].detail.includes('Resposta segura'), 'proposal_detail_plain');
  assert(!queue.items[0].title.includes('paperclip') && !queue.items[0].detail.includes('paperclip'), 'proposal_item_has_no_jargon');
}
{
  const queue = normalizeApprovalsQueue({ items: [proposalNoSource, { ...paperclipItem, source: 'paperclip' }] });
  assert(queue.count.kind === 'confirmado' && queue.count.count === 2, 'proposal_and_tool_are_counted');
  assert(queue.items[1].kind === 'tool' && queue.items[1].title.includes('escrita no CRM'), 'tool_item_normalized');
  assert(!queue.items[1].title.includes('paperclip') && !queue.items[1].detail.includes('paperclip'), 'tool_item_has_no_jargon');
}
assert(countPendingApprovals({ items: [{ ...proposalNoSource, source: 'send-proposal' }] }).count === 1, 'explicit_send_proposal_source_is_accepted');
assert(countPendingApprovals({ items: [proposalNoSource], paperclipUnavailable: true }).kind === 'nao-confirmado', 'paperclip_unavailable_must_be_unconfirmed_never_zero');
{
  const many = Array.from({ length: 100 }, (_, i) => ({ ...proposalNoSource, proposalId: `70000000-0000-0000-0000-0000000000${String(i).padStart(2, '0')}` }));
  const queue = normalizeApprovalsQueue({ items: many });
  assert(queue.count.kind === 'parcial' && queue.count.min === 100, 'queue_at_limit_must_be_partial_not_exact');
  assert(queue.items.length === 100, 'partial_queue_still_lists_minimum');
}
for (const [payload, label] of [
  [null, 'not_object'],
  [{}, 'items_missing'],
  [{ items: 'nao-e-lista' }, 'items_not_array'],
  [{ items: [{}] }, 'item_without_employee_or_id'],
  [{ items: [{ source: 'send-proposal', employeeName: 'Ana' }] }, 'proposal_without_ids'],
  [{ items: [{ ...proposalNoSource, text: '' }] }, 'proposal_without_text'],
  [{ items: [{ source: 'outro', employeeName: 'Ana' }] }, 'item_unknown_source'],
  [{ items: [{ source: 'paperclip', employeeName: 'Ana' }] }, 'tool_without_approval_id'],
]) {
  let threw = false;
  try { normalizeApprovalsQueue(payload); } catch { threw = true; }
  assert(threw, `approvals_payload_malformed_must_fail_closed:${label}`);
}

// ---- Resumo do dia: números só do que a leitura confirma ----
const NOW = new Date(2026, 11, 29, 12, 0, 0);
function localIso(dayOffset, hour) {
  return new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + dayOffset, hour, 0, 0).toISOString();
}
const work = (id, dayOffset, hour = 9) => ({ id, updatedAt: localIso(dayOffset, hour), state: 'review-ready' });
const employees = [
  { id: 'e1', name: 'Ana', status: 'active' },
];

// Trabalhos de hoje
{
  const result = buildOwnerDaySummary({ employees, recentWork: [work('w1', 0, 8), work('w2', 0, 10), work('w3', -1, 15)], pendingApprovals: { kind: 'confirmado', count: 0 }, now: NOW });
  const row = result.rows.find((item) => item.key === 'work-today');
  assert(row.value === '2 trabalhos registrados hoje', `work_today_counts_only_same_local_day:${row.value}`);
  assert(!result.anyUnconfirmed, 'complete_reads_are_not_unconfirmed');
}
{
  const result = buildOwnerDaySummary({ employees, recentWork: [], pendingApprovals: { kind: 'confirmado', count: 0 }, now: NOW });
  const row = result.rows.find((item) => item.key === 'work-today');
  assert(row.value === 'Nenhum trabalho hoje' && row.detail === 'Nenhum trabalho registrado hoje até agora.', 'confirmed_zero_today_is_honest_zero');
}
{
  const one = buildOwnerDaySummary({ employees, recentWork: [work('w1', 0)], pendingApprovals: { kind: 'confirmado', count: 0 }, now: NOW });
  assert(one.rows.find((item) => item.key === 'work-today').value === '1 trabalho registrado hoje', 'single_work_uses_singular');
}
// Leitura falhou/ausente nunca vira zero
{
  const result = buildOwnerDaySummary({ employees: null, recentWork: null, pendingApprovals: null, now: NOW });
  const byKey = Object.fromEntries(result.rows.map((item) => [item.key, item]));
  assert(byKey['work-today'].value === 'Não confirmado agora', 'missing_work_read_is_unconfirmed_never_zero');
  assert(byKey['waiting-you'].value === 'Não confirmado agora', 'missing_approvals_read_is_unconfirmed_never_zero');
  assert(byKey['employee-state'].value === 'Não confirmado agora', 'missing_employees_read_is_unconfirmed_never_zero');
  assert(result.anyUnconfirmed && /Nada foi contado sem confirmação/.test(result.headline), 'unconfirmed_headline_must_say_so');
}
// Leitura cortada pelo limite não vira contagem exata
{
  const twentyToday = Array.from({ length: 20 }, (_, i) => work(`w${i}`, 0, 8));
  const result = buildOwnerDaySummary({ employees, recentWork: twentyToday, pendingApprovals: { kind: 'confirmado', count: 0 }, now: NOW });
  const row = result.rows.find((item) => item.key === 'work-today');
  assert(row.value === '20 ou mais', `work_at_console_limit_must_be_partial:${row.value}`);
  assert(!/^Nenhum/.test(row.value), 'truncated_read_must_not_be_exact');
}
// Lista completa (sob o limite) com um dia anterior: hoje continua exato
{
  const mixed = [...Array.from({ length: 19 }, (_, i) => work(`w${i}`, 0, 8)), work('y', -1, 20)];
  const row = buildOwnerDaySummary({ employees, recentWork: mixed, pendingApprovals: { kind: 'confirmado', count: 0 }, now: NOW }).rows.find((item) => item.key === 'work-today');
  assert(row.value === '19 trabalhos registrados hoje', `work_below_limit_is_exact:${row.value}`);
}
// Data inválida na leitura: não confirmado
{
  const row = buildOwnerDaySummary({ employees, recentWork: [{ id: 'w1', updatedAt: 'nao-e-data', state: 'review-ready' }], pendingApprovals: { kind: 'confirmado', count: 0 }, now: NOW }).rows.find((item) => item.key === 'work-today');
  assert(row.value === 'Não confirmado agora', 'invalid_work_date_is_unconfirmed');
}

// Aprovações esperando você
{
  const two = buildOwnerDaySummary({ employees, recentWork: [], pendingApprovals: { kind: 'confirmado', count: 2 }, now: NOW });
  const row = two.rows.find((item) => item.key === 'waiting-you');
  assert(row.value === '2 aprovações esperando você' && row.tone === 'atencao', 'pending_approvals_count_shown');
  assert(two.headline === 'Há aprovações esperando a sua decisão.', 'pending_approvals_drive_headline');
  const one = buildOwnerDaySummary({ employees, recentWork: [], pendingApprovals: { kind: 'confirmado', count: 1 }, now: NOW });
  assert(one.rows.find((item) => item.key === 'waiting-you').value === '1 aprovação esperando você', 'single_approval_uses_singular');
  const none = buildOwnerDaySummary({ employees, recentWork: [], pendingApprovals: { kind: 'confirmado', count: 0 }, now: NOW });
  assert(none.rows.find((item) => item.key === 'waiting-you').value === 'Nenhuma aprovação esperando', 'zero_approvals_is_honest_zero');
  const partial = buildOwnerDaySummary({ employees, recentWork: [], pendingApprovals: { kind: 'parcial', min: 100 }, now: NOW });
  const prow = partial.rows.find((item) => item.key === 'waiting-you');
  assert(prow.value === '100 ou mais', `partial_approvals_must_show_minimum:${prow.value}`);
  const unknown = buildOwnerDaySummary({ employees, recentWork: [], pendingApprovals: { kind: 'nao-confirmado' }, now: NOW });
  assert(unknown.rows.find((item) => item.key === 'waiting-you').value === 'Não confirmado agora' && unknown.anyUnconfirmed, 'unconfirmed_approvals_never_zero');
}

// Estado da funcionária
{
  const active = buildOwnerDaySummary({ employees, recentWork: [], pendingApprovals: { kind: 'confirmado', count: 0 }, now: NOW }).rows.find((item) => item.key === 'employee-state');
  assert(active.value === 'Ana está trabalhando', `active_employee_state:${active.value}`);
  const mixed = buildOwnerDaySummary({
    employees: [{ id: 'e1', name: 'Ana', status: 'active' }, { id: 'e2', name: 'Bia', status: 'paused' }],
    recentWork: [], pendingApprovals: { kind: 'confirmado', count: 0 }, now: NOW,
  }).rows.find((item) => item.key === 'employee-state');
  assert(mixed.value === 'Ana está trabalhando' && /Bia está pausada/.test(mixed.detail), 'paused_employee_not_counted_as_working');
  const paused = buildOwnerDaySummary({ employees: [{ id: 'e1', name: 'Ana', status: 'paused' }], recentWork: [], pendingApprovals: { kind: 'confirmado', count: 0 }, now: NOW }).rows.find((item) => item.key === 'employee-state');
  assert(paused.value === 'Pausada' && paused.tone === 'atencao', 'all_paused_employee_state');
  const none = buildOwnerDaySummary({ employees: [], recentWork: [], pendingApprovals: { kind: 'confirmado', count: 0 }, now: NOW }).rows.find((item) => item.key === 'employee-state');
  assert(none.value === 'Nenhuma funcionária ainda', 'no_employee_state');
  const twoActive = buildOwnerDaySummary({ employees: [...employees, { id: 'e2', name: 'Bia', status: 'active' }], recentWork: [], pendingApprovals: { kind: 'confirmado', count: 0 }, now: NOW }).rows.find((item) => item.key === 'employee-state');
  assert(twoActive.value === '2 funcionárias trabalhando', 'two_active_employees_state');
}

// Contador antigo de trabalhos recentes: lista no limite = "20 ou mais"; leitura falha = "Não confirmado agora"
{
  assert(countRecentWork(null).kind === 'nao-confirmado', 'recent_work_missing_is_unconfirmed');
  assert(countRecentWork([{ id: 'w1', state: 'review-ready', updatedAt: 'nao-e-data' }]).kind === 'nao-confirmado', 'recent_work_invalid_date_unconfirmed');
  assert(countRecentWork([]).kind === 'confirmado' && countRecentWork([]).count === 0, 'recent_work_empty_confirmed_zero');
  const twenty = Array.from({ length: 20 }, (_, i) => work(`w${i}`, 0, 8));
  const atLimit = countRecentWork(twenty);
  assert(atLimit.kind === 'parcial' && atLimit.min === 20, 'recent_work_at_limit_is_partial');
  assert(formatRecentWorkTotal(atLimit) === '20 ou mais', `recent_work_limit_label:${formatRecentWorkTotal(atLimit)}`);
  assert(formatRecentWorkTotal(countRecentWork(null)) === 'Não confirmado agora', 'recent_work_missing_label');
  assert(formatRecentWorkTotal(countRecentWork([])) === 'Nenhum trabalho ainda', 'recent_work_zero_label');
  assert(formatRecentWorkTotal(countRecentWork([work('w1', 0)])) === '1 trabalho recente', 'recent_work_single_label');
  const under = countRecentWork(Array.from({ length: 19 }, (_, i) => work(`w${i}`, 0, 8)));
  assert(under.kind === 'confirmado' && under.count === 19 && formatRecentWorkTotal(under) === '19 trabalhos recentes', 'recent_work_under_limit_exact');
}

// Simulado/teste não entra: o resumo só usa trabalho registrado, aprovações e status
assert(!helperSource.includes('mailbox') && !helperSource.includes('simulated'), 'day_summary_must_not_count_simulated_services');
assert(!card.includes('mailbox') && !card.includes('simulated'), 'day_summary_card_must_not_count_simulated_services');

// ---- Contadores antigos do painel: sem número disfarçado, sem duplicar o cartão do dia ----
assert(dashboard.includes("queryKey: ['approvals-summary'"), 'dashboard_approvals_must_use_real_queue_query');
assert(dashboard.includes('loadDaySummaryApprovals'), 'dashboard_approvals_must_use_real_queue_loader');
assert(dashboard.includes('formatDaySummaryCount(approvalsCount'), 'dashboard_approvals_must_use_honest_formatter');
assert(dashboard.includes('countRecentWork('), 'dashboard_recent_work_must_use_honest_counter');
assert(dashboard.includes('formatRecentWorkTotal(recentWorkTotal)'), 'dashboard_recent_work_must_use_honest_label');
assert(!dashboard.includes('pendingApprovals.length'), 'dashboard_must_not_count_owner_console_pending_approvals_as_total');
assert(!dashboard.includes('pendingApprovals'), 'dashboard_old_pending_approvals_counter_must_be_gone');
assert(!dashboard.includes('String(recentWork.length)'), 'dashboard_must_not_show_raw_recent_work_length');
assert(!dashboard.includes('label="aprovações pendentes"'), 'duplicate_pending_approvals_metric_must_be_removed');
assert(!dashboard.includes('trabalhos recentes" note='), 'duplicate_recent_work_metric_must_be_renamed_or_removed');
assert(dashboard.includes('"histórico de trabalhos"'), 'recent_work_metric_must_say_history_not_today');
assert((dashboard.match(/<MetricCard /g) ?? []).length === 2, 'dashboard_shell_metric_cards_count_must_stay_two');
assert(pkg.scripts.build.includes('verify-owner-day-summary-v1.mjs'), 'day_summary_verifier_must_run_in_build');
for (const required of [
  'Conferindo as aprovações pendentes na fila real. Nenhum número é mostrado antes da leitura terminar.',
  'Não foi possível confirmar as aprovações pendentes agora. Abra Aprovações para conferir a fila real. Nada foi contado sem confirmação.',
  'Não foi possível confirmar tudo agora: as aprovações de escrita no CRM podem não estar nesta leitura. Abra Aprovações para conferir a fila real. Nada foi contado sem confirmação.',
  'Para aprovar ou recusar, abra a página Aprovações. Esta tela apenas mostra o que está pendente; nenhum envio real é feito aqui.',
]) {
  assert(dashboard.includes(required), `dashboard_honest_copy_missing:${required.slice(0, 60)}`);
}
assert(dashboard.includes('"Ver aprovações"') || dashboard.includes('Ver aprovações <ArrowRight'), 'dashboard_approvals_link_must_point_to_approvals_page');

// ---- Cartão: somente leitura, reusa leituras existentes, sem rota nova ----
assert(dashboard.includes('OwnerDaySummaryCard'), 'dashboard_must_render_day_summary_card');
assert(card.includes("queryKey: ['owner-console'"), 'day_summary_must_reuse_owner_console_query');
assert(card.includes("queryKey: ['digital-employees'"), 'day_summary_must_reuse_digital_employees_query');
assert(card.includes('loadOwnerConsole') && card.includes('loadFirstStepsEmployees'), 'day_summary_must_reuse_existing_loaders');
assert(card.includes('loadDaySummaryApprovals') && card.includes('buildOwnerDaySummary'), 'day_summary_must_use_helper');
assert(!card.includes('/api/v1/organizations/'), 'day_summary_card_must_not_call_api_directly');
assert(helperSource.includes('/approvals`'), 'day_summary_must_reuse_existing_approvals_route');
assert((helperSource.match(/\/api\/v1\//g) ?? []).length === 1, 'day_summary_must_use_exactly_one_existing_route');
for (const required of [
  'resumo do dia',
  'O SEU DIA, EM RESUMO.',
  'Conferindo o seu dia',
  'Conferindo o que já foi feito e o que espera você. Nada é contado antes da leitura terminar.',
  'Esta visão só mostra o que as leituras já existentes confirmam. Não envia, não aprova e não altera nada.',
  'Ver aprovações',
]) {
  assert(card.includes(required), `day_summary_required_copy_missing:${required}`);
}
for (const required of [
  'O que a funcionária fez hoje',
  'O que espera você hoje',
  'Estado da funcionária',
  'Não confirmado agora',
  'Nada foi contado sem confirmação.',
  'Nenhum trabalho registrado hoje até agora.',
  'A fila trouxe o limite de itens desta leitura. Pode haver mais aprovações esperando você.',
]) {
  assert(helperSource.includes(required), `day_summary_helper_copy_missing:${required}`);
}

assert(pkg.scripts.build.includes('verify-owner-day-summary-v1.mjs'), 'day_summary_verifier_must_run_in_build');

// ---- Copy visível sem jargão de bastidor (mesmo padrão dos ADRs 0457/0460/0461) ----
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
const firstStepsHelper = await readFile(new URL('../src/ownerFirstSteps.ts', import.meta.url), 'utf8');
const firstStepsCard = await readFile(new URL('../src/components/OwnerFirstStepsCard.tsx', import.meta.url), 'utf8');
for (const [label, source] of [['OwnerDaySummaryCard.tsx', card], ['ownerDaySummary.ts', helperSource], ['DashboardPage.tsx', dashboard], ['ownerFirstSteps.ts', firstStepsHelper], ['OwnerFirstStepsCard.tsx', firstStepsCard]]) {
  for (const copy of userVisibleCopy(source)) {
    const hit = jargon.exec(copy);
    if (hit) throw new Error(`day_summary_jargon_leaked:${label}:${hit[0]}:${copy.trim().slice(0, 80)}`);
  }
}

console.log('WANDORA_WEB_OWNER_DAY_SUMMARY_V1_OK');
