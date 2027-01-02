import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import {
  DigitalEmployeeActivationError,
  OrganizationAdapterConflictError,
  OrganizationAdapterUnavailableError,
} from '../organization-adapter/contracts.js';
import type { OrganizationAdapterService } from '../organization-adapter/service.js';
import {
  HumanCompanyProfileError,
  normalizeCompanyProfileInput,
  type CompanyProfileInput,
} from '../supervision/human-company-profile.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const CATALOG_KEY = 'ana-commercial-v1';

export type Elus360ProvisioningErrorCode =
  | 'invalid-provisioning-request'
  | 'provisioning-conflict'
  | 'provisioning-unavailable'
  | 'provider-operation-uncertain';

export class Elus360ProvisioningError extends Error {
  constructor(
    readonly code: Elus360ProvisioningErrorCode,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'Elus360ProvisioningError';
  }
}

export type Elus360ProvisioningInput = {
  requestKey: string;
  paperclipCompanyId: string;
  supabaseUserId: string;
  profile: CompanyProfileInput;
  deferActivation?: boolean;
};

export type Elus360ProvisioningResult = {
  requestKey: string;
  organizationId: string;
  userId: string;
  employeeId: string;
  employeeStatus: 'active' | 'paused';
  paperclipCompanyId: string;
  status: 'completed' | 'prepared';
};

export type Elus360ProvisioningOrganizationAdapter = Pick<
  OrganizationAdapterService,
  'ensureCatalogEmployee' | 'activateCatalogEmployee'
>;

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function requiredString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function optionalString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : '';
}

function parseProfile(value: unknown): CompanyProfileInput {
  const raw = record(value);
  if (!raw) throw new Elus360ProvisioningError('invalid-provisioning-request', 400, 'Perfil da empresa inválido.');
  const allowed = new Set([
    'organizationDisplayName', 'entityType', 'legalName', 'taxId', 'responsibleName',
    'contactEmail', 'phone', 'postalCode', 'addressLine1', 'addressNumber',
    'addressComplement', 'district', 'city', 'stateCode', 'website', 'businessSegment',
    'timezone',
  ]);
  if (Object.keys(raw).some((key) => !allowed.has(key))) {
    throw new Elus360ProvisioningError('invalid-provisioning-request', 400, 'Perfil da empresa inválido.');
  }
  const entityType = raw.entityType;
  if (entityType !== 'pj' && entityType !== 'pf') {
    throw new Elus360ProvisioningError('invalid-provisioning-request', 400, 'Perfil da empresa inválido.');
  }
  const profile: CompanyProfileInput = {
    organizationDisplayName: requiredString(raw.organizationDisplayName),
    entityType,
    legalName: requiredString(raw.legalName),
    taxId: requiredString(raw.taxId),
    responsibleName: requiredString(raw.responsibleName),
    contactEmail: requiredString(raw.contactEmail),
    phone: requiredString(raw.phone),
    postalCode: requiredString(raw.postalCode),
    addressLine1: requiredString(raw.addressLine1),
    addressNumber: requiredString(raw.addressNumber),
    addressComplement: optionalString(raw.addressComplement),
    district: requiredString(raw.district),
    city: requiredString(raw.city),
    stateCode: requiredString(raw.stateCode),
    website: optionalString(raw.website),
    businessSegment: optionalString(raw.businessSegment),
    timezone: requiredString(raw.timezone),
  };
  try {
    return normalizeCompanyProfileInput(profile);
  } catch (error) {
    if (error instanceof HumanCompanyProfileError) {
      throw new Elus360ProvisioningError('invalid-provisioning-request', 400, 'Perfil da empresa inválido.');
    }
    throw error;
  }
}

function fingerprintOf(input: {
  paperclipCompanyId: string;
  supabaseUserId: string;
  profile: CompanyProfileInput;
}): string {
  return createHash('sha256')
    .update(JSON.stringify({
      contract: 'elus360-test-provisioning-v1',
      paperclipCompanyId: input.paperclipCompanyId,
      supabaseUserId: input.supabaseUserId,
      profile: {
        organizationDisplayName: input.profile.organizationDisplayName,
        entityType: input.profile.entityType,
        legalName: input.profile.legalName,
        taxId: input.profile.taxId,
        responsibleName: input.profile.responsibleName,
        contactEmail: input.profile.contactEmail,
        phone: input.profile.phone,
        postalCode: input.profile.postalCode,
        addressLine1: input.profile.addressLine1,
        addressNumber: input.profile.addressNumber,
        addressComplement: input.profile.addressComplement,
        district: input.profile.district,
        city: input.profile.city,
        stateCode: input.profile.stateCode,
        website: input.profile.website,
        businessSegment: input.profile.businessSegment,
        timezone: input.profile.timezone,
      },
    }))
    .digest('hex');
}

function databaseError(error: unknown): Elus360ProvisioningError {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('elus360_provisioning_idempotency_conflict')
    || message.includes('elus360_provisioning_binding_conflict')) {
    return new Elus360ProvisioningError('provisioning-conflict', 409, 'Provisionamento em conflito com estado existente.');
  }
  if (message.includes('customer_company_onboarding_identity_already_linked')) {
    return new Elus360ProvisioningError('provisioning-conflict', 409, 'Identidade já vinculada a outra empresa.');
  }
  if (message.includes('elus360_provisioning_invalid_input')
    || message.includes('elus360_provisioning_membership_invalid')
    || message.includes('elus360_provisioning_employee_invalid')
    || message.includes('customer_company_onboarding_invalid_input')
    || message.includes('organization_profile_invalid_input')) {
    return new Elus360ProvisioningError('invalid-provisioning-request', 400, 'Requisição de provisionamento inválida.');
  }
  return new Elus360ProvisioningError('provisioning-unavailable', 503, 'Provisionamento indisponível.');
}

export type Elus360ProvisioningRetryOptions = {
  activationAttempts?: number;
  activationDelayMs?: number;
  sleep?: (delayMs: number) => Promise<void>;
};

const DEFAULT_ACTIVATION_ATTEMPTS = 8;
const MAX_ACTIVATION_ATTEMPTS = 20;
const DEFAULT_ACTIVATION_DELAY_MS = 250;
const MAX_ACTIVATION_DELAY_MS = 2_000;

export class Elus360ProvisioningService {
  constructor(
    private readonly pool: Pool,
    private readonly organizationAdapter: Elus360ProvisioningOrganizationAdapter,
    private readonly retryOptions: Elus360ProvisioningRetryOptions = {},
  ) {}

  async provision(rawInput: Elus360ProvisioningInput): Promise<Elus360ProvisioningResult> {
    const requestKey = typeof rawInput?.requestKey === 'string' ? rawInput.requestKey.trim() : '';
    const paperclipCompanyId = typeof rawInput?.paperclipCompanyId === 'string'
      ? rawInput.paperclipCompanyId.trim().toLowerCase()
      : '';
    const supabaseUserId = typeof rawInput?.supabaseUserId === 'string'
      ? rawInput.supabaseUserId.trim().toLowerCase()
      : '';
    if (
      !REQUEST_KEY_RE.test(requestKey)
      || !UUID_RE.test(paperclipCompanyId)
      || !UUID_RE.test(supabaseUserId)
    ) {
      throw new Elus360ProvisioningError('invalid-provisioning-request', 400, 'Requisição de provisionamento inválida.');
    }
    if (rawInput?.deferActivation !== undefined && typeof rawInput.deferActivation !== 'boolean') {
      throw new Elus360ProvisioningError('invalid-provisioning-request', 400, 'Requisição de provisionamento inválida.');
    }
    const deferActivation = rawInput?.deferActivation === true;
    const profile = parseProfile(rawInput?.profile);
    const fingerprint = fingerprintOf({ paperclipCompanyId, supabaseUserId, profile });

    let prepared: {
      organizationId: string;
      userId: string;
      employeeId: string | null;
      status: string;
    };
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const onboarding = await client.query<{ organization_id: string; user_id: string }>(
        `SELECT organization_id::text AS organization_id, user_id::text AS user_id
           FROM wandora_private.complete_customer_company_onboarding_v1(
             $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,now()
           )`,
        [
          supabaseUserId,
          profile.organizationDisplayName,
          profile.entityType,
          profile.legalName,
          profile.taxId,
          profile.responsibleName,
          profile.contactEmail,
          profile.phone,
          profile.postalCode,
          profile.addressLine1,
          profile.addressNumber,
          profile.addressComplement,
          profile.district,
          profile.city,
          profile.stateCode,
          profile.website,
          profile.businessSegment,
          profile.timezone,
          `elus360-provision:${requestKey}`,
        ],
      );
      const organizationId = onboarding.rows[0]?.organization_id;
      const userId = onboarding.rows[0]?.user_id;
      if (!organizationId || !userId) {
        throw new Elus360ProvisioningError('provisioning-unavailable', 503, 'Provisionamento indisponível.');
      }
      const preparedResult = await client.query<{
        request_key: string;
        organization_id: string;
        user_id: string;
        employee_id: string | null;
        status: string;
      }>(
        `SELECT request_key, organization_id::text AS organization_id, user_id::text AS user_id,
                employee_id::text AS employee_id, status
           FROM wandora_private.prepare_elus360_provisioning_v1($1,$2,$3,$4,$5)`,
        [requestKey, fingerprint, organizationId, userId, paperclipCompanyId],
      );
      const row = preparedResult.rows[0];
      if (!row) {
        throw new Elus360ProvisioningError('provisioning-unavailable', 503, 'Provisionamento indisponível.');
      }
      await client.query('COMMIT');
      prepared = {
        organizationId: row.organization_id,
        userId: row.user_id,
        employeeId: row.employee_id,
        status: row.status,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof Elus360ProvisioningError) throw error;
      throw databaseError(error);
    } finally {
      client.release();
    }

    if (prepared.status === 'completed' && prepared.employeeId) {
      return {
        requestKey,
        organizationId: prepared.organizationId,
        userId: prepared.userId,
        employeeId: prepared.employeeId,
        employeeStatus: 'active',
        paperclipCompanyId,
        status: 'completed',
      };
    }

    let employeeId = prepared.employeeId;
    let employeeStatus: 'active' | 'paused' | undefined;
    const requestedAttempts = Math.trunc(this.retryOptions.activationAttempts ?? DEFAULT_ACTIVATION_ATTEMPTS);
    const activationAttempts = Number.isFinite(requestedAttempts)
      ? Math.min(MAX_ACTIVATION_ATTEMPTS, Math.max(1, requestedAttempts))
      : DEFAULT_ACTIVATION_ATTEMPTS;
    const requestedDelayMs = Math.trunc(this.retryOptions.activationDelayMs ?? DEFAULT_ACTIVATION_DELAY_MS);
    const activationDelayMs = Number.isFinite(requestedDelayMs)
      ? Math.min(MAX_ACTIVATION_DELAY_MS, Math.max(0, requestedDelayMs))
      : DEFAULT_ACTIVATION_DELAY_MS;
    const sleep = this.retryOptions.sleep ?? ((delayMs: number) => new Promise<void>((resolve) => {
      setTimeout(resolve, delayMs);
    }));
    for (let attempt = 1; ; attempt += 1) {
      try {
        const ensured = await this.organizationAdapter.ensureCatalogEmployee({
          organizationId: prepared.organizationId,
          actorUserId: prepared.userId,
          catalogKey: CATALOG_KEY,
          idempotencyKey: `elus360-provision:${requestKey}`,
        });
        employeeId = ensured.id;
        if (deferActivation) {
          employeeStatus = ensured.status;
          break;
        }
        if (ensured.status === 'active') {
          employeeStatus = 'active';
        } else {
          const activated = await this.organizationAdapter.activateCatalogEmployee({
            organizationId: prepared.organizationId,
            actorUserId: prepared.userId,
            employeeId: ensured.id,
          });
          employeeId = activated.id;
          employeeStatus = activated.status;
        }
        break;
      } catch (error) {
        if (error instanceof DigitalEmployeeActivationError
          && error.code === 'provider-activation-uncertain'
          && attempt < activationAttempts) {
          if (activationDelayMs > 0) await sleep(activationDelayMs);
          continue;
        }
        if (error instanceof OrganizationAdapterConflictError) {
          throw new Elus360ProvisioningError('provisioning-conflict', 409, 'Vínculo da Ana em conflito com estado existente.');
        }
        if (error instanceof OrganizationAdapterUnavailableError) {
          if (error.code === 'provider-operation-uncertain') {
            throw new Elus360ProvisioningError('provider-operation-uncertain', 503, 'Reconciliação da Ana incerta; repetir a mesma requisição.');
          }
          throw new Elus360ProvisioningError('provisioning-unavailable', 503, 'Organização sem vínculo configurado para a Ana.');
        }
        if (error instanceof DigitalEmployeeActivationError) {
          if (error.code === 'provider-activation-uncertain') {
            throw new Elus360ProvisioningError('provider-operation-uncertain', 503, 'Ativação da Ana incerta; repetir a mesma requisição.');
          }
          throw new Elus360ProvisioningError('provisioning-conflict', 409, 'Ana não pôde ser ativada neste estado.');
        }
        throw new Elus360ProvisioningError('provisioning-unavailable', 503, 'Provisionamento indisponível.');
      }
    }
    if (!employeeId || !employeeStatus || (!deferActivation && employeeStatus !== 'active')) {
      throw new Elus360ProvisioningError('provisioning-unavailable', 503, 'Ana não ficou pronta no provisionamento.');
    }
    if (deferActivation) {
      return {
        requestKey,
        organizationId: prepared.organizationId,
        userId: prepared.userId,
        employeeId,
        employeeStatus,
        paperclipCompanyId,
        status: 'prepared',
      };
    }

    try {
      const finalized = await this.pool.query<{
        request_key: string;
        organization_id: string;
        user_id: string;
        employee_id: string;
        status: string;
      }>(
        `SELECT request_key, organization_id::text AS organization_id, user_id::text AS user_id,
                employee_id::text AS employee_id, status
           FROM wandora_private.finalize_elus360_provisioning_v1($1,$2)`,
        [requestKey, employeeId],
      );
      const row = finalized.rows[0];
      if (!row || row.status !== 'completed' || row.employee_id !== employeeId) {
        throw new Elus360ProvisioningError('provisioning-unavailable', 503, 'Confirmação final do provisionamento indisponível.');
      }
      return {
        requestKey: row.request_key,
        organizationId: row.organization_id,
        userId: row.user_id,
        employeeId: row.employee_id,
        employeeStatus: 'active',
        paperclipCompanyId,
        status: 'completed',
      };
    } catch (error) {
      if (error instanceof Elus360ProvisioningError) throw error;
      throw databaseError(error);
    }
  }
}
