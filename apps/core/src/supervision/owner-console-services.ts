import {
  createEmployeeMailboxAdapterFromEnv,
} from '../employee-mailbox/adapter.js';
import {
  OFFICE_IDENTITY_SAFE_ID_RE,
  OFFICE_IDENTITY_UUID_RE,
  isOfficeIdentitySimulatedAddress,
  type IdentityServicesMailboxSource,
  type IdentityServicesOwnerChannelSource,
} from '../office-identity-services/contracts.js';
import {
  createOwnerWhatsappChannelAdapterFromEnv,
} from '../owner-whatsapp-channel/adapter.js';

/**
 * Read-only services projection for the owner console ("Minha funcionária").
 *
 * It reuses the same phase-1 simulated sources already projected to the
 * Office (employee mailbox and owner WhatsApp channel). Only states
 * `not-configured`, `simulated` and `unavailable` exist; a real mailbox,
 * binding or send can never be reported. Any malformed source, duplicate
 * address, real domain, missing scope or thrown error fails closed. No
 * phone number, user id, credential or provider reference crosses this
 * contract.
 */
export type OwnerConsoleServiceState = 'not-configured' | 'simulated' | 'unavailable';

export type OwnerConsoleEmployeeMailbox = {
  state: OwnerConsoleServiceState;
  address: string | null;
};

export type OwnerConsoleOwnerWhatsappChannel = {
  state: OwnerConsoleServiceState;
};

export type OwnerConsoleIdentityServices = {
  mailboxes: Map<string, OwnerConsoleEmployeeMailbox>;
  ownerWhatsappChannel: OwnerConsoleOwnerWhatsappChannel;
};

export interface OwnerConsoleServicesProjection {
  resolve(
    organizationId: string,
    employeeIds: string[],
  ): Promise<OwnerConsoleIdentityServices>;
}

export function isOwnerConsoleServiceState(value: unknown): value is OwnerConsoleServiceState {
  return value === 'not-configured' || value === 'simulated' || value === 'unavailable';
}

const unavailableMailbox = (): OwnerConsoleEmployeeMailbox => ({
  state: 'unavailable',
  address: null,
});

const notConfiguredMailbox = (): OwnerConsoleEmployeeMailbox => ({
  state: 'not-configured',
  address: null,
});

function unavailableForEmployees(
  employeeIds: string[],
  channelState: OwnerConsoleServiceState,
): OwnerConsoleIdentityServices {
  return {
    mailboxes: new Map(employeeIds.map((employeeId) => [employeeId, unavailableMailbox()])),
    ownerWhatsappChannel: { state: channelState },
  };
}

export function createOwnerConsoleServicesProjection(sources: {
  mailboxSource: IdentityServicesMailboxSource;
  ownerChannelSource: IdentityServicesOwnerChannelSource;
}): OwnerConsoleServicesProjection {
  return {
    async resolve(
      organizationId: string,
      employeeIds: string[],
    ): Promise<OwnerConsoleIdentityServices> {
      if (
        typeof organizationId !== 'string'
        || !OFFICE_IDENTITY_UUID_RE.test(organizationId)
        || !Array.isArray(employeeIds)
      ) {
        return unavailableForEmployees([], 'unavailable');
      }
      const validEmployeeIds = employeeIds.filter(
        (employeeId): employeeId is string =>
          typeof employeeId === 'string' && OFFICE_IDENTITY_SAFE_ID_RE.test(employeeId),
      );
      const employeeSet = new Set(validEmployeeIds);
      const mailboxes = new Map<string, OwnerConsoleEmployeeMailbox>();
      for (const employeeId of validEmployeeIds) mailboxes.set(employeeId, notConfiguredMailbox());

      let ownerWhatsappChannel: OwnerConsoleOwnerWhatsappChannel = { state: 'not-configured' };

      try {
        const raw = sources.mailboxSource.listSimulatedMailboxes();
        if (!Array.isArray(raw)) {
          for (const employeeId of validEmployeeIds) mailboxes.set(employeeId, unavailableMailbox());
        } else {
          const addressesByEmployee = new Map<string, Set<string>>();
          const malformedEmployees = new Set<string>();
          for (const entry of raw) {
            if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
            const record = entry as Record<string, unknown>;
            if (record.organizationId !== organizationId) continue;
            if (typeof record.employeeId !== 'string' || !employeeSet.has(record.employeeId)) continue;
            const employeeId = record.employeeId;
            const valid = record.status === 'simulated'
              && typeof record.address === 'string'
              && isOfficeIdentitySimulatedAddress(record.address);
            if (!valid) {
              malformedEmployees.add(employeeId);
              continue;
            }
            const addresses = addressesByEmployee.get(employeeId) ?? new Set<string>();
            addresses.add(record.address as string);
            addressesByEmployee.set(employeeId, addresses);
          }
          for (const employeeId of validEmployeeIds) {
            if (malformedEmployees.has(employeeId)) {
              mailboxes.set(employeeId, unavailableMailbox());
              continue;
            }
            const addresses = addressesByEmployee.get(employeeId);
            if (!addresses || addresses.size === 0) {
              mailboxes.set(employeeId, notConfiguredMailbox());
              continue;
            }
            if (addresses.size !== 1) {
              mailboxes.set(employeeId, unavailableMailbox());
              continue;
            }
            const address = [...addresses][0];
            mailboxes.set(
              employeeId,
              address ? { state: 'simulated', address } : unavailableMailbox(),
            );
          }
        }
      } catch {
        for (const employeeId of validEmployeeIds) mailboxes.set(employeeId, unavailableMailbox());
      }

      try {
        const raw = sources.ownerChannelSource.listActiveSimulatedOrganizationIds();
        if (!Array.isArray(raw)) {
          ownerWhatsappChannel = { state: 'unavailable' };
        } else if (raw.some((value) => typeof value !== 'string')) {
          ownerWhatsappChannel = { state: 'unavailable' };
        } else {
          ownerWhatsappChannel = raw.includes(organizationId)
            ? { state: 'simulated' }
            : { state: 'not-configured' };
        }
      } catch {
        ownerWhatsappChannel = { state: 'unavailable' };
      }

      return { mailboxes, ownerWhatsappChannel };
    },
  };
}

/**
 * Builds the projection from the same explicit opt-in phase-1 adapters used by
 * the Office projection. Missing configuration resolves to a disabled adapter
 * (not-configured). Invalid configuration fails closed to `unavailable`
 * instead of throwing at startup or inventing a service state.
 */
export function createOwnerConsoleServicesProjectionFromEnv(
  env: NodeJS.ProcessEnv,
): OwnerConsoleServicesProjection {
  try {
    const mailboxSource = createEmployeeMailboxAdapterFromEnv(env, { audit: () => {} });
    const ownerChannelSource = createOwnerWhatsappChannelAdapterFromEnv(env, { audit: () => {} });
    return createOwnerConsoleServicesProjection({ mailboxSource, ownerChannelSource });
  } catch {
    return {
      async resolve(_organizationId: string, employeeIds: string[]) {
        const valid = Array.isArray(employeeIds)
          ? employeeIds.filter((id) => typeof id === 'string' && OFFICE_IDENTITY_SAFE_ID_RE.test(id))
          : [];
        return unavailableForEmployees(valid, 'unavailable');
      },
    };
  }
}
