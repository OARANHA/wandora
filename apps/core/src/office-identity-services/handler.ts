import { createHash, timingSafeEqual } from 'node:crypto';
import type { OfficeIdentityServicesProjectionService } from './projection.js';

export type OfficeIdentityServicesRequest = {
  authorization: string | undefined;
};

export type OfficeIdentityServicesResponse = {
  status: number;
  body: Record<string, unknown>;
};

const BEARER_RE = /^Bearer ([A-Za-z0-9._~+/=-]{32,8192})$/;
const MIN_TOKEN_LENGTH = 32;
const MAX_TOKEN_LENGTH = 8_192;

const sha256 = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();

function authorized(expectedToken: string, authorization: string | undefined): boolean {
  if (typeof authorization !== 'string') return false;
  const match = BEARER_RE.exec(authorization);
  if (!match?.[1]) return false;
  return timingSafeEqual(sha256(match[1]), sha256(expectedToken));
}

/**
 * Internal read-only route consumed only by the Office collector on the
 * private `wandora-core` network. Missing or invalid service token fails
 * closed with 401; the route is absent entirely when not configured.
 */
export function createOfficeIdentityServicesHandler(deps: {
  token: string;
  service: Pick<OfficeIdentityServicesProjectionService, 'build'>;
}): (request: OfficeIdentityServicesRequest) => Promise<OfficeIdentityServicesResponse> {
  if (
    typeof deps.token !== 'string'
    || deps.token.length < MIN_TOKEN_LENGTH
    || deps.token.length > MAX_TOKEN_LENGTH
    || /\s/.test(deps.token)
  ) {
    throw new Error('office_identity_services_token_invalid');
  }
  return async (request) => {
    if (!authorized(deps.token, request.authorization)) {
      return { status: 401, body: { error: 'unauthorized' } };
    }
    try {
      const projection = await deps.service.build();
      return {
        status: 200,
        body: projection as unknown as Record<string, unknown>,
      };
    } catch {
      return { status: 503, body: { error: 'projection-unavailable' } };
    }
  };
}
