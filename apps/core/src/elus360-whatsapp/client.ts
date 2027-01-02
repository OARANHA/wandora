import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const ELUS360_WHATSAPP_BASE_URL = 'https://elus.wandora.com.br';
export const OFFICE_WHATSAPP_RISK_VERSION = 'qr-ban-risk-v1';

const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_JSON_BYTES = 65_536;
const MAX_QR_BYTES = 1_048_576;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANNEL_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export type Elus360WhatsappStatus =
  | 'STARTING'
  | 'SCAN_QR_CODE'
  | 'WORKING'
  | 'STOPPED'
  | 'FAILED'
  | 'NOT_STARTED';

const PROVIDER_STATUSES = new Set<Elus360WhatsappStatus>([
  'STARTING',
  'SCAN_QR_CODE',
  'WORKING',
  'STOPPED',
  'FAILED',
  'NOT_STARTED',
]);

export type OfficeWhatsappErrorCode =
  | 'not-configured'
  | 'credential-missing'
  | 'credential-rejected'
  | 'provider-unavailable'
  | 'provider-timeout'
  | 'invalid-provider-response'
  | 'qr-not-ready';

export class OfficeWhatsappError extends Error {
  constructor(
    readonly code: OfficeWhatsappErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'OfficeWhatsappError';
  }
}

export type Elus360WhatsappSession = {
  status: Elus360WhatsappStatus;
  channelSessionId: string | null;
};

export type OfficeWhatsappRiskAcknowledger = {
  userId: string;
  role: 'owner' | 'admin';
};

export type OfficeWhatsappProvider = {
  readonly configured: boolean;
  status(organizationId: string): Promise<Elus360WhatsappSession>;
  start(
    organizationId: string,
    risk: { riskVersion: string; acknowledgedBy: OfficeWhatsappRiskAcknowledger },
  ): Promise<Elus360WhatsappSession>;
  qrImage(organizationId: string): Promise<{ imageDataUrl: string }>;
  disconnect(organizationId: string): Promise<{ providerConfirmed: boolean }>;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decodeJson(body: Uint8Array): unknown {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(body);
    if (!text.trim()) throw new Error('empty');
    return JSON.parse(text) as unknown;
  } catch {
    throw new OfficeWhatsappError('invalid-provider-response', 'ELUS360 returned an invalid JSON body.');
  }
}

function parseSession(payload: unknown): Elus360WhatsappSession {
  if (!isPlainObject(payload)) {
    throw new OfficeWhatsappError('invalid-provider-response', 'ELUS360 returned an invalid session payload.');
  }
  const status = payload.status;
  if (typeof status !== 'string' || !PROVIDER_STATUSES.has(status as Elus360WhatsappStatus)) {
    throw new OfficeWhatsappError('invalid-provider-response', 'ELUS360 returned an unknown WhatsApp status.');
  }
  const rawId = payload.channel_session_id;
  let channelSessionId: string | null = null;
  if (rawId !== undefined && rawId !== null) {
    if (typeof rawId !== 'string' || !UUID_RE.test(rawId)) {
      throw new OfficeWhatsappError('invalid-provider-response', 'ELUS360 returned an invalid channel reference.');
    }
    channelSessionId = rawId.toLowerCase();
  }
  return { status: status as Elus360WhatsappStatus, channelSessionId };
}

function isPng(bytes: Uint8Array): boolean {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return bytes.length > signature.length
    && signature.every((value, index) => bytes[index] === value);
}

export class Elus360WhatsappTokenStore {
  constructor(private readonly tokenDirectory: string) {}

  async readToken(organizationId: string): Promise<string | null> {
    if (!UUID_RE.test(organizationId)) return null;
    const path = join(this.tokenDirectory, `${organizationId.toLowerCase()}.token`);
    try {
      const info = await lstat(path);
      if (info.isSymbolicLink() || !info.isFile() || info.size > 8_192) return null;
      const token = (await readFile(path, 'utf8')).trim();
      if (token.length < 24 || token.length > 8_192 || /\s/.test(token)) return null;
      return token;
    } catch {
      return null;
    }
  }
}

type ClientOptions = {
  baseUrl: string;
  tokenDirectory: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export class Elus360WhatsappProvider implements OfficeWhatsappProvider {
  readonly configured = true;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly tokens: Elus360WhatsappTokenStore;

  constructor(options: ClientOptions) {
    const normalizedBase = options.baseUrl.replace(/\/+$/, '');
    const url = new URL(normalizedBase);
    if (
      url.username
      || url.password
      || url.search
      || url.hash
      || (url.pathname !== '/' && url.pathname !== '')
      || !['https:', 'http:'].includes(url.protocol)
    ) {
      throw new Error('ELUS360 WhatsApp base URL must be an origin without path, credentials, query or fragment.');
    }
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new Error('ELUS360 WhatsApp base URL must use HTTPS outside local tests.');
    }
    this.baseUrl = url.origin;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 500 || this.timeoutMs > 15_000) {
      throw new Error('ELUS360 WhatsApp timeout must be between 500 and 15000 ms.');
    }
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.tokens = new Elus360WhatsappTokenStore(options.tokenDirectory);
  }

  private async tokenFor(organizationId: string): Promise<string> {
    const token = await this.tokens.readToken(organizationId);
    if (!token) {
      throw new OfficeWhatsappError('credential-missing', 'No ELUS360 WhatsApp credential is available for this organization.');
    }
    return token;
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    token: string,
    options: { body?: string; accept: string; maxBytes: number },
  ): Promise<{ response: Response; body: Uint8Array }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers: Record<string, string> = {
        Accept: options.accept,
        Authorization: `Bearer ${token}`,
      };
      if (options.body !== undefined) headers['Content-Type'] = 'application/json';
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(options.body !== undefined ? { body: options.body } : {}),
        redirect: 'error',
        signal: controller.signal,
      });
      const buffer = new Uint8Array(await response.arrayBuffer());
      if (buffer.byteLength > options.maxBytes) {
        throw new OfficeWhatsappError('invalid-provider-response', 'ELUS360 response exceeded the allowed size.');
      }
      if (response.status === 401 || response.status === 403) {
        throw new OfficeWhatsappError('credential-rejected', 'ELUS360 rejected the WhatsApp credential.');
      }
      return { response, body: buffer };
    } catch (error) {
      if (error instanceof OfficeWhatsappError) throw error;
      if (controller.signal.aborted) {
        throw new OfficeWhatsappError('provider-timeout', 'ELUS360 WhatsApp provider timed out.');
      }
      throw new OfficeWhatsappError('provider-unavailable', 'ELUS360 WhatsApp provider is unavailable.');
    } finally {
      clearTimeout(timer);
    }
  }

  async status(organizationId: string): Promise<Elus360WhatsappSession> {
    const token = await this.tokenFor(organizationId);
    const { response, body } = await this.request(
      'GET',
      '/api/v1/integrations/wandora/whatsapp/qr/session',
      token,
      { accept: 'application/json', maxBytes: MAX_JSON_BYTES },
    );
    if (!response.ok) {
      throw new OfficeWhatsappError('provider-unavailable', 'ELUS360 WhatsApp status is unavailable.');
    }
    return parseSession(decodeJson(body));
  }

  async start(
    organizationId: string,
    risk: { riskVersion: string; acknowledgedBy: OfficeWhatsappRiskAcknowledger },
  ): Promise<Elus360WhatsappSession> {
    const token = await this.tokenFor(organizationId);
    if (risk.riskVersion !== OFFICE_WHATSAPP_RISK_VERSION) {
      throw new OfficeWhatsappError('invalid-provider-response', 'Unsupported QR risk version.');
    }
    if (
      !risk.acknowledgedBy
      || !UUID_RE.test(risk.acknowledgedBy.userId)
      || (risk.acknowledgedBy.role !== 'owner' && risk.acknowledgedBy.role !== 'admin')
    ) {
      throw new OfficeWhatsappError('invalid-provider-response', 'Invalid QR risk acknowledgment identity.');
    }
    const { response, body } = await this.request(
      'POST',
      '/api/v1/integrations/wandora/whatsapp/qr/session',
      token,
      {
        accept: 'application/json',
        maxBytes: MAX_JSON_BYTES,
        body: JSON.stringify({
          risk_acknowledged: true,
          risk_text_version: risk.riskVersion,
          risk_acknowledged_by: {
            provider: 'wandora',
            user_id: risk.acknowledgedBy.userId,
            role: risk.acknowledgedBy.role,
          },
        }),
      },
    );
    if (!response.ok) {
      throw new OfficeWhatsappError('provider-unavailable', 'ELUS360 WhatsApp connection is unavailable.');
    }
    return parseSession(decodeJson(body));
  }

  async qrImage(organizationId: string): Promise<{ imageDataUrl: string }> {
    const token = await this.tokenFor(organizationId);
    const { response, body } = await this.request(
      'GET',
      '/api/v1/integrations/wandora/whatsapp/qr/image',
      token,
      { accept: 'image/png', maxBytes: MAX_QR_BYTES },
    );
    if (response.status === 404 || response.status === 409) {
      throw new OfficeWhatsappError('qr-not-ready', 'The WhatsApp QR Code is not ready.');
    }
    if (!response.ok) {
      throw new OfficeWhatsappError('provider-unavailable', 'ELUS360 WhatsApp QR is unavailable.');
    }
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.startsWith('image/png') || !isPng(body)) {
      throw new OfficeWhatsappError('invalid-provider-response', 'ELUS360 returned an invalid QR image.');
    }
    return { imageDataUrl: `data:image/png;base64,${Buffer.from(body).toString('base64')}` };
  }

  async disconnect(organizationId: string): Promise<{ providerConfirmed: boolean }> {
    const token = await this.tokenFor(organizationId);
    const { response, body } = await this.request(
      'POST',
      '/api/v1/integrations/wandora/whatsapp/qr/disconnect',
      token,
      { accept: 'application/json', maxBytes: MAX_JSON_BYTES, body: '{}' },
    );
    if (response.status === 204) {
      return { providerConfirmed: true };
    }
    if (!response.ok) {
      throw new OfficeWhatsappError('provider-unavailable', 'ELUS360 WhatsApp disconnect is unavailable.');
    }
    if (body.byteLength === 0) {
      throw new OfficeWhatsappError('invalid-provider-response', 'ELUS360 returned an empty disconnect response.');
    }
    const payload = decodeJson(body);
    if (!isPlainObject(payload) || payload.disconnected !== true) {
      throw new OfficeWhatsappError('invalid-provider-response', 'ELUS360 did not confirm WhatsApp disconnect.');
    }
    return { providerConfirmed: true };
  }
}

export function isValidChannelRef(value: string | null): boolean {
  return value === null || CHANNEL_REF_RE.test(value);
}
