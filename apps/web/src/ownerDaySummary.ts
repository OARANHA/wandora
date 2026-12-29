/**
 * Resumo honesto do dia no painel inicial do dono — projeção somente leitura
 * derivada das leituras GET que o app já faz (console do dono, funcionárias e
 * fila de aprovações). Não cria rota nova, não grava, não envia, não aprova.
 *
 * Regras de honestidade:
 * - leitura ausente, com erro ou malformada vira "não confirmado", nunca zero;
 * - lista cortada pelo limite da leitura nunca vira contagem exata (vira "N ou mais");
 * - funcionária pausada não conta como trabalhando; modo simulado/teste não
 *   entra neste resumo (só trabalho registrado e aprovação pendente de verdade).
 */

export type DaySummaryCount =
  | { kind: 'confirmado'; count: number }
  | { kind: 'parcial'; min: number }
  | { kind: 'nao-confirmado' };

export type DaySummaryRow = {
  key: 'work-today' | 'waiting-you' | 'employee-state';
  title: string;
  value: string;
  detail: string;
  tone: 'pronto' | 'atencao' | 'neutro';
};

export type DaySummaryResult = {
  rows: DaySummaryRow[];
  anyUnconfirmed: boolean;
  headline: string;
};

export type DaySummaryEmployee = {
  id: string;
  name: string;
  status: 'active' | 'paused';
};

export type DaySummaryWorkItem = {
  id: string;
  updatedAt: string;
  state: string;
};

export type DaySummaryInput = {
  employees: DaySummaryEmployee[] | null;
  recentWork: DaySummaryWorkItem[] | null;
  pendingApprovals: DaySummaryCount | null;
  now: Date;
};

/** Limite de itens que a leitura do console do dono devolve (Core: LIMIT 20). */
export const OWNER_CONSOLE_RECENT_WORK_LIMIT = 20;

/** Limite de propostas que a fila de aprovações devolve por leitura (Core: LIMIT 100). */
export const APPROVALS_QUEUE_LIMIT = 100;

/**
 * Contagem honesta de "trabalhos recentes" (lista do console do dono, Core LIMIT 20):
 * lista no limite vira "20 ou mais"; leitura ausente ou malformada vira "não confirmado".
 */
export function countRecentWork(recentWork: readonly DaySummaryWorkItem[] | null): DaySummaryCount {
  if (recentWork === null) return { kind: 'nao-confirmado' };
  const valid = recentWork.every(
    (item) => asText(item.id, 64) !== null && asText(item.state, 60) !== null && !Number.isNaN(Date.parse(item.updatedAt)),
  );
  if (!valid) return { kind: 'nao-confirmado' };
  if (recentWork.length >= OWNER_CONSOLE_RECENT_WORK_LIMIT) {
    return { kind: 'parcial', min: recentWork.length };
  }
  return { kind: 'confirmado', count: recentWork.length };
}

export function formatRecentWorkTotal(count: DaySummaryCount): string {
  return formatDaySummaryCount(count, 'trabalho recente', 'trabalhos recentes', 'Nenhum trabalho ainda');
}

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

/** Item já normalizado da fila real de aprovações, em linguagem de leigo. */
export type DaySummaryApprovalItem = {
  key: string;
  kind: 'proposal' | 'tool';
  employeeName: string;
  title: string;
  detail: string;
  createdAt: string | null;
};

export type DaySummaryApprovalsView = {
  count: DaySummaryCount;
  items: DaySummaryApprovalItem[];
  paperclipUnavailable: boolean;
};

function optionalIsoDate(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40 || Number.isNaN(Date.parse(value))) return null;
  return value;
}

/**
 * Normaliza a fila real de aprovações fail-closed (GET /approvals):
 * - propostas de resposta do Core chegam sem o campo source (o app já trata
 *   esse campo como opcional); quando ele existe, só send-proposal é aceito;
 * - aprovações de ferramenta precisam de source igual a paperclip e de approvalId;
 * - item desconhecido, sem funcionária ou sem identificador = leitura incompleta;
 * - `paperclipUnavailable: true` = contagem não confirmada (nunca zero);
 * - fila no limite de 100 itens = "100 ou mais" (nunca número exato disfarçado).
 */
export function normalizeApprovalsQueue(payload: unknown): DaySummaryApprovalsView {
  if (!isPlainObject(payload) || !Array.isArray(payload.items)) {
    throw new Error('A leitura das aprovações veio incompleta.');
  }
  if (payload.items.length > 500) {
    throw new Error('A leitura das aprovações veio maior do que o esperado.');
  }
  const paperclipUnavailable = payload.paperclipUnavailable === true;
  const items: DaySummaryApprovalItem[] = [];
  for (const raw of payload.items) {
    if (!isPlainObject(raw)) throw new Error('A leitura das aprovações veio incompleta.');
    const employeeName = asText(raw.employeeName);
    if (!employeeName) throw new Error('A leitura das aprovações veio incompleta.');
    if (raw.source === 'paperclip') {
      const approvalId = asText(raw.approvalId, 120);
      if (!approvalId) throw new Error('A leitura das aprovações veio incompleta.');
      const summary = asText(raw.summary, 4_000)
        ?? 'A funcionária digital pediu autorização para uma escrita no CRM.';
      items.push({
        key: `tool:${approvalId}`,
        kind: 'tool',
        employeeName,
        title: `${employeeName} pediu autorização para uma escrita no CRM`,
        detail: summary,
        createdAt: optionalIsoDate(raw.createdAt),
      });
      continue;
    }
    if (raw.source !== undefined && raw.source !== 'send-proposal') {
      throw new Error('A leitura das aprovações veio incompleta.');
    }
    const proposalId = asText(raw.proposalId, 120);
    const workItemId = asText(raw.workItemId, 120);
    const text = asText(raw.text, 4_000);
    if (!proposalId || !workItemId || !text) throw new Error('A leitura das aprovações veio incompleta.');
    const contactLabel = asText(raw.contactLabel, 200);
    items.push({
      key: `proposal:${workItemId}:${proposalId}`,
      kind: 'proposal',
      employeeName,
      title: `${employeeName} aguarda sua decisão`,
      detail: contactLabel
        ? `Resposta proposta para ${contactLabel}: ${text}`
        : `Resposta proposta: ${text}`,
      createdAt: optionalIsoDate(raw.createdAt),
    });
  }
  const count: DaySummaryCount = paperclipUnavailable
    ? { kind: 'nao-confirmado' }
    : items.length >= APPROVALS_QUEUE_LIMIT
      ? { kind: 'parcial', min: items.length }
      : { kind: 'confirmado', count: items.length };
  return { count, items, paperclipUnavailable };
}

/** Contagem fail-closed da fila real de aprovações. */
export function countPendingApprovals(payload: unknown): DaySummaryCount {
  return normalizeApprovalsQueue(payload).count;
}

export async function loadDaySummaryApprovals(
  authFetch: AuthFetch,
  organizationId: string,
): Promise<DaySummaryApprovalsView> {
  const response = await authFetch(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/approvals`,
    { method: 'GET' },
  );
  if (response.status === 401) throw new Error('Sua sessão expirou. Entre novamente.');
  if (response.status === 403) throw new Error('Só o dono ou administrador pode ver as aprovações.');
  if (response.status === 404) throw new Error('A fila de aprovações ainda não está disponível.');
  if (!response.ok) throw new Error('Não foi possível conferir as aprovações agora.');
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('A leitura das aprovações veio incompleta.');
  }
  return normalizeApprovalsQueue(payload);
}

function sameLocalDay(iso: string, now: Date): boolean {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  return (
    date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate()
  );
}

function confirmedOrNull(count: DaySummaryCount | null): DaySummaryCount {
  return count ?? { kind: 'nao-confirmado' };
}

export function formatDaySummaryCount(count: DaySummaryCount, singular: string, plural: string, zeroLabel: string): string {
  if (count.kind === 'nao-confirmado') return 'Não confirmado agora';
  if (count.kind === 'parcial') return `${count.min} ou mais`;
  if (count.count === 0) return zeroLabel;
  return `${count.count} ${count.count === 1 ? singular : plural}`;
}

export function buildOwnerDaySummary(input: DaySummaryInput): DaySummaryResult {
  const rows: DaySummaryRow[] = [];

  // 1. Trabalhos de hoje
  let workToday: DaySummaryCount;
  if (input.recentWork === null) {
    workToday = { kind: 'nao-confirmado' };
  } else {
    const valid = input.recentWork.every(
      (item) => asText(item.id, 64) !== null && asText(item.state, 60) !== null && !Number.isNaN(Date.parse(item.updatedAt)),
    );
    if (!valid) {
      workToday = { kind: 'nao-confirmado' };
    } else {
      const today = input.recentWork.filter((item) => sameLocalDay(item.updatedAt, input.now));
      const truncated = input.recentWork.length >= OWNER_CONSOLE_RECENT_WORK_LIMIT
        && today.length === input.recentWork.length;
      workToday = truncated ? { kind: 'parcial', min: today.length } : { kind: 'confirmado', count: today.length };
    }
  }
  rows.push({
    key: 'work-today',
    title: 'O que a funcionária fez hoje',
    value: formatDaySummaryCount(workToday, 'trabalho registrado hoje', 'trabalhos registrados hoje', 'Nenhum trabalho hoje'),
    detail: workToday.kind === 'nao-confirmado'
      ? 'Não foi possível confirmar os trabalhos de hoje agora. Nada foi contado sem confirmação.'
      : workToday.kind === 'parcial'
        ? 'A leitura trouxe só os trabalhos mais recentes. Pode haver outros de hoje além destes.'
        : workToday.count === 0
          ? 'Nenhum trabalho registrado hoje até agora.'
          : 'Trabalhos registrados hoje para a sua empresa. Abra Trabalho para ver os detalhes.',
    tone: workToday.kind === 'confirmado' && workToday.count > 0 ? 'pronto' : 'neutro',
  });

  // 2. Aprovações esperando você
  const waiting = confirmedOrNull(input.pendingApprovals);
  rows.push({
    key: 'waiting-you',
    title: 'O que espera você hoje',
    value: formatDaySummaryCount(waiting, 'aprovação esperando você', 'aprovações esperando você', 'Nenhuma aprovação esperando'),
    detail: waiting.kind === 'nao-confirmado'
      ? 'Não foi possível confirmar as aprovações pendentes agora. Nada foi contado sem confirmação.'
      : waiting.kind === 'parcial'
        ? 'A fila trouxe o limite de itens desta leitura. Pode haver mais aprovações esperando você.'
        : waiting.count === 0
          ? 'Nenhuma aprovação esperando você agora.'
          : 'Abra Aprovações para conferir e decidir. Aqui só mostramos o que está esperando.',
    tone: waiting.kind === 'confirmado' && waiting.count > 0 ? 'atencao' : 'neutro',
  });

  // 3. Estado da funcionária
  let employeeRow: DaySummaryRow;
  if (input.employees === null) {
    employeeRow = {
      key: 'employee-state',
      title: 'Estado da funcionária',
      value: 'Não confirmado agora',
      detail: 'Não foi possível confirmar como a funcionária está agora.',
      tone: 'neutro',
    };
  } else if (input.employees.length === 0) {
    employeeRow = {
      key: 'employee-state',
      title: 'Estado da funcionária',
      value: 'Nenhuma funcionária ainda',
      detail: 'Ainda não há funcionária contratada nesta empresa.',
      tone: 'neutro',
    };
  } else {
    const active = input.employees.filter((employee) => employee.status === 'active');
    const paused = input.employees.filter((employee) => employee.status === 'paused');
    if (active.length > 0) {
      employeeRow = {
        key: 'employee-state',
        title: 'Estado da funcionária',
        value: active.length === 1 ? `${active[0].name} está trabalhando` : `${active.length} funcionárias trabalhando`,
        detail: paused.length > 0
          ? `${paused.map((employee) => employee.name).join(', ')} ${paused.length === 1 ? 'está pausada' : 'estão pausadas'}.`
          : 'Ela está ativa e trabalha em modo supervisionado.',
        tone: 'pronto',
      };
    } else {
      employeeRow = {
        key: 'employee-state',
        title: 'Estado da funcionária',
        value: 'Pausada',
        detail: 'A funcionária está pausada. Ative em Equipe para ela poder trabalhar.',
        tone: 'atencao',
      };
    }
  }
  rows.push(employeeRow);

  const anyUnconfirmed = workToday.kind === 'nao-confirmado'
    || waiting.kind === 'nao-confirmado'
    || input.employees === null;
  const headline = anyUnconfirmed
    ? 'Não foi possível confirmar tudo agora. Nada foi contado sem confirmação.'
    : waiting.kind === 'confirmado' && waiting.count > 0
      ? 'Há aprovações esperando a sua decisão.'
      : employeeRow.tone === 'atencao'
        ? 'Nenhuma aprovação esperando você. Veja abaixo o estado da funcionária.'
        : 'Tudo conferido até agora. Nada espera a sua decisão.';
  return { rows, anyUnconfirmed, headline };
}
