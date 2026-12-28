import { constants, createPublicKey, verify as verifySignature } from 'node:crypto';
import { PlatformAuthError } from './auth.mjs';

const tokenPart = /^[A-Za-z0-9_-]+$/;
const record = (value) => typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined;

function decodeJson(part) {
  if (!tokenPart.test(part)) return undefined;
  try { return record(JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))); } catch { return undefined; }
}

const audienceMatches = (value, expected) => value === expected || (Array.isArray(value) && value.includes(expected));

// Valida o JWT de aplicação emitido pelo Cloudflare Access (RS256/JWKS oficial) e
// só devolve identidade de service token quando assinatura, issuer, audience,
// janela de tempo, type=app, sub vazio e common_name permitido conferem.
export class CloudflareAccessVerifier {
  constructor(options) {
    this.options = options;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.nowSource = options.now ?? Date.now;
    this.cached = undefined;
  }

  now() {
    const value = this.nowSource();
    return value instanceof Date ? value.getTime() : Number(value);
  }

  async keys(force = false) {
    const now = this.now();
    if (this.cached && !force && this.cached.expiresAt > now) return this.cached.keys;
    if (this.cached && force && now - this.cached.refreshedAt < 30_000) return this.cached.keys;

    let response;
    try {
      response = await this.fetchImpl(this.options.certsUrl, {
        headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(3000),
      });
    } catch {
      throw new PlatformAuthError('jwks-unavailable', 'Cloudflare Access certs could not be reached.');
    }
    if (!response.ok) throw new PlatformAuthError('jwks-unavailable', 'Cloudflare Access certs failed.');
    let payload;
    try { payload = await response.json(); } catch { throw new PlatformAuthError('jwks-unavailable', 'Cloudflare Access certs are invalid.'); }
    if (!Array.isArray(record(payload)?.keys) || payload.keys.length > 32) {
      throw new PlatformAuthError('jwks-unavailable', 'Cloudflare Access certs keys are invalid.');
    }
    const keys = new Map();
    for (const value of payload.keys) {
      const jwk = record(value);
      if (!jwk || jwk.kty !== 'RSA') continue;
      if (jwk.alg !== undefined && jwk.alg !== 'RS256') continue;
      if (jwk.use !== undefined && jwk.use !== 'sig') continue;
      if (typeof jwk.kid !== 'string' || !jwk.kid || jwk.kid.length > 255) continue;
      if (keys.has(jwk.kid)) throw new PlatformAuthError('jwks-unavailable', 'Cloudflare Access certs contain duplicate key IDs.');
      let key;
      try {
        key = createPublicKey({ key: jwk, format: 'jwk' });
      } catch {
        throw new PlatformAuthError('jwks-unavailable', 'Cloudflare Access certs contain an invalid RSA key.');
      }
      if (key.asymmetricKeyType !== 'rsa') {
        throw new PlatformAuthError('jwks-unavailable', 'Cloudflare Access certs contain a non-RSA key.');
      }
      if (key.asymmetricKeyDetails?.modulusLength !== undefined && key.asymmetricKeyDetails.modulusLength < 2048) {
        throw new PlatformAuthError('jwks-unavailable', 'Cloudflare Access certs contain an undersized RSA key.');
      }
      keys.set(jwk.kid, key);
    }
    if (!keys.size) throw new PlatformAuthError('jwks-unavailable', 'Cloudflare Access certs have no RS256 key.');
    this.cached = { keys, refreshedAt: now, expiresAt: now + 300_000 };
    return keys;
  }

  async verify(jwt) {
    if (typeof jwt !== 'string' || !jwt || jwt.length > 8192) {
      throw new PlatformAuthError('unauthorized', 'Cloudflare Access JWT is missing or invalid.');
    }
    const parts = jwt.split('.');
    if (parts.length !== 3 || parts.some((part) => !part || !tokenPart.test(part))) {
      throw new PlatformAuthError('unauthorized', 'Cloudflare Access JWT is invalid.');
    }
    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    const header = decodeJson(encodedHeader);
    const payload = decodeJson(encodedPayload);
    if (!header || !payload || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
      throw new PlatformAuthError('unauthorized', 'Cloudflare Access JWT header is invalid.');
    }
    if ('typ' in header && header.typ !== 'JWT') throw new PlatformAuthError('unauthorized', 'Cloudflare Access JWT type is invalid.');
    if ('crit' in header) throw new PlatformAuthError('unauthorized', 'Cloudflare Access JWT critical extensions are not supported.');
    if (payload.iss !== this.options.issuer || !audienceMatches(payload.aud, this.options.audience)
      || payload.type !== 'app'
      || typeof payload.sub !== 'string' || payload.sub.length > 255
      || !Number.isInteger(payload.exp) || !Number.isInteger(payload.iat)) {
      throw new PlatformAuthError('unauthorized', 'Cloudflare Access JWT claims are invalid.');
    }
    if (payload.nbf !== undefined && !Number.isInteger(payload.nbf)) {
      throw new PlatformAuthError('unauthorized', 'Cloudflare Access JWT claims are invalid.');
    }
    if (payload.exp <= payload.iat) {
      throw new PlatformAuthError('unauthorized', 'Cloudflare Access JWT claims are invalid.');
    }
    const now = Math.floor(this.now() / 1000);
    if (payload.exp < now - 30 || payload.iat > now + 30 || (payload.nbf !== undefined && payload.nbf > now + 30)) {
      throw new PlatformAuthError('unauthorized', 'Cloudflare Access JWT is outside its valid time window.');
    }
    let keys = await this.keys();
    let key = keys.get(header.kid);
    if (!key) { keys = await this.keys(true); key = keys.get(header.kid); }
    if (!key) throw new PlatformAuthError('unauthorized', 'Cloudflare Access JWT signing key is unknown.');
    const signature = Buffer.from(encodedSignature, 'base64url');
    if (!verifySignature('sha256', Buffer.from(`${encodedHeader}.${encodedPayload}`), { key, padding: constants.RSA_PKCS1_PADDING }, signature)) {
      throw new PlatformAuthError('unauthorized', 'Cloudflare Access JWT signature is invalid.');
    }
    if (payload.sub === '') {
      const clientId = payload.common_name;
      if (typeof clientId !== 'string' || !clientId || clientId.length > 255) {
        throw new PlatformAuthError('unauthorized', 'Cloudflare Access service token claim is invalid.');
      }
      if (!this.options.clientIds.has(clientId)) {
        throw new PlatformAuthError('forbidden', 'Cloudflare Access service token is not allow-listed.');
      }
      return {
        kind: 'service',
        service: this.options.service ?? 'atlas-service-token',
        clientId,
        serviceToken: true,
        readOnly: true,
      };
    }
    return { kind: 'user', subject: payload.sub };
  }
}
