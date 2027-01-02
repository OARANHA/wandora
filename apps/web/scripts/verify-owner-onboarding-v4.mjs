import { readFile } from 'node:fs/promises';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function readSource(path) {
  return readFile(new URL(path, import.meta.url), 'utf8');
}

const characterSource = await readSource('../src/components/AssistantCharacter.tsx');
const pageSource = await readSource('../src/pages/OwnerOnboardingPage.tsx');
const approvalSource = await readSource('../src/components/OwnerOnboardingApprovalStep.tsx');
const pkg = JSON.parse((await readSource('../package.json')).replace(/^\uFEFF/, ''));

// Uma única planta: o mesmo SVG/origem geométrica serve aos dois mascotes oficiais
// (Wandora verde-lima = Ana; escritório azul/roxo = Félix); variam paleta e emblema.
assert((characterSource.match(/<svg\b/g) ?? []).length === 1, 'v4_single_svg_plant_required');
assert((characterSource.match(/<\/svg>/g) ?? []).length === 1, 'v4_single_svg_close_required');
assert((characterSource.match(/<defs>/g) ?? []).length === 1, 'v4_single_defs_required');
assert(characterSource.includes('viewBox="0 0 240 300"'), 'v4_character_viewbox_missing');
assert(characterSource.includes("data-testid={`assistant-character-${variant}`}"), 'v4_character_testid_missing');
assert(characterSource.includes('<ellipse cx="120" cy="284"'), 'v4_character_shadow_missing');
assert(characterSource.includes('<circle cx="50" cy="92" r="19"'), 'v4_character_ear_missing');
assert(characterSource.includes('<rect x="54" y="34" width="132" height="108" rx="46"'), 'v4_character_head_missing');
assert(characterSource.includes('<rect x="72" y="54" width="96" height="68" rx="30"'), 'v4_character_visor_missing');
assert(characterSource.includes('M74 44 C62 36 54 24 58 10'), 'v4_character_hair_missing');
assert(characterSource.includes('url(#${eyeGradientId})'), 'v4_character_eye_gradient_missing');
assert(characterSource.includes('url(#${mouthGradientId})'), 'v4_character_mouth_gradient_missing');
assert(characterSource.includes('url(#${markGradientId})'), 'v4_character_mark_gradient_missing');

// Paletas: as duas referências oficiais (Wandora verde / escritório azul-roxo).
const expectedKeys = [
  'shell', 'shellShade', 'joint', 'visor', 'eyeTop', 'eyeMid', 'eyeBottom', 'brow', 'cheek',
  'mouthTop', 'mouthBottom', 'hairA', 'hairB', 'ear', 'earShade', 'accent', 'accent2', 'emblem', 'emblemRing',
  'markA', 'markB', 'markC',
];
assert(characterSource.includes("felix: {") && characterSource.includes("ana: {"), 'v4_palettes_felix_and_ana_required');
assert((characterSource.match(/\bbrand:/g) ?? []).length >= 2, 'v4_palette_brand_required');
for (const key of expectedKeys) {
  const occurrences = (characterSource.match(new RegExp(`\\b${key}:`, 'g')) ?? []).length;
  assert(occurrences >= 2, `v4_palette_key_missing_in_variants:${key}`);
}
// Cores extraídas dos dois mascotes oficiais anexados pelo Aranha em 02/01/2027.
for (const requiredColor of ['#f7f5f0', '#e3e0d9', '#008ffe', '#a532fb', '#00e8f8', '#d13dff']) {
  assert(characterSource.includes(requiredColor), `v4_felix_source_color_missing:${requiredColor}`);
}
for (const requiredColor of ['#d9ff08', '#e0f808', '#c0f000', '#d4fa03']) {
  assert(characterSource.includes(requiredColor), `v4_ana_source_color_missing:${requiredColor}`);
}
assert(characterSource.includes("brand: 'wandora'") && characterSource.includes("brand: 'elus'"), 'v4_brand_markers_missing');

// Emblema do peito: W da Wandora na Ana e infinito azul-roxo no Félix; única diferença além da paleta.
assert((characterSource.match(/<circle cx="120" cy="182" r="19"/g) ?? []).length === 1, 'v4_emblem_geometry_duplicated');
assert(characterSource.includes('M109 173.5 L114.5 191 L120 179.5 L125.5 191 L131 173.5'), 'v4_wandora_w_mark_missing');
assert(characterSource.includes('M120 182 C115 172 104 172 104 182'), 'v4_elus_infinity_mark_missing');
assert((characterSource.match(/palette\.brand/g) ?? []).length === 1, 'v4_brand_must_only_select_chest_mark');
assert(characterSource.includes("palette.brand === 'wandora' ?"), 'v4_brand_switch_missing');

// Variantes compartilham a planta: a geometria aparece uma única vez e só paleta/emblema variam.
assert(characterSource.includes('const palette = ASSISTANT_CHARACTER_PALETTES[variant];'), 'v4_palette_selection_missing');
assert((characterSource.match(/<rect x="54" y="34" width="132" height="108" rx="46"/g) ?? []).length === 1, 'v4_head_geometry_duplicated');
assert((characterSource.match(/<path d="M84 42 /g) ?? []).length === 1, 'v4_hair_geometry_duplicated');
assert((characterSource.match(/<path d="M128 40 /g) ?? []).length === 1, 'v4_hair_right_geometry_duplicated');
assert((characterSource.match(/<rect x="80" y="148" width="80" height="74" rx="30"/g) ?? []).length === 1, 'v4_torso_geometry_duplicated');
assert((characterSource.match(/<rect x="75" y="250" width="42" height="27" rx="13"/g) ?? []).length === 1, 'v4_boot_left_geometry_duplicated');
assert((characterSource.match(/<rect x="123" y="250" width="42" height="27" rx="13"/g) ?? []).length === 1, 'v4_boot_right_geometry_duplicated');
assert(!/\bif \(variant|variant === 'felix'\s*\?\s*</.test(characterSource), 'v4_variant_must_not_branch_geometry');
assert(!/<img\b|href=["']https?:|xlinkHref/i.test(characterSource), 'v4_external_image_forbidden');
assert(!/ELUS360/i.test(characterSource), 'v4_character_must_not_expose_elus360');
for (const token of ['provedor', 'Paperclip', 'Mastra', 'LLM', 'plugin', 'modelo']) {
  assert(!characterSource.includes(token), `v4_character_jargon_forbidden:${token}`);
}
for (const forbidden of ["method: 'POST'", "method: 'PUT'", "method: 'PATCH'", "method: 'DELETE'"]) {
  assert(!characterSource.includes(forbidden), `v4_character_write_forbidden:${forbidden}`);
}
assert(!/\bfetch\(/.test(characterSource), 'v4_character_fetch_forbidden');
assert(!/sessionStorage|localStorage/.test(characterSource), 'v4_character_storage_forbidden');

// Uso no onboarding: Ana (mascote Wandora verde-lima) no passo 1 e na aprovação simulada.
assert(pageSource.includes("import { AssistantCharacter } from '../components/AssistantCharacter';"), 'v4_page_character_import_missing');
assert(pageSource.includes('data-testid="owner-onboarding-assistant-identity"'), 'v4_page_character_wrapper_missing');
assert(pageSource.includes('<AssistantCharacter variant="ana"'), 'v4_page_must_render_ana_variant');
assert(approvalSource.includes("import { AssistantCharacter } from './AssistantCharacter';"), 'v4_approval_character_import_missing');
assert(approvalSource.includes('<AssistantCharacter variant="ana" decorative'), 'v4_approval_must_render_decorative_ana');
assert(!/variant="felix"/.test(pageSource + approvalSource), 'v4_onboarding_must_use_ana_variant_only');

assert(String(pkg.scripts.build).includes('node scripts/verify-owner-onboarding-v4.mjs'), 'v4_verifier_not_in_build');

console.log('verify-owner-onboarding-v4: OK');
