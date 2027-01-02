export const OFFICE_WHATSAPP_RISK_VERSION = 'qr-ban-risk-v1';

export type OfficeWhatsappState =
  | 'connected'
  | 'pending'
  | 'not-started'
  | 'disconnected'
  | 'not-configured'
  | 'unavailable';

const WHATSAPP_STATES = new Set<OfficeWhatsappState>([
  'connected',
  'pending',
  'not-started',
  'disconnected',
  'not-configured',
  'unavailable',
]);

const PROVIDER_STATUSES = new Set([
  'STARTING',
  'SCAN_QR_CODE',
  'WORKING',
  'STOPPED',
  'FAILED',
  'NOT_STARTED',
]);

export type OfficeWhatsappBinding = {
  connectedAt: string;
  connectedByUserId: string;
};

export type OfficeWhatsappStatus = {
  organizationId: string;
  realAvailable: boolean;
  state: OfficeWhatsappState;
  providerStatus: string | null;
  qrAvailable: boolean;
  binding: OfficeWhatsappBinding | null;
};

export type OfficeWhatsappRevokeResult = {
  providerConfirmed: boolean;
};

type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  return trimmed;
}

function normalizeBinding(value: unknown): OfficeWhatsappBinding | null {
  if (!isPlainObject(value)) return null;
  const connectedAt = asText(value.connectedAt, 64);
  const connectedByUserId = asText(value.connectedByUserId, 64);
  if (!connectedAt || !connectedByUserId) return null;
  const parsed = new Date(connectedAt);
  if (!Number.isFinite(parsed.getTime())) return null;
  return { connectedAt, connectedByUserId };
}

export function normalizeOfficeWhatsappStatus(
  payload: unknown,
  expectedOrganizationId: string,
): OfficeWhatsappStatus {
  if (!isPlainObject(payload)) throw new Error('A conexão do WhatsApp recebeu uma resposta inválida.');
  const organizationId = asText(payload.organizationId, 64);
  if (!organizationId || organizationId !== expectedOrganizationId) {
    throw new Error('Os dados do WhatsApp não pertencem à empresa selecionada.');
  }
  if (typeof payload.realAvailable !== 'boolean' || typeof payload.qrAvailable !== 'boolean') {
    throw new Error('O estado do WhatsApp não pôde ser lido com segurança.');
  }
  const state = payload.state;
  if (typeof state !== 'string' || !WHATSAPP_STATES.has(state as OfficeWhatsappState)) {
    throw new Error('O estado do WhatsApp não pôde ser lido com segurança.');
  }
  const providerStatus = payload.providerStatus;
  if (
    providerStatus !== null
    && (typeof providerStatus !== 'string' || !PROVIDER_STATUSES.has(providerStatus))
  ) {
    throw new Error('O estado do WhatsApp não pôde ser lido com segurança.');
  }
  const binding = payload.binding === null ? null : normalizeBinding(payload.binding);
  if (payload.binding !== null && !binding) {
    throw new Error('O vínculo do WhatsApp não pôde ser lido com segurança.');
  }

  const typedState = state as OfficeWhatsappState;
  const valid = (() => {
    if (typedState === 'connected') {
      return Boolean(binding)
        && payload.realAvailable === true
        && providerStatus === 'WORKING'
        && payload.qrAvailable === false;
    }
    if (typedState === 'not-configured') {
      return binding === null
        && payload.realAvailable === false
        && providerStatus === null
        && payload.qrAvailable === false;
    }
    if (typedState === 'unavailable') {
      return binding === null
        && payload.realAvailable === true
        && providerStatus === null
        && payload.qrAvailable === false;
    }
    if (typedState === 'pending') {
      return binding === null
        && payload.realAvailable === true
        && (providerStatus === 'SCAN_QR_CODE' || providerStatus === 'STARTING')
        && payload.qrAvailable === (providerStatus === 'SCAN_QR_CODE');
    }
    if (typedState === 'not-started') {
      return binding === null
        && payload.realAvailable === true
        && providerStatus === 'NOT_STARTED'
        && payload.qrAvailable === false;
    }
    if (typedState === 'disconnected') {
      return binding === null
        && payload.realAvailable === true
        && (providerStatus === 'STOPPED' || providerStatus === 'FAILED' || providerStatus === 'WORKING')
        && payload.qrAvailable === false;
    }
    return false;
  })();
  if (!valid) throw new Error('O estado do WhatsApp não pôde ser lido com segurança.');

  return {
    organizationId,
    realAvailable: payload.realAvailable,
    state: typedState,
    providerStatus,
    qrAvailable: payload.qrAvailable,
    binding,
  };
}

export function normalizeOfficeWhatsappQr(
  payload: unknown,
  expectedOrganizationId: string,
): string {
  if (!isPlainObject(payload)) throw new Error('O QR Code recebeu uma resposta inválida.');
  const organizationId = asText(payload.organizationId, 64);
  if (!organizationId || organizationId !== expectedOrganizationId) {
    throw new Error('O QR Code não pertence à empresa selecionada.');
  }
  const imageDataUrl = payload.imageDataUrl;
  if (
    typeof imageDataUrl !== 'string'
    || !imageDataUrl.startsWith('data:image/png;base64,')
    || imageDataUrl.length > 1_500_000
    || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(imageDataUrl)
  ) {
    throw new Error('O QR Code recebido não é uma imagem válida.');
  }
  return imageDataUrl;
}

export function normalizeOfficeWhatsappRevoke(
  payload: unknown,
  expectedOrganizationId: string,
): OfficeWhatsappRevokeResult {
  if (!isPlainObject(payload)) throw new Error('A desconexão recebeu uma resposta inválida.');
  const organizationId = asText(payload.organizationId, 64);
  if (
    !organizationId
    || organizationId !== expectedOrganizationId
    || payload.state !== 'disconnected'
    || typeof payload.providerConfirmed !== 'boolean'
  ) {
    throw new Error('A desconexão não pôde ser confirmada com segurança.');
  }
  return { providerConfirmed: payload.providerConfirmed };
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const payload = await response.json() as unknown;
    if (!isPlainObject(payload)) return fallback;
    const code = typeof payload.error === 'string' ? payload.error : '';
    if (code === 'whatsapp-qr-not-ready') {
      return 'O código QR ainda não está pronto. Aguarde alguns segundos e tente novamente.';
    }
    if (code === 'whatsapp-risk-not-acknowledged' || code === 'invalid-whatsapp-request') {
      return 'Confira a confirmação de risco e tente novamente.';
    }
    if (code === 'whatsapp-not-configured') {
      return 'A conexão real do WhatsApp ainda não está disponível neste ambiente. Nada foi conectado.';
    }
    if (
      code === 'whatsapp-connection-unavailable'
      || code === 'whatsapp-provider-unavailable'
    ) {
      return 'A conexão do WhatsApp não pôde ser confirmada agora. Nada foi conectado.';
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function mapStatusError(status: number, fallback: string): string {
  if (status === 401) return 'Sua sessão expirou. Entre novamente.';
  if (status === 403) return 'Só o dono ou administrador da empresa pode conectar ou desconectar o WhatsApp.';
  if (status === 404) return 'A conexão do WhatsApp não está disponível agora.';
  return fallback;
}

export async function loadWhatsappStatus(
  authFetch: AuthFetch,
  organizationId: string,
): Promise<OfficeWhatsappStatus> {
  const response = await authFetch(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/office-connections/whatsapp/status`,
    { method: 'GET' },
  );
  if (!response.ok) {
    const fallback = mapStatusError(
      response.status,
      'Não foi possível confirmar o estado do WhatsApp agora. Nada foi presumido.',
    );
    throw new Error(response.status === 401 || response.status === 403
      ? fallback
      : await readErrorMessage(response, fallback));
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('O estado do WhatsApp recebeu uma resposta inválida.');
  }
  return normalizeOfficeWhatsappStatus(payload, organizationId);
}

export async function startWhatsappQrConnection(
  authFetch: AuthFetch,
  organizationId: string,
): Promise<OfficeWhatsappStatus> {
  const response = await authFetch(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/office-connections/whatsapp/connect`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        riskAcknowledged: true,
        riskVersion: OFFICE_WHATSAPP_RISK_VERSION,
      }),
    },
  );
  if (!response.ok) {
    const fallback = mapStatusError(
      response.status,
      'Não foi possível iniciar a conexão do WhatsApp agora. Nada foi conectado.',
    );
    throw new Error(response.status === 401 || response.status === 403
      ? fallback
      : await readErrorMessage(response, fallback));
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('A conexão do WhatsApp recebeu uma resposta inválida.');
  }
  return normalizeOfficeWhatsappStatus(payload, organizationId);
}

export async function loadWhatsappQrImage(
  authFetch: AuthFetch,
  organizationId: string,
): Promise<string> {
  const response = await authFetch(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/office-connections/whatsapp/qr`,
    { method: 'GET' },
  );
  if (!response.ok) {
    const fallback = mapStatusError(
      response.status,
      'Não foi possível carregar o QR Code agora. Nada foi conectado.',
    );
    throw new Error(response.status === 401 || response.status === 403
      ? fallback
      : await readErrorMessage(response, fallback));
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('O QR Code recebeu uma resposta inválida.');
  }
  return normalizeOfficeWhatsappQr(payload, organizationId);
}

export async function revokeWhatsappConnection(
  authFetch: AuthFetch,
  organizationId: string,
): Promise<OfficeWhatsappRevokeResult> {
  const response = await authFetch(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/office-connections/whatsapp/revoke`,
    { method: 'POST' },
  );
  if (!response.ok) {
    const fallback = mapStatusError(
      response.status,
      'Não foi possível desconectar o WhatsApp agora. Tente novamente.',
    );
    throw new Error(response.status === 401 || response.status === 403
      ? fallback
      : await readErrorMessage(response, fallback));
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('A desconexão recebeu uma resposta inválida.');
  }
  return normalizeOfficeWhatsappRevoke(payload, organizationId);
}
