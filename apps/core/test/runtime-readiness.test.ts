import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { createRuntimeReadinessChecker } from '../src/runtime/readiness.js';

test('standard database readiness remains unchanged when Organization Adapter is disabled', async () => {
  const calls: string[] = [];
  const pool = {
    query: async (sql: string) => {
      calls.push(sql);
      return { rows: [{ current_user: 'wandora_core_runtime', organization_scope: null }] };
    },
  } as unknown as Pool;

  const ready = await createRuntimeReadinessChecker(pool)();
  assert.deepEqual(ready, { ready: true });
  assert.equal(calls.length, 1);
});

test('Organization Adapter candidate readiness requires the activated private DB boundary', async () => {
  let call = 0;
  const pool = {
    query: async (sql: string) => {
      call += 1;
      if (call === 1) {
        return { rows: [{ current_user: 'wandora_core_runtime', organization_scope: null }] };
      }
      assert.match(sql, /control_plane_provider_bindings/);
      assert.match(sql, /digital_employee_provider_bindings/);
      assert.match(sql, /digital_employee_hire_operations/);
      throw new Error('permission denied');
    },
  } as unknown as Pool;

  const ready = await createRuntimeReadinessChecker(pool, { organizationAdapterEnabled: true })();
  assert.deepEqual(ready, {
    ready: false,
    reason: 'organization-adapter-database-boundary-unavailable',
  });
  assert.equal(call, 2);
});

test('Organization Adapter candidate becomes ready when its private DB boundary is accessible', async () => {
  let call = 0;
  const pool = {
    query: async () => {
      call += 1;
      if (call === 1) {
        return { rows: [{ current_user: 'wandora_core_runtime', organization_scope: null }] };
      }
      return { rows: [] };
    },
  } as unknown as Pool;

  const ready = await createRuntimeReadinessChecker(pool, { organizationAdapterEnabled: true })();
  assert.deepEqual(ready, { ready: true });
  assert.equal(call, 2);
});


test('Customer Digital-Employee Hire readiness requires the tenant eligibility DB boundary', async () => {
  let call = 0;
  const pool = {
    query: async (sql: string) => {
      call += 1;
      if (call === 1) {
        return { rows: [{ current_user: 'wandora_core_runtime', organization_scope: null }] };
      }
      if (call === 2) {
        assert.match(sql, /control_plane_provider_bindings/);
        return { rows: [] };
      }
      assert.match(sql, /digital_employee_catalog_hire_eligibility/);
      throw new Error('relation missing');
    },
  } as unknown as Pool;

  const ready = await createRuntimeReadinessChecker(pool, {
    organizationAdapterEnabled: true,
    customerHireEnabled: true,
  })();

  assert.deepEqual(ready, {
    ready: false,
    reason: 'customer-hire-eligibility-database-boundary-unavailable',
  });
  assert.equal(call, 3);
});

test('Customer Digital-Employee Hire candidate becomes ready when adapter and eligibility DB boundaries are accessible', async () => {
  let call = 0;
  const pool = {
    query: async () => {
      call += 1;
      if (call === 1) {
        return { rows: [{ current_user: 'wandora_core_runtime', organization_scope: null }] };
      }
      return { rows: [] };
    },
  } as unknown as Pool;

  const ready = await createRuntimeReadinessChecker(pool, {
    organizationAdapterEnabled: true,
    customerHireEnabled: true,
  })();

  assert.deepEqual(ready, { ready: true });
  assert.equal(call, 3);
});


test('Customer work readiness fails closed until migration 016 journal is accessible', async () => {
  let call = 0;
  const pool = {
    query: async (sql: string) => {
      call += 1;
      if (call === 1) {
        return { rows: [{ current_user: 'wandora_core_runtime', organization_scope: null }] };
      }
      assert.match(sql, /digital_employee_work_operations/);
      throw new Error('relation missing');
    },
  } as unknown as Pool;

  const ready = await createRuntimeReadinessChecker(pool, { customerWorkEnabled: true })();
  assert.deepEqual(ready, {
    ready: false,
    reason: 'customer-work-database-boundary-unavailable',
  });
  assert.equal(call, 2);
});

test('Customer work readiness becomes green when migration 016 boundary is accessible', async () => {
  let call = 0;
  const pool = {
    query: async () => {
      call += 1;
      if (call === 1) {
        return { rows: [{ current_user: 'wandora_core_runtime', organization_scope: null }] };
      }
      return { rows: [] };
    },
  } as unknown as Pool;

  const ready = await createRuntimeReadinessChecker(pool, { customerWorkEnabled: true })();
  assert.deepEqual(ready, { ready: true });
  assert.equal(call, 2);
});

test('ELUS360 provisioning readiness checks contracts and execute grants without selecting the revoked journal table', async () => {
  const calls: string[] = [];
  const pool = {
    query: async (sql: string) => {
      calls.push(sql);
      if (calls.length === 1) {
        return { rows: [{ current_user: 'wandora_core_runtime', organization_scope: null }] };
      }
      assert.match(sql, /to_regclass\('wandora_private\.elus360_provisioning_requests'\)/);
      assert.match(sql, /to_regprocedure\(\s*'wandora_private\.prepare_elus360_provisioning_v1\(text,text,uuid,uuid,text\)'\s*\)/);
      assert.match(sql, /to_regprocedure\(\s*'wandora_private\.finalize_elus360_provisioning_v1\(text,uuid\)'\s*\)/);
      assert.match(sql, /has_function_privilege\(\s*current_user,\s*to_regprocedure/);
      assert.doesNotMatch(sql, /SELECT 1\s+FROM\s+wandora_private\.elus360_provisioning_requests/i);
      return {
        rows: [{
          journal_present: true,
          prepare_contract: true,
          finalize_contract: true,
          prepare_execute: true,
          finalize_execute: true,
        }],
      };
    },
  } as unknown as Pool;

  const ready = await createRuntimeReadinessChecker(pool, { elus360ProvisioningEnabled: true })();
  assert.deepEqual(ready, { ready: true });
  assert.equal(calls.length, 2);
});

test('ELUS360 provisioning readiness fails closed when a contract or execute grant is missing', async () => {
  const base = {
    journal_present: true,
    prepare_contract: true,
    finalize_contract: true,
    prepare_execute: true,
    finalize_execute: true,
  };
  for (const [label, patch] of [
    ['missing journal', { journal_present: false }],
    ['missing prepare function', { prepare_contract: false, prepare_execute: false }],
    ['missing finalize function', { finalize_contract: false, finalize_execute: false }],
    ['denied prepare execute', { prepare_execute: false }],
    ['denied finalize execute', { finalize_execute: false }],
  ] as const) {
    let calls = 0;
    const pool = {
      query: async () => {
        calls += 1;
        if (calls === 1) {
          return { rows: [{ current_user: 'wandora_core_runtime', organization_scope: null }] };
        }
        return { rows: [{ ...base, ...patch }] };
      },
    } as unknown as Pool;
    const ready = await createRuntimeReadinessChecker(pool, { elus360ProvisioningEnabled: true })();
    assert.deepEqual(ready, {
      ready: false,
      reason: 'elus360-provisioning-database-boundary-unavailable',
    }, label);
  }
});
