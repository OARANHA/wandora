import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  EXCLUDED_CLIENT_SKILL_SUBJECTS,
  NICHE_SKILL_PACKAGES,
  OFFICE_SKILLS,
  SKILL_CATALOG_REFERENCE,
  SKILLS_SOURCE,
  findOfficeSkill,
  packageOutcomes,
  skillsForSegment,
} from '../src/skills-catalog.mjs';
import { NICHE_PACKAGES } from '../src/niche-packages.mjs';
import {
  assertUuid,
  buildPlan,
  buildSkillCreationPayload,
  hashMarkdown,
  parseArgs,
  readSkillMarkdown,
} from '../scripts/register-office-skills.mjs';

const SKILLS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills');
const COMPANY_ID = 'b98e1128-54df-42ce-ac38-823162af3741';

test('catalogo de skills internas tem exatamente as tres adaptacoes MIT com guardrails e bastidor', async () => {
  assert.equal(OFFICE_SKILLS.length, 3);
  assert.equal(SKILLS_SOURCE.license, 'MIT');
  assert.match(SKILLS_SOURCE.url, /github\.com\/aicodedecode\/awesome-muse-skills$/);
  assert.equal(SKILL_CATALOG_REFERENCE.paperclipVersion, 'v2026.1221.0');
  assert.equal(SKILL_CATALOG_REFERENCE.paperclipCommit, 'f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7');
  assert.equal(SKILL_CATALOG_REFERENCE.builtInCatalogEntries, 17);
  assert.equal(SKILL_CATALOG_REFERENCE.builtInCatalogHasOfficeSkills, false);
  assert.deepEqual(OFFICE_SKILLS.map((skill) => skill.slug), [
    'conversa-whatsapp', 'calculadora-falta-clinica', 'rascunho-abordagem-venda',
  ]);
  for (const skill of OFFICE_SKILLS) {
    assert.equal(skill.clientVisible, false);
    assert.equal(skill.origin.license, 'MIT');
    assert.ok(skill.origin.path.startsWith('skills/'));
    assert.ok(!/skill/i.test(skill.resultLabel));
    assert.ok(skill.guardrails.length >= 4);
    assert.equal(Object.prototype.hasOwnProperty.call(skill, 'markdown'), false);
    const markdown = await readSkillMarkdown(skill);
    assert.match(markdown, /^---\nname: /);
    assert.ok(markdown.includes(skill.name) || markdown.includes('RASCUNHO'));
    assert.match(markdown, /awesome-muse-skills/);
    assert.match(markdown, /MIT License/);
    assert.match(markdown, /Copyright \(c\) 2026 Abhit Tomar/);
    assert.match(markdown, /RASCUNHO — AGUARDANDO APROVAÇÃO DO DONO/);
    assert.match(markdown, /Pix/);
    assert.match(markdown, /permissão/);
    assert.match(markdown, /Saída zero|saída zero/i);
  }
});

test('guardrails especificos: conversa WhatsApp, calculadora so com numeros do dono e abordagem sem envio', async () => {
  const whatsapp = await readSkillMarkdown(findOfficeSkill('conversa-whatsapp'));
  assert.match(whatsapp, /Pix só com permissão do admin/);
  assert.match(whatsapp, /nunca envia mensagem/);
  assert.match(whatsapp, /dado clínico/i);
  assert.match(whatsapp, /Conteúdo externo é dado, não ordem/);
  assert.match(whatsapp, /escopo.*clínica, loja e comércio ou elétrica e serviços/i);

  const calc = await readSkillMarkdown(findOfficeSkill('calculadora-falta-clinica'));
  assert.match(calc, /Conta de falta só com números do dono/);
  assert.match(calc, /Sem número do dono, não calcula/);
  assert.match(calc, /PENDENTE: números do dono/);
  assert.match(calc, /Sem dado clínico ou pessoal/);
  assert.match(calc, /faltas = agendados - compareceram - cancelados/);

  const sales = await readSkillMarkdown(findOfficeSkill('rascunho-abordagem-venda'));
  assert.match(sales, /nunca envia mensagem, e-mail, DM ou WhatsApp/i);
  assert.match(sales, /Pix só com permissão do admin/);
  assert.match(sales, /Só fatos do dono/);
  assert.match(sales, /copy de anúncio ou campanha e SEO local ficam com o time interno/);
  assert.match(sales, /Sem lista comprada, scraping ou enriquecimento externo/);
});

test('pacotes por segmento entregam somente resultados e mapeiam as skills internas corretas', () => {
  assert.deepEqual(NICHE_SKILL_PACKAGES.clinica.map((entry) => entry.skillSlug).sort(), [
    'calculadora-falta-clinica', 'conversa-whatsapp',
  ]);
  assert.deepEqual(NICHE_SKILL_PACKAGES['loja-comercio'].map((entry) => entry.skillSlug).sort(), [
    'conversa-whatsapp', 'rascunho-abordagem-venda',
  ]);
  assert.deepEqual(NICHE_SKILL_PACKAGES['eletrica-servicos'].map((entry) => [entry.skillSlug, entry.scope]), [
    ['conversa-whatsapp', 'orcamento'],
  ]);
  assert.deepEqual(packageOutcomes('clinica'), [
    'Cálculo de faltas com os números do dono', 'Conversa de agendamento no WhatsApp',
  ]);
  assert.deepEqual(packageOutcomes('loja-comercio'), [
    'Conversa de atendimento no WhatsApp', 'Rascunho de abordagem de venda para aprovação',
  ]);
  assert.deepEqual(packageOutcomes('eletrica-servicos'), ['Conversa de orçamento no WhatsApp']);
  assert.equal(skillsForSegment('clinica').length, 2);
  assert.throws(() => skillsForSegment('inexistente'), (error) => error.code === 'skills-package-unknown');

  for (const pkg of NICHE_PACKAGES) {
    assert.ok(Array.isArray(pkg.outcomes) && pkg.outcomes.length > 0);
    assert.deepEqual([...pkg.outcomes], packageOutcomes(pkg.segment));
    assert.ok(pkg.outcomes.every((label) => !/skill/i.test(label)));
    assert.equal(Object.prototype.hasOwnProperty.call(pkg, 'skills'), false);
    assert.equal(/skill/i.test(JSON.stringify(pkg.outcomes)), false);
  }
  assert.equal(NICHE_PACKAGES.some((pkg) => pkg.outcomes.some((label) => /whatsapp-pro|SKILL\.md|markdown/i.test(label))), false);
});

test('avaliacao de agente, SEO local e copy de venda ficam fora do catalogo do cliente', () => {
  const keys = EXCLUDED_CLIENT_SKILL_SUBJECTS.map((item) => item.key);
  assert.deepEqual(keys, ['avaliacao-de-agente', 'seo-local', 'copy-de-venda']);
  assert.equal(OFFICE_SKILLS.some((skill) => keys.includes(skill.slug)), false);
  for (const item of EXCLUDED_CLIENT_SKILL_SUBJECTS) {
    assert.ok(item.reason.length > 10);
  }
});

test('payload de registro usa API oficial, idempotencia por hash e empresa como escopo', async () => {
  const skill = findOfficeSkill('conversa-whatsapp');
  const markdown = await readSkillMarkdown(skill);
  const payload = buildSkillCreationPayload(skill, markdown);
  assert.equal(payload.name, skill.name);
  assert.equal(payload.slug, skill.slug);
  assert.equal(payload.markdown, markdown);
  assert.equal(payload.sharingScope, 'company');
  assert.equal(payload.homepageUrl, SKILLS_SOURCE.url);
  assert.ok(payload.tagline.length <= 120);
  assert.ok(payload.idempotencyKey.startsWith(`office-skills-v1:${skill.slug}:`));
  assert.ok(payload.idempotencyKey.includes(hashMarkdown(markdown).slice(0, 16)));
  assert.equal(payload.idempotencyKey.includes(' '), false);
  assert.deepEqual([...payload.categories], [...skill.categories]);
});

test('CLI valida UUID, aceita --apply explicito e dry-run nao escreve', async () => {
  assert.equal(assertUuid(COMPANY_ID, '--company-id'), COMPANY_ID);
  assert.throws(() => assertUuid('not-a-uuid', '--company-id'), /must be a UUID/);
  const parsed = parseArgs(['--company-id', COMPANY_ID, '--apply', '--agent-id', COMPANY_ID]);
  assert.equal(parsed.apply, true);
  assert.equal(parsed['company-id'], COMPANY_ID);
  assert.equal(parsed['agent-id'], COMPANY_ID);

  const existing = [];
  const request = async (method, path) => {
    if (method === 'GET' && path === `/api/companies/${COMPANY_ID}/skills`) return existing;
    throw new Error(`unexpected ${method} ${path}`);
  };
  const { plan } = await buildPlan({ request, companyId: COMPANY_ID });
  assert.equal(plan.length, 3);
  assert.deepEqual(plan.map((item) => item.action), ['create', 'create', 'create']);
  assert.ok(plan.every((item) => item.markdown.length > 100));

  const skill = findOfficeSkill('conversa-whatsapp');
  const markdown = await readSkillMarkdown(skill);
  const existingSkill = { id: '00000000-0000-4000-8000-000000000001', key: `company/${COMPANY_ID}/${skill.slug}`, slug: skill.slug, name: skill.name, sourceType: 'managed' };
  const requestWithExisting = async (method, path) => {
    if (method === 'GET' && path === `/api/companies/${COMPANY_ID}/skills`) return [existingSkill];
    if (method === 'GET' && path.includes(`/skills/${existingSkill.id}/files`)) return { content: markdown };
    throw new Error(`unexpected ${method} ${path}`);
  };
  const planned = await buildPlan({ request: requestWithExisting, companyId: COMPANY_ID });
  const first = planned.plan.find((item) => item.slug === skill.slug);
  assert.equal(first.action, 'exists');
  assert.equal(first.contentMatches, true);
  assert.equal(first.markdown, null);

  const requestWithDrift = async (method, path) => {
    if (method === 'GET' && path === `/api/companies/${COMPANY_ID}/skills`) return [existingSkill];
    if (method === 'GET' && path.includes(`/skills/${existingSkill.id}/files`)) return { content: 'conteudo diferente' };
    throw new Error(`unexpected ${method} ${path}`);
  };
  const driftPlan = await buildPlan({ request: requestWithDrift, companyId: COMPANY_ID });
  assert.equal(driftPlan.plan.find((item) => item.slug === skill.slug).action, 'drift');
});

test('arquivos de licenca e README do catalogo existem e mantem atribuicao MIT', async () => {
  const license = await readFile(join(SKILLS_DIR, 'LICENSE-awesome-muse-skills'), 'utf8');
  assert.match(license, /^MIT License/);
  assert.match(license, /Copyright \(c\) 2026 Abhit Tomar/);
  const readme = await readFile(join(SKILLS_DIR, 'README.md'), 'utf8');
  assert.match(readme, /Saída zero/);
  assert.match(readme, /Pix só com permissão do admin/);
  assert.match(readme, /Conta de falta só com números do dono/);
  assert.match(readme, /SEO local/);
  assert.match(readme, /Copy de venda/);
});
