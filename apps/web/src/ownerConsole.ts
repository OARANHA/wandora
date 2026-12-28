export type OwnerConsoleApprovalRequirement =
  | 'discount'
  | 'special-price'
  | 'delivery-deadline'
  | 'payment-terms'
  | 'contractual';

export type OwnerConsoleServiceState = 'not-configured' | 'simulated' | 'unavailable';

export type OwnerConsoleEmployeeMailbox = {
  state: OwnerConsoleServiceState;
  address: string | null;
};

export type OwnerConsoleEmployee = {
  id: string;
  name: string;
  role: 'commercial-assistant';
  status: 'active' | 'paused';
  autonomy: 'supervised';
  approvalRequiredFor: OwnerConsoleApprovalRequirement[] | null;
  mailbox: OwnerConsoleEmployeeMailbox;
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
  ownerWhatsappChannel: { state: OwnerConsoleServiceState };
};

const WORK_STATES = new Set<OwnerConsoleWorkState>([
  'submitting',
  'submitted',
  'uncertain',
  'executing',
  'review-ready',
  'execution-uncertain',
]);

const APPROVAL_REQUIREMENTS = new Set<OwnerConsoleApprovalRequirement>([
  'discount',
  'special-price',
  'delivery-deadline',
  'payment-terms',
  'contractual',
]);

const SERVICE_STATES = new Set<OwnerConsoleServiceState>([
  'not-configured',
  'simulated',
  'unavailable',
]);

const SIMULATED_MAILBOX_ADDRESS = /^[a-z0-9][a-z0-9._-]{0,63}@simulado\.wandora\.invalid$/;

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

function normalizeApprovalRequirements(value: unknown): OwnerConsoleApprovalRequirement[] | null {
  if (!Array.isArray(value) || value.length > 10) return null;
  const requirements: OwnerConsoleApprovalRequirement[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string' || !APPROVAL_REQUIREMENTS.has(raw as OwnerConsoleApprovalRequirement)) {
      return null;
    }
    const requirement = raw as OwnerConsoleApprovalRequirement;
    if (!requirements.includes(requirement)) requirements.push(requirement);
  }
  return requirements;
}

function normalizeServiceState(value: unknown): OwnerConsoleServiceState {
  return typeof value === 'string' && SERVICE_STATES.has(value as OwnerConsoleServiceState)
    ? value as OwnerConsoleServiceState
    : 'unavailable';
}

function normalizeMailbox(value: unknown): OwnerConsoleEmployeeMailbox {
  if (!isPlainObject(value)) return { state: 'unavailable', address: null };
  if (Object.keys(value).some((key) => key !== 'state' && key !== 'address')) {
    return { state: 'unavailable', address: null };
  }
  const state = normalizeServiceState(value.state);
  if (state !== 'simulated') {
    if (value.address != null) return { state: 'unavailable', address: null };
    return { state, address: null };
  }
  const address = asText(value.address, 200);
  if (!address || !SIMULATED_MAILBOX_ADDRESS.test(address)) {
    return { state: 'unavailable', address: null };
  }
  return { state: 'simulated', address };
}

function normalizeOwnerWhatsappChannel(value: unknown): { state: OwnerConsoleServiceState } {
  if (!isPlainObject(value)) return { state: 'unavailable' };
  if (Object.keys(value).some((key) => key !== 'state')) return { state: 'unavailable' };
  return { state: normalizeServiceState(value.state) };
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
    employees.push({
      id,
      name,
      role: 'commercial-assistant',
      status,
      autonomy: 'supervised',
      approvalRequiredFor: normalizeApprovalRequirements(raw.approvalRequiredFor),
      mailbox: normalizeMailbox(raw.mailbox),
    });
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
    ownerWhatsappChannel: normalizeOwnerWhatsappChannel(payload.ownerWhatsappChannel),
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
