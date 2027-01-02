import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadRuntimeConfig } from '../src/runtime/config.js';

test('ELUS360 WhatsApp connection is explicit opt-in, mounted-directory backed and fixed to the canonical HTTPS origin', async () => {
  assert.equal((await loadRuntimeConfig({ WANDORA_CORE_MODE: 'standby' })).elus360Whatsapp, undefined);
  await assert.rejects(
    loadRuntimeConfig({
      WANDORA_CORE_MODE: 'standby',
      WANDORA_ELUS360_WHATSAPP_ENABLED: 'true',
    }),
    /cannot be enabled while Wandora Core is in standby/,
  );

  const root = await mkdtemp(join(tmpdir(), 'wandora-elus360-whatsapp-config-'));
  try {
    const db = join(root, 'db');
    const tokens = join(root, 'tokens');
    await Promise.all([
      writeFile(db, 'synthetic-db-password\n', { mode: 0o600 }),
      writeFile(join(root, 'not-a-dir'), 'x'),
    ]);
    await import('node:fs/promises').then((fs) => fs.mkdir(tokens));

    const base: NodeJS.ProcessEnv = {
      WANDORA_CORE_MODE: 'database',
      WANDORA_CORE_DB_PASSWORD_FILE: db,
      WANDORA_ELUS360_WHATSAPP_ENABLED: 'true',
      WANDORA_ELUS360_WHATSAPP_TOKEN_DIR: tokens,
      WANDORA_ELUS360_WHATSAPP_TIMEOUT_MS: '2500',
    };

    const config = await loadRuntimeConfig(base);
    assert.deepEqual(config.elus360Whatsapp, {
      tokenDirectory: tokens,
      baseUrl: 'https://elus.wandora.com.br',
      timeoutMs: 2500,
    });

    await assert.rejects(
      loadRuntimeConfig({ ...base, WANDORA_ELUS360_WHATSAPP_TOKEN_DIR: 'relative-dir' }),
      /must be an absolute mounted directory/,
    );
    await assert.rejects(
      loadRuntimeConfig({ ...base, WANDORA_ELUS360_WHATSAPP_TOKEN_DIR: join(root, 'missing') }),
      /must be a mounted directory/,
    );
    await assert.rejects(
      loadRuntimeConfig({ ...base, WANDORA_ELUS360_WHATSAPP_TOKEN_DIR: join(root, 'not-a-dir') }),
      /must be a mounted directory/,
    );
    await assert.rejects(
      loadRuntimeConfig({ ...base, WANDORA_ELUS360_WHATSAPP_TIMEOUT_MS: '100' }),
      /integer between 500 and 15000/,
    );
    await assert.rejects(
      loadRuntimeConfig({ ...base, WANDORA_ELUS360_WHATSAPP_TIMEOUT_MS: '20000' }),
      /integer between 500 and 15000/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
