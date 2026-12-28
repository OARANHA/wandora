import {
  OFFICE_IDENTITY_SIMULATED_DOMAIN,
  type IdentityServicesMailboxSource,
  type IdentityServicesOrganizationScope,
  type IdentityServicesOwnerChannelSource,
  type IdentityServicesScopeRepository,
  type OfficeIdentityMailboxProjection,
  type OfficeIdentityOrganizationProjection,
  type OfficeIdentityServicesProjection,
} from './contracts.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_CATALOG_KEY = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const SAFE_LOCAL_PART = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const SIMULATED_ADDRESS_RE = new RegExp(`^[a-z0-9][a-z0-9._-]{0,63}@${OFFICE_IDENTITY_SIMULATED_DOMAIN.replace(/\./g, '\\.')}$`);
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
        if (typeof mailbox.organizationId !== 'string' || !UUID_RE.test(mailbox.organizationId)) continue;
        if (typeof mailbox.employeeId !== 'string' || !SAFE_ID.test(mailbox.employeeId)) continue;
        if (typeof mailbox.address !== 'string' || !SIMULATED_ADDRESS_RE.test(mailbox.address)) continue;
        const localPart = mailbox.address.slice(0, mailbox.address.indexOf('@'));
        if (!SAFE_LOCAL_PART.test(localPart)) continue;
        const list = mailboxesByOrganization.get(mailbox.organizationId) ?? [];
        if (list.length >= MAX_MAILBOXES_PER_ORGANIZATION) continue;
        if (list.some((entry) => entry.employeeId === mailbox.employeeId || entry.address === mailbox.address)) continue;
        list.push({ employeeId: mailbox.employeeId, address: mailbox.address });
        mailboxesByOrganization.set(mailbox.organizationId, list);
      }

      const ownerOrganizations = new Set<string>();
      for (const organizationId of deps.ownerChannelSource.listActiveSimulatedOrganizationIds()) {
        if (typeof organizationId === 'string' && UUID_RE.test(organizationId)) {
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
        if (!scope || typeof scope.providerCompanyRef !== 'string' || !SAFE_ID.test(scope.providerCompanyRef)) {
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
          if (typeof catalogKey !== 'string' || !SAFE_CATALOG_KEY.test(catalogKey)) continue;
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
