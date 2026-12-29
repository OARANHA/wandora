import { readFile } from 'node:fs/promises';
import ts from 'typescript';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const helperSource = await readFile(new URL('../src/ownerOnboarding.ts', import.meta.url), 'utf8');
const stepperSource = await readFile(new URL('../src/components/OwnerOnboardingStepper.tsx', import.meta.url), 'utf8');
const pageSource = await readFile(new URL('../src/pages/OwnerOnboardingPage.tsx', import.meta.url), 'utf8');
const routerSource = await readFile(new URL('../src/router.tsx', import.meta.url), 'utf8');
const sessionGateSource = await readFile(new URL('../src/components/SessionGate.tsx', import.meta.url), 'utf8');
const firstStepsSource = await readFile(new URL('../src/components/OwnerFirstStepsCard.tsx', import.meta.url), 'utf8');
const pkg = JSON.parse((await readFile(new URL('../package.json', import.meta.url), 'utf8')).replace(/^\uFEFF/, ''));

const compiled = ts.transpileModule(helperSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const helper = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const {
  OWNER_ONBOARDING_STEPS,
  OWNER_ONBOARDING_WHAT_SHE_DOES,
  OWNER_ONBOARDING_TRUST_ITEMS,
  ownerOnboardingProgress,
  canSkipOwnerOnboardingStep,
  nextOwnerOnboardingStep,
  previousOwnerOnboardingStep,
  buildOwnerOnboardingWelcome,
} = helper;

const EXPECTED_KEYS = ['boas-vindas', 'empresa', 'whatsapp', 'catalogo-regras', 'primeira-aprovacao'];
const EXPECTED_LABELS = ['Conheça a Ana', 'Sua empresa', 'WhatsApp', 'Catálogo e regras', 'Primeira aprovação'];
assert(OWNER_ONBOARDING_STEPS.length === 5, 'onboarding_must_have_five_steps');
assert(JSON.stringify(OWNER_ONBOARDING_STEPS.map((step) => step.key)) === JSON.stringify(EXPECTED_KEYS), 'onboarding_step_order_mismatch');
assert(JSON.stringify(OWNER_ONBOARDING_STEPS.map((step) => step.label)) === JSON.stringify(EXPECTED_LABELS), 'onboarding_step_labels_mismatch');

for (const key of EXPECTED_KEYS) {
  assert(canSkipOwnerOnboardingStep(key) === (key !== 'whatsapp'), `onboarding_skip_rule_mismatch:${key}`);
}
assert(canSkipOwnerOnboardingStep('whatsapp') === false, 'whatsapp_must_be_mandatory');

const first = ownerOnboardingProgress('boas-vindas');
assert(first.position === 1 && first.total === 5 && first.percent === 20 && first.label === 'Conheça a Ana', 'onboarding_progress_first_mismatch');
const last = ownerOnboardingProgress('primeira-aprovacao');
assert(last.position === 5 && last.total === 5 && last.percent === 100, 'onboarding_progress_last_mismatch');
assert(nextOwnerOnboardingStep('boas-vindas') === 'empresa', 'onboarding_next_mismatch');
assert(previousOwnerOnboardingStep('boas-vindas') === null, 'onboarding_previous_first_mismatch');
assert(nextOwnerOnboardingStep('primeira-aprovacao') === null, 'onboarding_next_last_mismatch');
assert(previousOwnerOnboardingStep('empresa') === 'boas-vindas', 'onboarding_previous_mismatch');

const activeWelcome = buildOwnerOnboardingWelcome({
  employees: [{
    name: 'Ana',
    status: 'active',
    approvalRequiredFor: ['discount', 'special-price', 'delivery-deadline', 'payment-terms', 'contractual'],
  }],
});
assert(activeWelcome.employee?.name === 'Ana' && activeWelcome.employee.statusLabel === 'Trabalhando', 'welcome_active_employee_mismatch');
assert(activeWelcome.employeeMessage === null, 'welcome_active_employee_message_mismatch');
assert(activeWelcome.approvalLabels?.length === 5 && activeWelcome.approvalLabels.includes('Dar desconto'), 'welcome_approval_labels_mismatch');
assert(activeWelcome.planLabel === 'Ainda não informado neste painel', 'welcome_plan_must_be_honest');
assert(/valor do seu plano ainda não aparece/i.test(activeWelcome.planValueNote), 'welcome_plan_value_note_missing');
assert(/Sem período de teste grátis/i.test(activeWelcome.trialNote), 'welcome_no_trial_note_missing');

const pausedWelcome = buildOwnerOnboardingWelcome({
  employees: [{ name: 'Ana', status: 'paused', approvalRequiredFor: [] }],
});
assert(pausedWelcome.employee?.statusLabel === 'Pausada', 'welcome_paused_employee_mismatch');
assert(pausedWelcome.approvalLabels?.length === 0, 'welcome_empty_approvals_mismatch');

const unknownApproval = buildOwnerOnboardingWelcome({
  employees: [{ name: 'Ana', status: 'active', approvalRequiredFor: ['discount', 'desconhecido'] }],
});
assert(unknownApproval.approvalLabels === null, 'welcome_unknown_approval_must_fail_closed');

const missingEmployee = buildOwnerOnboardingWelcome({ employees: [] });
assert(missingEmployee.employee === null && /ainda não aparece como funcionária/i.test(missingEmployee.employeeMessage ?? ''), 'welcome_missing_employee_mismatch');

const unavailable = buildOwnerOnboardingWelcome(null);
assert(unavailable.employee === null && unavailable.approvalLabels === null && unavailable.planLabel === 'Não confirmado agora', 'welcome_unavailable_must_fail_closed');

assert(OWNER_ONBOARDING_TRUST_ITEMS.some((item) => /dados não são vendidos/i.test(item.title) && /LGPD/i.test(item.detail)), 'trust_data_not_sold_missing');
assert(OWNER_ONBOARDING_TRUST_ITEMS.some((item) => /Cancelar é fácil/i.test(item.title)), 'trust_cancel_missing');
assert(OWNER_ONBOARDING_TRUST_ITEMS.some((item) => /número continua seu/i.test(item.title)), 'trust_number_ownership_missing');
assert(OWNER_ONBOARDING_TRUST_ITEMS.some((item) => /Conversas antigas não vêm junto/i.test(item.title)), 'trust_old_conversations_missing');
assert(OWNER_ONBOARDING_TRUST_ITEMS.some((item) => /Sem teste grátis/i.test(item.title)), 'trust_no_trial_missing');
assert(OWNER_ONBOARDING_WHAT_SHE_DOES.length >= 2, 'what_she_does_missing');

// A primeira fatia é somente leitura: nada de escrita, envio ou promessa de conexão.
for (const [label, source] of [
  ['helper', helperSource],
  ['page', pageSource],
  ['stepper', stepperSource],
]) {
  for (const forbidden of ["method: 'POST'", 'method: "POST"', "method: 'PUT'", "method: 'PATCH'", "method: 'DELETE'"]) {
    assert(!source.includes(forbidden), `onboarding_write_forbidden:${label}:${forbidden}`);
  }
  assert(!/\bfetch\(/.test(source), `onboarding_direct_fetch_forbidden:${label}`);
  assert(!/sessionStorage|localStorage/.test(source), `onboarding_browser_storage_must_not_be_used:${label}`);
  assert(!/ELUS360/i.test(source), `onboarding_must_not_expose_elus360:${label}`);
}

for (const required of [
  'CONHEÇA A ANA.',
  'Fazer depois',
  'Falar com gente',
  'Continuar',
  'O que ela faz',
  'O que ela não faz sem você',
  'plano escolhido',
  'https://wandora.com.br',
  'loadOwnerConsole',
  'OwnerOnboardingStepper',
  'wandora-display',
  'bg-[#f8f4e8]',
]) {
  assert(pageSource.includes(required), `onboarding_page_required_missing:${required}`);
}
assert(pageSource.includes('aria-label="Escolha sua empresa"'), 'onboarding_company_selector_missing');
assert(!/type="submit"|onSubmit=/.test(pageSource), 'onboarding_form_writes_forbidden');

for (const required of [
  'aria-current={isActive ? \'step\' : undefined}',
  'data-testid="owner-onboarding-progress"',
  'Etapa {progress.position} de {progress.total}',
  'aria-label="Etapas do primeiro acesso"',
  'style={{ width: `${progress.percent}%` }}',
  'sr-only',
]) {
  assert(stepperSource.includes(required), `onboarding_stepper_required_missing:${required}`);
}

assert(routerSource.includes("path: '/onboarding'"), 'onboarding_route_missing');
assert(routerSource.includes("component: OwnerOnboardingPage"), 'onboarding_route_component_missing');
assert(sessionGateSource.includes("if (pathname === '/onboarding') return <Outlet />;"), 'onboarding_fullscreen_gate_missing');
assert(firstStepsSource.includes('to="/onboarding"'), 'onboarding_entry_link_missing');
assert(firstStepsSource.includes('Começar pelo início'), 'onboarding_entry_label_missing');
assert(String(pkg.scripts.build).includes('node scripts/verify-owner-onboarding-v1.mjs'), 'onboarding_verifier_not_in_build');

console.log('verify-owner-onboarding-v1: OK');
