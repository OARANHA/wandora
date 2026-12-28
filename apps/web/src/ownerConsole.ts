export type OwnerConsoleEmployee = {
  id: string;
  name: string;
  role: 'commercial-assistant';
  status: 'active' | 'paused';
  autonomy: 'supervised';
};

export type OwnerConsoleWorkState =
  | 'submitting'
  | 'submitted'
  | 'uncertain'
  | 'executing'
  | 'review-ready'
  | 'execution-uncertain';

export type OwnerConsoleWorkItem = {
  id: string;
  employeeId: string;
  employeeName: string;
  title: string;
  state: OwnerConsoleWorkState;
  result: { summary: string } | null;
  updatedAt: string;
};

export type OwnerConsolePendingApproval = {
  workItemId: string;
  employeeName: string;
  contactLabel: string;
  proposalSummary: string | null;
  updatedAt: string;
};

export type OwnerConsolePlan = 'not-configured' | 'active' | 'inactive' | 'unavailable';

export type OwnerConsoleData = {
  company: {
    id: string;
    name: string;
    role: 'owner' | 'admin' | 'member';
  };
  employees: OwnerConsoleEmployee[];
  recentWork: OwnerConsoleWorkItem[];
  pendingApprovals: OwnerConsolePendingApproval[];
  plan: { state: OwnerConsolePlan };
};

const WORK_STATES = new Set<OwnerConsoleWorkState>([
  'submitting',
  'submitted',
  'uncertain',
  'executing',
  'review-ready',
  'execution-uncertain',
]);

type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asText(value: unknown, maxLength = 4_000): string | null {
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
 * Normalizes the strict read-only owner console contract fail-closed. The
 * response must belong to the exact requested organization; malformed fields
 * are dropped and an invalid envelope throws without exposing any data.
 */
export function normalizeOwnerConsole(payload: unknown, expectedOrganizationId: string): OwnerConsoleData {
  if (!isPlainObject(payload)) throw new Error('O painel recebeu uma resposta inválida.');
  const company = payload.company;
  if (!isPlainObject(company)) throw new Error('O painel recebeu uma resposta inválida.');
  const companyId = asText(company.id, 64);
  const companyName = asText(company.name, 200);
  const role = company.role;
  if (
    !companyId
    || companyId !== expectedOrganizationId
    || !companyName
    || (role !== 'owner' && role !== 'admin' && role !== 'member')
  ) {
    throw new Error('Os dados recebidos não pertencem à empresa selecionada.');
  }
  if (!Array.isArray(payload.employees) || !Array.isArray(payload.recentWork) || !Array.isArray(payload.pendingApprovals)) {
    throw new Error('O painel recebeu uma resposta inválida.');
  }
  if (payload.employees.length > 50 || payload.recentWork.length > 20 || payload.pendingApprovals.length > 20) {
    throw new Error('O painel recebeu uma resposta maior do que o esperado.');
  }

  const employees: OwnerConsoleEmployee[] = [];
  const employeeIds = new Set<string>();
  for (const raw of payload.employees) {
    if (!isPlainObject(raw)) continue;
    const id = asText(raw.id, 64);
    const name = asText(raw.name, 200);
    const status = raw.status;
    if (
      !id || !name || employeeIds.has(id)
      || raw.role !== 'commercial-assistant'
      || raw.autonomy !== 'supervised'
      || (status !== 'active' && status !== 'paused')
    ) continue;
    employeeIds.add(id);
    employees.push({ id, name, role: 'commercial-assistant', status, autonomy: 'supervised' });
  }

  const recentWork: OwnerConsoleWorkItem[] = [];
  for (const raw of payload.recentWork) {
    if (!isPlainObject(raw)) continue;
    const id = asText(raw.id, 64);
    const employeeId = asText(raw.employeeId, 64);
    const employeeName = asText(raw.employeeName, 200);
    const title = asText(raw.title, 200);
    const updatedAt = asIsoDate(raw.updatedAt);
    const state = raw.state;
    if (
      !id || !employeeId || !employeeName || !title || !updatedAt
      || !employeeIds.has(employeeId)
      || typeof state !== 'string' || !WORK_STATES.has(state as OwnerConsoleWorkState)
    ) continue;
    const resultSummary = isPlainObject(raw.result) ? asText(raw.result.summary, 12_000) : null;
    recentWork.push({
      id,
      employeeId,
      employeeName,
      title,
      state: state as OwnerConsoleWorkState,
      result: state === 'review-ready' && resultSummary ? { summary: resultSummary } : null,
      updatedAt,
    });
  }

  const pendingApprovals: OwnerConsolePendingApproval[] = [];
  for (const raw of payload.pendingApprovals) {
    if (!isPlainObject(raw)) continue;
    const workItemId = asText(raw.workItemId, 64);
    const employeeName = asText(raw.employeeName, 200);
    const contactLabel = asText(raw.contactLabel, 120);
    const updatedAt = asIsoDate(raw.updatedAt);
    if (!workItemId || !employeeName || !contactLabel || !updatedAt) continue;
    const proposalSummary = raw.proposalSummary == null ? null : asText(raw.proposalSummary, 400);
    pendingApprovals.push({ workItemId, employeeName, contactLabel, proposalSummary, updatedAt });
  }

  const planState = isPlainObject(payload.plan)
    && (payload.plan.state === 'not-configured' || payload.plan.state === 'active' || payload.plan.state === 'inactive' || payload.plan.state === 'unavailable')
    ? payload.plan.state
    : 'unavailable';

  return {
    company: { id: companyId, name: companyName, role },
    employees,
    recentWork: recentWork.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    ),
    pendingApprovals: pendingApprovals.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    ),
    plan: { state: planState },
  };
}

export async function loadOwnerConsole(
  authFetch: AuthFetch,
  organizationId: string,
): Promise<OwnerConsoleData> {
  const response = await authFetch(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/owner-console`,
    { method: 'GET' },
  );
  if (response.status === 401) throw new Error('Sua sessão expirou. Entre novamente.');
  if (response.status === 403) throw new Error('Seu acesso a esta empresa não está ativo.');
  if (!response.ok) throw new Error('Não foi possível abrir o painel da empresa agora.');
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('O painel recebeu uma resposta inválida.');
  }
  return normalizeOwnerConsole(payload, organizationId);
}
