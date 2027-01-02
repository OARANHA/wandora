/**
 * Primeiros passos do dono — projeção somente leitura derivada das leituras
 * que o app do cliente já faz (dados cadastrais, funcionárias, Meu Escritório
 * e aprovações). Não cria rota nova, não grava, não envia, não aprova.
 *
 * Regra de honestidade: um passo só fica "pronto" com evidência na leitura.
 * Leitura que falhou ou que ainda não chegou fica "indisponivel" e nunca é
 * marcada como pronta. Modo simulado/teste nunca conta como conectado.
 */

export type FirstStepsStatus = 'pronto' | 'pendente' | 'indisponivel';

export type FirstStepsProfileState = 'ready' | 'missing' | 'forbidden' | 'unavailable';

export type FirstStepsStep = {
  key: string;
  title: string;
  status: FirstStepsStatus;
  detail: string;
  actionLabel: string | null;
  actionTo: string | null;
};

export type FirstStepsEmployee = {
  id: string;
  name: string;
  status: 'active' | 'paused';
  workAvailable: boolean;
};

export type FirstStepsApprovalCount =
  | { kind: 'confirmado'; count: number }
  | { kind: 'parcial'; min: number }
  | { kind: 'nao-confirmado' };

export type FirstStepsInput = {
  role: 'owner' | 'admin' | 'member';
  employees: Array<{
    id: string;
    name: string;
    status: 'active' | 'paused';
    mailbox: { state: 'not-configured' | 'simulated' | 'unavailable' | 'connected'; address: string | null };
  }> | null;
  pendingApprovalsCount: number | null;
  /**
   * Contagem da fila real de aprovações (mesma leitura de GET /approvals usada
   * pelo resumo do dia). Quando presente, prevalece sobre pendingApprovalsCount:
   * lista no limite vira "N ou mais"; fonte de escrita indisponível ou leitura
   * ausente vira "Não confirmado", nunca zero.
   */
  pendingApprovals?: FirstStepsApprovalCount | null;
  profile: FirstStepsProfileState;
  officeConnections: {
    state: 'ready' | 'unavailable';
    whatsapp?: 'connected' | 'not-configured' | 'simulated' | 'unavailable';
  };
  talkToAna: {
    state: 'ready' | 'unavailable';
    employees: FirstStepsEmployee[];
  };
};

export type FirstStepsResult = {
  steps: FirstStepsStep[];
  counts: { pronto: number; pendente: number; indisponivel: number };
  allReady: boolean;
  summary: string;
};

type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asText(value: unknown, maxLength = 200): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  return trimmed;
}

function asIsoDate(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40 || Number.isNaN(Date.parse(value))) return null;
  return value;
}

/**
 * Fail-closed: só confirma os dados cadastrais quando a resposta pertence à
 * empresa pedida e traz o registro concluído. `profile: null` é ausência
 * legítima (cadastro ainda não feito); qualquer envelope malformado lança.
 */
export function normalizeFirstStepsProfile(payload: unknown, expectedOrganizationId: string): 'ready' | 'missing' {
  if (!isPlainObject(payload) || !('profile' in payload)) {
    throw new Error('A leitura dos dados da empresa veio incompleta.');
  }
  if (payload.profile === null) return 'missing';
  const profile = payload.profile;
  if (!isPlainObject(profile)) throw new Error('A leitura dos dados da empresa veio incompleta.');
  const organizationId = asText(profile.organizationId, 64);
  const completedAt = asIsoDate(profile.completedAt);
  if (!organizationId || organizationId !== expectedOrganizationId || !completedAt) {
    throw new Error('Os dados recebidos não pertencem à empresa selecionada.');
  }
  return 'ready';
}

/**
 * Fail-closed: envelope, lista e cada registro precisam ser válidos; o
 * registro de trabalho precisa dizer explicitamente se pode receber trabalho.
 * Auxiliares internos não entram (papel diferente de assistente comercial).
 */
export function normalizeFirstStepsEmployees(payload: unknown): FirstStepsEmployee[] {
  if (!isPlainObject(payload) || !Array.isArray(payload.items) || payload.items.length > 50) {
    throw new Error('A leitura da equipe veio incompleta.');
  }
  const employees: FirstStepsEmployee[] = [];
  for (const raw of payload.items) {
    if (!isPlainObject(raw)) throw new Error('A leitura da equipe veio incompleta.');
    const id = asText(raw.id, 64);
    const name = asText(raw.name, 200);
    const status = raw.status;
    const work = raw.work;
    if (!id || !name || (status !== 'active' && status !== 'paused')) {
      throw new Error('A leitura da equipe veio incompleta.');
    }
    if (!isPlainObject(work) || typeof work.available !== 'boolean') {
      throw new Error('A leitura da equipe veio incompleta.');
    }
    if (raw.role !== 'commercial-assistant') continue;
    employees.push({ id, name, status, workAvailable: work.available });
  }
  return employees;
}

export async function loadFirstStepsProfile(
  authFetch: AuthFetch,
  organizationId: string,
): Promise<FirstStepsProfileState> {
  const response = await authFetch(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/profile`,
    { method: 'GET' },
  );
  if (response.status === 403) return 'forbidden';
  if (response.status === 404) return 'missing';
  if (!response.ok) throw new Error('Não foi possível conferir os dados da empresa agora.');
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('A leitura dos dados da empresa veio incompleta.');
  }
  return normalizeFirstStepsProfile(payload, organizationId);
}

export async function loadFirstStepsEmployees(
  authFetch: AuthFetch,
  organizationId: string,
): Promise<FirstStepsEmployee[]> {
  const response = await authFetch(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/digital-employees`,
    { method: 'GET' },
  );
  if (response.status === 401) throw new Error('Sua sessão expirou. Entre novamente.');
  if (response.status === 403) throw new Error('Seu acesso a esta empresa não está ativo.');
  if (!response.ok) throw new Error('Não foi possível conferir a equipe agora.');
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('A leitura da equipe veio incompleta.');
  }
  return normalizeFirstStepsEmployees(payload);
}

export function buildOwnerFirstSteps(input: FirstStepsInput): FirstStepsResult {
  const canManage = input.role === 'owner' || input.role === 'admin';
  const employees = input.employees;
  const activeEmployees = employees ? employees.filter((employee) => employee.status === 'active') : [];
  const steps: FirstStepsStep[] = [];

  // 1. Dados da empresa
  if (input.profile === 'ready') {
    steps.push({
      key: 'company-profile',
      title: 'Dados da empresa',
      status: 'pronto',
      detail: 'Os dados cadastrais da empresa já estão registrados.',
      actionLabel: 'Abrir Empresa',
      actionTo: '/company',
    });
  } else if (input.profile === 'missing') {
    steps.push({
      key: 'company-profile',
      title: 'Dados da empresa',
      status: 'pendente',
      detail: 'Os dados cadastrais da empresa ainda não foram concluídos.',
      actionLabel: 'Abrir Empresa',
      actionTo: '/company',
    });
  } else if (input.profile === 'forbidden') {
    steps.push({
      key: 'company-profile',
      title: 'Dados da empresa',
      status: 'indisponivel',
      detail: 'Só o dono ou administrador pode conferir os dados cadastrais.',
      actionLabel: null,
      actionTo: null,
    });
  } else {
    steps.push({
      key: 'company-profile',
      title: 'Dados da empresa',
      status: 'indisponivel',
      detail: 'Não foi possível confirmar os dados cadastrais agora.',
      actionLabel: 'Abrir Empresa',
      actionTo: '/company',
    });
  }

  // 2. Funcionária contratada
  if (employees === null) {
    steps.push({
      key: 'employee-hired',
      title: 'Funcionária contratada',
      status: 'indisponivel',
      detail: 'Não foi possível confirmar quem já faz parte da equipe agora.',
      actionLabel: 'Abrir Equipe',
      actionTo: '/team',
    });
  } else if (employees.length > 0) {
    steps.push({
      key: 'employee-hired',
      title: 'Funcionária contratada',
      status: 'pronto',
      detail: `${employees.map((employee) => employee.name).join(', ')} já faz parte da equipe desta empresa.`,
      actionLabel: 'Abrir Equipe',
      actionTo: '/team',
    });
  } else {
    steps.push({
      key: 'employee-hired',
      title: 'Funcionária contratada',
      status: 'pendente',
      detail: 'Nenhuma funcionária digital foi contratada ainda.',
      actionLabel: 'Abrir Equipe',
      actionTo: '/team',
    });
  }

  // 3. Funcionária ativa
  if (employees === null) {
    steps.push({
      key: 'employee-active',
      title: 'Funcionária ativa para trabalhar',
      status: 'indisponivel',
      detail: 'Não foi possível confirmar se a funcionária está ativa agora.',
      actionLabel: 'Abrir Equipe',
      actionTo: '/team',
    });
  } else if (activeEmployees.length > 0) {
    steps.push({
      key: 'employee-active',
      title: 'Funcionária ativa para trabalhar',
      status: 'pronto',
      detail: `${activeEmployees.map((employee) => employee.name).join(', ')} está ativa e pode receber trabalho supervisionado.`,
      actionLabel: 'Abrir Equipe',
      actionTo: '/team',
    });
  } else if (employees.length > 0) {
    steps.push({
      key: 'employee-active',
      title: 'Funcionária ativa para trabalhar',
      status: 'pendente',
      detail: canManage
        ? 'A funcionária está pausada. Ative em Equipe para ela poder trabalhar.'
        : 'A funcionária está pausada. Peça ao dono ou administrador para ativar.',
      actionLabel: 'Abrir Equipe',
      actionTo: '/team',
    });
  } else {
    steps.push({
      key: 'employee-active',
      title: 'Funcionária ativa para trabalhar',
      status: 'pendente',
      detail: 'Primeiro contrate uma funcionária em Equipe.',
      actionLabel: 'Abrir Equipe',
      actionTo: '/team',
    });
  }

  // 4. Falar com a Ana (dar trabalho)
  if (input.talkToAna.state !== 'ready') {
    steps.push({
      key: 'talk-to-ana',
      title: 'Falar com a Ana e dar trabalho',
      status: 'indisponivel',
      detail: 'Não foi possível confirmar se a Ana já pode receber trabalho agora.',
      actionLabel: 'Abrir Equipe',
      actionTo: '/team',
    });
  } else if (input.talkToAna.employees.some((employee) => employee.status === 'active' && employee.workAvailable)) {
    steps.push({
      key: 'talk-to-ana',
      title: 'Falar com a Ana e dar trabalho',
      status: 'pronto',
      detail: 'A Ana já pode receber um pedido de trabalho em Equipe.',
      actionLabel: 'Abrir Equipe',
      actionTo: '/team',
    });
  } else if (input.talkToAna.employees.length === 0) {
    steps.push({
      key: 'talk-to-ana',
      title: 'Falar com a Ana e dar trabalho',
      status: 'pendente',
      detail: 'Contrate a Ana para poder pedir trabalho a ela.',
      actionLabel: 'Abrir Equipe',
      actionTo: '/team',
    });
  } else {
    steps.push({
      key: 'talk-to-ana',
      title: 'Falar com a Ana e dar trabalho',
      status: 'pendente',
      detail: 'A Ana ainda não está recebendo trabalho: confira em Equipe se ela está ativa e disponível.',
      actionLabel: 'Abrir Equipe',
      actionTo: '/team',
    });
  }

  // 5. WhatsApp do dono (Meu Escritório)
  if (input.officeConnections.state !== 'ready') {
    steps.push({
      key: 'owner-whatsapp',
      title: 'WhatsApp do dono',
      status: 'indisponivel',
      detail: 'Não foi possível confirmar o WhatsApp do dono agora.',
      actionLabel: 'Abrir Meu Escritório',
      actionTo: '/office',
    });
  } else if (input.officeConnections.whatsapp === 'connected') {
    steps.push({
      key: 'owner-whatsapp',
      title: 'WhatsApp do dono',
      status: 'pronto',
      detail: 'O WhatsApp do dono está conectado.',
      actionLabel: 'Abrir Meu Escritório',
      actionTo: '/office',
    });
  } else if (input.officeConnections.whatsapp === 'simulated') {
    steps.push({
      key: 'owner-whatsapp',
      title: 'WhatsApp do dono',
      status: 'pendente',
      detail: 'Modo de teste: nenhum número real está vinculado ainda.',
      actionLabel: 'Abrir Meu Escritório',
      actionTo: '/office',
    });
  } else if (input.officeConnections.whatsapp === 'unavailable') {
    steps.push({
      key: 'owner-whatsapp',
      title: 'WhatsApp do dono',
      status: 'indisponivel',
      detail: 'Não foi possível confirmar o WhatsApp do dono agora.',
      actionLabel: 'Abrir Meu Escritório',
      actionTo: '/office',
    });
  } else {
    steps.push({
      key: 'owner-whatsapp',
      title: 'WhatsApp do dono',
      status: 'pendente',
      detail: 'O WhatsApp do dono ainda não foi configurado.',
      actionLabel: 'Abrir Meu Escritório',
      actionTo: '/office',
    });
  }

  // 6. E-mail da funcionária
  const mailboxStates = employees ? employees.map((employee) => employee.mailbox.state) : [];
  if (employees === null) {
    steps.push({
      key: 'employee-email',
      title: 'E-mail da funcionária',
      status: 'indisponivel',
      detail: 'Não foi possível confirmar o e-mail da funcionária agora.',
      actionLabel: 'Abrir Meu Escritório',
      actionTo: '/office',
    });
  } else if (mailboxStates.includes('connected')) {
    steps.push({
      key: 'employee-email',
      title: 'E-mail da funcionária',
      status: 'pronto',
      detail: 'A caixa de e-mail da funcionária está conectada.',
      actionLabel: 'Abrir Meu Escritório',
      actionTo: '/office',
    });
  } else if (mailboxStates.includes('simulated')) {
    steps.push({
      key: 'employee-email',
      title: 'E-mail da funcionária',
      status: 'pendente',
      detail: 'Só existe um endereço de teste; nenhuma caixa real está configurada.',
      actionLabel: 'Abrir Meu Escritório',
      actionTo: '/office',
    });
  } else if (employees.length === 0 || mailboxStates.includes('not-configured')) {
    steps.push({
      key: 'employee-email',
      title: 'E-mail da funcionária',
      status: 'pendente',
      detail: 'Nenhuma caixa de e-mail real está configurada para a funcionária.',
      actionLabel: 'Abrir Meu Escritório',
      actionTo: '/office',
    });
  } else {
    steps.push({
      key: 'employee-email',
      title: 'E-mail da funcionária',
      status: 'indisponivel',
      detail: 'Não foi possível confirmar o e-mail da funcionária agora.',
      actionLabel: 'Abrir Meu Escritório',
      actionTo: '/office',
    });
  }

  // 7. Aprovações pendentes
  const approvalsCount: FirstStepsApprovalCount | null = input.pendingApprovals !== undefined
    ? input.pendingApprovals
    : input.pendingApprovalsCount === null
      ? null
      : { kind: 'confirmado', count: input.pendingApprovalsCount };
  if (approvalsCount === null || approvalsCount.kind === 'nao-confirmado') {
    steps.push({
      key: 'pending-approvals',
      title: 'Aprovações pendentes',
      status: 'indisponivel',
      detail: 'Não foi possível confirmar as aprovações pendentes agora.',
      actionLabel: 'Ver Aprovações',
      actionTo: '/approvals',
    });
  } else if (approvalsCount.kind === 'parcial') {
    steps.push({
      key: 'pending-approvals',
      title: 'Aprovações pendentes',
      status: 'pendente',
      detail: `${approvalsCount.min} ou mais aprovações aguardam a sua decisão.`,
      actionLabel: 'Ver Aprovações',
      actionTo: '/approvals',
    });
  } else if (approvalsCount.count > 0) {
    steps.push({
      key: 'pending-approvals',
      title: 'Aprovações pendentes',
      status: 'pendente',
      detail: `${approvalsCount.count} ${approvalsCount.count === 1 ? 'aprovação aguarda' : 'aprovações aguardam'} a sua decisão.`,
      actionLabel: 'Ver Aprovações',
      actionTo: '/approvals',
    });
  } else {
    steps.push({
      key: 'pending-approvals',
      title: 'Aprovações pendentes',
      status: 'pronto',
      detail: 'Nenhuma aprovação pendente agora.',
      actionLabel: 'Ver Aprovações',
      actionTo: '/approvals',
    });
  }

  const counts = {
    pronto: steps.filter((step) => step.status === 'pronto').length,
    pendente: steps.filter((step) => step.status === 'pendente').length,
    indisponivel: steps.filter((step) => step.status === 'indisponivel').length,
  };
  const total = steps.length;
  const allReady = counts.pronto === total;
  const summary = allReady
    ? `Tudo pronto: os ${total} passos estão prontos.`
    : counts.indisponivel > 0
      ? `${counts.pronto} de ${total} passos prontos · ${counts.pendente} pendentes · ${counts.indisponivel} sem confirmação`
      : `${counts.pronto} de ${total} passos prontos · ${counts.pendente} pendentes`;
  return { steps, counts, allReady, summary };
}
