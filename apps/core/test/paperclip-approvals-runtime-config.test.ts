import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadRuntimeConfig } from '../src/runtime/config.js';

const token = 'synthetic-paperclip-operator-token-0123456789';

test('Paperclip Approvals bridge is disabled by default and cannot be enabled in standby', async () => {
  const standby = await loadRuntimeConfig({ WANDORA_CORE_MODE: 'standby' });
  assert.equal(standby.paperclipApprovals, undefined);
  await assert.rejects(
    loadRuntimeConfig({
      WANDORA_CORE_MODE: 'standby',
      WANDORA_PAPERCLIP_APPROVALS_BRIDGE_ENABLED: 'true',
    }),
    /cannot be enabled while Wandora Core is in standby/,
  );
});

test('Paperclip Approvals bridge requires Human API, canonical private API base and mounted operator auth file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-paperclip-approvals-config-'));
  const dbSecret = join(dir, 'db-password');
  const authFile = join(dir, 'auth.json');
  const invalidJson = join(dir, 'invalid.json');
  const noToken = join(dir, 'no-token.json');
  try {
    await writeFile(dbSecret, 'synthetic-db-password\n', { mode: 0o600 });
    await writeFile(authFile, JSON.stringify({
      credentials: { 'http://127.0.0.1:3100': { token } },
    }), { mode: 0o600 });
    await writeFile(invalidJson, '{not-json', { mode: 0o600 });
    await writeFile(noToken, JSON.stringify({ credentials: { 'http://wandora-paperclip:3100': { token: 'short' } } }), { mode: 0o600 });

    const baseEnv: NodeJS.ProcessEnv = {
      WANDORA_CORE_MODE: 'database',
      WANDORA_CORE_DB_PASSWORD_FILE: dbSecret,
      WANDORA_HUMAN_API_ENABLED: 'true',
      WANDORA_AUTH_JWKS_URL: 'https://supabase.example.test/auth/v1/.well-known/jwks.json',
      WANDORA_AUTH_ISSUER: 'https://supabase.example.test/auth/v1',
      WANDORA_AUTH_AUDIENCE: 'authenticated',
      WANDORA_PAPERCLIP_APPROVALS_BRIDGE_ENABLED: 'true',
      WANDORA_PAPERCLIP_APPROVALS_AUTH_FILE: authFile,
    };

    await assert.rejects(
      loadRuntimeConfig({ ...baseEnv, WANDORA_HUMAN_API_ENABLED: 'false' }),
      /requires the Human API/,
    );

    const config = await loadRuntimeConfig(baseEnv);
    assert.deepEqual(config.paperclipApprovals, {
      apiBase: 'http://wandora-paperclip:3100',
      operatorToken: token,
    });
    assert.equal(JSON.stringify(config).includes('operatorToken'), true);
    assert.equal(config.humanSendProposal, undefined);

    await assert.rejects(
      loadRuntimeConfig({ ...baseEnv, WANDORA_PAPERCLIP_APPROVALS_API_BASE: 'https://paperclip.example.test' }),
      /private canonical Paperclip API origin/,
    );
    await assert.rejects(
      loadRuntimeConfig({ ...baseEnv, WANDORA_PAPERCLIP_APPROVALS_AUTH_FILE: 'relative/auth.json' }),
      /absolute mounted file/,
    );
    await assert.rejects(
      loadRuntimeConfig({ ...baseEnv, WANDORA_PAPERCLIP_APPROVALS_AUTH_FILE: join(dir, 'missing.json') }),
      /mounted regular file/,
    );
    await assert.rejects(
      loadRuntimeConfig({ ...baseEnv, WANDORA_PAPERCLIP_APPROVALS_AUTH_FILE: invalidJson }),
      /not valid JSON/,
    );
    await assert.rejects(
      loadRuntimeConfig({ ...baseEnv, WANDORA_PAPERCLIP_APPROVALS_AUTH_FILE: noToken }),
      /no usable operator token/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
