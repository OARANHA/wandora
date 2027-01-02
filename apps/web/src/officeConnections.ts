export type OfficeConnectionState = 'connected' | 'not-configured' | 'simulated' | 'unavailable';

export type OfficeConnectionCard = {
  state: OfficeConnectionState;
};

export type OfficeConnectionsData = {
  company: {
    id: string;
    name: string;
    role: 'owner' | 'admin' | 'member';
  };
  whatsapp: OfficeConnectionCard;
  email: OfficeConnectionCard;
  personalAssistant: OfficeConnectionCard;
  otherApps: OfficeConnectionCard;
};

const CONNECTION_STATES = new Set<OfficeConnectionState>([
  'connected',
  'not-configured',
  'simulated',
  'unavailable',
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

function normalizeCard(value: unknown): OfficeConnectionCard | null {
  if (!isPlainObject(value)) return null;
  const state = value.state;
  if (typeof state !== 'string' || !CONNECTION_STATES.has(state as OfficeConnectionState)) return null;
  return { state: state as OfficeConnectionState };
}

/**
 * Normalizes the strict read-only office connections contract fail-closed. The
 * response must belong to the exact requested organization; any missing or
 * unknown connection state invalidates the whole response so the page never
 * guesses or invents a connected service.
 */
export function normalizeOfficeConnections(
  payload: unknown,
  expectedOrganizationId: string,
): OfficeConnectionsData {
  if (!isPlainObject(payload)) throw new Error('A página recebeu uma resposta inválida.');
  const company = payload.company;
  if (!isPlainObject(company)) throw new Error('A página recebeu uma resposta inválida.');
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

  const whatsapp = normalizeCard(payload.whatsapp);
  const email = normalizeCard(payload.email);
  const personalAssistant = normalizeCard(payload.personalAssistant);
  const otherApps = normalizeCard(payload.otherApps);
  if (!whatsapp || !email || !personalAssistant || !otherApps) {
    throw new Error('O estado de uma conexão não pôde ser lido com segurança.');
  }

  return {
    company: { id: companyId, name: companyName, role },
    whatsapp,
    email,
    personalAssistant,
    otherApps,
  };
}

export async function loadOfficeConnections(
  authFetch: AuthFetch,
  organizationId: string,
): Promise<OfficeConnectionsData> {
  const response = await authFetch(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/office-connections`,
    { method: 'GET' },
  );
  if (response.status === 401) throw new Error('Sua sessão expirou. Entre novamente.');
  if (response.status === 403) throw new Error('Seu acesso a esta empresa não está ativo.');
  if (!response.ok) throw new Error('Não foi possível verificar suas conexões agora.');
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('A página recebeu uma resposta inválida.');
  }
  return normalizeOfficeConnections(payload, organizationId);
}
