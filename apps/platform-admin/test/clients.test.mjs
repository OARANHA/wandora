import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadConfig } from '../src/config.mjs';
import { ClientsSourceError, loadClientsSnapshot } from '../src/clients.mjs';
import { createPlatformAdminServer } from '../src/server.mjs';

const issuer = 'https://supabase.wandora.test/auth/v1';
const audience = 'authenticated';
const nowSeconds = 1_800_000_000;
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'platform-test-key', alg: 'ES256', use: 'sig' };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (subject) => {
  const header = encode({ alg: 'ES256', typ: 'JWT', kid: 'platform-test-key' });
  const payload = encode({ sub: subject, iss: issuer, aud: audience, iat: nowSeconds - 5, exp: nowSeconds + 300 });
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${signature.toString('base64url')}`;
};
const fetchImpl = async () => new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });
const auth = {
  jwksUrl: 'https://supabase.wandora.test/auth/v1/.well-known/jwks.json',
  issuer, audience, subjects: new Set(['platform-operator']), fetchImpl, now: () => nowSeconds * 1000,
};

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
async function close(server) { await new Promise((resolve) => server.close(resolve)); }

const snapshot = {
  generatedAt: '2026-12-27T00:00:00.000Z',
  clients: [
    {
      id: 'cliente-b',
      name: 'Cliente B',
      health: 'red',
      subscriptions: [{ product: 'elus360', status: 'past_due', billingCycle: 'monthly', amountCents: 21900 }],
    },
    {
      id: 'cliente-a',
      name: 'Cliente A',
      subscriptions: [
        { product: 'funcionario-digital', plan: 'Mensal', status: 'active', billingCycle: 'monthly', amountCents: 29700, currentPeriodEnd: '2027-01-27T00:00:00.000Z' },
        { product: 'elus360', status: 'trialing', billingCycle: 'annual', amountCents: 219000 },
      ],
    },
  ],
};

test('config accepts an optional clients snapshot file without database credentials', async () => {
  assert.deepEqual(await loadConfig({ PORT: '8790' }), { port: 8790, auth: undefined });
  const config = await loadConfig({ PORT: '8790', WANDORA_PLATFORM_ADMIN_CLIENTS_FILE: '/run/clients.json' });
  assert.equal(config.clientsFile, '/run/clients.json');
  assert.equal(config.auth, undefined);
  await assert.rejects(() => loadConfig({ WANDORA_PLATFORM_ADMIN_CLIENTS_FILE: '/run/clients\0.json' }), /invalid/);
});

test('snapshot normalizes products, derives health and produces read-only summary', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-platform-clients-'));
  const file = join(dir, 'clients.json');
  await writeFile(file, JSON.stringify(snapshot));
  const data = await loadClientsSnapshot(file);
  assert.equal(data.products.length, 2);
  assert.deepEqual(data.clients.map((client) => client.id), ['cliente-a', 'cliente-b']);
  const first = data.clients[0];
  assert.equal(first.health.status, 'yellow');
  assert.equal(first.health.label, 'Atenção');
  assert.equal(first.subscriptions[0].productLabel, 'Funcionário Digital');
  assert.equal(data.clients[1].health.status, 'red');
  assert.deepEqual(data.summary, {
    clients: 2,
    subscriptionsByProduct: { 'funcionario-digital': 1, elus360: 2 },
    health: { green: 0, yellow: 1, red: 1 },
  });
});

test('snapshot fails closed when missing or malformed', async () => {
  await assert.rejects(() => loadClientsSnapshot(undefined), (error) => error.code === 'clients-source-unconfigured');
  await assert.rejects(() => loadClientsSnapshot('/tmp/does-not-exist-clients.json'), (error) => error.code === 'clients-source-unavailable');
  const dir = await mkdtemp(join(tmpdir(), 'wandora-platform-clients-'));
  const file = join(dir, 'clients.json');
  await writeFile(file, JSON.stringify({ generatedAt: '2026-12-27T00:00:00.000Z', clients: [{ id: 'x', name: 'X', subscriptions: [{ product: 'plano-menor', status: 'active' }] }] }));
  await assert.rejects(() => loadClientsSnapshot(file), (error) => error.code === 'clients-source-invalid');
  await assert.rejects(() => loadClientsSnapshot(file), ClientsSourceError);
});

test('read-only clients route requires operator auth and rejects writes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-platform-clients-'));
  const file = join(dir, 'clients.json');
  await writeFile(file, JSON.stringify(snapshot));
  const server = createPlatformAdminServer({ port: 8790, auth, clientsFile: file });
  const base = await listen(server);
  try {
    assert.equal((await fetch(`${base}/`)).status, 200);
    assert.match(await (await fetch(`${base}/admin`)).text(), /Escritório do Aranha/);
    assert.equal((await fetch(`${base}/internal/v1/platform/clients`)).status, 401);
    assert.equal((await fetch(`${base}/internal/v1/platform/clients`, { headers: { authorization: `Bearer ${token('ordinary-tenant-owner')}` } })).status, 403);
    const response = await fetch(`${base}/internal/v1/platform/clients`, { headers: { authorization: `Bearer ${token('platform-operator')}` } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.clients.length, 2);
    assert.equal(body.clients[0].subscriptions[0].productLabel, 'Funcionário Digital');
    assert.equal((await fetch(`${base}/internal/v1/platform/clients`, { method: 'POST', headers: { authorization: `Bearer ${token('platform-operator')}` } })).status, 405);
    assert.equal((await fetch(`${base}/internal/v1/platform/clients`, { method: 'DELETE', headers: { authorization: `Bearer ${token('platform-operator')}` } })).status, 405);
  } finally { await close(server); }
});

test('clients route returns 503 when source is absent or invalid, and stays closed in standby', async () => {
  const server = createPlatformAdminServer({ port: 8790, auth });
  const base = await listen(server);
  try {
    const response = await fetch(`${base}/internal/v1/platform/clients`, { headers: { authorization: `Bearer ${token('platform-operator')}` } });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'clients-source-unconfigured' });
  } finally { await close(server); }

  const standby = createPlatformAdminServer({ port: 8790, auth: undefined });
  const standbyBase = await listen(standby);
  try {
    assert.equal((await fetch(`${standbyBase}/`)).status, 404);
    assert.equal((await fetch(`${standbyBase}/admin`)).status, 404);
    assert.equal((await fetch(`${standbyBase}/internal/v1/platform/clients`)).status, 404);
  } finally { await close(standby); }
});
