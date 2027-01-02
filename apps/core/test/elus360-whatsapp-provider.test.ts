import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  Elus360WhatsappProvider,
  Elus360WhatsappTokenStore,
  OfficeWhatsappError,
} from '../src/elus360-whatsapp/client.js';

const ORG = '00000000-0000-4000-8000-0000000000a1';
const CHANNEL = '20000000-0000-4000-8000-0000000000a1';
const TOKEN = 'dsk_test_token_abcdefghijklmnopqrstuvwxyz0123456789';
const OWNER = '30000000-0000-4000-8000-0000000000a1';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void;

async function withServer(handler: Handler, fn: (baseUrl: string, calls: Array<{ method: string; url: string; authorization: string; body: string }>) => Promise<void>): Promise<void> {
  const calls: Array<{ method: string; url: string; authorization: string; body: string }> = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      calls.push({
        method: req.method ?? '',
        url: req.url ?? '',
        authorization: req.headers.authorization ?? '',
        body,
      });
      handler(req, res, body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server_address_missing');
  try {
    await fn(`http://127.0.0.1:${address.port}`, calls);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function withTokenDir(token: string | null, fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-whatsapp-token-'));
  try {
    if (token !== null) await writeFile(join(dir, `${ORG}.token`), `${token}\n`, { mode: 0o600 });
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('token store reads one per-organization file and rejects missing, short, malformed and symlink credentials', async () => {
  await withTokenDir(TOKEN, async (dir) => {
    const store = new Elus360WhatsappTokenStore(dir);
    assert.equal(await store.readToken(ORG), TOKEN);
    assert.equal(await store.readToken('00000000-0000-4000-8000-0000000000ff'), null);
    assert.equal(await store.readToken('not-a-uuid'), null);
    await writeFile(join(dir, '00000000-0000-4000-8000-0000000000b1.token'), 'short');
    assert.equal(await store.readToken('00000000-0000-4000-8000-0000000000b1'), null);
    await writeFile(join(dir, '00000000-0000-4000-8000-0000000000b2.token'), `${TOKEN} extra`);
    assert.equal(await store.readToken('00000000-0000-4000-8000-0000000000b2'), null);
    await writeFile(join(dir, 'target.token'), TOKEN);
    await symlink(join(dir, 'target.token'), join(dir, '00000000-0000-4000-8000-0000000000b3.token'));
    assert.equal(await store.readToken('00000000-0000-4000-8000-0000000000b3'), null);
  });
});

test('provider client uses the fixed provider contract, sends the bearer token and parses status/start/qr/disconnect', async () => {
  await withTokenDir(TOKEN, async (dir) => {
    await withServer((req, res, body) => {
      if (req.headers.authorization !== `Bearer ${TOKEN}`) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      if (req.url === '/api/v1/integrations/wandora/whatsapp/qr/session' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'WORKING', channel_session_id: CHANNEL }));
        return;
      }
      if (req.url === '/api/v1/integrations/wandora/whatsapp/qr/session' && req.method === 'POST') {
        const payload = JSON.parse(body) as Record<string, unknown>;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          status: payload.risk_acknowledged === true ? 'SCAN_QR_CODE' : 'NOT_STARTED',
          channel_session_id: null,
        }));
        return;
      }
      if (req.url === '/api/v1/integrations/wandora/whatsapp/qr/image') {
        res.writeHead(200, { 'content-type': 'image/png' });
        res.end(PNG);
        return;
      }
      if (req.url === '/api/v1/integrations/wandora/whatsapp/qr/disconnect') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ disconnected: true }));
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
    }, async (baseUrl, calls) => {
      const provider = new Elus360WhatsappProvider({ baseUrl, tokenDirectory: dir, timeoutMs: 2_000 });
      assert.deepEqual(await provider.status(ORG), { status: 'WORKING', channelSessionId: CHANNEL });
      assert.deepEqual(
        await provider.start(ORG, {
          riskVersion: 'qr-ban-risk-v1',
          acknowledgedBy: { userId: OWNER, role: 'owner' },
        }),
        {
          status: 'SCAN_QR_CODE',
          channelSessionId: null,
        },
      );
      const qr = await provider.qrImage(ORG);
      assert.match(qr.imageDataUrl, /^data:image\/png;base64,/);
      assert.equal(qr.imageDataUrl.includes(TOKEN), false);
      assert.deepEqual(await provider.disconnect(ORG), { providerConfirmed: true });
      assert.equal(calls.length, 4);
      assert.equal(calls[0]?.authorization, `Bearer ${TOKEN}`);
      assert.equal(calls[1]?.url, '/api/v1/integrations/wandora/whatsapp/qr/session');
      assert.equal(calls[1]?.method, 'POST');
      assert.deepEqual(JSON.parse(calls[1]?.body ?? '{}'), {
        risk_acknowledged: true,
        risk_text_version: 'qr-ban-risk-v1',
        risk_acknowledged_by: {
          provider: 'wandora',
          user_id: OWNER,
          role: 'owner',
        },
      });
      assert.equal(JSON.stringify(calls).includes('redirect'), false);
    });
  });
});

test('provider start rejects invalid risk acknowledgment identity before calling the provider', async () => {
  await withTokenDir(TOKEN, async (dir) => {
    let called = false;
    await withServer((_req, res) => {
      called = true;
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end('{}');
    }, async (baseUrl) => {
      const provider = new Elus360WhatsappProvider({ baseUrl, tokenDirectory: dir, timeoutMs: 2_000 });
      await assert.rejects(
        provider.start(ORG, {
          riskVersion: 'qr-ban-risk-v1',
          acknowledgedBy: { userId: 'not-a-uuid', role: 'owner' },
        }),
        (error: unknown) => error instanceof OfficeWhatsappError && error.code === 'invalid-provider-response',
      );
      await assert.rejects(
        provider.start(ORG, {
          riskVersion: 'qr-ban-risk-v1',
          acknowledgedBy: { userId: OWNER, role: 'member' as never },
        }),
        (error: unknown) => error instanceof OfficeWhatsappError && error.code === 'invalid-provider-response',
      );
      assert.equal(called, false);
    });
  });
});

test('provider errors map to named fail-closed errors and never leak the token', async () => {
  await withTokenDir(TOKEN, async (dir) => {
    let mode = 'reject';
    await withServer((req, res) => {
      if (mode === 'reject') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
      } else if (mode === 'invalid-json') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{not-json');
      } else if (mode === 'unknown-status') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'PRETEND_CONNECTED', channel_session_id: CHANNEL }));
      } else if (mode === 'qr-not-ready') {
        res.writeHead(409, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'qr_not_ready' }));
      } else if (mode === 'qr-invalid') {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html></html>');
      } else if (mode === 'disconnect-404') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end('{}');
      } else if (mode === 'disconnect-invalid') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ disconnected: false }));
      } else if (mode === 'slow') {
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ status: 'WORKING', channel_session_id: CHANNEL }));
        }, 900);
      }
    }, async (baseUrl) => {
      const provider = new Elus360WhatsappProvider({ baseUrl, tokenDirectory: dir, timeoutMs: 500 });
      await assert.rejects(
        provider.status(ORG),
        (error: unknown) => error instanceof OfficeWhatsappError && error.code === 'credential-rejected',
      );

      mode = 'invalid-json';
      await assert.rejects(
        provider.status(ORG),
        (error: unknown) => error instanceof OfficeWhatsappError && error.code === 'invalid-provider-response',
      );

      mode = 'unknown-status';
      await assert.rejects(
        provider.status(ORG),
        (error: unknown) => error instanceof OfficeWhatsappError && error.code === 'invalid-provider-response',
      );

      mode = 'qr-not-ready';
      await assert.rejects(
        provider.qrImage(ORG),
        (error: unknown) => error instanceof OfficeWhatsappError && error.code === 'qr-not-ready',
      );

      mode = 'qr-invalid';
      await assert.rejects(
        provider.qrImage(ORG),
        (error: unknown) => error instanceof OfficeWhatsappError && error.code === 'invalid-provider-response',
      );

      mode = 'disconnect-404';
      await assert.rejects(
        provider.disconnect(ORG),
        (error: unknown) => error instanceof OfficeWhatsappError && error.code === 'provider-unavailable',
      );

      mode = 'disconnect-invalid';
      await assert.rejects(
        provider.disconnect(ORG),
        (error: unknown) => error instanceof OfficeWhatsappError && error.code === 'invalid-provider-response',
      );

      mode = 'slow';
      await assert.rejects(
        provider.status(ORG),
        (error: unknown) => error instanceof OfficeWhatsappError
          && error.code === 'provider-timeout'
          && !error.message.includes(TOKEN),
      );
    });

    const missingProvider = new Elus360WhatsappProvider({
      baseUrl: 'http://127.0.0.1:1',
      tokenDirectory: join(dir, 'empty'),
    });
    await assert.rejects(
      missingProvider.status(ORG),
      (error: unknown) => error instanceof OfficeWhatsappError && error.code === 'credential-missing',
    );
  });
});

test('provider base URL accepts only origins (HTTPS outside localhost)', () => {
  assert.throws(() => new Elus360WhatsappProvider({
    baseUrl: 'http://elus.wandora.com.br',
    tokenDirectory: '/tmp',
  }), /HTTPS/);
  assert.throws(() => new Elus360WhatsappProvider({
    baseUrl: 'https://elus.wandora.com.br/path',
    tokenDirectory: '/tmp',
  }), /origin/);
  assert.throws(() => new Elus360WhatsappProvider({
    baseUrl: 'https://user:pass@elus.wandora.com.br',
    tokenDirectory: '/tmp',
  }), /origin/);
  assert.doesNotThrow(() => new Elus360WhatsappProvider({
    baseUrl: 'https://elus.wandora.com.br',
    tokenDirectory: '/tmp',
  }));
});
