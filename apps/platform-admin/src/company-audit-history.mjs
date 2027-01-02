/**
 * Histórico de auditoria por empresa — somente leitura.
 *
 * Deriva, a partir da leitura estrita do arquivo de auditoria já existente
 * (audit.jsonl do Escritório), as últimas ações de cada empresa em linguagem
 * leiga. Não grava, não cria rota, não coleta dados novos e não chama
 * provedores. A saída tem allowlist estrita de campos: nunca devolve e-mail
 * completo, token, segredo, payload bruto (before/after/summary/error) nem o
 * código interno da ação. Fonte ilegível falha fechado como
 * "Histórico indisponível" e nunca inventa ações.
 */

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const MAX_LABEL = 120;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const cleanLabel = (value, fallback) => {
  const raw = text(value);
  if (!raw || CONTROL_CHARS.test(raw)) return fallback;
  return raw.slice(0, MAX_LABEL);
};

const ACTION_LABELS = Object.freeze({
  'company.status': 'Alterou a situação da empresa',
  'connector.enabled': 'Ligou ou desligou uma conexão',
  'company.plugin': 'Ativou ou desativou um plugin',
  'company.package': 'Aplicou um pacote em modo teste',
  'company.checkout.elus360': 'Gerou um checkout ELUS360 em modo teste',
  'company.payment-link.elus360': 'Gerou um link de pagamento ELUS360 em modo teste',
  'company.hire.elus360': 'Criou uma empresa pelo cadastro guiado da Ana em modo teste',
  'elus360.journal.reconcile': 'Reconciliou o registro do ELUS360',
  'approval.approve': 'Aprovou uma escrita pendente',
  'approval.reject': 'Recusou uma escrita pendente',
});

const RESULT_LABELS = Object.freeze({
  ok: 'Concluído',
  denied: 'Recusado',
  error: 'Falhou',
});

export function maskAuditActor(actor) {
  if (!isObject(actor)) return { actorKind: 'unknown', actorLabel: 'Ator não identificado' };
  if (actor.serviceToken === true) {
    return { actorKind: 'service', actorLabel: 'Serviço automatizado' };
  }
  const email = text(actor.email);
  if (!email || email.length > 320 || CONTROL_CHARS.test(email)) {
    return { actorKind: 'unknown', actorLabel: 'Ator não identificado' };
  }
  const match = /^([^\s@]+)@([^\s@]+\.[^\s@]+)$/.exec(email);
  if (!match) return { actorKind: 'unknown', actorLabel: 'Ator não identificado' };
  const local = match[1];
  const domain = match[2];
  const first = /[A-Za-z0-9]/.exec(local)?.[0] ?? '*';
  const isTest = /\.test$/i.test(domain);
  return {
    actorKind: 'human',
    actorLabel: `${isTest ? 'Conta de teste' : 'Operador'} (${first}***@***)`,
  };
}

function normalizeAt(value) {
  const raw = text(value);
  if (!raw) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

function actionLabelFor(entry, company) {
  const action = text(entry.action);
  if (action === 'agent.model') {
    const targetId = text(entry.target?.id);
    const agents = Array.isArray(company.agents) ? company.agents : [];
    const agent = agents.find((item) => isObject(item) && text(item.id) === targetId);
    const name = cleanLabel(agent?.name, '');
    return name ? `Trocou o modelo da funcionária ${name}` : 'Trocou o modelo de uma funcionária';
  }
  if (Object.prototype.hasOwnProperty.call(ACTION_LABELS, action)) return ACTION_LABELS[action];
  return 'Ação de controle registrada';
}

function resultLabelFor(result) {
  const code = text(result);
  return RESULT_LABELS[code] ?? 'Resultado não informado';
}

function belongsToCompany(entry, company, agentIds, approvalIds) {
  const target = entry.target;
  if (!isObject(target)) return false;
  const type = text(target.type);
  const id = text(target.id);
  if (!id) return false;
  if (type === 'company') return id === company.id;
  if (type === 'agent') return agentIds.has(id);
  if (type === 'approval') return approvalIds.has(id);
  return false;
}

export function buildCompanyAuditHistory({ company, auditSource, limit = DEFAULT_LIMIT } = {}) {
  const max = Math.max(1, Math.min(Number.isInteger(limit) ? limit : DEFAULT_LIMIT, MAX_LIMIT));
  const base = {
    readOnly: true,
    title: 'Histórico de auditoria (somente leitura)',
    intro: 'Últimas ações auditadas desta empresa, em linguagem simples: quem fez, o que foi feito e quando. Esta visão apenas lê o registro; nada é alterado, aprovado ou enviado.',
    limit: max,
  };
  if (!isObject(auditSource) || auditSource.readable !== true || !Array.isArray(auditSource.entries)) {
    return {
      ...base,
      available: false,
      status: 'unavailable',
      message: 'Histórico indisponível',
      note: 'A fonte de auditoria não pôde ser lida com segurança; nada foi inferido.',
      count: 0,
      items: [],
    };
  }
  const safeCompany = isObject(company) ? company : {};
  const companyId = text(safeCompany.id);
  if (!companyId) {
    return {
      ...base,
      available: false,
      status: 'unavailable',
      message: 'Histórico indisponível',
      note: 'Não foi possível identificar a empresa na leitura; nada foi inferido.',
      count: 0,
      items: [],
    };
  }
  const agentIds = new Set((Array.isArray(safeCompany.agents) ? safeCompany.agents : [])
    .map((agent) => text(agent?.id)).filter(Boolean));
  const approvalIds = new Set((Array.isArray(safeCompany.approvals) ? safeCompany.approvals : [])
    .map((approval) => text(approval?.id)).filter(Boolean));

  const items = [];
  for (let index = auditSource.entries.length - 1; index >= 0 && items.length < max; index -= 1) {
    const entry = auditSource.entries[index];
    if (!isObject(entry)) continue;
    if (!belongsToCompany(entry, { ...safeCompany, id: companyId }, agentIds, approvalIds)) continue;
    const actor = maskAuditActor(entry.actor);
    items.push({
      at: normalizeAt(entry.at),
      actorLabel: actor.actorLabel,
      actionLabel: actionLabelFor(entry, safeCompany),
      resultLabel: resultLabelFor(entry.result),
    });
  }

  return {
    ...base,
    available: true,
    status: items.length ? 'available' : 'empty',
    message: items.length
      ? 'Ações auditadas desta empresa, da mais recente para a mais antiga.'
      : 'Nenhuma ação registrada para esta empresa ainda.',
    note: 'Apenas leitura: nada é alterado, aprovado ou enviado por este histórico. Atores sensíveis aparecem mascarados.',
    count: items.length,
    items,
  };
}
