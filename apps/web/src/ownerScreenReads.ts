/**
 * Leituras honestas das telas do dono (Empresa e Equipe).
 *
 * Puras e somente leitura: cada leitura devolve o estado que a tela pode
 * mostrar sem disfarçar.
 * - 403 em /profile vira "forbidden" (sem permissão), nunca "sem dados".
 * - 404 em /profile ou `profile: null` vira "missing" (cadastro ainda não
 *   concluído), nunca "pronto".
 * - Envelope malformado (empresa errada, campo ausente, `work.available`
 *   não-booleano) lança erro em linguagem simples e a tela mostra o erro.
 * Não cria rota nova, não grava, não envia, não aprova.
 */

type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

export type CompanyProfile = {
  organizationId: string;
  organizationDisplayName: string;
  entityType: 'pj' | 'pf';
  legalName: string;
  taxId: string;
  responsibleName: string;
  contactEmail: string;
  phone: string;
  postalCode: string;
  addressLine1: string;
  addressNumber: string;
  addressComplement: string | null;
  district: string;
  city: string;
  stateCode: string;
  website: string | null;
  businessSegment: string | null;
  timezone: string;
};

export type CompanyProfileRead =
  | { kind: 'ready'; profile: CompanyProfile }
  | { kind: 'missing' }
  | { kind: 'forbidden' };

export type DigitalEmployee = {
  id: string;
  name: string;
  role: 'commercial-assistant';
  status: 'active' | 'paused';
  autonomy: 'supervised';
  activation: {
    available: boolean;
    state: 'available' | 'active' | 'unavailable';
  };
  work: {
    available: boolean;
    state: 'available' | 'unavailable';
  };
};

export type HireAvailability = {
  catalogKey: 'ana-commercial-v1';
  available: boolean;
  state: 'available' | 'already-hired' | 'reconciliation-required' | 'unavailable';
};

export type DigitalEmployeesView = {
  items: DigitalEmployee[];
  hire: HireAvailability;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asText(value: unknown, maxLength = 512): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  return trimmed;
}

function optionalText(value: unknown, maxLength = 512): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw new Error('Os dados cadastrais recebidos estão incompletos.');
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLength) throw new Error('Os dados cadastrais recebidos estão incompletos.');
  return trimmed;
}

function parseProfile(raw: unknown, expectedOrganizationId: string): CompanyProfile {
  if (!isPlainObject(raw)) throw new Error('Os dados cadastrais recebidos estão incompletos.');
  const organizationId = asText(raw.organizationId, 64);
  if (!organizationId || organizationId !== expectedOrganizationId) {
    throw new Error('Os dados recebidos não pertencem à empresa selecionada.');
  }
  const entityType = raw.entityType;
  if (entityType !== 'pj' && entityType !== 'pf') {
    throw new Error('Os dados cadastrais recebidos estão incompletos.');
  }
  const requiredText: Array<[keyof CompanyProfile, number]> = [
    ['organizationDisplayName', 120],
    ['legalName', 160],
    ['taxId', 64],
    ['responsibleName', 120],
    ['contactEmail', 254],
    ['phone', 32],
    ['postalCode', 16],
    ['addressLine1', 180],
    ['addressNumber', 32],
    ['district', 120],
    ['city', 120],
    ['stateCode', 2],
    ['timezone', 64],
  ];
  const profile: Partial<CompanyProfile> = {
    organizationId,
    entityType,
    addressComplement: optionalText(raw.addressComplement, 120),
    website: optionalText(raw.website, 512),
    businessSegment: optionalText(raw.businessSegment, 120),
  };
  for (const [key, limit] of requiredText) {
    const value = asText(raw[key], limit);
    if (!value) throw new Error('Os dados cadastrais recebidos estão incompletos.');
    (profile as Record<string, unknown>)[key] = value;
  }
  // `completedAt` precisa ser legível para o cadastro contar como concluído.
  const completedAt = raw.completedAt;
  if (typeof completedAt !== 'string' || completedAt.length > 40 || Number.isNaN(Date.parse(completedAt))) {
    throw new Error('Os dados cadastrais recebidos estão incompletos.');
  }
  return profile as CompanyProfile;
}

/**
 * Lê os dados cadastrais da empresa selecionada.
 *
 * 403 → forbidden (sem permissão para conferir, não é "vazio").
 * 404 → missing (cadastro ainda não concluído).
 * 200 com `profile: null` → missing.
 * 200 com envelope inválido → lança erro.
 * Outros status ou falha de rede → lança erro.
 */
export async function readCompanyProfile(
  authFetch: AuthFetch,
  organizationId: string,
): Promise<CompanyProfileRead> {
  const response = await authFetch(
    '/api/v1/organizations/' + encodeURIComponent(organizationId) + '/profile',
    { method: 'GET' },
  );
  if (response.status === 403) return { kind: 'forbidden' };
  if (response.status === 404) return { kind: 'missing' };
  if (!response.ok) throw new Error('Não foi possível carregar os dados cadastrais.');
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error('Os dados cadastrais recebidos estão incompletos.');
  }
  if (!isPlainObject(body) || !('profile' in body)) {
    throw new Error('Os dados cadastrais recebidos estão incompletos.');
  }
  if (body.profile === null) return { kind: 'missing' };
  return { kind: 'ready', profile: parseProfile(body.profile, organizationId) };
}

function parseEmployee(raw: unknown): DigitalEmployee {
  if (!isPlainObject(raw)) throw new Error('A leitura da equipe veio incompleta.');
  const id = asText(raw.id, 64);
  const name = asText(raw.name, 200);
  const status = raw.status;
  const role = raw.role;
  const autonomy = raw.autonomy;
  const activation = raw.activation;
  const work = raw.work;
  if (!id || !name) throw new Error('A leitura da equipe veio incompleta.');
  if (role !== 'commercial-assistant' || autonomy !== 'supervised') {
    throw new Error('A leitura da equipe veio incompleta.');
  }
  if (status !== 'active' && status !== 'paused') {
    throw new Error('A leitura da equipe veio incompleta.');
  }
  if (!isPlainObject(activation) || typeof activation.available !== 'boolean') {
    throw new Error('A leitura da equipe veio incompleta.');
  }
  if (activation.state !== 'available' && activation.state !== 'active' && activation.state !== 'unavailable') {
    throw new Error('A leitura da equipe veio incompleta.');
  }
  // Fail-closed: `work` precisa dizer explicitamente se pode receber trabalho
  // e qual o estado. Campo ausente, tipo errado ou estado desconhecido lança
  // e a tela nunca oferece trabalho sem confirmação.
  if (!isPlainObject(work)) throw new Error('A leitura da equipe veio incompleta.');
  if (typeof work.available !== 'boolean') {
    throw new Error('A leitura da equipe veio incompleta.');
  }
  if (work.state !== 'available' && work.state !== 'unavailable') {
    throw new Error('A leitura da equipe veio incompleta.');
  }
  return {
    id,
    name,
    role,
    status,
    autonomy,
    activation: {
      available: activation.available,
      state: activation.state,
    },
    work: {
      available: work.available,
      state: work.state,
    },
  };
}

function parseHire(raw: unknown): HireAvailability {
  if (!isPlainObject(raw)) throw new Error('A leitura da equipe veio incompleta.');
  if (raw.catalogKey !== 'ana-commercial-v1') throw new Error('A leitura da equipe veio incompleta.');
  if (typeof raw.available !== 'boolean') throw new Error('A leitura da equipe veio incompleta.');
  const state = raw.state;
  if (
    state !== 'available'
    && state !== 'already-hired'
    && state !== 'reconciliation-required'
    && state !== 'unavailable'
  ) {
    throw new Error('A leitura da equipe veio incompleta.');
  }
  return { catalogKey: raw.catalogKey, available: raw.available, state };
}

/**
 * Normaliza a leitura de funcionárias da empresa.
 *
 * `work.available` e `work.state` precisam vir explícitos e no tipo certo;
 * caso contrário lança erro em vez de tratar como disponível.
 * `items` vazio só representa equipe vazia quando a leitura é válida.
 */
export function normalizeDigitalEmployeesResponse(payload: unknown): DigitalEmployeesView {
  if (!isPlainObject(payload)) throw new Error('A leitura da equipe veio incompleta.');
  if (!Array.isArray(payload.items)) throw new Error('A leitura da equipe veio incompleta.');
  if (!('hire' in payload)) throw new Error('A leitura da equipe veio incompleta.');
  if (payload.items.length > 100) throw new Error('A leitura da equipe veio incompleta.');
  const items = payload.items.map(parseEmployee);
  const hire = parseHire(payload.hire);
  return { items, hire };
}

