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
const companySource = await readSource('../src/components/OwnerOnboardingCompanyStep.tsx');
const whatsappSource = await readSource('../src/components/OwnerOnboardingWhatsappStep.tsx');
const stepperSource = await readSource('../src/components/OwnerOnboardingStepper.tsx');
const pkg = JSON.parse((await readSource('../package.json')).replace(/^\uFEFF/, ''));

const compiled = ts.transpileModule(helperSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const helper = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const {
  OWNER_ONBOARDING_STEPS,
  OWNER_ONBOARDING_WHATSAPP_OPTIONS,
  buildOwnerOnboardingCompany,
  validateOwnerOnboardingCompanyDraft,
  normalizeOwnerOnboardingGrounding,
  loadOwnerOnboardingGrounding,
  buildOwnerOnboardingWhatsappView,
} = helper;

// Passos 2 e 3 verificados aqui; os passos 4 e 5 foram construídos depois (ADR 0470)
// e passam a ser exigidos como construídos também.
assert(OWNER_ONBOARDING_STEPS.length === 5, 'v2_onboarding_five_steps');
assert(OWNER_ONBOARDING_STEPS[0].built === true && OWNER_ONBOARDING_STEPS[1].built === true && OWNER_ONBOARDING_STEPS[2].built === true, 'v2_steps_1_to_3_must_be_built');
assert(OWNER_ONBOARDING_STEPS[3].built === true && OWNER_ONBOARDING_STEPS[4].built === true, 'v2_steps_4_and_5_must_be_built');
assert(OWNER_ONBOARDING_STEPS[2].canSkip === false, 'v2_whatsapp_must_be_mandatory');

// Passo 2 — Sua empresa
const readyProfile = {
  kind: 'ready',
  profile: {
    organizationId: 'org-1',
    organizationDisplayName: 'Loja Exemplo',
    entityType: 'pj',
    legalName: 'Loja Exemplo LTDA',
    taxId: '00000000000000',
    responsibleName: 'Dona Exemplo',
    contactEmail: 'dona@exemplo.test',
    phone: '11999990000',
    postalCode: '01001000',
    addressLine1: 'Rua Exemplo',
    addressNumber: '10',
    addressComplement: null,
    district: 'Centro',
    city: 'São Paulo',
    stateCode: 'SP',
    website: null,
    businessSegment: 'Comércio de roupas',
    timezone: 'America/Sao_Paulo',
  },
};
const companyReady = buildOwnerOnboardingCompany(readyProfile);
assert(companyReady.status === 'ready' && companyReady.message === null, 'v2_company_ready_status');
assert(companyReady.fields.name === 'Loja Exemplo' && companyReady.fields.segment === 'Comércio de roupas', 'v2_company_ready_prefill');
assert(companyReady.fields.sells === '' && companyReady.fields.hours === '', 'v2_company_missing_fields_start_empty');

const companyMissing = buildOwnerOnboardingCompany({ kind: 'missing' });
assert(companyMissing.status === 'missing' && /ainda não foram concluídos/i.test(companyMissing.message ?? ''), 'v2_company_missing_honest');
assert(companyMissing.fields.name === '' && companyMissing.fields.segment === '', 'v2_company_missing_empty');
const companyForbidden = buildOwnerOnboardingCompany({ kind: 'forbidden' });
assert(companyForbidden.status === 'forbidden' && /não alterar/i.test(companyForbidden.message ?? ''), 'v2_company_forbidden_honest');
const companyUnavailable = buildOwnerOnboardingCompany(null);
assert(companyUnavailable.status === 'unavailable' && /Não foi possível confirmar/i.test(companyUnavailable.message ?? ''), 'v2_company_unavailable_honest');

const validDraft = { name: 'Loja Exemplo', segment: 'Roupas', sells: 'Vestidos e blusas', hours: 'Seg a sex, 8h às 18h' };
assert(validateOwnerOnboardingCompanyDraft(validDraft) === null, 'v2_company_valid_draft_rejected');
for (const field of ['name', 'segment', 'sells', 'hours']) {
  const bad = { ...validDraft, [field]: '   ' };
  assert(typeof validateOwnerOnboardingCompanyDraft(bad) === 'string', `v2_company_empty_field_must_fail:${field}`);
}

// Leitura real da base oficial: normaliza fail-closed e usa só GET.
const facts = normalizeOwnerOnboardingGrounding({
  items: [
    { id: 'f1', type: 'fact', status: 'active', content: 'Vendemos roupas femininas.' },
    { id: 'r1', type: 'rule', status: 'active', content: 'Desconto só com aprovação.' },
    { id: 'f0', type: 'fact', status: 'retired', content: 'Fato antigo.' },
  ],
});
assert(facts.length === 1 && facts[0].id === 'f1' && facts[0].content === 'Vendemos roupas femininas.', 'v2_grounding_normalize_active_facts');
for (const [label, payload] of [
  ['missing-items', {}],
  ['items-not-array', { items: {} }],
  ['unknown-type', { items: [{ id: 'x', type: 'other', status: 'active', content: 'x' }] }],
  ['unknown-status', { items: [{ id: 'x', type: 'fact', status: 'pending', content: 'x' }] }],
  ['empty-content', { items: [{ id: 'x', type: 'fact', status: 'active', content: '  ' }] }],
]) {
  let threw = false;
  try { normalizeOwnerOnboardingGrounding(payload); } catch { threw = true; }
  assert(threw, `v2_grounding_malformed_must_fail_closed:${label}`);
}

let groundingCall = null;
const loadedFacts = await loadOwnerOnboardingGrounding(async (url, init) => {
  groundingCall = { url, init };
  return { status: 200, ok: true, async json() { return { items: [{ id: 'f1', type: 'fact', status: 'active', content: 'Vendemos roupas.' }] }; } };
}, 'org-1');
assert(groundingCall.url === '/api/v1/organizations/org-1/grounding' && groundingCall.init.method === 'GET', 'v2_grounding_route_get_only');
assert(loadedFacts.length === 1, 'v2_grounding_loaded_facts');
let forbiddenThrew = false;
try { await loadOwnerOnboardingGrounding(async () => ({ status: 403, ok: false, async json() { return {}; } }), 'org-1'); } catch { forbiddenThrew = true; }
assert(forbiddenThrew, 'v2_grounding_403_fail_closed');
let malformedThrew = false;
try { await loadOwnerOnboardingGrounding(async () => ({ status: 200, ok: true, async json() { return { items: 'bad' }; } }), 'org-1'); } catch { malformedThrew = true; }
assert(malformedThrew, 'v2_grounding_malformed_response_fail_closed');

// Passo 3 — Conectar WhatsApp: duas opções lado a lado, risco explícito e estado honesto.
assert(OWNER_ONBOARDING_WHATSAPP_OPTIONS.length === 2, 'v2_whatsapp_two_options');
assert(JSON.stringify(OWNER_ONBOARDING_WHATSAPP_OPTIONS.map((option) => option.id)) === JSON.stringify(['qr', 'meta']), 'v2_whatsapp_option_order');
const qrOption = OWNER_ONBOARDING_WHATSAPP_OPTIONS[0];
const metaOption = OWNER_ONBOARDING_WHATSAPP_OPTIONS[1];
assert(/não oficial/i.test(qrOption.badge), 'v2_whatsapp_qr_must_say_not_official');
assert(/bloque/i.test(qrOption.risk ?? ''), 'v2_whatsapp_qr_risk_of_block_must_be_explicit');
assert(/Oficial/i.test(metaOption.badge) && /Meta/i.test(metaOption.badge), 'v2_whatsapp_meta_must_be_official');
assert(metaOption.risk === null, 'v2_whatsapp_meta_has_no_block_risk_box');
assert(metaOption.details.some((item) => /Formulários pré-preenchidos/i.test(item)), 'v2_whatsapp_meta_prefilled_forms_copy_missing');
assert(metaOption.details.some((item) => /Cadastro incorporado/i.test(item)), 'v2_whatsapp_meta_embedded_signup_copy_missing');

const waUnavailable = buildOwnerOnboardingWhatsappView(null, null);
assert(waUnavailable.state === 'unavailable' && waUnavailable.stateLabel === 'Não confirmado agora', 'v2_whatsapp_unavailable_fail_closed');
assert(/Nada foi presumido/i.test(waUnavailable.statusCopy), 'v2_whatsapp_unavailable_copy');
assert(waUnavailable.prefill.available === false && waUnavailable.prefill.companyName === null && /Não foi possível confirmar/i.test(waUnavailable.prefill.message ?? ''), 'v2_whatsapp_prefill_unavailable_fail_closed');

function connectionsWith(state) {
  return {
    company: { id: 'org-1', name: 'Loja Exemplo', role: 'owner' },
    whatsapp: { state },
    email: { state: 'not-configured' },
    personalAssistant: { state: 'not-configured' },
    otherApps: { state: 'not-configured' },
  };
}
const waNotConfigured = buildOwnerOnboardingWhatsappView(connectionsWith('not-configured'), readyProfile);
assert(waNotConfigured.state === 'not-configured' && waNotConfigured.stateLabel === 'Não configurado', 'v2_whatsapp_not_configured_label');
assert(/nenhuma mensagem é enviada/i.test(waNotConfigured.statusCopy), 'v2_whatsapp_not_configured_no_send_copy');
assert(waNotConfigured.prefill.available === true && waNotConfigured.prefill.companyName === 'Loja Exemplo' && waNotConfigured.prefill.phone === '11999990000' && waNotConfigured.prefill.email === 'dona@exemplo.test', 'v2_whatsapp_prefill_from_real_profile');

const waSimulated = buildOwnerOnboardingWhatsappView(connectionsWith('simulated'), { kind: 'missing' });
assert(waSimulated.state === 'simulated' && waSimulated.stateLabel === 'Simulado', 'v2_whatsapp_simulated_label');
assert(/Nenhum número real está vinculado/i.test(waSimulated.statusCopy), 'v2_whatsapp_simulated_honest');
assert(waSimulated.prefill.available === false && /dados cadastrais ainda não foram concluídos/i.test(waSimulated.prefill.message ?? ''), 'v2_whatsapp_prefill_missing_profile_honest');

const waConnected = buildOwnerOnboardingWhatsappView(connectionsWith('connected'), { kind: 'forbidden' });
assert(waConnected.state === 'connected' && /Nenhuma mensagem é enviada/i.test(waConnected.statusCopy), 'v2_whatsapp_connected_still_no_send');
assert(waConnected.prefill.available === false && /não permite conferir/i.test(waConnected.prefill.message ?? ''), 'v2_whatsapp_prefill_forbidden_honest');

// Nada de escrita, envio, fetch direto, armazenamento local ou nome interno nas telas do onboarding.
for (const [label, source] of [
  ['helper', helperSource],
  ['page', pageSource],
  ['company', companySource],
  ['whatsapp', whatsappSource],
  ['stepper', stepperSource],
]) {
  for (const forbidden of ["method: 'POST'", 'method: "POST"', "method: 'PUT'", "method: 'PATCH'", "method: 'DELETE'"]) {
    assert(!source.includes(forbidden), `v2_write_forbidden:${label}:${forbidden}`);
  }
  assert(!/\bfetch\(/.test(source), `v2_direct_fetch_forbidden:${label}`);
  assert(!/sessionStorage|localStorage/.test(source), `v2_browser_storage_forbidden:${label}`);
  assert(!/ELUS360/i.test(source), `v2_elus360_leak_forbidden:${label}`);
  assert(!/type="submit"|onSubmit=/.test(source), `v2_form_submit_forbidden:${label}`);
}
for (const token of ['provedor', 'Paperclip', 'Mastra', 'LLM', 'plugin', 'modelo']) {
  for (const [label, source] of [['helper', helperSource], ['company', companySource], ['whatsapp', whatsappSource]]) {
    assert(!source.includes(token), `v2_jargon_forbidden:${label}:${token}`);
  }
}

// Passo 2: campos, estado honesto de rascunho e retorno ao painel.
for (const required of [
  'primeiro acesso · passo 2 de 5',
  'SUA EMPRESA.',
  'Nome da empresa',
  'Ramo ou segmento',
  'O que a empresa vende',
  'Horário de atendimento (expediente)',
  'nada é salvo',
  'Abrir Empresa',
  'Fazer depois',
  'Continuar',
  'Voltar',
  'readCompanyProfile',
  'loadOwnerOnboardingGrounding',
  'Mostrando as',
  'Tentar novamente',
]) {
  assert(companySource.includes(required), `v2_company_copy_missing:${required}`);
}
assert(companySource.includes('to="/company"'), 'v2_company_page_link_missing');
assert(companySource.includes('to="/"'), 'v2_company_do_later_link_missing');

// Passo 3: duas opções lado a lado, simulação explícita e obrigatoriedade sem "Fazer depois".
for (const required of [
  'primeiro acesso · passo 3 de 5',
  'CONECTAR O WHATSAPP.',
  'Escolha como conectar o WhatsApp',
  'CONECTE O NÚMERO PELO QR CODE.',
  'A conexão por QR Code é real',
  'WhatsApp conectado e vínculo confirmado.',
  'WHATSAPP OFICIAL (EM BREVE).',
  'PRÉVIA DO CADASTRO OFICIAL (NÃO ENVIADO).',
  'loadWhatsappStatus',
  'startWhatsappQrConnection',
  'buildOwnerOnboardingWhatsappConnectionView',
  'to="/office"',
  'Abrir Meu Escritório',
  'disabled',
  'obrigatória',
  'fica pendente',
  'Tentar novamente',
  'md:grid-cols-2',
  'option.title',
  'option.risk',
  'option.details',
  'view.prefill',
]) {
  assert(whatsappSource.includes(required), `v2_whatsapp_copy_missing:${required}`);
}
for (const required of [
  'QR CODE',
  'WHATSAPP OFICIAL',
  'não oficial',
  'Risco de bloqueio',
  'bloquear',
  'Formulários pré-preenchidos',
  'Cadastro incorporado',
  'Oficial · Meta',
]) {
  assert(helperSource.includes(required), `v2_whatsapp_helper_copy_missing:${required}`);
}
assert(!whatsappSource.includes('Fazer depois'), 'v2_whatsapp_must_not_offer_do_later');
assert(!/api\.whatsapp\.com|graph\.facebook\.com|wa\.me/i.test(whatsappSource), 'v2_whatsapp_external_connect_url_forbidden');
assert(!/QRCode|toDataURL|qrcode/i.test(whatsappSource), 'v2_whatsapp_real_qr_forbidden');
assert(whatsappSource.includes('type="radio"') && whatsappSource.includes('type="checkbox"'), 'v2_whatsapp_option_and_risk_controls_missing');

// Página: fluxo local entre os passos 1, 2 e 3, sem persistir progresso.
for (const required of [
  'OwnerOnboardingCompanyStep',
  'OwnerOnboardingWhatsappStep',
  'advanceTo(\'empresa\')',
  'onContinue={() => advanceTo(\'whatsapp\')}',
  'currentKey={step}',
  'completedKeys={completedKeys}',
  'Nesta versão de teste o progresso não é salvo',
  'CONHEÇA A ANA.',
]) {
  assert(pageSource.includes(required), `v2_page_step_flow_missing:${required}`);
}
assert(!pageSource.includes('A próxima etapa ainda não está pronta.'), 'v2_page_stale_step1_message');

assert(String(pkg.scripts.build).includes('node scripts/verify-owner-onboarding-v2.mjs'), 'v2_verifier_not_in_build');

console.log('verify-owner-onboarding-v2: OK');
