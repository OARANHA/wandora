import { readFile } from 'node:fs/promises';
import { deepStrictEqual } from 'node:assert/strict';
import ts from 'typescript';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function equal(actual, expected, message) {
  if (actual !== expected) throw new Error(message);
}

async function readSource(path) {
  return readFile(new URL(path, import.meta.url), 'utf8');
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

const ORG = '00000000-0000-4000-8000-0000000000a1';
const ORG_OTHER = '00000000-0000-4000-8000-0000000000b1';
const USER = '10000000-0000-4000-8000-0000000000a1';

const whatsappHelperSource = await readSource('../src/officeWhatsapp.ts');
const ownerOnboardingSource = await readSource('../src/ownerOnboarding.ts');
const whatsappSource = await readSource('../src/components/OwnerOnboardingWhatsappStep.tsx');
const nginx = await readSource('../nginx.conf');
const pkg = JSON.parse((await readSource('../package.json')).replace(/^\uFEFF/, ''));

function loadModule(source) {
  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

const whatsappHelper = await loadModule(whatsappHelperSource);
const ownerOnboarding = await loadModule(ownerOnboardingSource);

const {
  OFFICE_WHATSAPP_RISK_VERSION,
  normalizeOfficeWhatsappStatus,
  normalizeOfficeWhatsappQr,
  normalizeOfficeWhatsappRevoke,
  loadWhatsappStatus,
  startWhatsappQrConnection,
  loadWhatsappQrImage,
  revokeWhatsappConnection,
} = whatsappHelper;
const { buildOwnerOnboardingWhatsappConnectionView } = ownerOnboarding;

function jsonResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() { return body; },
  };
}

function statusPayload(state, extra = {}) {
  const base = {
    organizationId: ORG,
    realAvailable: true,
    state,
    providerStatus: null,
    qrAvailable: false,
    binding: null,
  };
  if (state === 'connected') {
    return { ...base, state, providerStatus: 'WORKING', binding: { connectedAt: '2027-01-02T12:00:00.000Z', connectedByUserId: USER }, ...extra };
  }
  if (state === 'pending') {
    return { ...base, state, providerStatus: 'SCAN_QR_CODE', qrAvailable: true, ...extra };
  }
  if (state === 'not-started') {
    return { ...base, state, providerStatus: 'NOT_STARTED', ...extra };
  }
  if (state === 'disconnected') {
    return { ...base, state, providerStatus: 'STOPPED', ...extra };
  }
  if (state === 'not-configured') {
    return { ...base, state, realAvailable: false, ...extra };
  }
  if (state === 'unavailable') {
    return { ...base, state, ...extra };
  }
  throw new Error(`unknown fixture state ${state}`);
}

assert(OFFICE_WHATSAPP_RISK_VERSION === 'qr-ban-risk-v1', 'v5_risk_version_mismatch');

// Normalização fail-closed dos estados reais.
for (const state of ['connected', 'pending', 'not-started', 'disconnected', 'not-configured', 'unavailable']) {
  const normalized = normalizeOfficeWhatsappStatus(statusPayload(state), ORG);
  assert(normalized.state === state && normalized.organizationId === ORG, `v5_status_valid_${state}`);
}
const pendingStarting = normalizeOfficeWhatsappStatus(
  statusPayload('pending', { providerStatus: 'STARTING', qrAvailable: false }),
  ORG,
);
assert(pendingStarting.state === 'pending' && pendingStarting.qrAvailable === false, 'v5_pending_starting_valid');
const revokedButWorking = normalizeOfficeWhatsappStatus(
  statusPayload('disconnected', { providerStatus: 'WORKING' }),
  ORG,
);
assert(revokedButWorking.state === 'disconnected' && revokedButWorking.providerStatus === 'WORKING', 'v5_revoked_not_auto_connected');

for (const [label, payload] of [
  ['connected_without_binding', statusPayload('connected', { binding: null })],
  ['connected_wrong_provider', statusPayload('connected', { providerStatus: 'STOPPED' })],
  ['connected_qr_available', statusPayload('connected', { qrAvailable: true })],
  ['pending_with_binding', statusPayload('pending', { binding: { connectedAt: '2027-01-02T12:00:00.000Z', connectedByUserId: USER } })],
  ['pending_qr_mismatch', statusPayload('pending', { qrAvailable: false })],
  ['unknown_state', { ...statusPayload('not-started'), state: 'pretend-connected' }],
  ['missing_real_available', { ...statusPayload('not-started'), realAvailable: 'true' }],
  ['missing_qr_available', { ...statusPayload('not-started'), qrAvailable: 1 }],
  ['unknown_provider_status', { ...statusPayload('not-started'), providerStatus: 'PRETEND' }],
  ['binding_on_disconnected', { ...statusPayload('disconnected'), binding: { connectedAt: '2027-01-02T12:00:00.000Z', connectedByUserId: USER } }],
  ['wrong_org', { ...statusPayload('not-started'), organizationId: ORG_OTHER }],
  ['not_object', 'bad'],
]) {
  let thrown = false;
  try {
    normalizeOfficeWhatsappStatus(payload, ORG);
  } catch {
    thrown = true;
  }
  assert(thrown, `v5_status_invalid_fail_closed:${label}`);
}

// View do onboarding: Continuar só habilita com connected + binding real.
const connectedView = buildOwnerOnboardingWhatsappConnectionView(normalizeOfficeWhatsappStatus(statusPayload('connected'), ORG));
assert(connectedView.state === 'connected' && connectedView.continueEnabled === true, 'v5_connected_advances');
assert(connectedView.canStartQr === false && connectedView.showDisconnect === true, 'v5_connected_actions');
assert(/^Conectado em /.test(connectedView.bindingLabel ?? ''), 'v5_connected_binding_label');

const forcedConnected = buildOwnerOnboardingWhatsappConnectionView({ ...statusPayload('connected'), binding: null });
assert(forcedConnected.continueEnabled === false && forcedConnected.state === 'unavailable', 'v5_connected_without_binding_never_advances');

const nullView = buildOwnerOnboardingWhatsappConnectionView(null);
assert(nullView.continueEnabled === false && nullView.state === 'unavailable', 'v5_missing_status_fail_closed');

const pendingView = buildOwnerOnboardingWhatsappConnectionView(normalizeOfficeWhatsappStatus(statusPayload('pending'), ORG));
assert(pendingView.continueEnabled === false && pendingView.canStartQr === true && pendingView.qrAvailable === true, 'v5_pending_does_not_advance');

for (const [state, canStart] of [
  ['not-started', true],
  ['disconnected', true],
  ['not-configured', false],
  ['unavailable', false],
]) {
  const view = buildOwnerOnboardingWhatsappConnectionView(normalizeOfficeWhatsappStatus(statusPayload(state), ORG));
  assert(view.continueEnabled === false, `v5_state_does_not_advance:${state}`);
  assert(view.canStartQr === canStart, `v5_state_can_start:${state}`);
}

const connectedAgain = buildOwnerOnboardingWhatsappConnectionView(normalizeOfficeWhatsappStatus(statusPayload('connected'), ORG));
assert(connectedAgain.continueEnabled === true, 'v5_connected_can_reconnect_after_disconnect');

// Loaders de status: GET exato, só a empresa pedida, erro/timeout não libera.
const statusCalls = [];
const loadedStatus = await loadWhatsappStatus(async (url, init) => {
  statusCalls.push({ url, method: init?.method ?? 'GET' });
  return jsonResponse(200, statusPayload('not-started'));
}, ORG);
assert(loadedStatus.state === 'not-started', 'v5_status_loaded');
assert(statusCalls.length === 1, 'v5_status_single_call');
assert(statusCalls[0].url === `/api/v1/organizations/${ORG}/office-connections/whatsapp/status`, 'v5_status_route_exact');
assert(statusCalls[0].method === 'GET', 'v5_status_get_only');

await expectRejects(
  loadWhatsappStatus(async () => jsonResponse(401, { error: 'unauthorized' }), ORG),
  /sessão expirou/i,
  'v5_status_401_fail_closed',
);
await expectRejects(
  loadWhatsappStatus(async () => jsonResponse(403, { error: 'forbidden' }), ORG),
  /dono ou administrador/i,
  'v5_status_403_fail_closed',
);
await expectRejects(
  loadWhatsappStatus(async () => jsonResponse(503, { error: 'whatsapp-provider-unavailable' }), ORG),
  /Nada foi conectado/i,
  'v5_status_503_fail_closed',
);
await expectRejects(
  loadWhatsappStatus(async () => jsonResponse(200, statusPayload('connected', { binding: null })), ORG),
  /não pôde ser lido com segurança/i,
  'v5_status_malformed_fail_closed',
);
await expectRejects(
  loadWhatsappStatus(async () => jsonResponse(200, { ...statusPayload('not-started'), organizationId: ORG_OTHER }), ORG),
  /não pertencem à empresa selecionada/i,
  'v5_status_foreign_company_fail_closed',
);

// Iniciar QR: POST exato com confirmação de risco, sem simulação.
const startCalls = [];
const started = await startWhatsappQrConnection(async (url, init) => {
  startCalls.push({ url, method: init?.method, headers: init?.headers, body: init?.body });
  return jsonResponse(200, statusPayload('pending'));
}, ORG);
assert(started.state === 'pending', 'v5_start_pending');
assert(startCalls.length === 1, 'v5_start_single_call');
assert(startCalls[0].url === `/api/v1/organizations/${ORG}/office-connections/whatsapp/connect`, 'v5_start_route_exact');
assert(startCalls[0].method === 'POST', 'v5_start_post');
assert(startCalls[0].headers?.['Content-Type'] === 'application/json', 'v5_start_json_header');
deepStrictEqual(JSON.parse(startCalls[0].body), {
  riskAcknowledged: true,
  riskVersion: 'qr-ban-risk-v1',
}, 'v5_start_risk_body');

await expectRejects(
  startWhatsappQrConnection(async () => jsonResponse(400, { error: 'whatsapp-risk-not-acknowledged' }), ORG),
  /confirmação de risco/i,
  'v5_start_risk_required',
);
await expectRejects(
  startWhatsappQrConnection(async () => jsonResponse(503, { error: 'whatsapp-provider-unavailable' }), ORG),
  /Nada foi conectado/i,
  'v5_start_error_fail_closed',
);
await expectRejects(
  startWhatsappQrConnection(async () => jsonResponse(200, statusPayload('connected', { binding: null })), ORG),
  /não pôde ser lido com segurança/i,
  'v5_start_fake_connected_rejected',
);

// QR real: PNG limitado e validado; erro/409 não libera.
const qrPayload = { organizationId: ORG, imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
const qrCalls = [];
equal(normalizeOfficeWhatsappQr(qrPayload, ORG), qrPayload.imageDataUrl, 'v5_qr_normalize');
const loadedQr = await loadWhatsappQrImage(async (url, init) => {
  qrCalls.push({ url, method: init?.method ?? 'GET' });
  return jsonResponse(200, qrPayload);
}, ORG);
assert(loadedQr === qrPayload.imageDataUrl, 'v5_qr_loaded');
assert(qrCalls[0].url === `/api/v1/organizations/${ORG}/office-connections/whatsapp/qr`, 'v5_qr_route_exact');
assert(qrCalls[0].method === 'GET', 'v5_qr_get_only');
for (const [label, bad] of [
  ['html', { organizationId: ORG, imageDataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }],
  ['wrong_org', { organizationId: ORG_OTHER, imageDataUrl: qrPayload.imageDataUrl }],
  ['not_png_prefix', { organizationId: ORG, imageDataUrl: 'data:image/jpeg;base64,AAAA' }],
  ['too_large', { organizationId: ORG, imageDataUrl: `data:image/png;base64,${'A'.repeat(1_500_001)}` }],
]) {
  let thrown = false;
  try {
    normalizeOfficeWhatsappQr(bad, ORG);
  } catch {
    thrown = true;
  }
  assert(thrown, `v5_qr_invalid_fail_closed:${label}`);
}
await expectRejects(
  loadWhatsappQrImage(async () => jsonResponse(409, { error: 'whatsapp-qr-not-ready' }), ORG),
  /ainda não está pronto/i,
  'v5_qr_409_honest',
);
await expectRejects(
  loadWhatsappQrImage(async () => jsonResponse(503, { error: 'whatsapp-provider-unavailable' }), ORG),
  /Nada foi conectado/i,
  'v5_qr_503_fail_closed',
);

// Revogar/desconectar: POST exato e resultado estrito.
const revokeCalls = [];
const revoked = await revokeWhatsappConnection(async (url, init) => {
  revokeCalls.push({ url, method: init?.method });
  return jsonResponse(200, { organizationId: ORG, state: 'disconnected', providerConfirmed: true });
}, ORG);
deepStrictEqual(revoked, { providerConfirmed: true }, 'v5_revoke_result');
assert(revokeCalls[0].url === `/api/v1/organizations/${ORG}/office-connections/whatsapp/revoke`, 'v5_revoke_route_exact');
assert(revokeCalls[0].method === 'POST', 'v5_revoke_post');
equal(normalizeOfficeWhatsappRevoke(
  { organizationId: ORG, state: 'disconnected', providerConfirmed: false },
  ORG,
).providerConfirmed, false, 'v5_revoke_unconfirmed_honest');
for (const [label, bad] of [
  ['not_disconnected', { organizationId: ORG, state: 'connected', providerConfirmed: true }],
  ['missing_provider', { organizationId: ORG, state: 'disconnected' }],
  ['wrong_org', { organizationId: ORG_OTHER, state: 'disconnected', providerConfirmed: true }],
]) {
  let thrown = false;
  try {
    normalizeOfficeWhatsappRevoke(bad, ORG);
  } catch {
    thrown = true;
  }
  assert(thrown, `v5_revoke_invalid_fail_closed:${label}`);
}
await expectRejects(
  revokeWhatsappConnection(async () => jsonResponse(503, { error: 'whatsapp-connection-unavailable' }), ORG),
  /Nada foi conectado|Não foi possível/i,
  'v5_revoke_503_fail_closed',
);

// Helper não chama rede por conta própria nem guarda segredo/local storage.
for (const forbidden of ['method: \'DELETE\'', 'method: "DELETE"', 'sessionStorage', 'localStorage', 'ELUS360', 'Paperclip', 'Mastra', 'LLM', 'plugin', 'provedor']) {
  assert(!whatsappHelperSource.includes(forbidden), `v5_helper_forbidden:${forbidden}`);
}
assert(!/\bfetch\s*\(/.test(whatsappHelperSource), 'v5_helper_direct_fetch_forbidden');

// Tela: QR real (sem simulação), risco explícito, Continuar só com vínculo, desconectar e Meta "em breve" sem botão falso.
for (const required of [
  'loadWhatsappStatus',
  'startWhatsappQrConnection',
  'loadWhatsappQrImage',
  'revokeWhatsappConnection',
  'buildOwnerOnboardingWhatsappConnectionView',
  'data-testid="owner-onboarding-whatsapp-qr-image"',
  '<img',
  'src={qrQuery.data}',
  'alt="QR Code real para conectar o WhatsApp"',
  'disabled={!riskAcknowledged || startMutation.isPending}',
  'Entendi que o QR Code não é o caminho oficial e que o número pode ser bloqueado.',
  'Gerar QR Code',
  'disabled={!connection.continueEnabled}',
  'if (!connection.continueEnabled) return;',
  'Desconectar',
  'Confirmar desconexão',
  'role="alert"',
  'Tentar novamente',
  'WHATSAPP OFICIAL (EM BREVE).',
  'PRÉVIA DO CADASTRO OFICIAL (NÃO ENVIADO).',
  'obrigatória',
  'fica pendente',
]) {
  assert(whatsappSource.includes(required), `v5_whatsapp_source_missing:${required}`);
}
for (const forbidden of [
  'NENHUM QR REAL FOI GERADO.',
  'QR SIMULADO',
  'qr simulado',
  'simulação',
  'type="submit"',
  'sessionStorage',
  'localStorage',
  'ELUS360',
  'Paperclip',
  'provedor',
  'plugin',
]) {
  assert(!whatsappSource.includes(forbidden), `v5_whatsapp_source_forbidden:${forbidden}`);
}
assert(!/\bfetch\s*\(/.test(whatsappSource), 'v5_whatsapp_direct_fetch_forbidden');
assert(!/api\.whatsapp\.com|graph\.facebook\.com|wa\.me/i.test(whatsappSource), 'v5_whatsapp_external_url_forbidden');
assert(!/QRCode|toDataURL|qrcode/i.test(whatsappSource), 'v5_whatsapp_fake_qr_forbidden');

const officialSection = /data-testid="owner-onboarding-whatsapp-official-soon"([\s\S]*?)<\/section>/.exec(whatsappSource)?.[1] ?? '';
assert(officialSection.length > 0, 'v5_official_section_missing');
assert(!officialSection.includes('<button') && !officialSection.includes('onClick'), 'v5_official_route_must_not_have_fake_button');
assert(officialSection.includes('não existe botão para simular'), 'v5_official_route_must_be_honest');

const qrSection = /data-testid="owner-onboarding-whatsapp-qr"([\s\S]*?)<\/section>/.exec(whatsappSource)?.[1] ?? '';
assert(qrSection.length > 0, 'v5_qr_section_missing');
assert(qrSection.includes('disabled={!riskAcknowledged || startMutation.isPending}'), 'v5_qr_button_requires_risk_ack');
assert(whatsappSource.includes('useMutation'), 'v5_mutations_must_be_explicit');
assert(!whatsappSource.includes('setState(\'connected\')') && !whatsappSource.includes("setState('connected')"), 'v5_click_must_not_mark_connected');

// Bridge exato no nginx, com método/JSON e sem vazar cookie ou idempotência.
const bridge = /location ~ "\^\/api\/v1\/organizations\/\[0-9A-Fa-f\]\{8\}-\[0-9A-Fa-f\]\{4\}-\[0-9A-Fa-f\]\{4\}-\[0-9A-Fa-f\]\{4\}-\[0-9A-Fa-f\]\{12\}\/office-connections\/whatsapp\/\(status\|connect\|qr\|revoke\)\$" \{([\s\S]*?)\n  \}/.exec(nginx)?.[1];
assert(Boolean(bridge), 'v5_nginx_bridge_missing');
assert(bridge.includes('proxy_pass http://wandora-core:8788;'), 'v5_nginx_core_proxy_missing');
assert(bridge.includes('proxy_set_header Authorization $http_authorization;'), 'v5_nginx_authorization_forwarding_missing');
assert(bridge.includes('proxy_set_header Cookie "";'), 'v5_nginx_cookie_stripping_missing');
assert(!bridge.includes('Idempotency-Key'), 'v5_nginx_idempotency_unexpected');
assert(nginx.includes('location /api/ {\n    return 404;\n  }'), 'v5_nginx_generic_api_boundary_not_closed');

assert(String(pkg.scripts.build).includes('node scripts/verify-owner-onboarding-v5.mjs'), 'v5_verifier_not_in_build');

console.log('verify-owner-onboarding-v5: OK');
