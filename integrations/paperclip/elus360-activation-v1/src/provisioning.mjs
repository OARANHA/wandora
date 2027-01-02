import { createHmac } from 'node:crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REQUEST_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const PROVISIONING_VERSION = 'elus360-v1';
const PROVISIONING_PROFILE_MAX = 500;

export class ProvisioningClientError extends Error {
  constructor(code, message, { status = null, retryable = false } = {}) {
    super(message);
    this.name = 'ProvisioningClientError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

export function deriveOrganizationAdapterHmacSecret(provisioningSecret, companyId) {
  if (typeof provisioningSecret !== 'string' || provisioningSecret.length < 32 || provisioningSecret.length > 8_192) {
    throw new Error('provisioning secret is invalid');
  }
  const normalized = String(companyId ?? '').trim().toLowerCase();
  if (!UUID_RE.test(normalized)) throw new Error('company id is invalid');
  return createHmac('sha256', provisioningSecret)
    .update(`wandora-organization-adapter-hmac-v1:${normalized}`)
    .digest('hex');
}

export function signElus360ProvisioningRequest(secret, timestamp, rawBody) {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return `sha256=${digest}`;
}

function optionalText(value, max) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length <= max ? trimmed : undefined;
}

export function validateProvisioningProfile(raw, expectedEmail = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const allowed = new Set([
    'organizationDisplayName', 'entityType', 'legalName', 'taxId', 'responsibleName',
    'contactEmail', 'phone', 'postalCode', 'addressLine1', 'addressNumber',
    'addressComplement', 'district', 'city', 'stateCode', 'website', 'businessSegment',
    'timezone',
  ]);
  if (Object.keys(raw).some((key) => !allowed.has(key))) return null;
  const required = (key, min, max) => {
    if (typeof raw[key] !== 'string') return null;
    const value = raw[key].trim();
    return value.length >= min && value.length <= max ? value : null;
  };
  const organizationDisplayName = required('organizationDisplayName', 1, 120);
  const legalName = required('legalName', 1, 160);
  const responsibleName = required('responsibleName', 1, 120);
  const phone = required('phone', 8, 32);
  const addressLine1 = required('addressLine1', 1, 180);
  const addressNumber = required('addressNumber', 1, 32);
  const district = required('district', 1, 120);
  const city = required('city', 1, 120);
  const timezone = required('timezone', 1, 64);
  const contactEmailRaw = required('contactEmail', 3, 254);
  const taxIdRaw = required('taxId', 11, 18);
  const postalCodeRaw = required('postalCode', 8, 9);
  const stateRaw = required('stateCode', 2, 2);
  const entityType = raw.entityType;
  const addressComplement = optionalText(raw.addressComplement, 120);
  const website = optionalText(raw.website, 512);
  const businessSegment = optionalText(raw.businessSegment, 120);
  if (
    organizationDisplayName === null || legalName === null || responsibleName === null
    || phone === null || addressLine1 === null || addressNumber === null
    || district === null || city === null || timezone === null || contactEmailRaw === null
    || taxIdRaw === null || postalCodeRaw === null || stateRaw === null
    || (entityType !== 'pj' && entityType !== 'pf')
    || addressComplement === undefined || website === undefined || businessSegment === undefined
  ) return null;
  const contactEmail = contactEmailRaw.toLowerCase();
  if (!EMAIL_RE.test(contactEmail)) return null;
  if (expectedEmail && contactEmail !== expectedEmail.toLowerCase()) return null;
  const taxId = entityType === 'pf'
    ? taxIdRaw.replace(/\D/g, '')
    : taxIdRaw.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (entityType === 'pf' && !/^\d{11}$/.test(taxId)) return null;
  if (entityType === 'pj' && !/^[0-9A-Z]{12}\d{2}$/.test(taxId)) return null;
  const postalCode = postalCodeRaw.replace(/\D/g, '');
  if (!/^\d{8}$/.test(postalCode)) return null;
  const stateCode = stateRaw.toUpperCase();
  if (!/^[A-Z]{2}$/.test(stateCode)) return null;
  if (!/^[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+$/.test(timezone)) return null;
  return {
    organizationDisplayName,
    entityType,
    legalName,
    taxId,
    responsibleName,
    contactEmail,
    phone,
    postalCode,
    addressLine1,
    addressNumber,
    addressComplement,
    district,
    city,
    stateCode,
    website,
    businessSegment,
    timezone,
  };
}

function metadataRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

export function eventMetadataCandidates(object) {
  if (!metadataRecord(object)) return [];
  const lines = Array.isArray(object.lines?.data) ? object.lines.data : [];
  return [
    object.metadata,
    object.subscription_details?.metadata,
    object.parent?.subscription_details?.metadata,
    ...lines.map((line) => metadataRecord(line)?.metadata),
  ].map(metadataRecord).filter(Boolean);
}

export function extractProvisioningMetadata(event, expectedEmail = null) {
  const object = event?.data?.object;
  const candidates = eventMetadataCandidates(object);
  const metadata = candidates.find((value) => (
    'provisioning_version' in value
    || 'provisioning_profile' in value
    || Object.keys(value).some((key) => key.startsWith('prov_'))
  ));
  if (!metadata || metadata.provisioning_version !== PROVISIONING_VERSION) return null;
  const fieldMap = {
    org: 'organizationDisplayName',
    entity: 'entityType',
    legal: 'legalName',
    tax: 'taxId',
    resp: 'responsibleName',
    email: 'contactEmail',
    phone: 'phone',
    postal: 'postalCode',
    line1: 'addressLine1',
    number: 'addressNumber',
    comp: 'addressComplement',
    district: 'district',
    city: 'city',
    state: 'stateCode',
    website: 'website',
    segment: 'businessSegment',
    timezone: 'timezone',
  };
  const hasSplitFields = Object.keys(fieldMap).some((key) => `prov_${key}` in metadata);
  let parsed = null;
  if (hasSplitFields) {
    parsed = {};
    for (const [shortKey, fullKey] of Object.entries(fieldMap)) {
      const value = metadata[`prov_${shortKey}`];
      if (value !== undefined && value !== null) parsed[fullKey] = value;
    }
  } else if (typeof metadata.provisioning_profile === 'string'
    && metadata.provisioning_profile.length >= 2
    && metadata.provisioning_profile.length <= PROVISIONING_PROFILE_MAX) {
    try { parsed = JSON.parse(metadata.provisioning_profile); } catch {
      return { error: 'provisioning-profile-invalid' };
    }
  } else {
    return { error: 'provisioning-profile-invalid' };
  }
  const profile = validateProvisioningProfile(parsed, expectedEmail);
  if (!profile) return { error: 'provisioning-profile-invalid' };
  return { profile };
}

export function createCoreProvisioningClient({
  url,
  secret,
  fetchImpl = globalThis.fetch,
  now = () => Math.floor(Date.now() / 1000),
  timeoutMs = 20_000,
}) {
  let endpoint;
  try { endpoint = new URL(url); } catch { throw new Error('provisioning URL is invalid'); }
  if (
    !['http:', 'https:'].includes(endpoint.protocol)
    || endpoint.username
    || endpoint.password
    || endpoint.pathname !== '/internal/v1/provisioning/elus360'
    || endpoint.search
    || endpoint.hash
  ) {
    throw new Error('provisioning URL must target /internal/v1/provisioning/elus360');
  }
  if (typeof secret !== 'string' || secret.length < 32 || secret.length > 8_192) {
    throw new Error('provisioning secret is invalid');
  }
  const requestEndpoint = endpoint.toString();

  const send = async ({ requestKey, paperclipCompanyId, supabaseUserId, profile }, { deferActivation }) => {
    if (
      !REQUEST_KEY_RE.test(String(requestKey ?? ''))
      || !UUID_RE.test(String(paperclipCompanyId ?? ''))
      || !UUID_RE.test(String(supabaseUserId ?? ''))
      || !profile
    ) {
      throw new ProvisioningClientError('provisioning-request-invalid', 'Requisição de provisionamento inválida.', { status: 400 });
    }
    const normalizedProfile = validateProvisioningProfile(profile, profile.contactEmail ?? null);
    if (!normalizedProfile) {
      throw new ProvisioningClientError('provisioning-profile-invalid', 'Perfil da empresa inválido.', { status: 422 });
    }
    const rawBody = JSON.stringify({
      requestKey,
      paperclipCompanyId,
      supabaseUserId,
      profile: normalizedProfile,
      ...(deferActivation ? { deferActivation: true } : {}),
    });
    const timestamp = String(now());
    const signature = signElus360ProvisioningRequest(secret, timestamp, rawBody);
    let response;
    try {
      response = await fetchImpl(requestEndpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-wandora-provisioning-timestamp': timestamp,
          'x-wandora-provisioning-signature': signature,
        },
        body: rawBody,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ProvisioningClientError('provisioning-unavailable', 'Core não respondeu ao provisionamento.', { retryable: true });
    }
    let payload = null;
    try { payload = await response.json(); } catch { payload = null; }
    if (!response.ok) {
      const errorCode = payload && typeof payload === 'object' && typeof payload.error === 'string'
        ? payload.error
        : null;
      if (response.status === 409) {
        throw new ProvisioningClientError(errorCode ?? 'provisioning-conflict', 'Provisionamento recusado por conflito.', { status: 409 });
      }
      if (response.status === 400 || response.status === 422) {
        throw new ProvisioningClientError(errorCode ?? 'provisioning-request-invalid', 'Provisionamento recusado por validação.', { status: 422 });
      }
      if (response.status === 401 || response.status === 403) {
        throw new ProvisioningClientError('provisioning-unauthorized', 'Core recusou a autenticação de provisionamento.', { status: 502 });
      }
      throw new ProvisioningClientError(errorCode ?? 'provisioning-unavailable', 'Provisionamento indisponível no Core.', { status: 502, retryable: true });
    }
    const provisioning = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload.provisioning
      : null;
    const validShape = provisioning
      && typeof provisioning === 'object'
      && typeof provisioning.organizationId === 'string'
      && typeof provisioning.userId === 'string'
      && typeof provisioning.employeeId === 'string'
      && typeof provisioning.requestKey === 'string'
      && typeof provisioning.paperclipCompanyId === 'string';
    const validStatus = deferActivation
      ? (provisioning?.status === 'prepared' && ['paused', 'active'].includes(provisioning?.employeeStatus))
        || (provisioning?.status === 'completed' && provisioning?.employeeStatus === 'active')
      : provisioning?.status === 'completed' && provisioning?.employeeStatus === 'active';
    if (!validShape || !validStatus) {
      throw new ProvisioningClientError('provisioning-response-invalid', 'Resposta de provisionamento inválida.', { retryable: true });
    }
    return provisioning;
  };

  return {
    deriveOrganizationAdapterSecret(companyId) {
      return deriveOrganizationAdapterHmacSecret(secret, companyId);
    },
    prepare(input) {
      return send(input, { deferActivation: true });
    },
    provision(input) {
      return send(input, { deferActivation: false });
    },
  };
}
