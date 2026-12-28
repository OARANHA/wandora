/**
 * Read-only identity services projection for the Office identity sheet
 * (ADRs 0437, 0438, 0440, follow-up slice).
 *
 * Phase 1 only carries simulated state: addresses under the reserved
 * `simulado.wandora.invalid` domain and a boolean-like simulated channel
 * state. No phone number, credential, provider reference, mailbox content or
 * PII ever crosses this contract. Real mailboxes, bindings and sends are out
 * of scope and always reported as not configured.
 */

export const OFFICE_IDENTITY_SIMULATED_DOMAIN = 'simulado.wandora.invalid';

export const OFFICE_IDENTITY_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const OFFICE_IDENTITY_SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
export const OFFICE_IDENTITY_SAFE_CATALOG_KEY_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;
export const OFFICE_IDENTITY_SAFE_LOCAL_PART_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/;
export const OFFICE_IDENTITY_SIMULATED_ADDRESS_RE = new RegExp(
  `^[a-z0-9][a-z0-9._-]{0,63}@${OFFICE_IDENTITY_SIMULATED_DOMAIN.replace(/\./g, '\\.')}$`,
);

export function isOfficeIdentitySimulatedAddress(value: unknown): value is string {
  if (typeof value !== 'string' || !OFFICE_IDENTITY_SIMULATED_ADDRESS_RE.test(value)) return false;
  const localPart = value.slice(0, value.indexOf('@'));
  return OFFICE_IDENTITY_SAFE_LOCAL_PART_RE.test(localPart);
}

export type OfficeIdentityMailboxState = 'not-configured' | 'simulated';
export type OfficeIdentityOwnerChannelState = 'not-configured' | 'simulated';

export type OfficeIdentityMailboxProjection = {
  /** Core digital employee id; the Office maps it to its own agent entry. */
  employeeId: string;
  /** Hired catalog key, used only for the internal company agent mapping. */
  catalogKey: string;
  address: string;
};

export type OfficeIdentityOrganizationProjection = {
  /** Paperclip company reference previously bound to this Wandora organization. */
  providerCompanyRef: string;
  employeeMailbox: {
    state: OfficeIdentityMailboxState;
    mailboxes: OfficeIdentityMailboxProjection[];
  };
  ownerWhatsappChannel: {
    state: OfficeIdentityOwnerChannelState;
  };
};

export type OfficeIdentityServicesProjection = {
  generatedAt: string;
  organizations: OfficeIdentityOrganizationProjection[];
};

export type IdentityServicesMailboxSource = {
  listSimulatedMailboxes(): Array<{
    organizationId: string;
    employeeId: string;
    address: string;
    status: string;
  }>;
};

export type IdentityServicesOwnerChannelSource = {
  listActiveSimulatedOrganizationIds(): string[];
};

export type IdentityServicesOrganizationScope = {
  providerCompanyRef: string;
  catalogKeysByEmployee: Record<string, string>;
};

export type IdentityServicesScopeRepository = {
  /** Scoped, read-only resolution of the company ref and hired catalog keys. */
  resolveOrganizationScope(organizationId: string): Promise<IdentityServicesOrganizationScope | null>;
};
