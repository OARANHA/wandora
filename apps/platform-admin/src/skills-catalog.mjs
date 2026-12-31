// Catálogo interno de skills do Escritório (bastidor).
// O cliente vê apenas o resultado (resultLabel/outcomes); nunca o nome,
// o texto ou o arquivo da skill. O valor é versionado no repositório e a
// registro no Paperclip é feito pela CLI scripts/register-office-skills.mjs
// pela API oficial. Nenhum original é copiado: são adaptações com redação
// própria de originais MIT do catálogo público awesome-muse-skills.
export const SKILLS_SOURCE = Object.freeze({
  catalog: 'awesome-muse-skills',
  url: 'https://github.com/aicodedecode/awesome-muse-skills',
  license: 'MIT',
  copyright: 'Copyright (c) 2026 Abhit Tomar',
  adaptation: 'redação própria em pt-BR; nenhum arquivo original copiado literalmente',
});

// Conferido ao vivo em 2026-12-31 com a credencial de operador em custódia
// do Paperclip (o token nunca é copiado, impresso ou gravado).
export const SKILL_CATALOG_REFERENCE = Object.freeze({
  schemaVersion: 1,
  revision: '2026-12-31.1',
  observedAt: '2026-12-31',
  paperclipVersion: 'v2026.1221.0',
  paperclipCommit: 'f5ed6c430eaae358e0312eaaebfc5c9ea036c9d7',
  readMethod: 'GET /api/health, GET /api/skills/catalog, GET /api/companies/:companyId/skills e GET /api/agents/:id/skills com a credencial de operador em custódia do Paperclip, sem expor o token.',
  builtInCatalogEntries: 17,
  builtInCatalogHasOfficeSkills: false,
  note: 'O catálogo embutido do Paperclip v2026.1221.0 tem 17 entradas e nenhuma das três skills do Escritório; as três são registradas como company skills pela API oficial, sem alterar o catálogo embutido.',
});

export const OFFICE_SKILLS = Object.freeze([
  Object.freeze({
    id: 'skill-conversa-whatsapp',
    slug: 'conversa-whatsapp',
    name: 'Conversa no WhatsApp (Ana/Felix)',
    resultLabel: 'Respostas de WhatsApp prontas para aprovação do dono',
    description: 'Organiza uma conversa de WhatsApp da Ana ou do Felix em rascunho para aprovação do dono. Nunca envia mensagem, nunca cobra e só trata Pix com permissão explícita do admin.',
    file: 'conversa-whatsapp/SKILL.md',
    categories: Object.freeze(['atendimento', 'whatsapp']),
    clientVisible: false,
    origin: Object.freeze({ path: 'skills/whatsapp-pro/SKILL.md', license: 'MIT', copyright: 'Copyright (c) 2026 Abhit Tomar' }),
    guardrails: Object.freeze([
      'saída zero: nunca envia nem inicia conversa',
      'tudo rascunho com aprovação do dono',
      'Pix só com permissão do admin',
      'sem dado clínico; sem preço, prazo ou desconto inventado',
    ]),
  }),
  Object.freeze({
    id: 'skill-calculadora-falta-clinica',
    slug: 'calculadora-falta-clinica',
    name: 'Calculadora de faltas em clínica',
    resultLabel: 'Cálculo de faltas com os números do dono',
    description: 'Calcula faltas e taxa de falta de uma clínica somente com os números fornecidos pelo dono. Sem número do dono não calcula; não inventa, não usa dado externo e não toca em dado clínico.',
    file: 'calculadora-falta-clinica/SKILL.md',
    categories: Object.freeze(['clinica', 'calculadora']),
    clientVisible: false,
    origin: Object.freeze({ path: 'skills/salon-no-show-deposit/SKILL.md', license: 'MIT', copyright: 'Copyright (c) 2026 Abhit Tomar' }),
    guardrails: Object.freeze([
      'conta de falta só com números do dono',
      'sem número do dono não calcula nem estima',
      'sem dado clínico ou pessoal',
      'sem escrita e sem cobrança; Pix só com permissão do admin',
    ]),
  }),
  Object.freeze({
    id: 'skill-rascunho-abordagem-venda',
    slug: 'rascunho-abordagem-venda',
    name: 'Rascunho de abordagem de venda',
    resultLabel: 'Rascunho de abordagem de venda para aprovação',
    description: 'Prepara um rascunho curto de abordagem de venda a partir dos fatos aprovados pelo dono, para revisão humana. Nunca envia, não faz follow-up automático e não inventa oferta, preço ou prova.',
    file: 'rascunho-abordagem-venda/SKILL.md',
    categories: Object.freeze(['comercial', 'rascunho']),
    clientVisible: false,
    origin: Object.freeze({ path: 'skills/sales-coach/SKILL.md', license: 'MIT', copyright: 'Copyright (c) 2026 Abhit Tomar' }),
    guardrails: Object.freeze([
      'saída zero: nunca envia nem agenda envio',
      'tudo rascunho com aprovação do dono',
      'só fatos do dono; sem scraping ou dado externo',
      'Pix só com permissão do admin; copy de venda e SEO local ficam fora',
    ]),
  }),
]);

export const NICHE_SKILL_PACKAGES = Object.freeze({
  'eletrica-servicos': Object.freeze([
    Object.freeze({ skillSlug: 'conversa-whatsapp', scope: 'orcamento', resultLabel: 'Conversa de orçamento no WhatsApp' }),
  ]),
  'loja-comercio': Object.freeze([
    Object.freeze({ skillSlug: 'conversa-whatsapp', scope: 'loja', resultLabel: 'Conversa de atendimento no WhatsApp' }),
    Object.freeze({ skillSlug: 'rascunho-abordagem-venda', scope: 'loja', resultLabel: 'Rascunho de abordagem de venda para aprovação' }),
  ]),
  clinica: Object.freeze([
    Object.freeze({ skillSlug: 'calculadora-falta-clinica', scope: 'clinica', resultLabel: 'Cálculo de faltas com os números do dono' }),
    Object.freeze({ skillSlug: 'conversa-whatsapp', scope: 'clinica', resultLabel: 'Conversa de agendamento no WhatsApp' }),
  ]),
});

export const EXCLUDED_CLIENT_SKILL_SUBJECTS = Object.freeze([
  Object.freeze({ key: 'avaliacao-de-agente', reason: 'Prova interna nossa e argumento de venda; não é skill do cliente.' }),
  Object.freeze({ key: 'seo-local', reason: 'Fica interno com o Atlas.' }),
  Object.freeze({ key: 'copy-de-venda', reason: 'Fica com o Atlas.' }),
]);

const SKILL_SLUGS = new Set(OFFICE_SKILLS.map((skill) => skill.slug));

export function findOfficeSkill(slug) {
  return OFFICE_SKILLS.find((skill) => skill.slug === slug) ?? null;
}

export function skillsForSegment(segment) {
  const list = NICHE_SKILL_PACKAGES[segment];
  if (!Array.isArray(list)) {
    const error = new Error('Pacote de segmento sem skills internas definidas.');
    error.code = 'skills-package-unknown';
    throw error;
  }
  return list;
}

// Resultados que podem aparecer para o cliente. Nunca inclui nome, arquivo
// ou markdown da skill: apenas o rótulo de resultado.
export function packageOutcomes(segment) {
  return skillsForSegment(segment).map((entry) => entry.resultLabel);
}

function assertValidCatalog() {
  if (OFFICE_SKILLS.length !== 3) throw new Error('Skills catalog must define exactly three skills.');
  const ids = new Set();
  const slugs = new Set();
  for (const skill of OFFICE_SKILLS) {
    if (!skill || typeof skill.id !== 'string' || !skill.id || ids.has(skill.id)) throw new Error('Office skill id is invalid or duplicated.');
    ids.add(skill.id);
    if (typeof skill.slug !== 'string' || !/^[a-z0-9-]+$/.test(skill.slug) || slugs.has(skill.slug)) throw new Error('Office skill slug is invalid or duplicated.');
    slugs.add(skill.slug);
    if (!skill.name || !skill.description || !skill.resultLabel) throw new Error('Office skill metadata is incomplete.');
    if (skill.clientVisible !== false) throw new Error('Office skill must never be exposed to the client.');
    if (!/^[a-z0-9-]+\/SKILL\.md$/.test(skill.file || '') || skill.file !== `${skill.slug}/SKILL.md`) {
      throw new Error('Office skill file path is invalid.');
    }
    if (!skill.origin || skill.origin.license !== 'MIT' || !skill.origin.path || !skill.origin.path.startsWith('skills/')) {
      throw new Error('Office skill must declare its MIT origin.');
    }
    if (!Array.isArray(skill.guardrails) || skill.guardrails.length < 3) throw new Error('Office skill guardrails are incomplete.');
    if (/skill/i.test(skill.resultLabel)) throw new Error('Client-facing result label must not mention a skill.');
    if (Object.prototype.hasOwnProperty.call(skill, 'markdown')) throw new Error('Office skill catalog must not embed markdown.');
  }
  const segments = Object.keys(NICHE_SKILL_PACKAGES).sort();
  if (segments.join(',') !== 'clinica,eletrica-servicos,loja-comercio') {
    throw new Error('Skill packages must cover exactly the three segments.');
  }
  for (const [segment, entries] of Object.entries(NICHE_SKILL_PACKAGES)) {
    if (!Array.isArray(entries) || entries.length === 0) throw new Error(`Segment ${segment} has no package skills.`);
    const seen = new Set();
    for (const entry of entries) {
      if (!entry || !SKILL_SLUGS.has(entry.skillSlug)) throw new Error(`Segment ${segment} references an unknown skill.`);
      const key = `${entry.skillSlug}:${entry.scope}`;
      if (seen.has(key) || !entry.scope || !entry.resultLabel) throw new Error(`Segment ${segment} has an invalid skill entry.`);
      seen.add(key);
      if (/skill/i.test(entry.resultLabel)) throw new Error('Client-facing outcome must not mention a skill.');
    }
  }
  const clinic = NICHE_SKILL_PACKAGES.clinica.map((entry) => entry.skillSlug).sort();
  const store = NICHE_SKILL_PACKAGES['loja-comercio'].map((entry) => entry.skillSlug).sort();
  const services = NICHE_SKILL_PACKAGES['eletrica-servicos'];
  if (clinic.join(',') !== 'calculadora-falta-clinica,conversa-whatsapp') {
    throw new Error('Clinic package must receive calculadora-falta-clinica and conversa-whatsapp.');
  }
  if (store.join(',') !== 'conversa-whatsapp,rascunho-abordagem-venda') {
    throw new Error('Store/commerce package must receive conversa-whatsapp and rascunho-abordagem-venda.');
  }
  if (!services.some((entry) => entry.skillSlug === 'conversa-whatsapp' && entry.scope === 'orcamento')) {
    throw new Error('Services package must receive conversa-whatsapp with scope orcamento.');
  }
  for (const excluded of EXCLUDED_CLIENT_SKILL_SUBJECTS) {
    if (!excluded.key || !excluded.reason) throw new Error('Excluded client skill subject is invalid.');
    if (OFFICE_SKILLS.some((skill) => skill.slug === excluded.key)) {
      throw new Error(`Excluded subject ${excluded.key} must not be a client skill.`);
    }
  }
}

assertValidCatalog();
