/**
 * Read-only identity services projection for the Office identity sheet
 * (ADRs 0437 and 0438, follow-up slice).
 *
 * This module never talks to a provider, never creates a mailbox or binds a
 * WhatsApp number and never accepts phone numbers, credentials or real email
 * addresses. It only interprets an optional, already-sanitized snapshot
 * projection. Anything absent, unknown or malformed fails closed to
 * "não configurado".
 */

const NOT_CONFIGURED = 'not-configured';
const SIMULATED = 'simulated';
const SAFE_IDENTITY = /^[A-Za-z0-9._-]{1,80}$/;
const SIMULATED_MAILBOX_ADDRESS = /^[a-z0-9][a-z0-9._-]{0,63}@simulado\.wandora\.invalid$/;
const SERVICE_STATES = new Set([NOT_CONFIGURED, SIMULATED]);

const MAILBOX_DECISIONS = Object.freeze([
  'Escolher o provedor de e-mail e o domínio próprio.',
  'Autorizar a guarda da chave do provedor no cofre do sistema.',
  'Autorizar a ativação em modo de teste e, depois, o envio real.',
]);

const OWNER_WHATSAPP_DECISIONS = Object.freeze([
  'Escolher um número dedicado de WhatsApp para o dono.',
  'Autorizar a conta do provedor e a guarda da credencial no cofre do sistema.',
  'Autorizar a ligação de retorno do provedor e a ativação em modo de teste antes de qualquer envio real.',
]);

const DECISION_NOTE = 'Nada é ligado de verdade sem decisão explícita do Aranha.';

const emptyMailbox = (readable) => ({ state: NOT_CONFIGURED, readable, addresses: {} });
const unavailableOwnerChannel = (readable) => ({ state: NOT_CONFIGURED, readable });

function normalizeMailbox(value, agentIds) {
  if (value === undefined || value === null) return emptyMailbox(true);
  if (typeof value !== 'object' || Array.isArray(value)) return emptyMailbox(false);
  if (Object.keys(value).some((key) => key !== 'state' && key !== 'mailboxes')) return emptyMailbox(false);
  if (!SERVICE_STATES.has(value.state)) return emptyMailbox(false);
  const mailboxes = value.mailboxes ?? [];
  if (!Array.isArray(mailboxes) || mailboxes.length > 50) return emptyMailbox(false);
  if (value.state === NOT_CONFIGURED) {
    if (mailboxes.length > 0) return emptyMailbox(false);
    return emptyMailbox(true);
  }
  const addresses = {};
  for (const entry of mailboxes) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return emptyMailbox(false);
    if (Object.keys(entry).some((key) => key !== 'agentId' && key !== 'address')) return emptyMailbox(false);
    const { agentId, address } = entry;
    if (typeof agentId !== 'string' || !SAFE_IDENTITY.test(agentId) || !agentIds.has(agentId)) return emptyMailbox(false);
    if (Object.prototype.hasOwnProperty.call(addresses, agentId)) return emptyMailbox(false);
    if (typeof address !== 'string' || !SIMULATED_MAILBOX_ADDRESS.test(address)) return emptyMailbox(false);
    addresses[agentId] = address;
  }
  return { state: SIMULATED, readable: true, addresses };
}

function normalizeOwnerChannel(value) {
  if (value === undefined || value === null) return unavailableOwnerChannel(true);
  if (typeof value !== 'object' || Array.isArray(value)) return unavailableOwnerChannel(false);
  if (Object.keys(value).some((key) => key !== 'state')) return unavailableOwnerChannel(false);
  if (!SERVICE_STATES.has(value.state)) return unavailableOwnerChannel(false);
  return { state: value.state, readable: true };
}

export function normalizeIdentityServices(value, agents) {
  const agentIds = new Set(agents.map((agent) => agent.id));
  if (value === undefined || value === null) {
    return {
      employeeMailbox: emptyMailbox(true),
      ownerWhatsappChannel: unavailableOwnerChannel(true),
    };
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return {
      employeeMailbox: emptyMailbox(false),
      ownerWhatsappChannel: unavailableOwnerChannel(false),
    };
  }
  if (Object.keys(value).some((key) => key !== 'employeeMailbox' && key !== 'ownerWhatsappChannel')) {
    return {
      employeeMailbox: emptyMailbox(false),
      ownerWhatsappChannel: unavailableOwnerChannel(false),
    };
  }
  return {
    employeeMailbox: normalizeMailbox(value.employeeMailbox, agentIds),
    ownerWhatsappChannel: normalizeOwnerChannel(value.ownerWhatsappChannel),
  };
}

export function buildAgentIdentityServices(services, agent, kind) {
  const mailboxSource = services?.employeeMailbox ?? emptyMailbox(true);
  const mailboxReadable = mailboxSource.readable !== false;
  const address = mailboxSource.state === SIMULATED && mailboxReadable
    && Object.prototype.hasOwnProperty.call(mailboxSource.addresses ?? {}, agent.id)
    ? mailboxSource.addresses[agent.id]
    : null;
  const mailboxSimulated = Boolean(address);
  let mailboxSummary;
  if (mailboxSimulated) {
    mailboxSummary = 'Endereço apenas simulado, sem caixa de e-mail real e sem envio real.';
  } else if (!mailboxReadable) {
    mailboxSummary = 'Nenhuma caixa de e-mail real ou simulada foi presumida para esta funcionária.';
  } else if (kind !== 'visible') {
    mailboxSummary = 'Agente interno não tem caixa de e-mail de funcionária nesta fase.';
  } else if (mailboxSource.state === SIMULATED) {
    mailboxSummary = 'Modo simulado ligado, mas sem endereço simulado informado para esta funcionária; nenhuma caixa real existe.';
  } else {
    mailboxSummary = 'Nenhuma caixa de e-mail real ou simulada foi informada para esta funcionária.';
  }

  const ownerSource = services?.ownerWhatsappChannel ?? unavailableOwnerChannel(true);
  const ownerReadable = ownerSource.readable !== false;
  const ownerSimulated = ownerReadable && ownerSource.state === SIMULATED;
  const ownerSummary = ownerSimulated
    ? 'Canal do dono em modo simulado: nenhum número real está vinculado e nenhuma mensagem é enviada de verdade.'
    : 'Nenhum WhatsApp do dono está vinculado. Não há vínculo real nem envio real.';

  return {
    mailbox: {
      key: 'employee-mailbox',
      title: 'E-mail da funcionária',
      state: mailboxSimulated ? SIMULATED : NOT_CONFIGURED,
      stateLabel: mailboxSimulated ? 'Simulado · sem caixa real' : 'Não configurado',
      readable: mailboxReadable,
      simulated: mailboxSimulated,
      address,
      addressLabel: mailboxSimulated
        ? `Endereço simulado: ${address}`
        : 'Endereço previsto: não definido',
      realMailbox: false,
      realSend: false,
      enabled: false,
      summary: mailboxSummary,
      warning: mailboxReadable
        ? null
        : 'O dado de e-mail recebido pelo Escritório não pôde ser lido com segurança; a ficha mostra "não configurado" e não presume endereço.',
      facts: [
        `Modo simulado: ${mailboxSimulated ? 'ligado' : 'desligado'}`,
        'Caixa real: desligada',
        'Envio real: desligado',
        'Ligado de verdade: não',
      ],
      decisions: MAILBOX_DECISIONS,
      decisionNote: DECISION_NOTE,
    },
    ownerWhatsapp: {
      key: 'owner-whatsapp-channel',
      title: 'Canal do dono no WhatsApp',
      state: ownerSimulated ? SIMULATED : NOT_CONFIGURED,
      stateLabel: ownerSimulated ? 'Simulado · sem vínculo real' : 'Não configurado',
      readable: ownerReadable,
      simulated: ownerSimulated,
      realBinding: false,
      realSend: false,
      enabled: false,
      summary: ownerSummary,
      warning: ownerReadable
        ? null
        : 'O dado do canal do dono recebido pelo Escritório não pôde ser lido com segurança; a ficha mostra "não configurado" e não presume vínculo.',
      facts: [
        `Modo simulado: ${ownerSimulated ? 'ligado' : 'desligado'}`,
        'Vínculo real: nenhum',
        'Envio real: desligado',
        'Ligado de verdade: não',
      ],
      decisions: OWNER_WHATSAPP_DECISIONS,
      decisionNote: DECISION_NOTE,
    },
  };
}
