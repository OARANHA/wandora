import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { PoolClient } from 'pg';
import type { OwnerConsolePlan } from './human-owner-console.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Elus360ActivationMap = Map<string, 'active' | 'inactive' | 'ambiguous'>;

type ParsedStateEvent = {
  state: 'active' | 'inactive' | 'unknown';
  timestamp: number | null;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parses the canonical ELUS360 activation journal (activation-state.json v1)
 * strictly and fail-closed. Processed events are ordered by their ISO
 * updatedAt timestamp; the latest unique event proves active or inactive.
 * Activation/deactivation written by the Office toggle uses the same v1
 * events map. A deactivation is explicit (`deactivated`): it never becomes
 * active after a later deactivation. Ties at the latest timestamp, unknown
 * processed statuses, conflicting records or invalid timestamps become
 * ambiguous/unavailable instead of guessing.
 */
export function parseElus360ActivationState(raw: string): Elus360ActivationMap {
  let document: unknown;
  try {
    document = JSON.parse(raw);
  } catch {
    throw new Error('elus360-activation-state-invalid-json');
  }
  if (!isPlainObject(document) || document.version !== 1 || !isPlainObject(document.events)) {
    throw new Error('elus360-activation-state-invalid-shape');
  }
  const perCompany = new Map<string, ParsedStateEvent[]>();
  for (const event of Object.values(document.events)) {
    if (!isPlainObject(event)) throw new Error('elus360-activation-event-invalid');
    if (event.status !== 'processed') continue;
    if (typeof event.companyId !== 'string' || !UUID_RE.test(event.companyId)) {
      throw new Error('elus360-activation-company-invalid');
    }
    const companyId = event.companyId.toLowerCase();
    const activation = event.activation;
    if (
      !isPlainObject(activation)
      || typeof activation.companyId !== 'string'
      || activation.companyId.toLowerCase() !== companyId
    ) {
      throw new Error('elus360-activation-binding-invalid');
    }
    const status = activation.status;
    let parsed: ParsedStateEvent;
    if (status === 'activated' || status === 'already_active' || status === 'deactivated') {
      if (typeof activation.connectionId !== 'string' || !UUID_RE.test(activation.connectionId)) {
        throw new Error('elus360-activation-connection-invalid');
      }
      if (typeof event.updatedAt !== 'string' || Number.isNaN(Date.parse(event.updatedAt))) {
        throw new Error('elus360-activation-updated-at-invalid');
      }
      parsed = {
        state: status === 'deactivated' ? 'inactive' : 'active',
        timestamp: Date.parse(event.updatedAt),
      };
    } else {
      parsed = { state: 'unknown', timestamp: null };
    }
    const list = perCompany.get(companyId);
    if (list) list.push(parsed);
    else perCompany.set(companyId, [parsed]);
  }
  const states: Elus360ActivationMap = new Map();
  for (const [companyId, events] of perCompany) {
    if (events.some((event) => event.state === 'unknown')) {
      states.set(companyId, 'ambiguous');
      continue;
    }
    let latestTimestamp = -Infinity;
    let latest: ParsedStateEvent[] = [];
    for (const event of events) {
      const timestamp = event.timestamp ?? -Infinity;
      if (timestamp > latestTimestamp) {
        latestTimestamp = timestamp;
        latest = [event];
      } else if (timestamp === latestTimestamp) {
        latest.push(event);
      }
    }
    if (latest.length !== 1) {
      states.set(companyId, 'ambiguous');
      continue;
    }
    states.set(companyId, latest[0]?.state === 'inactive' ? 'inactive' : 'active');
  }
  return states;
}

/**
 * Projection disabled by default. Only an absolute host path enables it; a
 * relative or empty value stays disabled instead of guessing a location.
 */
export function ownerConsoleElus360StateFileFromEnv(env: NodeJS.ProcessEnv): string | undefined {
  const raw = env.WANDORA_OWNER_CONSOLE_ELUS360_STATE_FILE?.trim();
  if (!raw || raw.length > 300 || !isAbsolute(raw)) return undefined;
  return raw;
}

/**
 * Read-only, fail-closed projection of ELUS360 activation for the owner
 * console. It maps the Wandora organization to its unique Paperclip company
 * binding inside the caller's scoped READ ONLY transaction. Missing or
 * ambiguous bindings, unreadable files, conflicting events or unknown states
 * never become "active"; they return unavailable or not-configured.
 */
export class OwnerConsoleElus360FileProjection {
  constructor(private readonly stateFilePath: string) {}

  async resolve(client: PoolClient, organizationId: string): Promise<OwnerConsolePlan> {
    let states: Elus360ActivationMap;
    try {
      states = parseElus360ActivationState(await readFile(this.stateFilePath, 'utf8'));
    } catch {
      return { state: 'unavailable' };
    }
    try {
      const result = await client.query<{ provider_company_ref: string }>(
        `SELECT DISTINCT provider_company_ref
           FROM wandora_private.control_plane_provider_bindings
          WHERE organization_id = $1
            AND provider = 'paperclip'
            AND provider_company_ref IS NOT NULL`,
        [organizationId],
      );
      const refs = [...new Set(result.rows
        .map((row) => row.provider_company_ref)
        .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .map((value) => value.trim().toLowerCase()))];
      if (refs.length !== 1) return { state: 'unavailable' };
      const companyRef = refs[0];
      if (!companyRef) return { state: 'unavailable' };
      const state = states.get(companyRef);
      if (state === 'active') return { state: 'active' };
      if (state === 'inactive') return { state: 'inactive' };
      if (state === undefined) return { state: 'not-configured' };
      return { state: 'unavailable' };
    } catch {
      return { state: 'unavailable' };
    }
  }
}
