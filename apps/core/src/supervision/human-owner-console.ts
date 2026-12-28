import type { Pool, PoolClient } from 'pg';
import {
  EMPLOYEE_APPROVAL_COMMITMENTS,
  type EmployeeApprovalCommitment,
} from '../ana/policy.js';
import { isOfficeIdentitySimulatedAddress } from '../office-identity-services/contracts.js';
import type { DigitalEmployeeWorkState } from '../organization-adapter/contracts.js';
import {
  HumanAccessError,
  type HumanSupervisionReadService,
} from './human-read.js';
import {
  isOwnerConsoleServiceState,
  type OwnerConsoleEmployeeMailbox,
  type OwnerConsoleIdentityServices,
  type OwnerConsoleOwnerWhatsappChannel,
  type OwnerConsoleServicesProjection,
  type OwnerConsoleServiceState,
} from './owner-console-services.js';

export type OwnerConsoleEmployee = {
  id: string;
  name: string;
  role: 'commercial-assistant';
  status: 'active' | 'paused';
  autonomy: 'supervised';
  approvalRequiredFor: EmployeeApprovalCommitment[];
  mailbox: OwnerConsoleEmployeeMailbox;
};

export type OwnerConsoleWorkItem = {
  id: string;
  employeeId: string;
  employeeName: string;
  title: string;
  state: DigitalEmployeeWorkState;
  result: { summary: string } | null;
  updatedAt: string;
};

export type OwnerConsolePendingApproval = {
  workItemId: string;
  employeeName: string;
  contactLabel: string;
  proposalSummary: string | null;
  updatedAt: string;
};

export type OwnerConsolePlan = { state: 'not-configured' | 'active' | 'inactive' | 'unavailable' };

export interface OwnerConsolePlanProjection {
  resolve(client: PoolClient, organizationId: string): Promise<OwnerConsolePlan>;
}

export type OwnerConsoleSnapshot = {
  company: {
    id: string;
    name: string;
    role: 'owner' | 'admin' | 'member';
  };
  employees: OwnerConsoleEmployee[];
  recentWork: OwnerConsoleWorkItem[];
  pendingApprovals: OwnerConsolePendingApproval[];
  plan: OwnerConsolePlan;
  ownerWhatsappChannel: OwnerConsoleOwnerWhatsappChannel;
};

type EmployeeRow = {
  id: string;
  display_name: string;
  role: string;
  status: string;
  autonomy_mode: string;
};

type WorkRow = {
  id: string;
  employee_id: string;
  employee_name: string;
  title: string;
  status: string;
  result_summary: string | null;
  updated_at: Date;
};

type ApprovalRow = {
  work_item_id: string;
  employee_name: string;
  contact_label: string;
  proposed_text: string | null;
  updated_at: Date;
};

const WORK_STATE_BY_STATUS: Record<string, DigitalEmployeeWorkState> = {
  planned: 'submitting',
  submitting: 'submitting',
  submitted: 'submitted',
  uncertain: 'uncertain',
  executing: 'executing',
  result_recorded: 'review-ready',
  execution_uncertain: 'execution-uncertain',
};

function normalizeServiceState(value: unknown): OwnerConsoleServiceState {
  return isOwnerConsoleServiceState(value) ? value : 'unavailable';
}

function normalizeMailbox(value: unknown): OwnerConsoleEmployeeMailbox {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { state: 'unavailable', address: null };
  }
  const record = value as Record<string, unknown>;
  const state = normalizeServiceState(record.state);
  if (state !== 'simulated') return { state, address: null };
  if (!isOfficeIdentitySimulatedAddress(record.address)) {
    return { state: 'unavailable', address: null };
  }
  return { state: 'simulated', address: record.address };
}

function normalizeOwnerChannel(value: unknown): OwnerConsoleOwnerWhatsappChannel {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { state: 'unavailable' };
  }
  return { state: normalizeServiceState((value as Record<string, unknown>).state) };
}

function fallbackIdentityServices(employeeIds: string[]): OwnerConsoleIdentityServices {
  return {
    mailboxes: new Map(employeeIds.map((employeeId) => [employeeId, {
      state: 'unavailable' as const,
      address: null,
    }])),
    ownerWhatsappChannel: { state: 'unavailable' },
  };
}

function summaryPreview(value: string | null, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  const characters = Array.from(normalized);
  return characters.length > maxLength ? characters.slice(0, maxLength).join('') : normalized;
}

/**
 * Read-only owner console projection. Every query runs inside a scoped
 * READ ONLY transaction bound to one organization; the session must carry an
 * active membership for that exact organization. There are no writes, no
 * provider calls, no billing/Stripe access and no plan invention: the Core has
 * no canonical customer plan/ELUS360 entitlement source yet, so `plan` is
 * always reported fail-closed as `not-configured` unless the optional
 * ELUS360 journal projection is explicitly configured.
 */
export class HumanOwnerConsoleReadService {
  constructor(
    private readonly pool: Pool,
    private readonly humanRead: HumanSupervisionReadService,
    private readonly planProjection?: OwnerConsolePlanProjection,
    private readonly servicesProjection?: OwnerConsoleServicesProjection,
  ) {}

  async getOwnerConsole(
    authorization: string | undefined,
    organizationId: string,
  ): Promise<OwnerConsoleSnapshot> {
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

      const employeeResult = await client.query<EmployeeRow>(
        `SELECT id::text AS id,
                display_name,
                role::text AS role,
                status::text AS status,
                autonomy_mode::text AS autonomy_mode
           FROM wandora.digital_employees
          WHERE organization_id = $1
          ORDER BY id
          LIMIT 50`,
        [organizationId],
      );
      const visibleEmployees: Array<Omit<OwnerConsoleEmployee, 'approvalRequiredFor' | 'mailbox'>> = [];
      for (const row of employeeResult.rows) {
        if (
          row.role !== 'commercial-assistant'
          || row.autonomy_mode !== 'supervised'
          || (row.status !== 'active' && row.status !== 'paused')
          || !row.id
          || !row.display_name?.trim()
        ) continue;
        visibleEmployees.push({
          id: row.id,
          name: row.display_name.trim(),
          role: 'commercial-assistant',
          status: row.status,
          autonomy: 'supervised',
        });
      }

      const employeeIds = visibleEmployees.map((employee) => employee.id);
      let identityServices: OwnerConsoleIdentityServices;
      if (this.servicesProjection) {
        try {
          identityServices = await this.servicesProjection.resolve(organizationId, employeeIds);
        } catch {
          identityServices = fallbackIdentityServices(employeeIds);
        }
      } else {
        identityServices = fallbackIdentityServices(employeeIds);
      }
      const employees: OwnerConsoleEmployee[] = visibleEmployees.map((employee) => ({
        ...employee,
        approvalRequiredFor: [...EMPLOYEE_APPROVAL_COMMITMENTS],
        mailbox: normalizeMailbox(identityServices.mailboxes.get(employee.id)),
      }));
      const ownerWhatsappChannel = normalizeOwnerChannel(identityServices.ownerWhatsappChannel);

      const workResult = await client.query<WorkRow>(
        `SELECT w.id::text AS id,
                w.employee_id::text AS employee_id,
                de.display_name AS employee_name,
                w.title,
                w.status::text AS status,
                w.result_summary,
                w.updated_at
           FROM wandora_private.digital_employee_work_operations w
           JOIN wandora.digital_employees de
             ON de.organization_id = w.organization_id
            AND de.id = w.employee_id
          WHERE w.organization_id = $1
          ORDER BY w.updated_at DESC, w.created_at DESC, w.id
          LIMIT 20`,
        [organizationId],
      );
      const recentWork: OwnerConsoleWorkItem[] = [];
      for (const row of workResult.rows) {
        const state = WORK_STATE_BY_STATUS[row.status];
        if (!state || !row.id || !row.employee_id || !row.employee_name?.trim()) continue;
        const summary = row.status === 'result_recorded' ? summaryPreview(row.result_summary, 4_000) : null;
        recentWork.push({
          id: row.id,
          employeeId: row.employee_id,
          employeeName: row.employee_name.trim(),
          title: row.title.trim(),
          state,
          result: summary ? { summary } : null,
          updatedAt: row.updated_at.toISOString(),
        });
      }

      const approvalResult = await client.query<ApprovalRow>(
        `SELECT wi.id::text AS work_item_id,
                de.display_name AS employee_name,
                COALESCE(NULLIF(BTRIM(ct.display_name), ''), ct.channel_address) AS contact_label,
                lp.proposed_text,
                wi.updated_at
           FROM wandora.work_items wi
           JOIN wandora.digital_employees de
             ON de.organization_id = wi.organization_id
            AND de.id = wi.employee_id
           JOIN wandora.conversations cv
             ON cv.organization_id = wi.organization_id
            AND cv.id = wi.conversation_id
           JOIN wandora.contacts ct
             ON ct.organization_id = wi.organization_id
            AND ct.id = cv.contact_id
           LEFT JOIN LATERAL (
             SELECT p.proposed_text
               FROM wandora.work_proposals p
              WHERE p.organization_id = wi.organization_id
                AND p.work_item_id = wi.id
              ORDER BY p.created_at DESC, p.id DESC
              LIMIT 1
           ) lp ON true
          WHERE wi.organization_id = $1
            AND wi.status = 'attention-required'
          ORDER BY wi.updated_at DESC, wi.id
          LIMIT 20`,
        [organizationId],
      );
      const pendingApprovals: OwnerConsolePendingApproval[] = [];
      for (const row of approvalResult.rows) {
        if (!row.work_item_id || !row.employee_name?.trim()) continue;
        const contactLabel = summaryPreview(row.contact_label, 120);
        if (!contactLabel) continue;
        pendingApprovals.push({
          workItemId: row.work_item_id,
          employeeName: row.employee_name.trim(),
          contactLabel,
          proposalSummary: summaryPreview(row.proposed_text, 280),
          updatedAt: row.updated_at.toISOString(),
        });
      }

      let plan: OwnerConsolePlan = { state: 'not-configured' };
      if (this.planProjection) {
        try {
          plan = await this.planProjection.resolve(client, organizationId);
        } catch {
          plan = { state: 'unavailable' };
        }
      }

      await client.query('COMMIT');
      return {
        company: {
          id: membership.id,
          name: membership.name,
          role,
        },
        employees,
        recentWork,
        pendingApprovals,
        plan,
        ownerWhatsappChannel,
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
