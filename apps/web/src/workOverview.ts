export type SupervisedWorkState =
  | 'submitting'
  | 'submitted'
  | 'uncertain'
  | 'executing'
  | 'review-ready'
  | 'execution-uncertain';

export type SupervisedWorkItem = {
  id: string;
  employeeId: string;
  employeeName: string;
  title: string;
  description: string;
  state: SupervisedWorkState;
  result: { summary: string; model: string } | null;
  createdAt: string;
  updatedAt: string;
};

export type DigitalEmployeeWorkOption = {
  id: string;
  name: string;
  work?: { available?: boolean } | null;
};

export type WorkOverviewUnavailableEmployee = {
  employeeId: string;
  employeeName: string;
  message: string;
};

export type SupervisedWorkOverview = {
  items: SupervisedWorkItem[];
  unavailableEmployees: WorkOverviewUnavailableEmployee[];
};

const DEFAULT_EMPLOYEE_WORK_ERROR = 'Não conseguimos carregar o trabalho desta funcionária agora. Tente de novo em instantes.';

class EmployeeWorkLoadError extends Error {}

async function loadEmployeeWork(args: {
  organizationId: string;
  employee: DigitalEmployeeWorkOption;
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
}): Promise<SupervisedWorkItem[]> {
  const response = await args.authFetch(
    `/api/v1/organizations/${args.organizationId}/digital-employees/${args.employee.id}/work`,
  );
  if (response.status === 403) {
    throw new EmployeeWorkLoadError('Seu acesso não permite ver o trabalho desta funcionária agora.');
  }
  if (response.status === 404) {
    throw new EmployeeWorkLoadError('Esta funcionária ainda não está liberada para receber trabalhos.');
  }
  if (!response.ok) {
    throw new EmployeeWorkLoadError(DEFAULT_EMPLOYEE_WORK_ERROR);
  }
  let payload: { items?: unknown };
  try {
    payload = await response.json() as { items?: unknown };
  } catch {
    throw new EmployeeWorkLoadError('Não conseguimos ler os trabalhos desta funcionária agora.');
  }
  if (!Array.isArray(payload?.items)) {
    throw new EmployeeWorkLoadError('Não conseguimos ler os trabalhos desta funcionária agora.');
  }
  return (payload.items as Omit<SupervisedWorkItem, 'employeeName'>[]).map((item) => ({
    ...item,
    employeeName: args.employee.name,
  }));
}

export async function loadSupervisedWorkOverview(args: {
  organizationId: string;
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
}): Promise<SupervisedWorkOverview> {
  const employeeResponse = await args.authFetch(
    `/api/v1/organizations/${args.organizationId}/digital-employees`,
  );
  if (employeeResponse.status === 403) {
    throw new Error('Seu acesso a esta empresa não está ativo.');
  }
  if (!employeeResponse.ok) {
    throw new Error('Não conseguimos carregar sua equipe agora. Tente de novo em instantes.');
  }
  let employeePayload: { items?: unknown };
  try {
    employeePayload = await employeeResponse.json() as { items?: unknown };
  } catch {
    throw new Error('Não conseguimos ler a lista da equipe agora. Tente de novo em instantes.');
  }
  if (!Array.isArray(employeePayload?.items)) {
    throw new Error('Não conseguimos ler a lista da equipe agora. Tente de novo em instantes.');
  }
  const employees = employeePayload.items as DigitalEmployeeWorkOption[];

  const unavailableEmployees: WorkOverviewUnavailableEmployee[] = [];
  const loadable: DigitalEmployeeWorkOption[] = [];
  for (const employee of employees) {
    if (!employee || typeof employee.id !== 'string' || typeof employee.name !== 'string') continue;
    if (employee.work?.available === false) {
      unavailableEmployees.push({
        employeeId: employee.id,
        employeeName: employee.name,
        message: 'Esta funcionária ainda não está liberada para receber trabalhos.',
      });
      continue;
    }
    loadable.push(employee);
  }

  const settled = await Promise.allSettled(loadable.map((employee) => loadEmployeeWork({
    organizationId: args.organizationId,
    employee,
    authFetch: args.authFetch,
  })));

  const items: SupervisedWorkItem[] = [];
  settled.forEach((result, index) => {
    const employee = loadable[index]!;
    if (result.status === 'fulfilled') {
      items.push(...result.value);
      return;
    }
    unavailableEmployees.push({
      employeeId: employee.id,
      employeeName: employee.name,
      message: result.reason instanceof EmployeeWorkLoadError
        ? result.reason.message
        : DEFAULT_EMPLOYEE_WORK_ERROR,
    });
  });

  items.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  return { items, unavailableEmployees };
}

export type VisibleWorkList<T> = {
  visible: T[];
  total: number;
  capped: boolean;
  hiddenCount: number;
};

/**
 * Corta a lista de trabalhos na exibição sem esconder o corte: o chamador
 * deve avisar quando `capped` for verdadeiro, em vez de apresentar o total
 * filtrado como se todos estivessem na tela.
 */
export function visibleWorkList<T>(items: T[], limit = 50): VisibleWorkList<T> {
  const visible = items.slice(0, limit);
  return {
    visible,
    total: items.length,
    capped: items.length > limit,
    hiddenCount: Math.max(0, items.length - limit),
  };
}

export type SupervisedWorkCounts = {
  authoritative: boolean;
  running: number | null;
  reviewReady: number | null;
  uncertain: number | null;
  note: string | null;
};

export function supervisedWorkCounts(
  overview: SupervisedWorkOverview | undefined,
  status: { loading: boolean; error: boolean },
): SupervisedWorkCounts {
  if (status.loading) {
    return {
      authoritative: false,
      running: null,
      reviewReady: null,
      uncertain: null,
      note: 'Carregando os trabalhos agora…',
    };
  }
  if (status.error || !overview) {
    return {
      authoritative: false,
      running: null,
      reviewReady: null,
      uncertain: null,
      note: 'Não foi possível contar os trabalhos agora.',
    };
  }
  if (overview.unavailableEmployees.length > 0) {
    const count = overview.unavailableEmployees.length;
    return {
      authoritative: false,
      running: null,
      reviewReady: null,
      uncertain: null,
      note: count === 1
        ? 'Contagem incompleta: 1 funcionária não carregou.'
        : `Contagem incompleta: ${count} funcionárias não carregaram.`,
    };
  }
  return {
    authoritative: true,
    running: overview.items.filter((item) => ['submitting', 'submitted', 'executing'].includes(item.state)).length,
    reviewReady: overview.items.filter((item) => item.state === 'review-ready').length,
    uncertain: overview.items.filter((item) => ['uncertain', 'execution-uncertain'].includes(item.state)).length,
    note: null,
  };
}
