import { readFile } from 'node:fs/promises';
import ts from 'typescript';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const ORG_A = '00000000-0000-0000-4000-8000-0000000000a1';
const ORG_B = '00000000-0000-0000-4000-8000-0000000000b1';
const EMP_A = '30000000-0000-0000-4000-8000-0000000000a1';

const moduleSource = await readFile(new URL('../src/ownerScreenReads.ts', import.meta.url), 'utf8');
const companyPage = await readFile(new URL('../src/pages/CompanyPage.tsx', import.meta.url), 'utf8');
const teamPage = await readFile(new URL('../src/pages/TeamPage.tsx', import.meta.url), 'utf8');
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

const compiled = ts.transpileModule(moduleSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const reads = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const { readCompanyProfile, normalizeDigitalEmployeesResponse } = reads;

function jsonResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() { return body; },
  };
}

// ---- Somente leitura: nenhuma escrita nas leituras honestas ----
assert(!moduleSource.includes("method: 'POST'"), 'screen_reads_forbid_post');
assert(!moduleSource.includes("method: 'PUT'"), 'screen_reads_forbid_put');
assert(!moduleSource.includes("method: 'PATCH'"), 'screen_reads_forbid_patch');
assert(!moduleSource.includes("method: 'DELETE'"), 'screen_reads_forbid_delete');

// ---- Empresa: 403 e 404 nunca viram o mesmo "sem dados" ----
const forbidden = await readCompanyProfile(async () => jsonResponse(403, { error: 'forbidden' }), ORG_A);
assert(forbidden.kind === 'forbidden', 'profile_403_must_be_forbidden_not_null');

const missing404 = await readCompanyProfile(async () => jsonResponse(404, { error: 'not-found' }), ORG_A);
assert(missing404.kind === 'missing', 'profile_404_must_be_missing');

const missingNullBody = await readCompanyProfile(async () => jsonResponse(200, { profile: null }), ORG_A);
assert(missingNullBody.kind === 'missing', 'profile_null_body_must_be_missing_pendente');

const completeProfile = {
  organizationId: ORG_A,
  organizationDisplayName: 'Empresa A',
  entityType: 'pj',
  legalName: 'Empresa A LTDA',
  taxId: '12345678000190',
  responsibleName: 'Ana',
  contactEmail: 'ana@empresa.example',
  phone: '+55 11 90000-0000',
  postalCode: '01310-000',
  addressLine1: 'Av. Paulista',
  addressNumber: '1000',
  addressComplement: null,
  district: 'Bela Vista',
  city: 'São Paulo',
  stateCode: 'SP',
  website: null,
  businessSegment: null,
  timezone: 'America/Sao_Paulo',
  completedAt: '2026-12-28T12:00:00.000Z',
  updatedAt: '2026-12-28T12:00:00.000Z',
};
const ready = await readCompanyProfile(async () => jsonResponse(200, { profile: completeProfile }), ORG_A);
assert(ready.kind === 'ready' && ready.profile.organizationId === ORG_A, 'profile_ready_must_carry_profile');

// Falha de leitura nunca é "vazio": vira erro explícito.
{
  let threw = false;
  try { await readCompanyProfile(async () => jsonResponse(500, { error: 'boom' }), ORG_A); } catch { threw = true; }
  assert(threw, 'profile_failure_must_throw_not_empty');
}

// Corpo malformado cai fail-closed, nunca em "sem dados" disfarçado.
for (const [body, label] of [
  [{}, 'missing_profile_key'],
  [null, 'not_object'],
  [{ profile: 42 }, 'profile_not_object'],
]) {
  let threw = false;
  try { await readCompanyProfile(async () => jsonResponse(200, body), ORG_A); } catch { threw = true; }
  assert(threw, `profile_malformed_must_fail_closed:${label}`);
}

// json() que quebra também falha fechado.
{
  let threw = false;
  try {
    await readCompanyProfile(async () => ({ status: 200, ok: true, async json() { throw new Error('corpo ilegível'); } }), ORG_A);
  } catch { threw = true; }
  assert(threw, 'profile_broken_json_must_fail_closed');
}

// A leitura usa a empresa pedida, não outra.
{
  let sawPath = null;
  await readCompanyProfile(async (path) => { sawPath = path; return jsonResponse(403, {}); }, ORG_A);
  assert(typeof sawPath === 'string' && sawPath.includes(ORG_A), 'profile_read_must_target_requested_organization');
  assert(!String(sawPath).includes(ORG_B), 'profile_read_must_not_use_other_organization');
}

// Perfil de outra empresa não confirma a empresa selecionada.
{
  let threw = false;
  try {
    await readCompanyProfile(
      async () => jsonResponse(200, { profile: { ...completeProfile, organizationId: ORG_B } }),
      ORG_A,
    );
  } catch { threw = true; }
  assert(threw, 'profile_wrong_company_must_fail_closed');
}

// ---- Equipe: trabalho só é oferecido com work.available booleano explícito ----
const validEmployee = {
  id: EMP_A,
  name: 'Ana',
  role: 'commercial-assistant',
  status: 'active',
  autonomy: 'supervised',
  activation: { available: false, state: 'active' },
  work: { available: true, state: 'available' },
};
const validHire = {
  catalogKey: 'ana-commercial-v1',
  available: true,
  state: 'available',
};
const normalized = normalizeDigitalEmployeesResponse({ items: [validEmployee], hire: validHire });
assert(normalized.items.length === 1 && normalized.items[0].work.available === true, 'normalized_valid_payload_must_pass_through');
assert(normalized.hire.state === 'available', 'normalized_valid_hire_must_pass_through');

const unavailableEmployee = { ...validEmployee, status: 'paused', activation: { available: true, state: 'available' }, work: { available: false, state: 'unavailable' } };
const unavailableResult = normalizeDigitalEmployeesResponse({ items: [unavailableEmployee], hire: { ...validHire, available: false, state: 'unavailable' } });
assert(unavailableResult.items[0].work.available === false, 'unavailable_work_must_stay_false');

for (const [payload, label] of [
  [{ items: 'nao-e-lista', hire: validHire }, 'items_not_array'],
  [null, 'not_object'],
  [{ items: [{}], hire: validHire }, 'item_not_object_shape'],
  [{ items: [{ ...validEmployee, id: '' }], hire: validHire }, 'missing_id'],
  [{ items: [{ ...validEmployee, name: '' }], hire: validHire }, 'missing_name'],
  [{ items: [{ ...validEmployee, status: 'ligada' }], hire: validHire }, 'unknown_status'],
  [{ items: [{ ...validEmployee, work: undefined }], hire: validHire }, 'work_missing'],
  [{ items: [{ ...validEmployee, work: { available: 'sim', state: 'available' } }], hire: validHire }, 'work_available_not_boolean'],
  [{ items: [{ ...validEmployee, work: { available: true, state: 'talvez' } }], hire: validHire }, 'work_state_unknown'],
  [{ items: [{ ...validEmployee, activation: { available: 'sim', state: 'active' } }], hire: validHire }, 'activation_available_not_boolean'],
  [{ items: [validEmployee] }, 'hire_missing'],
  [{ items: [validEmployee], hire: { ...validHire, available: 'sim' } }, 'hire_available_not_boolean'],
]) {
  let threw = false;
  try { normalizeDigitalEmployeesResponse(payload); } catch { threw = true; }
  assert(threw, `employees_malformed_must_fail_closed:${label}`);
}

// ---- Telas conectadas às leituras honestas ----
assert(companyPage.includes('readCompanyProfile('), 'company_page_must_use_honest_profile_read');
assert(!companyPage.includes('if (response.status === 403) return null;'), 'company_page_403_still_collapses_to_null');
assert(companyPage.includes('Só o dono ou administrador pode conferir os dados cadastrais'), 'company_page_forbidden_copy_missing');
assert(companyPage.includes('ainda não foram concluídos'), 'company_page_missing_copy_missing');
assert(teamPage.includes('normalizeDigitalEmployeesResponse('), 'team_page_must_normalize_before_offering_work');
assert(!teamPage.includes('as DigitalEmployeesResponse'), 'team_page_blind_cast_must_go');
assert(pkg.scripts.build.includes('verify-owner-screen-honesty-v1.mjs'), 'new_verifier_must_run_in_build');

console.log('WANDORA_WEB_OWNER_SCREEN_HONESTY_V1_OK');
