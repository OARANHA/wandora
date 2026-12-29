/**
 * Resumo da empresa e próximas ações — somente leitura.
 *
 * Deriva uma visão curta em linguagem leiga exclusivamente do que já foi
 * calculado para a mesma empresa na resposta existente do Escritório:
 * companyChecklist, companyAuditHistory e companyConsole.usage (uso e limites).
 * Não lê arquivos, não chama provedores, não coleta dados novos, não grava
 * nada, não cria rota e não aprova, envia ou cobra. Fonte ausente ou inválida
 * falha fechado como "não registrado" e nunca inventa número, ação ou vínculo.
 */

const MAX_ITEMS = 100;
const MAX_ACTIONS = 6;
const MAX_LABEL = 160;
const MAX_DETAIL = 300;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const NOT_RECORDED = 'não registrado';

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const count = (value) => (
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
);

const clean = (value, max = MAX_LABEL) => {
  const raw = text(value);
  if (!raw || CONTROL_CHARS.test(raw)) return '';
  return raw.replace(EMAIL_RE, 'endereço oculto').slice(0, max);
};

const plural = (value, singular, pluralForm) => `${value} ${value === 1 ? singular : pluralForm}`;

const checklistSummary = (checklist) => {
  if (!isObject(checklist) || !isObject(checklist.counts)) return null;
  const total = count(checklist.counts.total);
  const ready = count(checklist.counts.ready);
  const pending = count(checklist.counts.pending);
  const notConfigured = count(checklist.counts.notConfigured);
  if ([total, ready, pending, notConfigured].some((value) => value === null)) return null;
  if (total <= 0 || ready + pending + notConfigured !== total) return null;
  return { total, ready, pending, notConfigured };
};

const auditSummary = (auditHistory) => {
  if (!isObject(auditHistory) || auditHistory.available !== true || !Array.isArray(auditHistory.items)) {
    return { line: { key: 'last-audit', label: 'Última ação registrada', value: NOT_RECORDED, detail: 'Histórico indisponível nesta leitura; nada foi inferido.' }, available: false };
  }
  const items = auditHistory.items.slice(0, MAX_ITEMS);
  if (items.length === 0) {
    return { line: { key: 'last-audit', label: 'Última ação registrada', value: 'Nenhuma ação registrada ainda', detail: 'O histórico desta empresa está vazio nesta leitura; nada foi inferido.' }, available: true };
  }
  const first = items.find((item) => isObject(item) && clean(item.actionLabel));
  if (!first) {
    return { line: { key: 'last-audit', label: 'Última ação registrada', value: NOT_RECORDED, detail: 'A última ação não pôde ser lida com segurança; nada foi inferido.' }, available: true };
  }
  const action = clean(first.actionLabel);
  const result = clean(first.resultLabel);
  const actor = clean(first.actorLabel);
  return {
    line: {
      key: 'last-audit',
      label: 'Última ação registrada',
      value: result ? `${action} (${result})` : action,
      detail: actor ? `Ator: ${actor}.` : 'Ator não informado nesta leitura.',
    },
    available: true,
  };
};

const usageSummary = (usage) => {
  const rows = isObject(usage) && Array.isArray(usage.limitRows) ? usage.limitRows.slice(0, MAX_ITEMS) : null;
  const lineFor = (key, sourceKey, label) => {
    if (!rows) {
      return { key, label, value: NOT_RECORDED, detail: 'Uso e limites indisponível nesta leitura; nada foi inferido.' };
    }
    const row = rows.find((item) => isObject(item) && clean(item.key) === sourceKey);
    const value = clean(row?.value, 120);
    if (!value) {
      return { key, label, value: NOT_RECORDED, detail: 'Linha não registrada nesta leitura; nada foi inferido.' };
    }
    return {
      key,
      label,
      value,
      detail: clean(row?.detail, MAX_DETAIL) || 'Valor informado pela última leitura de uso e limites.',
    };
  };
  return {
    available: Boolean(rows),
    lines: [
      lineFor('usage-cost', 'recorded-cost', 'Custo registrado'),
      lineFor('usage-budget', 'monthly-budget', 'Limite de gasto mensal'),
      lineFor('usage-cap', 'usage-cap', 'Teto de uso'),
    ],
  };
};

const nextActionsFor = (checklist, checklistCounts) => {
  const items = checklistCounts && isObject(checklist) && Array.isArray(checklist.items)
    ? checklist.items.slice(0, MAX_ITEMS)
    : null;
  if (!items) {
    return {
      actions: [],
      note: 'Checklist indisponível nesta leitura; nenhuma próxima ação foi sugerida.',
    };
  }
  const actions = [];
  for (const status of ['pending', 'not-configured']) {
    for (const item of items) {
      if (actions.length >= MAX_ACTIONS) break;
      if (!isObject(item) || text(item.status) !== status) continue;
      const title = clean(item.title, 120);
      if (!title) continue;
      const key = clean(item.key, 80) || title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 80);
      if (actions.some((action) => action.key === `checklist:${key}`)) continue;
      actions.push({
        key: `checklist:${key}`,
        title,
        detail: clean(item.detail, MAX_DETAIL) || 'Item do checklist sem detalhe informado nesta leitura.',
        statusLabel: clean(item.statusLabel, 40) || (status === 'pending' ? 'Pendente' : 'Não configurado'),
        status,
        source: 'checklist',
        readOnly: true,
      });
    }
  }
  return {
    actions,
    note: actions.length
      ? 'Sugestões somente leitura derivadas do checklist: itens pendentes primeiro, depois os não configurados. Nada é executado por esta visão.'
      : 'Nenhuma próxima ação pendente no checklist desta empresa nesta leitura.',
  };
};

export function buildCompanySummary({ checklist, auditHistory, usage } = {}) {
  const counts = checklistSummary(checklist);
  const audit = auditSummary(auditHistory);
  const usageView = usageSummary(usage);
  const { actions, note: nextActionsNote } = nextActionsFor(checklist, counts);

  let summaryStatus = 'not-configured';
  let summaryLabel = 'Resumo incompleto: checklist não registrado nesta leitura';
  let checklistValue = NOT_RECORDED;
  let checklistDetail = 'Checklist indisponível nesta leitura; nada foi inferido.';
  if (counts) {
    checklistValue = `${plural(counts.ready, 'pronto', 'prontos')} · ${plural(counts.pending, 'pendente', 'pendentes')} · ${plural(counts.notConfigured, 'não configurado', 'não configurados')}`;
    checklistDetail = clean(checklist.summaryLabel) || 'Contagem informada pelo checklist de implantação desta empresa.';
    if (counts.ready === counts.total) {
      summaryStatus = 'ready';
      summaryLabel = 'Sem pendências no checklist';
    } else if (counts.notConfigured > 0) {
      summaryStatus = 'not-configured';
      summaryLabel = 'Checklist incompleto: há itens não configurados';
    } else {
      summaryStatus = 'pending';
      summaryLabel = 'Faltam itens pendentes no checklist';
    }
  }

  return {
    readOnly: true,
    title: 'Resumo da empresa e próximas ações (somente leitura)',
    intro: 'Resumo em linguagem simples montado apenas com o checklist de implantação, o histórico de auditoria e o uso e limites já lidos para esta empresa. Esta visão não altera nada, não aprova, não envia e não cobra.',
    summaryStatus,
    summaryLabel,
    sources: {
      checklist: Boolean(counts),
      auditHistory: audit.available,
      usage: usageView.available,
    },
    lines: [
      {
        key: 'setup-checklist',
        label: 'Implantação',
        value: checklistValue,
        detail: checklistDetail,
      },
      audit.line,
      ...usageView.lines,
    ],
    nextActions: actions,
    nextActionsNote,
    note: 'Somente leitura: onde a fonte não tem o dado aparece "não registrado" ou "não configurado"; nenhum número, ação, vínculo ou envio foi inventado. Nada é executado por esta visão.',
  };
}
