import type { Pool, PoolClient } from 'pg';
import {
  HumanAccessError,
  type HumanSupervisionReadService,
} from './human-read.js';

export type OfficeConnectionState = 'connected' | 'not-configured' | 'simulated' | 'unavailable';

export type OwnerOfficeConnection = {
  state: OfficeConnectionState;
};

export type OwnerOfficeConnectionsSnapshot = {
  company: {
    id: string;
    name: string;
    role: 'owner' | 'admin' | 'member';
  };
  whatsapp: OwnerOfficeConnection;
  email: OwnerOfficeConnection;
  personalAssistant: OwnerOfficeConnection;
  otherApps: OwnerOfficeConnection;
};

/**
 * Read-only projection for the owner's "Meu Escritório" page. Every read runs
 * inside a scoped READ ONLY transaction bound to one organization and requires
 * an active membership for that exact organization. There are no writes, no
 * OAuth, no provider calls, no credentials and no real connections: each card
 * only reports the honest state derived from existing Core configuration.
 *
 * - whatsapp reports `simulated` only when the phase 1 owner WhatsApp channel
 *   is explicitly configured with the simulated provider; otherwise it fails
 *   closed as `not-configured`.
 * - email, personalAssistant and otherApps have no canonical connection
 *   source yet, so they always report `not-configured`. `connected` is reserved
 *   in the contract for a future reviewed provider and is never invented here.
 */
export class HumanOfficeConnectionsReadService {
  constructor(
    private readonly pool: Pool,
    private readonly humanRead: HumanSupervisionReadService,
    private readonly ownerWhatsappSimulated = false,
    private readonly whatsappStateProvider?: (organizationId: string) => Promise<OfficeConnectionState | null>,
  ) {}

  async getOfficeConnections(
    authorization: string | undefined,
    organizationId: string,
  ): Promise<OwnerOfficeConnectionsSnapshot> {
    const session = await this.humanRead.getSessionContext(authorization);
    const membership = session.organizations.find((item) => item.id === organizationId);
    if (!membership) throw new HumanAccessError('forbidden', 'Organization access is not allowed.');

    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await client.query(`SELECT set_config('wandora.organization_id', $1, true)`, [organizationId]);

      const activeMembership = await client.query<{ role: 'owner' | 'admin' | 'member' }>(
        `SELECT m.role::text AS role
           FROM wandora.memberships m
           JOIN wandora.organizations o ON o.id = m.organization_id
          WHERE m.organization_id = $1
            AND m.user_id = $2
            AND m.status = 'active'
            AND o.status = 'active'
          LIMIT 1`,
        [organizationId, session.user.id],
      );
      const role = activeMembership.rows[0]?.role;
      if (!role || !['owner', 'admin', 'member'].includes(role)) {
        throw new HumanAccessError('forbidden', 'Organization access is not allowed.');
      }

      await client.query('COMMIT');
      let whatsappState: OfficeConnectionState = this.ownerWhatsappSimulated
        ? 'simulated'
        : 'not-configured';
      if (this.whatsappStateProvider) {
        try {
          const confirmed = await this.whatsappStateProvider(organizationId);
          if (confirmed) whatsappState = confirmed;
        } catch {
          whatsappState = 'unavailable';
        }
      }
      return {
        company: {
          id: membership.id,
          name: membership.name,
          role,
        },
        whatsapp: { state: whatsappState },
        email: { state: 'not-configured' },
        personalAssistant: { state: 'not-configured' },
        otherApps: { state: 'not-configured' },
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
