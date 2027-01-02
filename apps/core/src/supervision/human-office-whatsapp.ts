import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  OFFICE_WHATSAPP_RISK_VERSION,
  OfficeWhatsappError,
  isValidChannelRef,
  type Elus360WhatsappStatus,
  type OfficeWhatsappProvider,
} from '../elus360-whatsapp/client.js';
import {
  HumanAccessError,
  type HumanSupervisionReadService,
} from './human-read.js';
import type { OfficeConnectionState } from './human-office-connections.js';

export type OfficeWhatsappServiceErrorCode =
  | 'invalid-request'
  | 'risk-not-acknowledged'
  | 'forbidden'
  | 'not-configured'
  | 'credential-unavailable'
  | 'provider-unavailable'
  | 'qr-not-ready'
  | 'store-unavailable';

export class OfficeWhatsappServiceError extends Error {
  constructor(
    readonly code: OfficeWhatsappServiceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'OfficeWhatsappServiceError';
  }
}

export type OfficeWhatsappBinding = {
  providerChannelRef: string | null;
  connectedAt: string;
  connectedByUserId: string;
  revokedAt: string | null;
  revokeReason: 'owner' | 'provider-disconnected' | null;
};

export type OfficeWhatsappMembershipRole = 'owner' | 'admin' | 'member';

export type OfficeWhatsappStore = {
  getActiveMembershipRole(
    organizationId: string,
    userId: string,
  ): Promise<OfficeWhatsappMembershipRole | null>;
  getBinding(organizationId: string): Promise<OfficeWhatsappBinding | null>;
  auditConnectRequested(input: {
    organizationId: string;
    actorUserId: string;
    riskVersion: string;
    correlationId: string;
    occurredAt: string;
  }): Promise<void>;
  recordBinding(input: {
    organizationId: string;
    actorUserId: string;
    providerChannelRef: string | null;
    correlationId: string;
    occurredAt: string;
  }): Promise<{ binding: OfficeWhatsappBinding; inserted: boolean }>;
  revokeBinding(input: {
    organizationId: string;
    actorUserId: string;
    reason: 'owner' | 'provider-disconnected';
    correlationId: string;
    occurredAt: string;
  }): Promise<boolean>;
};

export type OfficeWhatsappStatusView = {
  organizationId: string;
  realAvailable: boolean;
  state: 'connected' | 'pending' | 'not-started' | 'disconnected' | 'not-configured' | 'unavailable';
  providerStatus: Elus360WhatsappStatus | null;
  qrAvailable: boolean;
  binding: {
    connectedAt: string;
    connectedByUserId: string;
  } | null;
};

export type OfficeWhatsappRevokeView = {
  organizationId: string;
  state: 'disconnected';
  providerConfirmed: boolean;
};

export type OfficeWhatsappStartRequest =
  | { ok: true; riskVersion: string }
  | { ok: false; code: 'invalid-request' | 'risk-not-acknowledged' };

export function parseOfficeWhatsappStartRequest(rawBody: string | undefined): OfficeWhatsappStartRequest {
  if (!rawBody || rawBody.length > 1_024) return { ok: false, code: 'invalid-request' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody) as unknown;
  } catch {
    return { ok: false, code: 'invalid-request' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, code: 'invalid-request' };
  }
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record);
  if (
    keys.length !== 2
    || !keys.includes('riskAcknowledged')
    || !keys.includes('riskVersion')
    || typeof record.riskAcknowledged !== 'boolean'
    || typeof record.riskVersion !== 'string'
    || record.riskVersion.length > 64
  ) {
    return { ok: false, code: 'invalid-request' };
  }
  if (record.riskAcknowledged !== true || record.riskVersion !== OFFICE_WHATSAPP_RISK_VERSION) {
    return { ok: false, code: 'risk-not-acknowledged' };
  }
  return { ok: true, riskVersion: record.riskVersion };
}

function toIso(value: unknown): string | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
  }
  return null;
}

function mapBindingRow(row: {
  provider_channel_ref?: unknown;
  connected_at?: unknown;
  connected_by_user_id?: unknown;
  revoked_at?: unknown;
  revoke_reason?: unknown;
}): OfficeWhatsappBinding {
  const connectedAt = toIso(row.connected_at);
  const connectedBy = typeof row.connected_by_user_id === 'string'
    ? row.connected_by_user_id
    : '';
  const revokedAt = row.revoked_at == null ? null : toIso(row.revoked_at);
  const reason = row.revoke_reason == null
    ? null
    : row.revoke_reason === 'owner' || row.revoke_reason === 'provider-disconnected'
      ? row.revoke_reason
      : null;
  if (
    !connectedAt
    || !connectedBy
    || (row.provider_channel_ref != null && typeof row.provider_channel_ref !== 'string')
    || (row.revoked_at != null && !revokedAt)
    || (row.revoke_reason != null && !reason)
  ) {
    throw new OfficeWhatsappServiceError('store-unavailable', 'The WhatsApp binding could not be read safely.');
  }
  return {
    providerChannelRef: typeof row.provider_channel_ref === 'string' ? row.provider_channel_ref : null,
    connectedAt,
    connectedByUserId: connectedBy,
    revokedAt,
    revokeReason: reason,
  };
}

function mapDatabaseError(error: unknown): never {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('office_whatsapp_mutation_forbidden') || message.includes('office_whatsapp_tenant_mismatch')) {
    throw new OfficeWhatsappServiceError('forbidden', 'Organization access is not allowed.');
  }
  if (message.includes('office_whatsapp_invalid_input')) {
    throw new OfficeWhatsappServiceError('invalid-request', 'The WhatsApp request is invalid.');
  }
  if (error instanceof OfficeWhatsappServiceError) throw error;
  throw new OfficeWhatsappServiceError('store-unavailable', 'The WhatsApp connection store is unavailable.');
}

export class PostgresOfficeWhatsappStore implements OfficeWhatsappStore {
  constructor(private readonly pool: Pool) {}

  private async withScopedRead<T>(organizationId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await client.query(`SELECT set_config('wandora.organization_id', $1, true)`, [organizationId]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      mapDatabaseError(error);
    } finally {
      client.release();
    }
  }

  private async withScopedWrite<T>(organizationId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('wandora.organization_id', $1, true)`, [organizationId]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      mapDatabaseError(error);
    } finally {
      client.release();
    }
  }

  async getActiveMembershipRole(
    organizationId: string,
    userId: string,
  ): Promise<OfficeWhatsappMembershipRole | null> {
    return this.withScopedRead(organizationId, async (client) => {
      const result = await client.query<{ role: OfficeWhatsappMembershipRole }>(
        `SELECT m.role::text AS role
           FROM wandora.memberships m
           JOIN wandora.organizations o ON o.id = m.organization_id
          WHERE m.organization_id = $1
            AND m.user_id = $2
            AND m.status = 'active'
            AND o.status = 'active'
          LIMIT 1`,
        [organizationId, userId],
      );
      const role = result.rows[0]?.role;
      return role === 'owner' || role === 'admin' || role === 'member' ? role : null;
    });
  }

  async getBinding(organizationId: string): Promise<OfficeWhatsappBinding | null> {
    return this.withScopedRead(organizationId, async (client) => {
      const result = await client.query(
        `SELECT provider_channel_ref,
                connected_at,
                connected_by_user_id::text AS connected_by_user_id,
                revoked_at,
                revoke_reason
           FROM wandora.office_whatsapp_connections
          WHERE organization_id = $1
          LIMIT 1`,
        [organizationId],
      );
      const row = result.rows[0];
      return row ? mapBindingRow(row as Record<string, unknown>) : null;
    });
  }

  async auditConnectRequested(input: {
    organizationId: string;
    actorUserId: string;
    riskVersion: string;
    correlationId: string;
    occurredAt: string;
  }): Promise<void> {
    await this.withScopedWrite(input.organizationId, async (client) => {
      await client.query(
        `SELECT wandora_private.audit_office_whatsapp_connect_requested_v1($1, $2, $3, $4, $5)`,
        [input.organizationId, input.actorUserId, input.riskVersion, input.correlationId, input.occurredAt],
      );
    });
  }

  async recordBinding(input: {
    organizationId: string;
    actorUserId: string;
    providerChannelRef: string | null;
    correlationId: string;
    occurredAt: string;
  }): Promise<{ binding: OfficeWhatsappBinding; inserted: boolean }> {
    return this.withScopedWrite(input.organizationId, async (client) => {
      if (!isValidChannelRef(input.providerChannelRef)) {
        throw new OfficeWhatsappServiceError('invalid-request', 'The provider channel reference is invalid.');
      }
      const result = await client.query<{
        provider_channel_ref: string | null;
        connected_at: Date | string;
        connected_by_user_id: string;
        inserted: boolean;
      }>(
        `SELECT provider_channel_ref,
                connected_at,
                connected_by_user_id::text AS connected_by_user_id,
                inserted
           FROM wandora_private.record_office_whatsapp_connection_v1($1, $2, $3, $4, $5)`,
        [
          input.organizationId,
          input.actorUserId,
          input.providerChannelRef,
          input.correlationId,
          input.occurredAt,
        ],
      );
      const row = result.rows[0];
      if (!row) {
        throw new OfficeWhatsappServiceError('store-unavailable', 'The WhatsApp binding was not persisted.');
      }
      const mapped = mapBindingRow({
        provider_channel_ref: row.provider_channel_ref,
        connected_at: row.connected_at,
        connected_by_user_id: row.connected_by_user_id,
        revoked_at: null,
        revoke_reason: null,
      });
      return { binding: mapped, inserted: row.inserted === true };
    });
  }

  async revokeBinding(input: {
    organizationId: string;
    actorUserId: string;
    reason: 'owner' | 'provider-disconnected';
    correlationId: string;
    occurredAt: string;
  }): Promise<boolean> {
    return this.withScopedWrite(input.organizationId, async (client) => {
      const result = await client.query<{ revoked: boolean }>(
        `SELECT wandora_private.revoke_office_whatsapp_connection_v1($1, $2, $3, $4, $5) AS revoked`,
        [
          input.organizationId,
          input.actorUserId,
          input.reason,
          input.correlationId,
          input.occurredAt,
        ],
      );
      return result.rows[0]?.revoked === true;
    });
  }
}

export class OfficeWhatsappConnectionService {
  constructor(
    private readonly humanRead: HumanSupervisionReadService,
    private readonly store: OfficeWhatsappStore,
    private readonly provider?: OfficeWhatsappProvider,
  ) {}

  private async authorize(
    authorization: string | undefined,
    organizationId: string,
    requireManager: boolean,
  ): Promise<{ userId: string; role: OfficeWhatsappMembershipRole }> {
    const session = await this.humanRead.getSessionContext(authorization);
    const membership = session.organizations.find((item) => item.id === organizationId);
    if (!membership) {
      throw new HumanAccessError('forbidden', 'Organization access is not allowed.');
    }
    const role = await this.store.getActiveMembershipRole(organizationId, session.user.id);
    if (!role) {
      throw new HumanAccessError('forbidden', 'Organization access is not allowed.');
    }
    if (requireManager && role !== 'owner' && role !== 'admin') {
      throw new OfficeWhatsappServiceError('forbidden', 'Only owners and admins can manage the WhatsApp connection.');
    }
    return { userId: session.user.id, role };
  }

  private async recordConfirmedBinding(
    organizationId: string,
    actorUserId: string,
    providerChannelRef: string | null,
  ): Promise<OfficeWhatsappBinding> {
    if (!isValidChannelRef(providerChannelRef)) {
      throw new OfficeWhatsappServiceError('provider-unavailable', 'The provider returned an invalid channel reference.');
    }
    try {
      const result = await this.store.recordBinding({
        organizationId,
        actorUserId,
        providerChannelRef,
        correlationId: `whatsapp-connected:${randomUUID()}`,
        occurredAt: new Date().toISOString(),
      });
      return result.binding;
    } catch (error) {
      if (error instanceof OfficeWhatsappServiceError) throw error;
      throw new OfficeWhatsappServiceError('store-unavailable', 'The WhatsApp binding could not be recorded.');
    }
  }

  private async revokeProviderDisconnected(
    organizationId: string,
    actorUserId: string,
  ): Promise<void> {
    const existing = await this.store.getBinding(organizationId);
    if (!existing || existing.revokedAt !== null) return;
    await this.store.revokeBinding({
      organizationId,
      actorUserId,
      reason: 'provider-disconnected',
      correlationId: `whatsapp-disconnected:${randomUUID()}`,
      occurredAt: new Date().toISOString(),
    });
  }

  private connectedView(
    organizationId: string,
    binding: OfficeWhatsappBinding,
  ): OfficeWhatsappStatusView {
    return {
      organizationId,
      realAvailable: true,
      state: 'connected',
      providerStatus: 'WORKING',
      qrAvailable: false,
      binding: {
        connectedAt: binding.connectedAt,
        connectedByUserId: binding.connectedByUserId,
      },
    };
  }

  private nonConnectedView(
    organizationId: string,
    state: 'pending' | 'not-started' | 'disconnected' | 'not-configured' | 'unavailable',
    providerStatus: Elus360WhatsappStatus | null,
    qrAvailable: boolean,
  ): OfficeWhatsappStatusView {
    return {
      organizationId,
      realAvailable: state !== 'not-configured',
      state,
      providerStatus,
      qrAvailable,
      binding: null,
    };
  }

  private async handleNonWorkingSession(
    organizationId: string,
    actorUserId: string,
    status: Exclude<Elus360WhatsappStatus, 'WORKING'>,
  ): Promise<OfficeWhatsappStatusView> {
    await this.revokeProviderDisconnected(organizationId, actorUserId);
    if (status === 'SCAN_QR_CODE') {
      return this.nonConnectedView(organizationId, 'pending', status, true);
    }
    if (status === 'STARTING') {
      return this.nonConnectedView(organizationId, 'pending', status, false);
    }
    if (status === 'NOT_STARTED') {
      return this.nonConnectedView(organizationId, 'not-started', status, false);
    }
    return this.nonConnectedView(organizationId, 'disconnected', status, false);
  }

  private providerFailureToServiceError(error: unknown): never {
    if (error instanceof OfficeWhatsappError) {
      if (error.code === 'credential-missing' || error.code === 'credential-rejected') {
        throw new OfficeWhatsappServiceError('credential-unavailable', 'The WhatsApp connection credential is unavailable.');
      }
      if (error.code === 'qr-not-ready') {
        throw new OfficeWhatsappServiceError('qr-not-ready', 'The WhatsApp QR Code is not ready.');
      }
      throw new OfficeWhatsappServiceError('provider-unavailable', 'The WhatsApp connection provider is unavailable.');
    }
    throw new OfficeWhatsappServiceError('provider-unavailable', 'The WhatsApp connection provider is unavailable.');
  }

  async getStatus(
    authorization: string | undefined,
    organizationId: string,
  ): Promise<OfficeWhatsappStatusView> {
    const { userId, role } = await this.authorize(authorization, organizationId, true);
    if (role !== 'owner' && role !== 'admin') {
      throw new OfficeWhatsappServiceError('forbidden', 'Only owners and admins can manage the WhatsApp connection.');
    }
    if (!this.provider?.configured) {
      return this.nonConnectedView(organizationId, 'not-configured', null, false);
    }
    let session: { status: Elus360WhatsappStatus; channelSessionId: string | null };
    try {
      session = await this.provider.status(organizationId);
    } catch (error) {
      if (error instanceof OfficeWhatsappError
        && (error.code === 'credential-missing' || error.code === 'credential-rejected')) {
        this.providerFailureToServiceError(error);
      }
      return this.nonConnectedView(organizationId, 'unavailable', null, false);
    }
    if (session.status === 'WORKING') {
      const existing = await this.store.getBinding(organizationId);
      if (existing && existing.revokedAt !== null && existing.revokeReason === 'owner') {
        return this.nonConnectedView(organizationId, 'disconnected', 'WORKING', false);
      }
      const binding = await this.recordConfirmedBinding(
        organizationId,
        userId,
        session.channelSessionId,
      );
      return this.connectedView(organizationId, binding);
    }
    return this.handleNonWorkingSession(organizationId, userId, session.status);
  }

  async start(
    authorization: string | undefined,
    organizationId: string,
    request: OfficeWhatsappStartRequest,
  ): Promise<OfficeWhatsappStatusView> {
    if (!request.ok) {
      throw new OfficeWhatsappServiceError(
        request.code,
        request.code === 'risk-not-acknowledged'
          ? 'The QR Code risk acknowledgment is required.'
          : 'The WhatsApp connection request is invalid.',
      );
    }
    const { userId, role } = await this.authorize(authorization, organizationId, true);
    if (role !== 'owner' && role !== 'admin') {
      throw new OfficeWhatsappServiceError('forbidden', 'Only owners and admins can manage the WhatsApp connection.');
    }
    if (!this.provider?.configured) {
      throw new OfficeWhatsappServiceError('not-configured', 'Real WhatsApp connection is not configured.');
    }
    try {
      await this.store.auditConnectRequested({
        organizationId,
        actorUserId: userId,
        riskVersion: request.riskVersion,
        correlationId: `whatsapp-connect:${request.riskVersion}:${randomUUID()}`,
        occurredAt: new Date().toISOString(),
      });
    } catch (error) {
      if (error instanceof OfficeWhatsappServiceError) throw error;
      throw new OfficeWhatsappServiceError('store-unavailable', 'The WhatsApp connection request could not be audited.');
    }
    let session: { status: Elus360WhatsappStatus; channelSessionId: string | null };
    try {
      session = await this.provider.start(organizationId, {
        riskVersion: request.riskVersion,
        acknowledgedBy: { userId, role },
      });
    } catch (error) {
      this.providerFailureToServiceError(error);
    }
    if (session.status === 'WORKING') {
      const binding = await this.recordConfirmedBinding(
        organizationId,
        userId,
        session.channelSessionId,
      );
      return this.connectedView(organizationId, binding);
    }
    return this.handleNonWorkingSession(organizationId, userId, session.status);
  }

  async qrImage(
    authorization: string | undefined,
    organizationId: string,
  ): Promise<{ organizationId: string; imageDataUrl: string }> {
    await this.authorize(authorization, organizationId, true);
    if (!this.provider?.configured) {
      throw new OfficeWhatsappServiceError('not-configured', 'Real WhatsApp connection is not configured.');
    }
    let result: { imageDataUrl: string };
    try {
      result = await this.provider.qrImage(organizationId);
    } catch (error) {
      this.providerFailureToServiceError(error);
    }
    if (
      typeof result.imageDataUrl !== 'string'
      || !result.imageDataUrl.startsWith('data:image/png;base64,')
      || result.imageDataUrl.length > 1_500_000
      || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(result.imageDataUrl)
    ) {
      throw new OfficeWhatsappServiceError('provider-unavailable', 'The WhatsApp QR Code is invalid.');
    }
    return { organizationId, imageDataUrl: result.imageDataUrl };
  }

  async revoke(
    authorization: string | undefined,
    organizationId: string,
  ): Promise<OfficeWhatsappRevokeView> {
    const { userId } = await this.authorize(authorization, organizationId, true);
    let providerConfirmed = false;
    if (this.provider?.configured) {
      try {
        const result = await this.provider.disconnect(organizationId);
        providerConfirmed = result.providerConfirmed === true;
      } catch {
        providerConfirmed = false;
      }
    }
    try {
      await this.store.revokeBinding({
        organizationId,
        actorUserId: userId,
        reason: 'owner',
        correlationId: `whatsapp-revoked:${providerConfirmed ? 'confirmed' : 'unconfirmed'}:${randomUUID()}`,
        occurredAt: new Date().toISOString(),
      });
    } catch (error) {
      if (error instanceof OfficeWhatsappServiceError) throw error;
      throw new OfficeWhatsappServiceError('store-unavailable', 'The WhatsApp binding could not be revoked.');
    }
    return { organizationId, state: 'disconnected', providerConfirmed };
  }

  /**
   * Internal read used by GET /office-connections after the caller has already
   * been authorized by the read service. It never writes, never releases a
   * connection without a live ELUS360 confirmation and fails closed as
   * `unavailable` on any provider error. Returns null when the real provider is
   * not configured so the legacy honest states remain intact.
   */
  async getOfficeState(organizationId: string): Promise<OfficeConnectionState | null> {
    if (!this.provider?.configured) return null;
    try {
      const binding = await this.store.getBinding(organizationId);
      const session = await this.provider.status(organizationId);
      if (session.status !== 'WORKING') return 'not-configured';
      return binding && binding.revokedAt === null ? 'connected' : 'not-configured';
    } catch {
      return 'unavailable';
    }
  }
}
