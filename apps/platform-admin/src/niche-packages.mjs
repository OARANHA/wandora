import {
  CATALOG_REFERENCE,
  ELUS360_SLUG,
  PACKAGES,
  allowedConnectionMethods,
  findPackage,
} from './packages.mjs';
import { packageOutcomes } from './skills-catalog.mjs';

// Pacotes de nicho v1 (camada 2 do desenho de três camadas).
// É dado versionado no repositório, não plugin e não alma de agente:
// usa o pacote curado de ferramentas do segmento (#434) e declara o que
// a equipe interna poderia fazer, quais regras do dono faltam e o que escala.
export const NICHE_CATALOG_REFERENCE = Object.freeze({
  schemaVersion: 1,
  revision: '2026-12-29.1',
  basedOnToolsCatalog: Object.freeze({
    observedAt: CATALOG_REFERENCE.observedAt,
    paperclipVersion: CATALOG_REFERENCE.paperclipVersion,
    paperclipCommit: CATALOG_REFERENCE.paperclipCommit,
    endpoint: CATALOG_REFERENCE.endpoint,
    readMethod: CATALOG_REFERENCE.readMethod,
    totalEntries: CATALOG_REFERENCE.totalEntries,
  }),
  defaultPolicy: 'default-deny: o pacote de nicho só usa apps e métodos do pacote curado de ferramentas do segmento; nunca o catálogo inteiro.',
});

const RULES_NEVER_STORED = 'O catálogo declara apenas o slot; o valor aprovado é dado da empresa no Core, nunca do repositório.';

export const NICHE_PACKAGES = Object.freeze([
  Object.freeze({
    id: 'nicho-eletrica-servicos',
    segment: 'eletrica-servicos',
    version: '1.0.0',
    label: 'Pacote de nicho · Elétrica e Serviços',
    summary: 'Apoio interno para entender o pedido, pedir fotos e medidas e montar um resumo de orçamento dentro da tabela aprovada pelo dono.',
    // Resultados que o cliente pode ver. Nunca inclui nome ou markdown de skill.
    outcomes: Object.freeze(packageOutcomes('eletrica-servicos')),
    prompt: Object.freeze({
      objective: 'Ajuda a Ana a qualificar o serviço, coletar fotos e medidas e organizar o resumo para orçamento humano ou pela tabela aprovada.',
      vocabulary: Object.freeze(['visita técnica', 'quadro de distribuição', 'tomada', 'disjuntor', 'metro quadrado', 'mão de obra']),
      qualifyingQuestions: Object.freeze([
        'Qual serviço e qual endereço?',
        'É residencial ou comercial?',
        'Pode enviar fotos e medidas?',
        'Há urgência ou risco elétrico?',
      ]),
      neverDoes: Object.freeze([
        'Não fecha preço fora da tabela aprovada.',
        'Não dá prazo fechado sem confirmação humana.',
        'Não negocia desconto.',
        'Não agenda instalação sem regra aprovada.',
      ]),
    }),
    ownerRules: Object.freeze([
      Object.freeze({ key: 'preco-hora', label: 'Preço por hora aprovado', required: true, detail: RULES_NEVER_STORED }),
      Object.freeze({ key: 'preco-m2', label: 'Preço por metro quadrado aprovado', required: true, detail: RULES_NEVER_STORED }),
      Object.freeze({ key: 'faixa-atendimento', label: 'Faixa de atendimento (bairros ou cidades)', required: true, detail: RULES_NEVER_STORED }),
      Object.freeze({ key: 'desconto-maximo', label: 'Desconto máximo permitido (padrão zero; só humano)', required: true, detail: RULES_NEVER_STORED }),
    ]),
    limits: Object.freeze({
      maxTaskDepth: 1,
      maxAuxiliaries: 2,
      usageCap: Object.freeze({
        tokens: null,
        executionsPerDay: null,
        status: 'pending-commercial-definition',
        note: 'Sem número inventado; o teto precisa ser definido pelo dono ou pelo plano e medido pelo backend.',
      }),
      escalation: Object.freeze([
        'Fora da tabela aprovada ou serviço atípico → humano.',
        'Risco elétrico ou urgência → humano imediatamente.',
        'Pedido de desconto → humano.',
      ]),
      upsell: 'Especialista visível de orçamento e fechamento com proposta e acompanhamento.',
    }),
    compatibility: Object.freeze({
      toolsPackageId: 'eletrica-servicos',
      includedPluginSlugs: Object.freeze([ELUS360_SLUG]),
      compatiblePlans: Object.freeze([]),
      conflicts: Object.freeze([]),
    }),
  }),
  Object.freeze({
    id: 'nicho-loja-comercio',
    segment: 'loja-comercio',
    version: '1.0.0',
    label: 'Pacote de nicho · Loja e Comércio',
    summary: 'Apoio interno para consultar o catálogo aprovado, disponibilidade e status do pedido, sem alterar pedido nem inventar preço.',
    // Resultados que o cliente pode ver. Nunca inclui nome ou markdown de skill.
    outcomes: Object.freeze(packageOutcomes('loja-comercio')),
    prompt: Object.freeze({
      objective: 'Ajuda a Ana a responder dúvidas sobre itens do catálogo aprovado, sugerir alternativas do próprio catálogo e explicar o status do pedido.',
      vocabulary: Object.freeze(['catálogo', 'disponibilidade', 'carrinho', 'troca', 'devolução', 'frete']),
      qualifyingQuestions: Object.freeze([
        'Qual item ou referência?',
        'Qual variação (tamanho, cor ou aroma)?',
        'Prefere retirada ou entrega?',
        'É pedido novo ou pós-venda?',
      ]),
      neverDoes: Object.freeze([
        'Não altera pedido, preço ou estoque.',
        'Não inventa preço, frete ou prazo.',
        'Não promete desconto.',
        'Não faz checkout nem cobrança.',
      ]),
    }),
    ownerRules: Object.freeze([
      Object.freeze({ key: 'catalogo-aprovado', label: 'Catálogo e preços aprovados', required: true, detail: RULES_NEVER_STORED }),
      Object.freeze({ key: 'disponibilidade', label: 'Fonte de disponibilidade aprovada', required: true, detail: RULES_NEVER_STORED }),
      Object.freeze({ key: 'desconto-maximo', label: 'Desconto máximo permitido (padrão zero; só humano)', required: true, detail: RULES_NEVER_STORED }),
      Object.freeze({ key: 'frete-prazo', label: 'Texto aprovado de frete e prazo ou "só humano"', required: true, detail: RULES_NEVER_STORED }),
    ]),
    limits: Object.freeze({
      maxTaskDepth: 1,
      maxAuxiliaries: 2,
      usageCap: Object.freeze({
        tokens: null,
        executionsPerDay: null,
        status: 'pending-commercial-definition',
        note: 'Sem número inventado; o teto precisa ser definido pelo dono ou pelo plano e medido pelo backend.',
      }),
      escalation: Object.freeze([
        'Item fora do catálogo aprovado → humano.',
        'Alteração de pedido, troca ou reembolso → humano.',
        'Pagamento ou checkout → fluxo aprovado ou humano.',
      ]),
      upsell: 'Especialista visível de catálogo e vendas com acompanhamento e campanhas.',
    }),
    compatibility: Object.freeze({
      toolsPackageId: 'loja-comercio',
      includedPluginSlugs: Object.freeze([ELUS360_SLUG]),
      compatiblePlans: Object.freeze([]),
      conflicts: Object.freeze([]),
    }),
  }),
  Object.freeze({
    id: 'nicho-clinica',
    segment: 'clinica',
    version: '1.0.0',
    label: 'Pacote de nicho · Clínica',
    summary: 'Apoio interno para front office e relacionamento comercial, com prontuários e dados clínicos completamente fora do CRM e dos agentes.',
    // Resultados que o cliente pode ver. Nunca inclui nome ou markdown de skill.
    outcomes: Object.freeze(packageOutcomes('clinica')),
    prompt: Object.freeze({
      objective: 'Ajuda a Ana a qualificar o contato comercial, entender o serviço procurado e organizar horário conforme a agenda aprovada, sem tocar em dados clínicos.',
      vocabulary: Object.freeze(['consulta', 'avaliação', 'horário', 'convênio', 'particular', 'remarcar']),
      qualifyingQuestions: Object.freeze([
        'Qual serviço ou especialidade procura?',
        'É primeira vez ou retorno?',
        'Qual turno prefere?',
        'Como prefere ser contatado?',
      ]),
      neverDoes: Object.freeze([
        'Não acessa prontuário, diagnóstico, exame ou receita.',
        'Não informa valor fora da regra aprovada.',
        'Não confirma procedimento clínico.',
        'Não usa Gmail, Sheets ou Drive da clínica no pacote.',
      ]),
    }),
    ownerRules: Object.freeze([
      Object.freeze({ key: 'agenda-aprovada', label: 'Agenda e horários aprovados', required: true, detail: RULES_NEVER_STORED }),
      Object.freeze({ key: 'regras-atendimento', label: 'Regras de atendimento (convênio, particular, remarcação)', required: true, detail: RULES_NEVER_STORED }),
      Object.freeze({ key: 'isolamento-dados-clinicos', label: 'Confirmação de que dados clínicos ficam fora do CRM e dos agentes', required: true, detail: RULES_NEVER_STORED }),
      Object.freeze({ key: 'escalonamento-humano', label: 'Quando chamar o humano (urgência, dúvida clínica, reclamação)', required: true, detail: RULES_NEVER_STORED }),
    ]),
    limits: Object.freeze({
      maxTaskDepth: 1,
      maxAuxiliaries: 2,
      usageCap: Object.freeze({
        tokens: null,
        executionsPerDay: null,
        status: 'pending-commercial-definition',
        note: 'Sem número inventado; o teto precisa ser definido pelo dono ou pelo plano e medido pelo backend.',
      }),
      escalation: Object.freeze([
        'Qualquer dúvida clínica ou urgência → humano.',
        'Remarcação fora da regra aprovada → humano.',
        'Reclamação ou pedido de dado clínico → humano.',
      ]),
      upsell: 'Especialista visível de agenda e relacionamento com canal próprio e memória de especialidade.',
    }),
    compatibility: Object.freeze({
      toolsPackageId: 'clinica',
      includedPluginSlugs: Object.freeze([ELUS360_SLUG]),
      compatiblePlans: Object.freeze([]),
      conflicts: Object.freeze([]),
    }),
  }),
]);

export const NICHE_PACKAGE_IDS = Object.freeze(NICHE_PACKAGES.map((item) => item.id));

export function findNichePackage(id) {
  return NICHE_PACKAGES.find((item) => item.id === id) ?? null;
}

export function toolsPackageForNiche(pkg) {
  const tools = findPackage(pkg?.compatibility?.toolsPackageId ?? pkg?.segment);
  if (!tools) {
    const error = new Error('Pacote de ferramentas do segmento ausente no catálogo curado.');
    error.code = 'niche-package-tools-missing';
    throw error;
  }
  return tools;
}

function assertValidNicheCatalog() {
  if (NICHE_PACKAGES.length !== 3) throw new Error('Niche catalog must define exactly three segment packages.');
  const seenIds = new Set();
  const seenSegments = new Set();
  for (const pkg of NICHE_PACKAGES) {
    if (typeof pkg.id !== 'string' || !/^nicho-[a-z0-9-]+$/.test(pkg.id)) throw new Error('Niche package id is invalid.');
    if (seenIds.has(pkg.id)) throw new Error('Niche package id is duplicated.');
    seenIds.add(pkg.id);
    if (typeof pkg.segment !== 'string' || seenSegments.has(pkg.segment)) throw new Error('Niche package segment is invalid or duplicated.');
    seenSegments.add(pkg.segment);
    if (typeof pkg.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(pkg.version)) throw new Error('Niche package version is invalid.');
    if (!pkg.label || !pkg.summary) throw new Error('Niche package label or summary is missing.');
    if (!Array.isArray(pkg.outcomes) || !pkg.outcomes.length) throw new Error('Niche package must declare client-visible outcomes.');
    if (pkg.outcomes.some((item) => typeof item !== 'string' || !item.trim() || /skill/i.test(item))) {
      throw new Error('Niche package outcomes must be non-empty and never mention a skill.');
    }
    if (Object.prototype.hasOwnProperty.call(pkg, 'skills')) throw new Error('Niche package must not expose skill internals.');
    if (!pkg.prompt || !pkg.prompt.objective || !Array.isArray(pkg.prompt.qualifyingQuestions) || !pkg.prompt.qualifyingQuestions.length
      || !Array.isArray(pkg.prompt.neverDoes) || !pkg.prompt.neverDoes.length) {
      throw new Error('Niche package prompt is incomplete.');
    }
    const tools = findPackage(pkg.segment);
    if (!tools) throw new Error(`Niche package ${pkg.id} points to an unknown tools package.`);
    if (pkg.compatibility.toolsPackageId !== pkg.segment) throw new Error('Niche package must use the curated tools package of its own segment.');
    if (!Array.isArray(pkg.compatibility.includedPluginSlugs) || !pkg.compatibility.includedPluginSlugs.length) {
      throw new Error('Niche package must declare its included plugin(s).');
    }
    for (const pluginSlug of pkg.compatibility.includedPluginSlugs) {
      const included = tools.apps.some((app) => app.kind === 'plugin' && app.slug === pluginSlug);
      if (!included) throw new Error(`Niche package ${pkg.id} declares a plugin outside the curated tools package.`);
    }
    if (!Array.isArray(pkg.compatibility.compatiblePlans) || !Array.isArray(pkg.compatibility.conflicts)) {
      throw new Error('Niche package compatibility must declare plans and conflicts.');
    }
    if (!Array.isArray(pkg.ownerRules) || pkg.ownerRules.length < 2) throw new Error('Niche package must declare owner rule slots.');
    const ruleKeys = new Set();
    for (const rule of pkg.ownerRules) {
      if (!rule || typeof rule.key !== 'string' || !rule.key || ruleKeys.has(rule.key) || !rule.label || !rule.detail) {
        throw new Error('Niche package owner rule slot is invalid.');
      }
      if (Object.prototype.hasOwnProperty.call(rule, 'value')) {
        throw new Error('Niche package must never store owner rule values; the value belongs to the company in the Core.');
      }
      ruleKeys.add(rule.key);
    }
    if (!pkg.limits || pkg.limits.maxTaskDepth !== 1 || pkg.limits.maxAuxiliaries !== 2
      || !Array.isArray(pkg.limits.escalation) || !pkg.limits.escalation.length
      || typeof pkg.limits.upsell !== 'string' || !pkg.limits.upsell) {
      throw new Error('Niche package limits are incomplete.');
    }
    const cap = pkg.limits.usageCap;
    if (!cap || cap.tokens !== null || cap.executionsPerDay !== null || cap.status === 'enforced') {
      throw new Error('Niche package usage cap must fail closed until the commercial value and backend enforcement exist.');
    }
  }
  for (const tools of PACKAGES) {
    if (!NICHE_PACKAGES.some((pkg) => pkg.segment === tools.id)) {
      throw new Error(`Curated tools package ${tools.id} has no niche package.`);
    }
  }
}

assertValidNicheCatalog();

function connectorForApp(company, app) {
  const connectors = Array.isArray(company?.connectors) ? company.connectors : [];
  const slug = String(app.slug || '').toLowerCase();
  const name = String(app.name || '').toLowerCase();
  const exact = connectors.find((connector) => String(connector.source || '').toLowerCase() === slug);
  if (exact) return exact;
  const partial = connectors.find((connector) => {
    const source = String(connector.source || '').toLowerCase();
    return source && source.includes(slug);
  });
  if (partial) return partial;
  if (!name) return null;
  return connectors.find((connector) => String(connector.name || '').toLowerCase().includes(name)) ?? null;
}

export function evaluateNicheCapacity({
  nichePackageId,
  company,
  assignment = null,
  plan = null,
  ownerRulesApproved = null,
  usageCap = null,
}) {
  const niche = findNichePackage(nichePackageId);
  if (!niche) {
    const error = new Error('Pacote de nicho inexistente.');
    error.code = 'niche-package-unknown';
    throw error;
  }
  const toolsPkg = toolsPackageForNiche(niche);
  const requiredRuleKeys = niche.ownerRules.filter((rule) => rule.required).map((rule) => rule.key);
  const approvedRules = Array.isArray(ownerRulesApproved) ? new Set(ownerRulesApproved) : null;
  const missingRules = requiredRuleKeys.filter((key) => !approvedRules?.has(key));
  const ownerRulesOk = Boolean(approvedRules) && missingRules.length === 0;
  const planOk = Boolean(plan && plan.approved === true
    && Array.isArray(niche.compatibility.compatiblePlans)
    && niche.compatibility.compatiblePlans.includes(plan.key));
  const capOk = Boolean(usageCap && usageCap.enforced === true
    && typeof usageCap.limit === 'number' && Number.isFinite(usageCap.limit) && usageCap.limit > 0);
  const toolsPackageApplied = assignment?.segment === niche.segment;
  // O backend ainda não aplica pacote de nicho na execução. Ativar pelo
  // Escritório só mudaria a tela; por isso a ativação é fail-closed.
  const activationSupported = false;

  const tools = toolsPkg.apps.map((app) => {
    const connector = connectorForApp(company, app);
    const method = connector?.method ?? null;
    const methodOk = app.kind === 'plugin'
      ? Boolean(connector)
      : Boolean(connector && allowedConnectionMethods(app).includes(method));
    const connected = Boolean(connector);
    const enabled = connected && connector.enabled === true && connector.status === 'active';
    const toolReady = Boolean(toolsPackageApplied && methodOk && enabled);
    const blockedBy = [];
    if (!toolsPackageApplied) blockedBy.push('Pacote de ferramentas do segmento não aplicado à empresa');
    if (!connected) blockedBy.push(app.kind === 'plugin' ? 'Plugin sem conexão nesta empresa' : 'Conexão não cadastrada nesta empresa');
    else if (!methodOk) blockedBy.push('Método da conexão fora da lista aprovada do pacote');
    else if (!enabled) blockedBy.push('Conexão ou plugin desligado ou inativo');
    if (!planOk) blockedBy.push('Plano do pacote de nicho ainda não aprovado no backend');
    if (!ownerRulesOk) blockedBy.push('Regras do dono pendentes de aprovação');
    if (!capOk) blockedBy.push('Teto de uso por auxiliar não configurado nem aplicado');
    blockedBy.push('Aplicação do pacote de nicho na execução ainda não existe no backend');
    return {
      slug: app.slug,
      name: app.name,
      kind: app.kind,
      icon: app.icon ?? null,
      access: app.access ?? null,
      liveCatalog: app.liveCatalog ?? null,
      risk: app.risk ?? null,
      riskLabel: app.riskLabel ?? null,
      officeControl: app.officeControl ?? null,
      aranhaDecisions: app.aranhaDecisions ?? [],
      readTools: app.readTools ?? null,
      approvalTools: app.approvalTools ?? null,
      writePolicy: app.writePolicy ?? null,
      justification: app.justification ?? null,
      note: app.note ?? null,
      connection: connector
        ? {
          status: typeof connector.status === 'string' ? connector.status : null,
          enabled: connector.enabled === true,
          method,
        }
        : null,
      toolReady,
      effective: false,
      blockedBy,
    };
  });

  const blockedReasons = [];
  if (!toolsPackageApplied) blockedReasons.push('Pacote de ferramentas do segmento ainda não aplicado a esta empresa.');
  if (!planOk) blockedReasons.push('Plano do pacote de nicho ainda não definido nem aprovado no backend.');
  if (!ownerRulesOk) blockedReasons.push(`Regras do dono pendentes de aprovação (${missingRules.length} de ${requiredRuleKeys.length}).`);
  if (!capOk) blockedReasons.push('Teto de uso por auxiliar ainda não é medido nem aplicado pelo backend.');
  if (!activationSupported) blockedReasons.push('O backend ainda não aplica pacote de nicho na execução; ativar pelo painel só mudaria a tela.');

  return {
    nichePackageId: niche.id,
    segment: niche.segment,
    version: niche.version,
    label: niche.label,
    layers: {
      toolsPackage: {
        ok: toolsPackageApplied,
        assignedSegment: assignment?.segment ?? null,
        updatedAt: assignment?.updatedAt ?? null,
      },
      tools: {
        ready: tools.filter((tool) => tool.toolReady).length,
        total: tools.length,
      },
      plan: { ok: planOk, status: planOk ? 'approved' : 'pending' },
      ownerRules: {
        ok: ownerRulesOk,
        required: requiredRuleKeys.length,
        pending: missingRules.length,
        pendingKeys: missingRules,
      },
      usageCap: { ok: capOk, status: capOk ? 'enforced' : 'pending' },
      activation: { supported: activationSupported, status: 'fail-closed' },
    },
    tools,
    pendingCatalog: (toolsPkg.pendingCatalog ?? []).map((item) => ({
      slug: item.slug,
      name: item.name,
      liveCatalog: item.liveCatalog,
      status: item.status,
      riskLabel: item.riskLabel,
      officeControl: item.officeControl,
      aranhaDecisions: item.aranhaDecisions,
      reason: item.reason,
      available: false,
    })),
    effective: false,
    blockedReasons,
  };
}

export function evaluateCompanyNichePackages({ company, packageAssignments = {} }) {
  const assignment = packageAssignments && company?.id ? packageAssignments[company.id] ?? null : null;
  return NICHE_PACKAGES.map((niche) => evaluateNicheCapacity({
    nichePackageId: niche.id,
    company,
    assignment,
    // Plano, regras aprovadas e teto de uso de nicho ainda não existem no
    // backend/coletor; ausência de dado é falha fechada, nunca suposição.
    plan: null,
    ownerRulesApproved: null,
    usageCap: null,
  }));
}
