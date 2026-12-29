/**
 * Console único da empresa — primeiro corte somente leitura.
 *
 * Deriva uma visão em linguagem leiga a partir do snapshot já normalizado do
 * Escritório (funcionárias, canais, aprovações pendentes, pacotes/plugins e
 * uso). Não lê arquivos, não chama provedores, não grava nada e não cria rota:
 * o servidor apenas anexa o resultado da função pura na resposta de GET
 * /internal/v1/platform/office. Campos ausentes ou inválidos falham fechado
 * para "não informado", sem inferir estado, vínculo ou envio real.
 */

const EMPLOYEE_STATUS_LABELS = Object.freeze({
  idle: 'Disponível',
  running: 'Trabalhando agora',
  paused: 'Pausada',
  error: 'Com erro',
  pending: 'Aguardando início',
  archived: 'Arquivada',
});

const ROLE_LABELS = Object.freeze({
  ceo: 'Responsável pela empresa',
  general: 'Apoio interno',
});

const MAX_ITEMS = 100;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

const formatTokens = (value) => (
  typeof value === 'number' && Number.isFinite(value)
    ? `${Math.max(0, Math.round(value)).toLocaleString('pt-BR')} tokens`
    : 'sem consumo registrado'
);

const formatUsd = (cents) => {
  if (typeof cents !== 'number' || !Number.isFinite(cents) || cents < 0) return 'custo não informado';
  const value = (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `US$ ${value}`;
};

const countOrNull = (value) => (
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
);

const NOT_RECORDED = 'não registrado';
const NOT_CONFIGURED = 'não configurado';

// Uso registrado por funcionária: só mostra número quando a fonte traz um total
// inteiro não negativo; objeto ausente ou inválido falha fechado como
// "não registrado". Total zero é zero registrado, não custo nem limite inventado.
const recordedTokensLabel = (tokens) => {
  if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) return NOT_RECORDED;
  const total = countOrNull(tokens.total);
  if (total === null) return NOT_RECORDED;
  return total === 0 ? 'nenhum consumo registrado' : formatTokens(total);
};

// Custo 0 (ou ausente) não prova custo zero: a coleta atual grava 0 quando
// ainda não há preço calculado. Só mostra valor quando é > 0 e finito.
const recordedCostLabel = (cents) => (
  typeof cents === 'number' && Number.isFinite(cents) && cents > 0 ? formatUsd(cents) : NOT_RECORDED
);

const employeeLimitLabels = (agent) => {
  const budget = agent?.budget && typeof agent.budget === 'object' && !Array.isArray(agent.budget)
    ? agent.budget
    : null;
  const monthly = budget ? countOrNull(budget.monthlyCents) : null;
  const spent = budget ? countOrNull(budget.spentCents) : null;
  const monthlyLimitLabel = monthly === null
    ? NOT_RECORDED
    : (monthly === 0 ? NOT_CONFIGURED : formatUsd(monthly));
  const monthlySpentLabel = spent !== null && spent > 0 ? formatUsd(spent) : NOT_RECORDED;
  return { monthlyLimitLabel, monthlySpentLabel };
};

const usageCapLabels = (nicheCapacities) => {
  const capacities = Array.isArray(nicheCapacities) ? nicheCapacities : null;
  if (!capacities || capacities.length === 0) {
    return {
      value: NOT_RECORDED,
      detail: 'Nenhuma leitura de teto de uso foi informada para esta empresa; nada foi inferido.',
    };
  }
  const enforced = capacities.every((item) => item?.layers?.usageCap?.ok === true);
  if (enforced) {
    return {
      value: 'definido no backend (valor não informado nesta leitura)',
      detail: 'O backend informou que existe teto, mas o valor não vem nesta leitura; nenhum número foi inventado.',
    };
  }
  return {
    value: NOT_CONFIGURED,
    detail: 'O teto de uso de tokens ou execuções ainda não foi definido nem aplicado pelo backend.',
  };
};

const roleLabelFor = (agent) => {
  const title = text(agent?.title);
  if (title) return title;
  const role = text(agent?.role);
  if (role && ROLE_LABELS[role]) return ROLE_LABELS[role];
  return 'Função não informada';
};

const statusLabelFor = (agent) => EMPLOYEE_STATUS_LABELS[agent?.status] ?? 'Estado não informado';

const channelView = (key, title, raw, copy) => {
  const readable = Boolean(raw) && raw.readable !== false;
  const simulated = readable && raw?.state === 'simulated';
  const state = !readable ? 'unreadable' : simulated ? 'simulated' : 'not-configured';
  const stateLabel = state === 'unreadable'
    ? 'Leitura indisponível'
    : simulated
      ? copy.simulatedLabel
      : 'Não configurado';
  const detail = state === 'unreadable'
    ? copy.unreadableDetail
    : simulated
      ? copy.simulatedDetail
      : copy.notConfiguredDetail;
  return {
    key,
    title,
    state,
    stateLabel,
    detail,
    realSend: false,
    realLink: false,
  };
};

export function buildCompanyConsole(company, options = {}) {
  const safeCompany = company && typeof company === 'object' && !Array.isArray(company) ? company : {};
  const agents = Array.isArray(safeCompany.agents) ? safeCompany.agents.slice(0, MAX_ITEMS) : [];
  const auxiliaries = safeCompany.auxiliaries && typeof safeCompany.auxiliaries === 'object' ? safeCompany.auxiliaries : null;
  const reliableHierarchy = auxiliaries?.identification === 'reliable';
  const auxiliaryEntries = reliableHierarchy && Array.isArray(auxiliaries.employees)
    ? auxiliaries.employees.slice(0, MAX_ITEMS)
    : [];
  const auxiliaryByAgent = new Map(auxiliaryEntries.map((entry) => [entry?.agentId, entry]));
  const visibleAgents = reliableHierarchy
    ? agents.filter((agent) => auxiliaryByAgent.has(agent?.id))
    : agents;
  const auxiliaryTotal = auxiliaryEntries.reduce((total, entry) => (
    total + (Array.isArray(entry?.auxiliaryIds) ? entry.auxiliaryIds.length : 0)
  ), 0);

  const employees = {
    total: visibleAgents.length,
    hierarchy: reliableHierarchy ? 'reliable' : 'unidentified',
    note: reliableHierarchy
      ? (visibleAgents.length
        ? `${auxiliaryTotal} auxiliar(es) interno(s) ficam fora da lista de funcionárias e são mostrados na ficha de cada uma.`
        : 'Nenhuma funcionária com vínculo principal identificado nesta leitura.')
      : 'A ordem de gestão não pôde ser lida; a lista mostra os agentes sem inferir quem é auxiliar de quem.',
    items: visibleAgents.map((agent) => {
      const entry = auxiliaryByAgent.get(agent?.id);
      const tokens = countOrNull(agent?.tokens?.total);
      const costCents = countOrNull(agent?.costCents);
      const limit = employeeLimitLabels(agent);
      return {
        id: text(agent?.id),
        name: text(agent?.name) || 'Agente sem nome',
        role: roleLabelFor(agent),
        status: text(agent?.status) || 'unknown',
        statusLabel: statusLabelFor(agent),
        tokensTotal: tokens,
        usageLabel: tokens && tokens > 0 ? formatTokens(tokens) : 'sem consumo registrado',
        tokensRecordedLabel: recordedTokensLabel(agent?.tokens),
        costCents,
        costLabel: costCents !== null && costCents > 0 ? formatUsd(costCents) : 'custo não calculado',
        costRecordedLabel: recordedCostLabel(costCents),
        monthlyLimitLabel: limit.monthlyLimitLabel,
        monthlySpentLabel: limit.monthlySpentLabel,
        auxiliariesCount: reliableHierarchy && entry ? countOrNull(entry.count) : null,
        overCap: reliableHierarchy && entry ? entry.overCap === true : false,
      };
    }),
  };

  const services = safeCompany.identityServices && typeof safeCompany.identityServices === 'object'
    ? safeCompany.identityServices
    : {};
  const channels = {
    items: [
      channelView('employee-mailbox', 'E-mail das funcionárias', services.employeeMailbox, {
        simulatedLabel: 'Simulado · sem caixa real',
        simulatedDetail: 'Modo simulado ligado; nenhuma caixa real existe e nenhum envio real acontece.',
        notConfiguredDetail: 'Nenhuma caixa de e-mail real ou simulada foi informada para esta empresa.',
        unreadableDetail: 'Não foi possível ler este canal com segurança; tratado como não configurado.',
      }),
      channelView('owner-whatsapp-channel', 'WhatsApp do dono', services.ownerWhatsappChannel, {
        simulatedLabel: 'Simulado · sem vínculo real',
        simulatedDetail: 'Canal do dono em modo simulado: nenhum número real está vinculado e nenhuma mensagem é enviada de verdade.',
        notConfiguredDetail: 'Nenhum WhatsApp do dono está vinculado. Não há vínculo real nem envio real.',
        unreadableDetail: 'Não foi possível ler este canal com segurança; tratado como não configurado.',
      }),
    ],
    realSendLabel: 'Envio real: desligado',
    note: 'Nenhum envio real acontece nesta fase. Nada é ligado de verdade sem decisão explícita do Aranha.',
  };

  const approvals = Array.isArray(safeCompany.approvals) ? safeCompany.approvals.slice(0, MAX_ITEMS) : [];
  const pendingApprovals = approvals.filter((approval) => approval?.status === 'pending');
  const connectors = Array.isArray(safeCompany.connectors) ? safeCompany.connectors.slice(0, MAX_ITEMS) : [];
  const askFirstValues = connectors
    .map((connector) => countOrNull(connector?.askFirstTools))
    .filter((value) => value !== null);
  const askFirstTools = askFirstValues.length
    ? askFirstValues.reduce((total, value) => total + value, 0)
    : null;
  const pending = {
    count: pendingApprovals.length,
    items: pendingApprovals.map((approval) => ({
      id: text(approval?.id),
      title: text(approval?.title) || 'Aprovação pendente',
      financial: approval?.financial === true,
      decisionLabel: approval?.financial === true
        ? 'Envolve dinheiro: aprovação do Aranha'
        : 'Aguardando aprovação antes de escrever',
    })),
    askFirstTools,
    note: 'As escritas continuam pedindo aprovação antes de acontecer; aprovações financeiras exigem o Aranha.',
  };

  const packages = (Array.isArray(safeCompany.packages) ? safeCompany.packages.slice(0, 5) : [])
    .map((pkg) => text(typeof pkg === 'string' ? pkg : pkg?.label))
    .filter(Boolean);
  const activeConnectors = connectors.filter((connector) => (
    connector?.enabled === true && connector?.status === 'active'
  ));
  const isPluginConnector = (connector) => text(connector?.source).startsWith('plugin-');
  const packagesPlugins = {
    packages,
    activePlugins: activeConnectors
      .filter(isPluginConnector)
      .map((connector) => text(connector?.name) || 'Plugin sem nome'),
    activeConnections: activeConnectors
      .filter((connector) => !isPluginConnector(connector))
      .map((connector) => text(connector?.name) || 'Conexão sem nome'),
    note: 'Mostra apenas o que a última leitura informou como ligado; nenhuma ferramenta é ativada ou alterada por esta visão.',
  };

  const summary = safeCompany.costSummary && typeof safeCompany.costSummary === 'object'
    ? safeCompany.costSummary
    : null;
  const tokensTotal = countOrNull(summary?.tokensTotal);
  const costTotalCents = countOrNull(summary?.costTotalCents);
  const unpricedAgents = countOrNull(summary?.unpricedAgents);
  const openTasks = countOrNull(summary?.openTasks);
  const doneTasks = countOrNull(summary?.doneTasks);
  const usageAvailable = Boolean(summary) && (
    tokensTotal !== null || costTotalCents !== null || openTasks !== null || doneTasks !== null
  );
  const monthBudgetCents = countOrNull(summary?.monthBudgetCents);
  const monthSpendCents = countOrNull(summary?.monthSpendCents);
  const tokensRecordedLabel = !summary || tokensTotal === null
    ? NOT_RECORDED
    : (tokensTotal === 0 ? 'nenhum consumo registrado' : formatTokens(tokensTotal));
  const costRecordedLabel = recordedCostLabel(costTotalCents);
  const unpricedNote = summary && unpricedAgents !== null && unpricedAgents > 0
    ? `${unpricedAgents} funcionária(s) ainda sem custo calculado`
    : null;
  const budgetRecordedLabel = !summary || monthBudgetCents === null
    ? NOT_RECORDED
    : (monthBudgetCents === 0 ? NOT_CONFIGURED : formatUsd(monthBudgetCents));
  const monthSpendLabel = summary && monthSpendCents !== null && monthSpendCents > 0
    ? formatUsd(monthSpendCents)
    : NOT_RECORDED;
  const upperTasksRecordedLabel = !summary || openTasks === null || doneTasks === null
    ? NOT_RECORDED
    : `${openTasks} em aberto · ${doneTasks} concluídos`;
  const cap = usageCapLabels(options.nicheCapacities);
  const usage = {
    available: usageAvailable,
    tokensTotal,
    tokensLabel: usageAvailable && tokensTotal !== null ? formatTokens(tokensTotal) : 'consumo não informado',
    costTotalCents,
    costLabel: usageAvailable
      ? (costTotalCents !== null && costTotalCents > 0
        ? formatUsd(costTotalCents)
        : (unpricedAgents !== null && unpricedAgents > 0 ? 'custo ainda não calculado' : 'sem custo registrado'))
      : 'custo não informado',
    unpricedAgents,
    unpricedLabel: usageAvailable && unpricedAgents !== null && unpricedAgents > 0
      ? `${unpricedAgents} funcionária(s) ainda sem custo calculado`
      : null,
    openTasks,
    doneTasks,
    tasksLabel: usageAvailable && openTasks !== null && doneTasks !== null
      ? `${openTasks} em aberto · ${doneTasks} concluídos`
      : 'trabalhos não informados',
    title: 'Uso e limites (somente leitura)',
    readOnly: true,
    note: 'Somente leitura: mostra o uso e os limites já registrados na última leitura. Onde não há registro confiável aparece "não registrado" ou "não configurado". Nada é alterado, cobrado, limitado ou enviado por esta visão.',
    limitRows: [
      {
        key: 'recorded-tokens',
        label: 'Consumo de tokens registrado',
        value: tokensRecordedLabel,
        detail: 'Somatório informado pela última leitura para esta empresa.',
      },
      {
        key: 'recorded-cost',
        label: 'Custo registrado',
        value: costRecordedLabel,
        detail: unpricedNote || 'Só aparece valor quando a última leitura trouxe custo calculado; ausência de cálculo fica como não registrado.',
      },
      {
        key: 'recorded-tasks',
        label: 'Trabalhos registrados',
        value: upperTasksRecordedLabel,
        detail: 'Contagem informada pela última leitura para esta empresa.',
      },
      {
        key: 'monthly-budget',
        label: 'Limite de gasto mensal',
        value: budgetRecordedLabel,
        detail: budgetRecordedLabel === NOT_CONFIGURED
          ? 'Nenhum limite mensal de gasto foi informado nesta leitura.'
          : (budgetRecordedLabel === NOT_RECORDED
            ? 'Não há registro de limite mensal nesta leitura; nada foi inventado.'
            : 'Limite mensal informado pela última leitura.'),
      },
      {
        key: 'monthly-spend',
        label: 'Gasto no mês',
        value: monthSpendLabel,
        detail: monthSpendLabel === NOT_RECORDED
          ? 'Gasto mensal não registrado ou ainda sem custo calculado nesta leitura.'
          : 'Gasto mensal informado pela última leitura.',
      },
      {
        key: 'usage-cap',
        label: 'Teto de uso de tokens ou execuções',
        value: cap.value,
        detail: cap.detail,
      },
    ],
    employeesNote: 'Por funcionária: consumo e limite mensal apenas do que a última leitura registrou; ausência de registro aparece como não registrado ou não configurado.',
    employees: visibleAgents.map((agent) => {
      const limit = employeeLimitLabels(agent);
      return {
        id: text(agent?.id),
        name: text(agent?.name) || 'Agente sem nome',
        tokensRecordedLabel: recordedTokensLabel(agent?.tokens),
        costRecordedLabel: recordedCostLabel(agent?.costCents),
        monthlyLimitLabel: limit.monthlyLimitLabel,
        monthlySpentLabel: limit.monthlySpentLabel,
      };
    }),
  };

  return {
    readOnly: true,
    realSend: false,
    title: 'Console da empresa (somente leitura)',
    intro: 'Funcionárias, canais, aprovações pendentes, pacotes e plugins ativos e uso desta empresa em um só lugar. Esta visão apenas mostra a última leitura: não altera nada, não envia nada de verdade e não muda as regras de aprovação.',
    employees,
    channels,
    approvals: pending,
    packagesPlugins,
    usage,
  };
}
