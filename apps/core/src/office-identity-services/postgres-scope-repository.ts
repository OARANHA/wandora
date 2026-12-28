import type { Pool } from 'pg';
import {
  OFFICE_IDENTITY_SAFE_CATALOG_KEY_RE,
  OFFICE_IDENTITY_UUID_RE,
  type IdentityServicesOrganizationScope,
  type IdentityServicesScopeRepository,
} from './contracts.js';

/**
 * Read-only scope resolution under the existing `wandora_core_runtime` RLS
 * boundary. Each lookup is scoped to one organization; there is no global
 * enumeration and no write statement. Unavailable or malformed state resolves
 * to `null`, so the caller fails closed to "não configurado".
 */
export function createPostgresIdentityServicesScopeRepository(pool: Pool): IdentityServicesScopeRepository {
  return {
    async resolveOrganizationScope(organizationId: string): Promise<IdentityServicesOrganizationScope | null> {
      if (typeof organizationId !== 'string' || !OFFICE_IDENTITY_UUID_RE.test(organizationId)) return null;
      const client = await pool.connect();
      try {
        await client.query('BEGIN READ ONLY');
        await client.query(`SELECT set_config('wandora.organization_id', $1, true)`, [organizationId]);
        const binding = await client.query<{ provider_company_ref: string }>(
          `SELECT b.provider_company_ref
             FROM wandora_private.control_plane_provider_bindings b
             JOIN wandora.organizations o ON o.id = b.organization_id
            WHERE o.id = $1
              AND b.provider = 'paperclip'
              AND o.status = 'active'
            LIMIT 1`,
          [organizationId],
        );
        const providerCompanyRef = binding.rows[0]?.provider_company_ref;
        if (!providerCompanyRef) {
          await client.query('COMMIT');
          return null;
        }
        const hires = await client.query<{ employee_id: string; catalog_key: string }>(
          `SELECT employee_id::text AS employee_id, catalog_key
             FROM wandora_private.digital_employee_hire_operations
            WHERE organization_id = $1
              AND provider = 'paperclip'
              AND status = 'completed'
              AND catalog_key IS NOT NULL`,
          [organizationId],
        );
        await client.query('COMMIT');
        const catalogKeysByEmployee: Record<string, string> = {};
        for (const row of hires.rows) {
          if (typeof row.employee_id !== 'string' || !OFFICE_IDENTITY_UUID_RE.test(row.employee_id)) continue;
          if (typeof row.catalog_key !== 'string' || !OFFICE_IDENTITY_SAFE_CATALOG_KEY_RE.test(row.catalog_key)) continue;
          catalogKeysByEmployee[row.employee_id] = row.catalog_key;
        }
        return { providerCompanyRef, catalogKeysByEmployee };
      } catch {
        await client.query('ROLLBACK').catch(() => {});
        return null;
      } finally {
        client.release();
      }
    },
  };
}
