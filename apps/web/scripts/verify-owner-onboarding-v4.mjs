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

// Uma única planta: o mesmo SVG/origem geométrica serve às duas variantes de cor.
assert((characterSource.match(/<svg\b/g) ?? []).length === 1, 'v4_single_svg_plant_required');
assert((characterSource.match(/<\/svg>/g) ?? []).length === 1, 'v4_single_svg_close_required');
assert((characterSource.match(/<defs>/g) ?? []).length === 1, 'v4_single_defs_required');
assert(characterSource.includes('viewBox="0 0 240 300"'), 'v4_character_viewbox_missing');
assert(characterSource.includes("data-testid={`assistant-character-${variant}`}"), 'v4_character_testid_missing');
assert(characterSource.includes('<ellipse cx="120" cy="282"'), 'v4_character_shadow_missing');
assert(characterSource.includes('<circle cx="50" cy="92" r="19"'), 'v4_character_ear_missing');
assert(characterSource.includes('<rect x="54" y="34" width="132" height="108" rx="46"'), 'v4_character_head_missing');
assert(characterSource.includes('<rect x="72" y="54" width="96" height="68" rx="30"'), 'v4_character_visor_missing');
assert(characterSource.includes('M74 44 C62 36 54 24 58 10'), 'v4_character_hair_missing');
assert(characterSource.includes('url(#${eyeGradientId})'), 'v4_character_eye_gradient_missing');
assert(characterSource.includes('url(#${mouthGradientId})'), 'v4_character_mouth_gradient_missing');

// Paletas: Félix mantém as cores do escritório 3D; Ana é a mesma planta com cor ajustada.
const expectedKeys = [
  'shell', 'shellShade', 'joint', 'visor', 'eyeTop', 'eyeMid', 'eyeBottom', 'brow', 'cheek',
  'mouthTop', 'mouthBottom', 'hairA', 'hairB', 'ear', 'earShade', 'accent', 'accent2', 'emblem', 'emblemRing',
];
assert(characterSource.includes("felix: {") && characterSource.includes("ana: {"), 'v4_palettes_felix_and_ana_required');
for (const key of expectedKeys) {
  const occurrences = (characterSource.match(new RegExp(`\\b${key}:`, 'g')) ?? []).length;
  assert(occurrences >= 2, `v4_palette_key_missing_in_variants:${key}`);
}
for (const requiredColor of ['#f6f3ec', '#e6e2d9', '#04060a', '#1d74ff', '#8a3dff', '#63e1ff']) {
  assert(characterSource.includes(requiredColor), `v4_felix_source_color_missing:${requiredColor}`);
}
assert(characterSource.includes("ana: {") && characterSource.includes("'#d2e823'"), 'v4_ana_color_variant_missing');
assert(characterSource.includes("hairB: '#7ea814'"), 'v4_ana_second_hair_tone_missing');
assert(characterSource.includes("emblemRing: '#d2e823'"), 'v4_ana_emblem_color_missing');

// Variantes compartilham a planta: a geometria aparece uma única vez e só a paleta varia.
assert(characterSource.includes('const palette = ASSISTANT_CHARACTER_PALETTES[variant];'), 'v4_palette_selection_missing');
assert((characterSource.match(/<rect x="54" y="34" width="132" height="108" rx="46"/g) ?? []).length === 1, 'v4_head_geometry_duplicated');
assert((characterSource.match(/<circle cx="120" cy="181" r="19"/g) ?? []).length === 1, 'v4_emblem_geometry_duplicated');
assert((characterSource.match(/<path d="M84 42 /g) ?? []).length === 1, 'v4_hair_geometry_duplicated');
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

// Uso no onboarding: Ana (variante de cor) no passo 1 e na aprovação simulada.
assert(pageSource.includes("import { AssistantCharacter } from '../components/AssistantCharacter';"), 'v4_page_character_import_missing');
assert(pageSource.includes('data-testid="owner-onboarding-assistant-identity"'), 'v4_page_character_wrapper_missing');
assert(pageSource.includes('<AssistantCharacter variant="ana"'), 'v4_page_must_render_ana_variant');
assert(approvalSource.includes("import { AssistantCharacter } from './AssistantCharacter';"), 'v4_approval_character_import_missing');
assert(approvalSource.includes('<AssistantCharacter variant="ana" decorative'), 'v4_approval_must_render_decorative_ana');
assert(!/variant="felix"/.test(pageSource + approvalSource), 'v4_onboarding_must_use_ana_variant_only');

assert(String(pkg.scripts.build).includes('node scripts/verify-owner-onboarding-v4.mjs'), 'v4_verifier_not_in_build');

console.log('verify-owner-onboarding-v4: OK');
