/**
 * Checklist de implantação por empresa — somente leitura.
 *
 * Deriva, a partir dos dados que o Escritório já lê (snapshot normalizado da
 * empresa), o que falta para a empresa vender e atender, em linguagem leiga.
 * Não lê arquivos, não chama provedores, não coleta dados novos, não grava
 * nada, não aprova, não envia e não cobra. Fonte ausente ou ilegível falha
 * fechado como "não configurado": nunca marca "pronto" sem evidência na leitura.
 */

const MAX_ITEMS = 100;
const ACTIVE_EMPLOYEE_STATUSES = new Set(['idle', 'running', 'active']);

const STATUS_LABELS = Object.freeze({
  ready: 'Pronto',
  pending: 'Pendente',
  'not-configured': 'Não configurado',
});

const text = (value) => (typeof value === 'string' ? value.trim() : '');

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const list = (value) => (Array.isArray(value) ? value.slice(0, MAX_ITEMS) : null);

const packageName = (value) => text(typeof value === 'string' ? value : value?.label || value?.key);

const makeItem = (key, title, status, detail) => ({
  key,
  title,
  status,
  statusLabel: STATUS_LABELS[status],
  detail,
  readOnly: true,
});

const mentionElus360 = (value) => /elus360/i.test(text(value));

function channelItem(key, title, raw) {
  if (!isObject(raw)) {
    return makeItem(key, title, 'not-configured', 'Nenhum canal configurado nesta leitura.');
  }
  if (raw.readable === false) {
    return makeItem(key, title, 'not-configured', 'Não foi possível ler este canal; tratado como não configurado e desligado.');
  }
  const state = text(raw.state);
  if (state === 'connected' || state === 'active') {
    if (raw.realSend === true) {
      return makeItem(key, title, 'ready', 'Canal conectado de verdade nesta leitura.');
    }
    return makeItem(key, title, 'pending', 'Estado informado sem confirmação de envio real; tratado como pendente e desligado.');
  }
  if (state === 'simulated') {
    return makeItem(key, title, 'pending', 'Canal em simulação: nenhuma caixa, número ou vínculo real existe e nenhum envio real acontece.');
  }
  return makeItem(key, title, 'not-configured', 'Canal não configurado ou desligado. Nenhum envio real acontece.');
}

export function buildCompanyChecklist(company) {
  const safeCompany = isObject(company) ? company : {};
  const rawAgents = list(safeCompany.agents);
  const auxiliaries = isObject(safeCompany.auxiliaries) ? safeCompany.auxiliaries : {};
  const hierarchyReliable = auxiliaries.identification === 'reliable' && Array.isArray(auxiliaries.employees);
  const auxiliaryIds = hierarchyReliable
    ? new Set(auxiliaries.employees.slice(0, MAX_ITEMS).map((entry) => entry?.agentId).filter(Boolean))
    : null;
  const visibleAgents = rawAgents && hierarchyReliable
    ? rawAgents.filter((agent) => auxiliaryIds.has(agent?.id))
    : null;

  const items = [];

  // 1-2. Funcionária contratada e ativa (exige hierarquia legível e lista de agentes).
  if (!rawAgents || !hierarchyReliable) {
    const detail = 'Não foi possível confirmar quem são as funcionárias nesta leitura; não marcado como pronto.';
    items.push(makeItem('employee-hired', 'Funcionária contratada', 'not-configured', detail));
    items.push(makeItem('employee-active', 'Funcionária ativa', 'not-configured', detail));
  } else {
    const total = visibleAgents.length;
    const activeCount = visibleAgents.filter((agent) => ACTIVE_EMPLOYEE_STATUSES.has(text(agent?.status))).length;
    items.push(makeItem(
      'employee-hired',
      'Funcionária contratada',
      total > 0 ? 'ready' : 'pending',
      total > 0
        ? `${total} funcionária(s) com vínculo principal identificado nesta leitura.`
        : 'Nenhuma funcionária com vínculo principal identificado nesta leitura.',
    ));
    items.push(makeItem(
      'employee-active',
      'Funcionária ativa',
      activeCount > 0 ? 'ready' : 'pending',
      activeCount > 0
        ? `${activeCount} funcionária(s) ativa(s) ou disponível(is) agora.`
        : `Nenhuma funcionária ativa agora entre ${total} contratada(s).`,
    ));
  }

  // 3. ELUS360 ativo (exige pacote e conexão ativa; fonte ilegível falha fechado).
  const packages = list(safeCompany.packages);
  const connectors = list(safeCompany.connectors);
  if (!packages || !connectors) {
    items.push(makeItem(
      'elus360-active',
      'ELUS360 ativo',
      'not-configured',
      'Leitura de pacotes ou conexões indisponível; não marcado como pronto.',
    ));
  } else {
    const elusPackage = packages.some((pkg) => mentionElus360(packageName(pkg)));
    const elusConnector = connectors.some((connector) => (
      isObject(connector)
      && connector.enabled === true
      && text(connector.status) === 'active'
      && (mentionElus360(connector.name) || mentionElus360(connector.source))
    ));
    if (elusPackage && elusConnector) {
      items.push(makeItem('elus360-active', 'ELUS360 ativo', 'ready', 'Pacote ELUS360 liberado e conexão ativa nesta leitura.'));
    } else if (elusPackage || elusConnector) {
      items.push(makeItem(
        'elus360-active',
        'ELUS360 ativo',
        'pending',
        elusPackage
          ? 'ELUS360 está no pacote, mas não aparece como conexão ativa nesta leitura.'
          : 'ELUS360 aparece em conexão ativa, mas o pacote não consta nesta leitura.',
      ));
    } else {
      items.push(makeItem('elus360-active', 'ELUS360 ativo', 'not-configured', 'ELUS360 não está liberado para esta empresa nesta leitura.'));
    }
  }

  // 4-5. Canais conectado ou desligado (sempre sem envio real quando não comprovado).
  const services = isObject(safeCompany.identityServices) ? safeCompany.identityServices : {};
  items.push(channelItem('channel-employee-email', 'Canal de e-mail das funcionárias', services.employeeMailbox));
  items.push(channelItem('channel-owner-whatsapp', 'Canal WhatsApp do dono', services.ownerWhatsappChannel));

  // 6. E-mail da funcionária configurado ou não.
  const mailbox = services.employeeMailbox;
  if (!isObject(mailbox) || mailbox.readable === false) {
    items.push(makeItem(
      'employee-mailbox-configured',
      'E-mail da funcionária configurado',
      'not-configured',
      isObject(mailbox)
        ? 'Não foi possível ler o e-mail da funcionária; tratado como não configurado.'
        : 'Nenhum e-mail de funcionária configurado nesta leitura.',
    ));
  } else if (mailbox.state === 'simulated') {
    items.push(makeItem('employee-mailbox-configured', 'E-mail da funcionária configurado', 'pending', 'Só o modo simulado existe; nenhuma caixa real está configurada.'));
  } else if ((mailbox.state === 'connected' || mailbox.state === 'active') && mailbox.realSend === true) {
    items.push(makeItem('employee-mailbox-configured', 'E-mail da funcionária configurado', 'ready', 'Caixa real informada como conectada nesta leitura.'));
  } else if (mailbox.state === 'connected' || mailbox.state === 'active') {
    items.push(makeItem('employee-mailbox-configured', 'E-mail da funcionária configurado', 'pending', 'Estado informado sem confirmação de caixa real; tratado como pendente.'));
  } else {
    items.push(makeItem('employee-mailbox-configured', 'E-mail da funcionária configurado', 'not-configured', 'Nenhuma caixa real ou simulada foi informada para esta empresa.'));
  }

  // 7. Pacotes liberados.
  if (!packages) {
    items.push(makeItem('package-released', 'Pacote liberado', 'not-configured', 'Leitura de pacotes indisponível; não marcado como pronto.'));
  } else {
    const names = packages.map(packageName).filter(Boolean);
    items.push(makeItem(
      'package-released',
      'Pacote liberado',
      names.length ? 'ready' : 'not-configured',
      names.length ? `Pacote(s) liberado(s): ${names.join(' · ')}.` : 'Nenhum pacote registrado nesta leitura.',
    ));
  }

  // 8. Plugins liberados.
  if (!connectors) {
    items.push(makeItem('plugins-released', 'Plugins liberados', 'not-configured', 'Leitura de conexões indisponível; não marcado como pronto.'));
  } else {
    const activePlugins = connectors
      .filter((connector) => (
        isObject(connector)
        && connector.enabled === true
        && text(connector.status) === 'active'
        && text(connector.source).startsWith('plugin-')
      ))
      .map((connector) => text(connector.name) || 'Plugin sem nome');
    items.push(makeItem(
      'plugins-released',
      'Plugins liberados',
      activePlugins.length ? 'ready' : 'pending',
      activePlugins.length
        ? `Plugin(s) ligado(s): ${activePlugins.join(' · ')}.`
        : 'Nenhum plugin ligado nesta leitura.',
    ));
  }

  // 9. Aprovações pendentes (nada é aprovado ou recusado por esta visão).
  const approvals = list(safeCompany.approvals);
  if (!approvals) {
    items.push(makeItem('pending-approvals', 'Aprovações pendentes', 'not-configured', 'Leitura de aprovações indisponível; não marcada como pronta.'));
  } else {
    const pendingApprovals = approvals.filter((approval) => approval?.status === 'pending');
    const financialCount = pendingApprovals.filter((approval) => approval?.financial === true).length;
    if (pendingApprovals.length > 0) {
      items.push(makeItem(
        'pending-approvals',
        'Aprovações pendentes',
        'pending',
        `${pendingApprovals.length} aprovação(ões) pendente(s) aguardando decisão; nenhuma é aprovada ou recusada aqui${financialCount ? ` (${financialCount} financeira(s) exige(m) o Aranha)` : ''}.`,
      ));
    } else {
      items.push(makeItem('pending-approvals', 'Aprovações pendentes', 'ready', 'Nenhuma aprovação pendente nesta leitura.'));
    }
  }

  const readyCount = items.filter((item) => item.status === 'ready').length;
  const pendingCount = items.filter((item) => item.status === 'pending').length;
  const notConfiguredCount = items.filter((item) => item.status === 'not-configured').length;
  let summaryStatus = 'ready';
  let summaryLabel = 'Pronta para vender e atender';
  if (readyCount !== items.length) {
    if (notConfiguredCount > 0) {
      summaryStatus = 'not-configured';
      summaryLabel = 'Checklist incompleto: falta configurar ou não foi possível ler tudo';
    } else {
      summaryStatus = 'pending';
      summaryLabel = 'Faltam itens para vender e atender';
    }
  }
  const missing = items.filter((item) => item.status !== 'ready').map((item) => item.title);

  return {
    readOnly: true,
    realSend: false,
    title: 'Checklist de implantação (somente leitura)',
    intro: 'O que falta para esta empresa vender e atender, a partir da última leitura do Escritório. Esta visão não coleta dados novos, não aprova, não envia, não cobra e não altera nada.',
    summaryStatus,
    summaryLabel,
    counts: {
      total: items.length,
      ready: readyCount,
      pending: pendingCount,
      notConfigured: notConfiguredCount,
    },
    missing,
    items,
    note: 'Itens sem fonte legível ficam como Não configurado e nunca como Pronto. Nenhuma ação é executada por este checklist.',
  };
}
