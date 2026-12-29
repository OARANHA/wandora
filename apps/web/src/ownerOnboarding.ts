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
  { key: 'empresa', label: 'Sua empresa', canSkip: true, built: false },
  { key: 'whatsapp', label: 'WhatsApp', canSkip: false, built: false },
  { key: 'catalogo-regras', label: 'Catálogo e regras', canSkip: true, built: false },
  { key: 'primeira-aprovacao', label: 'Primeira aprovação', canSkip: true, built: false },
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
