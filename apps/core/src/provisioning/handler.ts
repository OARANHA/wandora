import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  Elus360ProvisioningError,
  type Elus360ProvisioningInput,
  type Elus360ProvisioningService,
} from './elus360-provisioning.js';

const TIMESTAMP_RE = /^\d{10}$/;
const SIGNATURE_RE = /^sha256=([a-f0-9]{64})$/;
const MAX_SKEW_SECONDS = 300;

export type Elus360ProvisioningRequest = {
  rawBody: string;
  timestamp: string | undefined;
  signature: string | undefined;
};

export type Elus360ProvisioningResponse = {
  status: number;
  body: Record<string, unknown>;
};

export function signElus360ProvisioningRequest(
  secret: string,
  timestamp: string,
  rawBody: string,
): string {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return `sha256=${digest}`;
}

function authorized(
  secret: string,
  request: Elus360ProvisioningRequest,
  now: () => number,
): boolean {
  if (!request.timestamp || !request.signature) return false;
  if (!TIMESTAMP_RE.test(request.timestamp)) return false;
  const seconds = Number(request.timestamp);
  if (!Number.isSafeInteger(seconds)) return false;
  if (Math.abs(Math.floor(now() / 1000) - seconds) > MAX_SKEW_SECONDS) return false;
  const match = SIGNATURE_RE.exec(request.signature);
  if (!match?.[1]) return false;
  const supplied = Buffer.from(match[1], 'hex');
  const expected = Buffer.from(
    signElus360ProvisioningRequest(secret, request.timestamp, request.rawBody).slice(7),
    'hex',
  );
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function parseRequest(rawBody: string): Elus360ProvisioningInput | undefined {
  if (!rawBody || rawBody.length > 16_384) return undefined;
  let parsed: unknown;
  try { parsed = JSON.parse(rawBody); } catch { return undefined; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const value = parsed as Record<string, unknown>;
  const baseKeys = ['paperclipCompanyId', 'profile', 'requestKey', 'supabaseUserId'];
  const hasDeferActivation = Object.prototype.hasOwnProperty.call(value, 'deferActivation');
  const expectedKeys = (hasDeferActivation ? [...baseKeys, 'deferActivation'] : baseKeys).sort().join(',');
  if (Object.keys(value).sort().join(',') !== expectedKeys) {
    return undefined;
  }
  if (
    typeof value.requestKey !== 'string'
    || typeof value.paperclipCompanyId !== 'string'
    || typeof value.supabaseUserId !== 'string'
    || !value.profile
    || typeof value.profile !== 'object'
    || Array.isArray(value.profile)
    || (hasDeferActivation && typeof value.deferActivation !== 'boolean')
  ) {
    return undefined;
  }
  return {
    requestKey: value.requestKey,
    paperclipCompanyId: value.paperclipCompanyId,
    supabaseUserId: value.supabaseUserId,
    profile: value.profile as Elus360ProvisioningInput['profile'],
    ...(hasDeferActivation ? { deferActivation: value.deferActivation as boolean } : {}),
  };
}

export function createElus360ProvisioningHandler(deps: {
  secret: string;
  service: Pick<Elus360ProvisioningService, 'provision'>;
  now?: () => number;
}) {
  const now = deps.now ?? (() => Date.now());
  return async (request: Elus360ProvisioningRequest): Promise<Elus360ProvisioningResponse> => {
    if (!authorized(deps.secret, request, now)) {
      return { status: 401, body: { error: 'unauthorized' } };
    }
    const input = parseRequest(request.rawBody);
    if (!input) return { status: 400, body: { error: 'invalid-provisioning-request' } };
    try {
      const result = await deps.service.provision(input);
      return { status: 200, body: { status: result.status, provisioning: result } };
    } catch (error) {
      if (error instanceof Elus360ProvisioningError) {
        return { status: error.status, body: { error: error.code } };
      }
      return { status: 503, body: { error: 'provisioning-unavailable' } };
    }
  };
}
