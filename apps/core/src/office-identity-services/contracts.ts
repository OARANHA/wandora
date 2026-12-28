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
