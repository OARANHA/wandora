import {
  OFFICE_IDENTITY_SAFE_CATALOG_KEY_RE,
  OFFICE_IDENTITY_SAFE_ID_RE,
  OFFICE_IDENTITY_UUID_RE,
  isOfficeIdentitySimulatedAddress,
  type IdentityServicesMailboxSource,
  type IdentityServicesOrganizationScope,
  type IdentityServicesOwnerChannelSource,
  type IdentityServicesScopeRepository,
  type OfficeIdentityMailboxProjection,
  type OfficeIdentityOrganizationProjection,
  type OfficeIdentityServicesProjection,
} from './contracts.js';

const MAX_MAILBOXES_PER_ORGANIZATION = 50;

export type OfficeIdentityServicesProjectionService = {
  build(): Promise<OfficeIdentityServicesProjection>;
};

export function createOfficeIdentityServicesProjectionService(deps: {
  mailboxSource: IdentityServicesMailboxSource;
  ownerChannelSource: IdentityServicesOwnerChannelSource;
  scopeRepository: IdentityServicesScopeRepository;
  now?: () => string;
}): OfficeIdentityServicesProjectionService {
  const now = deps.now ?? (() => new Date().toISOString());

  return {
    async build(): Promise<OfficeIdentityServicesProjection> {
      const mailboxesByOrganization = new Map<string, Array<{
        employeeId: string;
        address: string;
      }>>();

      for (const mailbox of deps.mailboxSource.listSimulatedMailboxes()) {
        if (!mailbox || mailbox.status !== 'simulated') continue;
        if (typeof mailbox.organizationId !== 'string' || !OFFICE_IDENTITY_UUID_RE.test(mailbox.organizationId)) continue;
        if (typeof mailbox.employeeId !== 'string' || !OFFICE_IDENTITY_SAFE_ID_RE.test(mailbox.employeeId)) continue;
        if (!isOfficeIdentitySimulatedAddress(mailbox.address)) continue;
        const list = mailboxesByOrganization.get(mailbox.organizationId) ?? [];
        if (list.length >= MAX_MAILBOXES_PER_ORGANIZATION) continue;
        if (list.some((entry) => entry.employeeId === mailbox.employeeId || entry.address === mailbox.address)) continue;
        list.push({ employeeId: mailbox.employeeId, address: mailbox.address });
        mailboxesByOrganization.set(mailbox.organizationId, list);
      }

      const ownerOrganizations = new Set<string>();
      for (const organizationId of deps.ownerChannelSource.listActiveSimulatedOrganizationIds()) {
        if (typeof organizationId === 'string' && OFFICE_IDENTITY_UUID_RE.test(organizationId)) {
          ownerOrganizations.add(organizationId);
        }
      }

      const organizationIds = [...new Set([
        ...mailboxesByOrganization.keys(),
        ...ownerOrganizations,
      ])].sort();

      const organizations: OfficeIdentityOrganizationProjection[] = [];
      for (const organizationId of organizationIds) {
        let scope: IdentityServicesOrganizationScope | null = null;
        try {
          scope = await deps.scopeRepository.resolveOrganizationScope(organizationId);
        } catch {
          scope = null;
        }
        if (!scope || typeof scope.providerCompanyRef !== 'string' || !OFFICE_IDENTITY_SAFE_ID_RE.test(scope.providerCompanyRef)) {
          continue;
        }
        const catalogKeys = scope.catalogKeysByEmployee && typeof scope.catalogKeysByEmployee === 'object'
          ? scope.catalogKeysByEmployee
          : {};

        const mailboxes: OfficeIdentityMailboxProjection[] = [];
        const seenCatalogKeys = new Set<string>();
        for (const mailbox of mailboxesByOrganization.get(organizationId) ?? []) {
          const catalogKey = catalogKeys[mailbox.employeeId];
          // Without a unique hired catalog key the mailbox cannot be mapped to
          // a company agent; fail closed instead of guessing by name or role.
          if (typeof catalogKey !== 'string' || !OFFICE_IDENTITY_SAFE_CATALOG_KEY_RE.test(catalogKey)) continue;
          if (seenCatalogKeys.has(catalogKey)) continue;
          seenCatalogKeys.add(catalogKey);
          mailboxes.push({
            employeeId: mailbox.employeeId,
            catalogKey,
            address: mailbox.address,
          });
        }

        const ownerSimulated = ownerOrganizations.has(organizationId);
        if (mailboxes.length === 0 && !ownerSimulated) continue;

        organizations.push({
          providerCompanyRef: scope.providerCompanyRef,
          employeeMailbox: {
            state: mailboxes.length > 0 ? 'simulated' : 'not-configured',
            mailboxes,
          },
          ownerWhatsappChannel: {
            state: ownerSimulated ? 'simulated' : 'not-configured',
          },
        });
      }

      return {
        generatedAt: now(),
        organizations,
      };
    },
  };
}
