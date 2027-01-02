import { readFile } from 'node:fs/promises';
import ts from 'typescript';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function readSource(path) {
  return readFile(new URL(path, import.meta.url), 'utf8');
}

const helperSource = await readSource('../src/ownerOnboarding.ts');
const pageSource = await readSource('../src/pages/OwnerOnboardingPage.tsx');
const catalogSource = await readSource('../src/components/OwnerOnboardingCatalogStep.tsx');
const approvalSource = await readSource('../src/components/OwnerOnboardingApprovalStep.tsx');
const whatsappSource = await readSource('../src/components/OwnerOnboardingWhatsappStep.tsx');
const pkg = JSON.parse((await readSource('../package.json')).replace(/^\uFEFF/, ''));

const compiled = ts.transpileModule(helperSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const helper = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const {
  OWNER_ONBOARDING_STEPS,
  OWNER_ONBOARDING_PRICE_OPTIONS,
  OWNER_ONBOARDING_TEST_APPROVAL_CYCLE,
  OWNER_ONBOARDING_TEST_APPROVAL_NOTE,
  validateOwnerOnboardingCatalogDraft,
  normalizeOwnerOnboardingRules,
  loadOwnerOnboardingRules,
  buildOwnerOnboardingTestApproval,
} = helper;

// Passos 4 e 5 construídos e puláveis; WhatsApp continua obrigatório.
assert(OWNER_ONBOARDING_STEPS.length === 5, 'v3_onboarding_five_steps');
assert(OWNER_ONBOARDING_STEPS.every((step) => step.built === true), 'v3_all_steps_must_be_built');
assert(OWNER_ONBOARDING_STEPS[3].key === 'catalogo-regras' && OWNER_ONBOARDING_STEPS[3].canSkip === true, 'v3_step4_key_or_skip');
assert(OWNER_ONBOARDING_STEPS[4].key === 'primeira-aprovacao' && OWNER_ONBOARDING_STEPS[4].canSkip === true, 'v3_step5_key_or_skip');
assert(OWNER_ONBOARDING_STEPS[2].canSkip === false, 'v3_whatsapp_must_stay_mandatory');

// Passo 4 — catálogo e regras: opções de preço, validação local e leitura fail-closed.
assert(OWNER_ONBOARDING_PRICE_OPTIONS.length === 2, 'v3_price_two_options');
assert(JSON.stringify(OWNER_ONBOARDING_PRICE_OPTIONS.map((option) => option.id)) === JSON.stringify(['may-quote', 'cannot-quote']), 'v3_price_option_order');
assert(OWNER_ONBOARDING_PRICE_OPTIONS.some((option) => /Pode falar preços/i.test(option.label)), 'v3_price_may_quote_label');
assert(OWNER_ONBOARDING_PRICE_OPTIONS.some((option) => /Não pode falar preços/i.test(option.label)), 'v3_price_cannot_quote_label');

const validCatalog = {
  catalog: 'Vestidos de festa\nAluguel de terno',
  pricePolicy: 'may-quote',
  hours: 'Seg a sex, 8h às 18h',
  rules: 'Desconto só com a aprovação do dono.',
};
assert(validateOwnerOnboardingCatalogDraft(validCatalog) === null, 'v3_catalog_valid_draft_rejected');
for (const field of ['catalog', 'hours', 'rules']) {
  assert(typeof validateOwnerOnboardingCatalogDraft({ ...validCatalog, [field]: '   ' }) === 'string', `v3_catalog_empty_field_must_fail:${field}`);
}
assert(typeof validateOwnerOnboardingCatalogDraft({ ...validCatalog, pricePolicy: '' }) === 'string', 'v3_catalog_price_choice_required');
assert(typeof validateOwnerOnboardingCatalogDraft({ ...validCatalog, pricePolicy: 'other' }) === 'string', 'v3_catalog_price_invalid_must_fail');

const rules = normalizeOwnerOnboardingRules({
  items: [
    { id: 'f1', type: 'fact', status: 'active', content: 'Vendemos roupas femininas.' },
    { id: 'r1', type: 'rule', status: 'active', content: 'Desconto só com aprovação.' },
    { id: 'r0', type: 'rule', status: 'retired', content: 'Regra antiga.' },
  ],
});
assert(rules.length === 1 && rules[0].id === 'r1' && rules[0].content === 'Desconto só com aprovação.', 'v3_rules_only_active_rules');
for (const [label, payload] of [
  ['missing-items', {}],
  ['items-not-array', { items: {} }],
  ['unknown-type', { items: [{ id: 'x', type: 'other', status: 'active', content: 'x' }] }],
  ['unknown-status', { items: [{ id: 'x', type: 'rule', status: 'pending', content: 'x' }] }],
  ['empty-content', { items: [{ id: 'x', type: 'rule', status: 'active', content: '  ' }] }],
]) {
  let threw = false;
  try { normalizeOwnerOnboardingRules(payload); } catch { threw = true; }
  assert(threw, `v3_rules_malformed_must_fail_closed:${label}`);
}

let rulesCall = null;
const loadedRules = await loadOwnerOnboardingRules(async (url, init) => {
  rulesCall = { url, init };
  return { status: 200, ok: true, async json() { return { items: [{ id: 'r1', type: 'rule', status: 'active', content: 'Desconto só com aprovação.' }] }; } };
}, 'org-1');
assert(rulesCall.url === '/api/v1/organizations/org-1/grounding' && rulesCall.init.method === 'GET', 'v3_rules_route_get_only');
assert(loadedRules.length === 1 && loadedRules[0].id === 'r1', 'v3_rules_loaded');
let rulesForbiddenThrew = false;
try { await loadOwnerOnboardingRules(async () => ({ status: 403, ok: false, async json() { return {}; } }), 'org-1'); } catch { rulesForbiddenThrew = true; }
assert(rulesForbiddenThrew, 'v3_rules_403_fail_closed');
let rulesMalformedThrew = false;
try { await loadOwnerOnboardingRules(async () => ({ status: 200, ok: true, async json() { return { items: 'bad' }; } }), 'org-1'); } catch { rulesMalformedThrew = true; }
assert(rulesMalformedThrew, 'v3_rules_malformed_response_fail_closed');

// Passo 5 — primeira aprovação simulada: ciclo, nota honesta e decisão sem efeito real.
assert(OWNER_ONBOARDING_TEST_APPROVAL_CYCLE.length >= 3, 'v3_approval_cycle_steps');
assert(/simulada/i.test(OWNER_ONBOARDING_TEST_APPROVAL_NOTE), 'v3_approval_note_must_say_simulated');
assert(/Nada foi enviado, gravado ou executado/i.test(OWNER_ONBOARDING_TEST_APPROVAL_NOTE), 'v3_approval_note_must_say_nothing_happened');

const pending = buildOwnerOnboardingTestApproval(null);
assert(pending.decision === null && pending.decisionMessage === null, 'v3_approval_pending_has_no_decision');
assert(pending.proposal && /Cliente \(exemplo\)/.test(pending.proposal.from), 'v3_approval_proposal_is_marked_example');
assert(pending.simulationNote === OWNER_ONBOARDING_TEST_APPROVAL_NOTE, 'v3_approval_simulation_note');

const approved = buildOwnerOnboardingTestApproval('approved');
assert(approved.decision === 'approved' && /aprovada/i.test(approved.decisionMessage ?? ''), 'v3_approval_approved_message');
assert(/NADA FOI ENVIADO, GRAVADO OU EXECUTADO/i.test(approved.decisionMessage ?? ''), 'v3_approval_approved_no_real_effect');
const rejected = buildOwnerOnboardingTestApproval('rejected');
assert(rejected.decision === 'rejected' && /recusada/i.test(rejected.decisionMessage ?? ''), 'v3_approval_rejected_message');
assert(/NADA FOI ENVIADO, GRAVADO OU EXECUTADO/i.test(rejected.decisionMessage ?? ''), 'v3_approval_rejected_no_real_effect');
assert(approved.decisionMessage !== rejected.decisionMessage, 'v3_approval_decisions_must_differ');

// Nada de escrita, envio, fetch direto, armazenamento local ou nome interno nas telas dos passos 4 e 5.
for (const [label, source] of [
  ['helper', helperSource],
  ['page', pageSource],
  ['catalog', catalogSource],
  ['approval', approvalSource],
  ['whatsapp', whatsappSource],
]) {
  for (const forbidden of ["method: 'POST'", 'method: "POST"', "method: 'PUT'", 'method: "PUT"', "method: 'PATCH'", "method: 'PATCH'", "method: 'DELETE'", 'method: "DELETE"']) {
    assert(!source.includes(forbidden), `v3_write_forbidden:${label}:${forbidden}`);
  }
  assert(!/\bfetch\(/.test(source), `v3_direct_fetch_forbidden:${label}`);
  assert(!/sessionStorage|localStorage/.test(source), `v3_browser_storage_forbidden:${label}`);
  assert(!/ELUS360/i.test(source), `v3_elus360_leak_forbidden:${label}`);
  assert(!/type="submit"|onSubmit=/.test(source), `v3_form_submit_forbidden:${label}`);
}
for (const token of ['provedor', 'Paperclip', 'Mastra', 'LLM', 'plugin', 'modelo']) {
  for (const [label, source] of [['helper', helperSource], ['catalog', catalogSource], ['approval', approvalSource]]) {
    assert(!source.includes(token), `v3_jargon_forbidden:${label}:${token}`);
  }
}
assert(!/api\.whatsapp\.com|graph\.facebook\.com|wa\.me/i.test(catalogSource + approvalSource), 'v3_external_connect_url_forbidden');
assert(!/qr/i.test(approvalSource), 'v3_approval_must_not_touch_qr');

// Passo 4: campos, linguagem do dono, leitura real e aviso de simulação.
for (const required of [
  'primeiro acesso · passo 4 de 5',
  'CATÁLOGO E REGRAS.',
  'O que você vende',
  'A Ana pode falar preços?',
  'Horário de atendimento (expediente)',
  'Regras da casa',
  'nada é salvo',
  'Abrir Empresa',
  'Mostrando as 5 primeiras de',
  'Nenhuma regra da casa foi registrada ainda',
  'Tentar novamente',
  'Fazer depois',
  'Voltar',
  'Continuar',
  'loadOwnerOnboardingRules',
  'validateOwnerOnboardingCatalogDraft',
  'OWNER_ONBOARDING_PRICE_OPTIONS',
  'type="radio"',
  'role="alert"',
  'to="/company"',
  'to="/"',
]) {
  assert(catalogSource.includes(required), `v3_catalog_copy_missing:${required}`);
}

// Passo 5: aprovação de teste simulada, decisão local e nenhum efeito real.
for (const required of [
  'primeiro acesso · passo 5 de 5',
  'PRIMEIRA APROVAÇÃO.',
  'Aprovar (simulado)',
  'Recusar (simulado)',
  'Refazer simulação',
  'simulação de aprovação',
  'Esta não é uma aprovação real',
  'mensagem sairá',
  'buildOwnerOnboardingTestApproval',
  'role="status"',
  'Fazer depois',
  'Voltar',
  'Ir para o painel',
  'to="/"',
]) {
  assert(approvalSource.includes(required), `v3_approval_copy_missing:${required}`);
}
assert(approvalSource.includes('setDecision(\'approved\')') && approvalSource.includes('setDecision(\'rejected\')'), 'v3_approval_buttons_must_be_local_state');
assert(approvalSource.includes('setDecision(null)'), 'v3_approval_reset_missing');

// Página: fluxo local 1 → 2 → 3 → 4 → 5 e o passo 3 só avança com conexão confirmada.
for (const required of [
  'OwnerOnboardingCatalogStep',
  'OwnerOnboardingApprovalStep',
  'onContinue={() => advanceTo(\'whatsapp\')}',
  'onContinue={() => advanceTo(\'catalogo-regras\')}',
  'onContinue={() => advanceTo(\'primeira-aprovacao\')}',
  'currentKey={step}',
  'completedKeys={completedKeys}',
  'Nesta versão de teste o progresso não é salvo',
]) {
  assert(pageSource.includes(required), `v3_page_step_flow_missing:${required}`);
}
assert(whatsappSource.includes('disabled={!connection.continueEnabled}'), 'v3_whatsapp_continue_must_require_connection');
assert(whatsappSource.includes('if (!connection.continueEnabled) return;'), 'v3_whatsapp_continue_must_guard_click');
assert(whatsappSource.includes('buildOwnerOnboardingWhatsappConnectionView'), 'v3_whatsapp_must_use_connection_view');
assert(whatsappSource.includes('O WhatsApp está conectado. Você pode continuar para catálogo e regras.'), 'v3_whatsapp_connected_continue_copy');
assert(!whatsappSource.includes('A próxima etapa (catálogo e regras) ainda não está pronta.'), 'v3_whatsapp_stale_next_step_copy');
assert(whatsappSource.includes('obrigatória') && whatsappSource.includes('fica pendente'), 'v3_whatsapp_remains_mandatory');

assert(String(pkg.scripts.build).includes('node scripts/verify-owner-onboarding-v3.mjs'), 'v3_verifier_not_in_build');

console.log('verify-owner-onboarding-v3: OK');
