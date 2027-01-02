/**
 * Onboarding guiado do dono — passos, progresso e boas-vindas.
 *
 * Fonte única da ordem dos cinco passos: a mesma definição alimenta o
 * indicador de progresso, a etapa atual e a regra de "faço depois" (o
 * WhatsApp é o único passo que não pode ser pulado).
 *
 * Nesta primeira fatia a tela só lê dados que o app já consulta. Nada aqui
 * grava, envia, conecta ou aprova.
 */

import type { CompanyProfileRead } from './ownerScreenReads';
import type { OfficeConnectionsData } from './officeConnections';
import type { OfficeWhatsappState, OfficeWhatsappStatus } from './officeWhatsapp';

export type OwnerOnboardingStepKey =
  | 'boas-vindas'
  | 'empresa'
  | 'whatsapp'
  | 'catalogo-regras'
  | 'primeira-aprovacao';

export type OwnerOnboardingStepDefinition = {
  readonly key: OwnerOnboardingStepKey;
  readonly label: string;
  readonly canSkip: boolean;
  readonly built: boolean;
};

export const OWNER_ONBOARDING_STEPS: readonly OwnerOnboardingStepDefinition[] = [
  { key: 'boas-vindas', label: 'Conheça a Ana', canSkip: true, built: true },
  { key: 'empresa', label: 'Sua empresa', canSkip: true, built: true },
  { key: 'whatsapp', label: 'WhatsApp', canSkip: false, built: true },
  { key: 'catalogo-regras', label: 'Catálogo e regras', canSkip: true, built: true },
  { key: 'primeira-aprovacao', label: 'Primeira aprovação', canSkip: true, built: true },
];

export type OwnerOnboardingProgress = {
  position: number;
  total: number;
  percent: number;
  label: string;
};

export function ownerOnboardingProgress(key: OwnerOnboardingStepKey): OwnerOnboardingProgress {
  const total = OWNER_ONBOARDING_STEPS.length;
  const index = OWNER_ONBOARDING_STEPS.findIndex((step) => step.key === key);
  const position = index >= 0 ? index + 1 : 1;
  const label = index >= 0 ? OWNER_ONBOARDING_STEPS[index]!.label : OWNER_ONBOARDING_STEPS[0]!.label;
  return {
    position,
    total,
    percent: Math.round((position / total) * 100),
    label,
  };
}

export function canSkipOwnerOnboardingStep(key: OwnerOnboardingStepKey): boolean {
  return OWNER_ONBOARDING_STEPS.find((step) => step.key === key)?.canSkip ?? false;
}

export function nextOwnerOnboardingStep(key: OwnerOnboardingStepKey): OwnerOnboardingStepKey | null {
  const index = OWNER_ONBOARDING_STEPS.findIndex((step) => step.key === key);
  return index >= 0 ? OWNER_ONBOARDING_STEPS[index + 1]?.key ?? null : null;
}

export function previousOwnerOnboardingStep(key: OwnerOnboardingStepKey): OwnerOnboardingStepKey | null {
  const index = OWNER_ONBOARDING_STEPS.findIndex((step) => step.key === key);
  return index > 0 ? OWNER_ONBOARDING_STEPS[index - 1]?.key ?? null : null;
}

export const OWNER_ONBOARDING_WHAT_SHE_DOES: readonly string[] = [
  'Lê o que o cliente escreve e organiza o atendimento comercial.',
  'Prepara respostas e propostas para você revisar antes de qualquer envio.',
  'Trabalha de forma supervisionada: você acompanha o que ela faz.',
];

export const OWNER_ONBOARDING_TRUST_ITEMS: readonly { title: string; detail: string }[] = [
  {
    title: 'Seus dados não são vendidos.',
    detail: 'A LGPD protege suas informações, explicado sem juridiquês.',
  },
  {
    title: 'Cancelar é fácil.',
    detail: 'Você pode cancelar quando quiser.',
  },
  {
    title: 'O número continua seu.',
    detail: 'O WhatsApp conectado continua sendo da sua empresa.',
  },
  {
    title: 'Conversas antigas não vêm junto.',
    detail: 'A Ana começa do zero com as conversas que chegarem depois da conexão.',
  },
  {
    title: 'Sem teste grátis.',
    detail: 'Não há período de teste grátis neste plano.',
  },
];

const APPROVAL_LABELS: Record<string, string> = {
  discount: 'Dar desconto',
  'special-price': 'Fechar preço especial',
  'delivery-deadline': 'Prometer prazo de entrega',
  'payment-terms': 'Definir condição de pagamento',
  contractual: 'Assumir compromisso contratual',
};

export type OwnerOnboardingConsoleInput = {
  employees: ReadonlyArray<{
    name: string;
    status: 'active' | 'paused';
    approvalRequiredFor: readonly string[] | null;
  }>;
} | null;

export type OwnerOnboardingWelcomeView = {
  employee: { name: string; status: 'active' | 'paused'; statusLabel: string } | null;
  employeeMessage: string | null;
  approvalLabels: string[] | null;
  planLabel: string;
  planValueNote: string;
  trialNote: string;
};

const PLAN_VALUE_NOTE = 'O valor do seu plano ainda não aparece aqui. Fale com a equipe da Wandora para confirmar.';
const TRIAL_NOTE = 'Sem período de teste grátis.';

export function buildOwnerOnboardingWelcome(consoleData: OwnerOnboardingConsoleInput): OwnerOnboardingWelcomeView {
  if (!consoleData) {
    return {
      employee: null,
      employeeMessage: 'Não foi possível confirmar os dados da sua funcionária agora.',
      approvalLabels: null,
      planLabel: 'Não confirmado agora',
      planValueNote: PLAN_VALUE_NOTE,
      trialNote: TRIAL_NOTE,
    };
  }

  const employees = Array.isArray(consoleData.employees) ? consoleData.employees : [];
  const employee = employees.find((item) => item.name.trim().toLowerCase() === 'ana') ?? employees[0] ?? null;

  let approvalLabels: string[] | null = null;
  if (employee && Array.isArray(employee.approvalRequiredFor)) {
    const labels: string[] = [];
    let valid = true;
    for (const code of employee.approvalRequiredFor) {
      if (typeof code !== 'string' || !Object.prototype.hasOwnProperty.call(APPROVAL_LABELS, code)) {
        valid = false;
        break;
      }
      const label = APPROVAL_LABELS[code]!;
      if (!labels.includes(label)) labels.push(label);
    }
    approvalLabels = valid ? labels : null;
  }

  return {
    employee: employee
      ? {
          name: employee.name,
          status: employee.status,
          statusLabel: employee.status === 'active' ? 'Trabalhando' : 'Pausada',
        }
      : null,
    employeeMessage: employee ? null : 'A Ana ainda não aparece como funcionária desta empresa.',
    approvalLabels,
    planLabel: 'Ainda não informado neste painel',
    planValueNote: PLAN_VALUE_NOTE,
    trialNote: TRIAL_NOTE,
  };
}


// ---------------------------------------------------------------------------
// Passo 2 — Sua empresa (leitura real + rascunho local honesto)
// ---------------------------------------------------------------------------

export type OwnerOnboardingCompanyDraft = {
  name: string;
  segment: string;
  sells: string;
  hours: string;
};

export type OwnerOnboardingCompanyView = {
  status: 'ready' | 'missing' | 'forbidden' | 'unavailable';
  fields: OwnerOnboardingCompanyDraft;
  message: string | null;
};

export function buildOwnerOnboardingCompany(profileRead: CompanyProfileRead | null): OwnerOnboardingCompanyView {
  const empty: OwnerOnboardingCompanyDraft = { name: '', segment: '', sells: '', hours: '' };
  if (!profileRead) {
    return {
      status: 'unavailable',
      fields: empty,
      message: 'Não foi possível confirmar os dados da empresa agora. Você pode preencher só para testar o fluxo; nada será salvo.',
    };
  }
  if (profileRead.kind === 'ready') {
    return {
      status: 'ready',
      fields: {
        name: profileRead.profile.organizationDisplayName,
        segment: profileRead.profile.businessSegment ?? '',
        sells: '',
        hours: '',
      },
      message: null,
    };
  }
  if (profileRead.kind === 'missing') {
    return {
      status: 'missing',
      fields: empty,
      message: 'Os dados cadastrais desta empresa ainda não foram concluídos. Você pode preencher só para testar o fluxo; nada será salvo.',
    };
  }
  return {
    status: 'forbidden',
    fields: empty,
    message: 'Seu acesso permite consultar, mas não alterar os dados cadastrais. Você pode preencher só para testar o fluxo; nada será salvo.',
  };
}

export function validateOwnerOnboardingCompanyDraft(draft: OwnerOnboardingCompanyDraft): string | null {
  if (!draft.name.trim() || !draft.segment.trim() || !draft.sells.trim() || !draft.hours.trim()) {
    return 'Preencha nome da empresa, ramo, o que vende e expediente para continuar.';
  }
  return null;
}

export type OwnerOnboardingCompanyFact = {
  id: string;
  content: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeOwnerOnboardingGrounding(payload: unknown): OwnerOnboardingCompanyFact[] {
  if (!isRecord(payload) || !Array.isArray(payload.items)) {
    throw new Error('A leitura das informações da empresa veio incompleta.');
  }
  const facts: OwnerOnboardingCompanyFact[] = [];
  for (const raw of payload.items) {
    if (!isRecord(raw)) throw new Error('A leitura das informações da empresa veio incompleta.');
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const content = typeof raw.content === 'string' ? raw.content.trim() : '';
    const type = raw.type;
    const status = raw.status;
    if (
      !id
      || !content
      || content.length > 4000
      || (type !== 'fact' && type !== 'rule')
      || (status !== 'active' && status !== 'retired')
    ) {
      throw new Error('A leitura das informações da empresa veio incompleta.');
    }
    if (status === 'active' && type === 'fact') {
      facts.push({ id, content });
    }
  }
  return facts;
}

type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

export async function loadOwnerOnboardingGrounding(
  authFetch: AuthFetch,
  organizationId: string,
): Promise<OwnerOnboardingCompanyFact[]> {
  const response = await authFetch(
    '/api/v1/organizations/' + encodeURIComponent(organizationId) + '/grounding',
    { method: 'GET' },
  );
  if (response.status === 403) throw new Error('Seu acesso a esta empresa não está ativo.');
  if (!response.ok) throw new Error('Não foi possível carregar as informações já registradas agora.');
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('A leitura das informações da empresa veio incompleta.');
  }
  return normalizeOwnerOnboardingGrounding(payload);
}

// ---------------------------------------------------------------------------
// Passo 3 — Conectar WhatsApp (dois caminhos, estado honesto/simulado)
// ---------------------------------------------------------------------------

export type OwnerOnboardingWhatsappState = 'connected' | 'simulated' | 'not-configured' | 'unavailable';

export type OwnerOnboardingWhatsappOptionId = 'qr' | 'meta';

export type OwnerOnboardingWhatsappOption = {
  id: OwnerOnboardingWhatsappOptionId;
  eyebrow: string;
  title: string;
  badge: string;
  summary: string;
  details: readonly string[];
  risk: string | null;
};

export type OwnerOnboardingWhatsappPrefill = {
  available: boolean;
  message: string | null;
  companyName: string | null;
  segment: string | null;
  phone: string | null;
  email: string | null;
};

export type OwnerOnboardingWhatsappView = {
  state: OwnerOnboardingWhatsappState;
  stateLabel: string;
  statusCopy: string;
  options: readonly OwnerOnboardingWhatsappOption[];
  prefill: OwnerOnboardingWhatsappPrefill;
};

export const OWNER_ONBOARDING_WHATSAPP_OPTIONS: readonly OwnerOnboardingWhatsappOption[] = [
  {
    id: 'qr',
    eyebrow: 'Opção 1 · QR Code',
    title: 'QR CODE',
    badge: 'Rápido · não oficial',
    summary: 'Você escaneia um código com o WhatsApp do número da empresa. É rápido, mas não é o caminho oficial do WhatsApp.',
    details: [
      'Não exige cadastro na Meta.',
      'O número continua sendo da sua empresa.',
    ],
    risk: 'Risco de bloqueio: por não ser o caminho oficial, o WhatsApp pode bloquear ou restringir o seu número. Use só se você aceitar esse risco.',
  },
  {
    id: 'meta',
    eyebrow: 'Opção 2 · Caminho oficial',
    title: 'WHATSAPP OFICIAL',
    badge: 'Oficial · Meta',
    summary: 'Conecta pelo cadastro oficial da Meta, aqui dentro, com os formulários já preenchidos com os dados da sua empresa.',
    details: [
      'Cadastro incorporado: você não precisa copiar dados para outro site.',
      'Formulários pré-preenchidos com os dados da empresa.',
      'Caminho oficial do WhatsApp Business.',
    ],
    risk: null,
  },
];

const WHATSAPP_STATE_LABEL: Record<OwnerOnboardingWhatsappState, string> = {
  connected: 'Conectado',
  simulated: 'Simulado',
  'not-configured': 'Não configurado',
  unavailable: 'Não confirmado agora',
};

const WHATSAPP_STATUS_COPY: Record<OwnerOnboardingWhatsappState, string> = {
  connected: 'O sistema informa que o WhatsApp está conectado. Nenhuma mensagem é enviada por esta tela.',
  simulated: 'Modo simulado: o fluxo de vínculo existe só para teste. Nenhum número real está vinculado e nenhuma mensagem é enviada de verdade.',
  'not-configured': 'Ainda não configurado: nenhum número real está vinculado e nenhuma mensagem é enviada de verdade. O canal do dono ainda não foi ligado neste ambiente.',
  unavailable: 'Não foi possível confirmar o estado do WhatsApp agora. Nada foi presumido.',
};

export function buildOwnerOnboardingWhatsappView(
  connections: OfficeConnectionsData | null,
  profileRead: CompanyProfileRead | null,
): OwnerOnboardingWhatsappView {
  const state: OwnerOnboardingWhatsappState = connections ? connections.whatsapp.state : 'unavailable';

  let prefill: OwnerOnboardingWhatsappPrefill;
  if (profileRead?.kind === 'ready') {
    prefill = {
      available: true,
      message: null,
      companyName: profileRead.profile.organizationDisplayName,
      segment: profileRead.profile.businessSegment,
      phone: profileRead.profile.phone,
      email: profileRead.profile.contactEmail,
    };
  } else {
    const message = profileRead?.kind === 'missing'
      ? 'Os dados cadastrais ainda não foram concluídos. Para ver o formulário pré-preenchido, complete seus dados em Empresa.'
      : profileRead?.kind === 'forbidden'
        ? 'Seu acesso não permite conferir os dados cadastrais. O formulário fica sem pré-preenchimento.'
        : 'Não foi possível confirmar os dados da empresa agora. O formulário fica sem pré-preenchimento.';
    prefill = { available: false, message, companyName: null, segment: null, phone: null, email: null };
  }

  return {
    state,
    stateLabel: WHATSAPP_STATE_LABEL[state],
    statusCopy: WHATSAPP_STATUS_COPY[state],
    options: OWNER_ONBOARDING_WHATSAPP_OPTIONS,
    prefill,
  };
}


// ---------------------------------------------------------------------------
// Passo 3 — Conexão real do WhatsApp (status confirmado pelo servidor)
// ---------------------------------------------------------------------------

export type OwnerOnboardingWhatsappConnectionView = {
  state: OfficeWhatsappState;
  stateLabel: string;
  statusCopy: string;
  continueEnabled: boolean;
  canStartQr: boolean;
  qrAvailable: boolean;
  bindingLabel: string | null;
  showDisconnect: boolean;
};

const CONNECTION_STATE_LABEL: Record<OfficeWhatsappState, string> = {
  connected: 'Conectado',
  pending: 'Aguardando leitura do QR',
  'not-started': 'Ainda não iniciado',
  disconnected: 'Desconectado',
  'not-configured': 'Não configurado',
  unavailable: 'Não confirmado agora',
};

const CONNECTION_STATUS_COPY: Record<OfficeWhatsappState, string> = {
  connected: 'O WhatsApp está conectado e o vínculo foi confirmado. Nenhuma mensagem é enviada por esta tela.',
  pending: 'O código QR está pronto para ser lido com o WhatsApp do celular. O passo continua pendente até a conexão ser confirmada.',
  'not-started': 'A conexão real ainda não foi iniciada. Nada foi conectado e nada será simulado.',
  disconnected: 'O WhatsApp não está conectado agora. O vínculo foi encerrado e o passo volta a ficar pendente até uma nova conexão ser confirmada.',
  'not-configured': 'A conexão real pelo QR ainda não está disponível neste ambiente. Nenhum número foi vinculado e nada será simulado.',
  unavailable: 'Não foi possível confirmar com o WhatsApp agora. Nada foi conectado e o passo continua bloqueado.',
};

function formatBindingDate(iso: string): string {
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) return 'horário não informado';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: 'America/Sao_Paulo',
    }).format(parsed);
  } catch {
    return iso;
  }
}

export function buildOwnerOnboardingWhatsappConnectionView(
  status: OfficeWhatsappStatus | null,
): OwnerOnboardingWhatsappConnectionView {
  const safeStatus = status && (status.state !== 'connected' || status.binding !== null)
    ? status
    : null;
  if (!safeStatus) {
    return {
      state: 'unavailable',
      stateLabel: CONNECTION_STATE_LABEL.unavailable,
      statusCopy: CONNECTION_STATUS_COPY.unavailable,
      continueEnabled: false,
      canStartQr: false,
      qrAvailable: false,
      bindingLabel: null,
      showDisconnect: false,
    };
  }
  const connected = safeStatus.state === 'connected' && safeStatus.binding !== null;
  return {
    state: safeStatus.state,
    stateLabel: CONNECTION_STATE_LABEL[safeStatus.state],
    statusCopy: CONNECTION_STATUS_COPY[safeStatus.state],
    continueEnabled: connected,
    canStartQr: safeStatus.realAvailable
      && (safeStatus.state === 'not-started' || safeStatus.state === 'disconnected' || safeStatus.state === 'pending'),
    qrAvailable: safeStatus.state === 'pending' && safeStatus.qrAvailable,
    bindingLabel: connected && safeStatus.binding
      ? `Conectado em ${formatBindingDate(safeStatus.binding.connectedAt)}`
      : null,
    showDisconnect: connected,
  };
}

// ---------------------------------------------------------------------------
// Passo 4 — Catálogo e regras (leitura real + rascunho local honesto)
// ---------------------------------------------------------------------------

export type OwnerOnboardingPricePolicy = '' | 'may-quote' | 'cannot-quote';

export type OwnerOnboardingCatalogDraft = {
  catalog: string;
  pricePolicy: OwnerOnboardingPricePolicy;
  hours: string;
  rules: string;
};

export type OwnerOnboardingCatalogRuleItem = {
  id: string;
  content: string;
};

export type OwnerOnboardingPriceOption = {
  id: 'may-quote' | 'cannot-quote';
  label: string;
  detail: string;
};

export const OWNER_ONBOARDING_PRICE_OPTIONS: readonly OwnerOnboardingPriceOption[] = [
  {
    id: 'may-quote',
    label: 'Pode falar preços',
    detail: 'A Ana pode dizer o preço dos itens do catálogo quando o cliente perguntar.',
  },
  {
    id: 'cannot-quote',
    label: 'Não pode falar preços',
    detail: 'A Ana não informa preços; ela avisa que alguém da equipe vai confirmar.',
  },
];

export function validateOwnerOnboardingCatalogDraft(draft: OwnerOnboardingCatalogDraft): string | null {
  if (!draft.catalog.trim() || !draft.hours.trim() || !draft.rules.trim()) {
    return 'Preencha o que você vende, o horário de atendimento e as regras da casa para continuar.';
  }
  if (draft.pricePolicy !== 'may-quote' && draft.pricePolicy !== 'cannot-quote') {
    return 'Escolha se a Ana pode falar preços ou não.';
  }
  return null;
}

export function normalizeOwnerOnboardingRules(payload: unknown): OwnerOnboardingCatalogRuleItem[] {
  if (!isRecord(payload) || !Array.isArray(payload.items)) {
    throw new Error('A leitura das regras da casa veio incompleta.');
  }
  const rules: OwnerOnboardingCatalogRuleItem[] = [];
  for (const raw of payload.items) {
    if (!isRecord(raw)) throw new Error('A leitura das regras da casa veio incompleta.');
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const content = typeof raw.content === 'string' ? raw.content.trim() : '';
    const type = raw.type;
    const status = raw.status;
    if (
      !id
      || !content
      || content.length > 4000
      || (type !== 'fact' && type !== 'rule')
      || (status !== 'active' && status !== 'retired')
    ) {
      throw new Error('A leitura das regras da casa veio incompleta.');
    }
    if (status === 'active' && type === 'rule') {
      rules.push({ id, content });
    }
  }
  return rules;
}

export async function loadOwnerOnboardingRules(
  authFetch: AuthFetch,
  organizationId: string,
): Promise<OwnerOnboardingCatalogRuleItem[]> {
  const response = await authFetch(
    '/api/v1/organizations/' + encodeURIComponent(organizationId) + '/grounding',
    { method: 'GET' },
  );
  if (response.status === 403) throw new Error('Seu acesso a esta empresa não está ativo.');
  if (!response.ok) throw new Error('Não foi possível carregar as regras da casa agora.');
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('A leitura das regras da casa veio incompleta.');
  }
  return normalizeOwnerOnboardingRules(payload);
}

// ---------------------------------------------------------------------------
// Passo 5 — Primeira aprovação (teste 100% simulado na tela)
// ---------------------------------------------------------------------------

export type OwnerOnboardingTestApprovalDecision = 'approved' | 'rejected';

export type OwnerOnboardingTestApprovalView = {
  cycleSteps: readonly string[];
  proposal: {
    from: string;
    request: string;
    prepared: string;
    detail: string;
  };
  simulationNote: string;
  decision: OwnerOnboardingTestApprovalDecision | null;
  decisionMessage: string | null;
};

export const OWNER_ONBOARDING_TEST_APPROVAL_CYCLE: readonly string[] = [
  'A Ana lê o que o cliente escreveu e prepara uma proposta.',
  'Ela espera a sua decisão: aprovar ou recusar.',
  'Só depois da sua escolha ela responde ao cliente.',
];

export const OWNER_ONBOARDING_TEST_APPROVAL_NOTE =
  'Esta é uma aprovação de teste simulada. Nada foi enviado, gravado ou executado de verdade.';

export function buildOwnerOnboardingTestApproval(
  decision: OwnerOnboardingTestApprovalDecision | null,
): OwnerOnboardingTestApprovalView {
  const decisionMessage = decision === 'approved'
    ? 'Decisão simulada: aprovada. NADA FOI ENVIADO, GRAVADO OU EXECUTADO.'
    : decision === 'rejected'
      ? 'Decisão simulada: recusada. NADA FOI ENVIADO, GRAVADO OU EXECUTADO.'
      : null;
  return {
    cycleSteps: OWNER_ONBOARDING_TEST_APPROVAL_CYCLE,
    proposal: {
      from: 'Cliente (exemplo)',
      request: 'Perguntou se tem desconto para fechar o pedido hoje.',
      prepared: 'A Ana preparou uma proposta: dar 10% de desconto para fechar o pedido.',
      detail: 'Como envolve desconto, ela espera a sua decisão antes de responder ao cliente.',
    },
    simulationNote: OWNER_ONBOARDING_TEST_APPROVAL_NOTE,
    decision,
    decisionMessage,
  };
}
