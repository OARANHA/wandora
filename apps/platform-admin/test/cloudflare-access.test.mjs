import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PlatformAuthError } from '../src/auth.mjs';
import { CloudflareAccessVerifier } from '../src/cloudflare-access.mjs';
import { loadConfig } from '../src/config.mjs';
import { readAudit } from '../src/audit.mjs';
import { createPlatformAdminServer } from '../src/server.mjs';

const supabaseIssuer = 'https://supabase.wandora.test/auth/v1';
const cfIssuer = 'https://curly-morning-9c97.cloudflareaccess.com';
const cfAudience = 'f6bf2c98c5c1baf4e4a5988864b6e8038b850a534394bcee96fb6b9ae60410d6';
const clientId = 'atlas-escritorio-client-id.access';
const nowSeconds = 1_800_000_000;

const { privateKey: supabasePrivateKey, publicKey: supabasePublicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const supabaseJwk = { ...supabasePublicKey.export({ format: 'jwk' }), kid: 'office-test-key', alg: 'ES256', use: 'sig' };
const { privateKey: cfPrivateKey, publicKey: cfPublicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const cfJwk = { ...cfPublicKey.export({ format: 'jwk' }), kid: 'cf-test-key', alg: 'RS256', use: 'sig' };
const { privateKey: otherRsaPrivateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

function operatorToken(subject = 'platform-operator') {
  const header = encode({ alg: 'ES256', typ: 'JWT', kid: 'office-test-key' });
  const payload = encode({ sub: subject, iss: supabaseIssuer, aud: 'authenticated', iat: nowSeconds - 5, exp: nowSeconds + 300 });
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), { key: supabasePrivateKey, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${signature.toString('base64url')}`;
}

function cloudflareToken({
  sub = '',
  commonName = clientId,
  type = 'app',
  aud = cfAudience,
  iss = cfIssuer,
  iat = nowSeconds - 5,
  exp = nowSeconds + 300,
  nbf,
  header = { alg: 'RS256', typ: 'JWT', kid: 'cf-test-key' },
  key = cfPrivateKey,
} = {}) {
  const payload = { type, aud: [aud], iss, iat, exp, sub };
  if (sub === '') payload.common_name = commonName;
  if (nbf !== undefined) payload.nbf = nbf;
  const encodedHeader = encode(header);
  const encodedPayload = encode(payload);
  const signature = sign('RSA-SHA256', Buffer.from(`${encodedHeader}.${encodedPayload}`), key);
  return `${encodedHeader}.${encodedPayload}.${signature.toString('base64url')}`;
}

const supabaseFetch = async () => new Response(JSON.stringify({ keys: [supabaseJwk] }), { status: 200 });
const cfFetch = async (url) => {
  assert.equal(String(url), `${cfIssuer}/cdn-cgi/access/certs`);
  return new Response(JSON.stringify({ keys: [cfJwk] }), { status: 200 });
};
const supabaseAuth = {
  jwksUrl: `${supabaseIssuer}/.well-known/jwks.json`,
  issuer: supabaseIssuer,
  audience: 'authenticated',
  subjects: new Set(['platform-operator']),
  fetchImpl: supabaseFetch,
  now: () => nowSeconds * 1000,
};
const cloudflareAccess = {
  issuer: cfIssuer,
  certsUrl: `${cfIssuer}/cdn-cgi/access/certs`,
  audience: cfAudience,
  clientIds: new Set([clientId]),
  service: 'atlas-service-token',
  fetchImpl: cfFetch,
  now: () => nowSeconds * 1000,
};

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
async function close(server) { await new Promise((resolve) => server.close(resolve)); }

const officeSnapshot = {
  generatedAt: '2026-12-28T08:00:00.000Z',
  clients: [],
  companies: [{
    id: 'b98e1128-54df-42ce-ac38-823162af3741',
    name: 'Wandora',
    prefix: 'WANAA',
    status: 'active',
    packages: ['funcionario-digital'],
    hierarchyObservable: true,
    agents: [],
    connectors: [],
  }],
};

test('Cloudflare Access verifier valida RS256/JWKS oficial e só aceita service token permitido', async () => {
  const verifier = new CloudflareAccessVerifier(cloudflareAccess);
  const service = await verifier.verify(cloudflareToken());
  assert.deepEqual(service, {
    kind: 'service', service: 'atlas-service-token', clientId, serviceToken: true, readOnly: true,
  });
  const user = await verifier.verify(cloudflareToken({ sub: 'user-uuid', commonName: '' }));
  assert.deepEqual(user, { kind: 'user', subject: 'user-uuid' });

  await assert.rejects(() => verifier.verify(cloudflareToken({ commonName: 'other-client.access' })), (error) => error instanceof PlatformAuthError && error.code === 'forbidden');
  await assert.rejects(() => verifier.verify(cloudflareToken({ aud: 'another-app-audience-tag-000000000000' })), (error) => error.code === 'unauthorized');
  await assert.rejects(() => verifier.verify(cloudflareToken({ iss: 'https://other.cloudflareaccess.com' })), (error) => error.code === 'unauthorized');
  await assert.rejects(() => verifier.verify(cloudflareToken({ exp: nowSeconds - 120 })), (error) => error.code === 'unauthorized');
  await assert.rejects(() => verifier.verify(cloudflareToken({ nbf: nowSeconds + 120 })), (error) => error.code === 'unauthorized');
  await assert.rejects(() => verifier.verify(cloudflareToken({ key: otherRsaPrivateKey })), (error) => error.code === 'unauthorized');
  await assert.rejects(() => verifier.verify(cloudflareToken({ header: { alg: 'none', typ: 'JWT', kid: 'cf-test-key' } })), (error) => error.code === 'unauthorized');
  await assert.rejects(() => verifier.verify('not-a-jwt'), (error) => error.code === 'unauthorized');

  const duplicate = new CloudflareAccessVerifier({
    ...cloudflareAccess,
    fetchImpl: async () => new Response(JSON.stringify({ keys: [cfJwk, cfJwk] }), { status: 200 }),
  });
  await assert.rejects(() => duplicate.keys(), (error) => error.code === 'jwks-unavailable');
});

test('loadConfig lê a configuração Cloudflare Access só completa e falha fechado se parcial ou inválida', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-cf-config-'));
  const subjectsFile = join(dir, 'subjects');
  const publishableFile = join(dir, 'publishable');
  await writeFile(subjectsFile, 'platform-operator\n');
  await writeFile(publishableFile, 'sb_publishable_1234567890abcdef');
  const base = {
    WANDORA_PLATFORM_ADMIN_AUTH_ENABLED: 'true',
    WANDORA_AUTH_JWKS_URL: `${supabaseIssuer}/.well-known/jwks.json`,
    WANDORA_AUTH_ISSUER: supabaseIssuer,
    WANDORA_AUTH_AUDIENCE: 'authenticated',
    WANDORA_AUTH_PUBLISHABLE_KEY_FILE: publishableFile,
    WANDORA_PLATFORM_OPERATOR_SUBJECTS_FILE: subjectsFile,
  };
  const config = await loadConfig({
    ...base,
    WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN: cfIssuer,
    WANDORA_CLOUDFLARE_ACCESS_AUDIENCE: cfAudience,
    WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS: `${clientId}, second-client.access`,
  });
  assert.equal(config.cloudflareAccess.issuer, cfIssuer);
  assert.equal(config.cloudflareAccess.certsUrl, `${cfIssuer}/cdn-cgi/access/certs`);
  assert.equal(config.cloudflareAccess.audience, cfAudience);
  assert.equal(config.cloudflareAccess.clientIds.has(clientId), true);
  assert.equal(config.cloudflareAccess.clientIds.has('second-client.access'), true);
  assert.equal(config.cloudflareAccess.service, 'atlas-service-token');

  const empty = await loadConfig({
    ...base,
    WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN: '',
    WANDORA_CLOUDFLARE_ACCESS_AUDIENCE: '',
    WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS: '',
  });
  assert.equal(empty.cloudflareAccess, undefined);

  await assert.rejects(() => loadConfig({ ...base, WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN: cfIssuer }), /set together/);
  await assert.rejects(() => loadConfig({
    ...base,
    WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'http://curly-morning-9c97.cloudflareaccess.com',
    WANDORA_CLOUDFLARE_ACCESS_AUDIENCE: cfAudience,
    WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS: clientId,
  }), /TEAM_DOMAIN/);
  await assert.rejects(() => loadConfig({
    ...base,
    WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN: 'https://example.com',
    WANDORA_CLOUDFLARE_ACCESS_AUDIENCE: cfAudience,
    WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS: clientId,
  }), /TEAM_DOMAIN/);
  await assert.rejects(() => loadConfig({
    ...base,
    WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN: cfIssuer,
    WANDORA_CLOUDFLARE_ACCESS_AUDIENCE: 'short',
    WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS: clientId,
  }), /AUDIENCE/);
  await assert.rejects(() => loadConfig({
    ...base,
    WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN: cfIssuer,
    WANDORA_CLOUDFLARE_ACCESS_AUDIENCE: cfAudience,
    WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS: 'bad id with spaces',
  }), /CLIENT_IDS/);
});

test('service token do Atlas lê somente GET, audita toda leitura/negativa e nunca executa escrita', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-cf-office-'));
  const file = join(dir, 'snapshot.json');
  await writeFile(file, JSON.stringify(officeSnapshot));
  const dataDir = join(dir, 'data');
  const server = createPlatformAdminServer({
    port: 8790, auth: supabaseAuth, cloudflareAccess, clientsFile: file, dataDir,
  });
  const base = await listen(server);
  const serviceJwt = cloudflareToken();
  const serviceHeaders = { 'cf-access-jwt-assertion': serviceJwt };
  try {
    assert.equal((await fetch(`${base}/internal/v1/platform/office`)).status, 401);
    assert.equal((await fetch(`${base}/internal/v1/platform/office`, {
      headers: { authorization: `Bearer ${operatorToken()}` },
    })).status, 200);

    const office = await fetch(`${base}/internal/v1/platform/office`, { headers: serviceHeaders });
    assert.equal(office.status, 200);
    const body = await office.json();
    assert.equal(body.companies[0].name, 'Wandora');
    assert.equal(JSON.stringify(body).includes(serviceJwt), false);

    const session = await fetch(`${base}/internal/v1/platform/session`, { headers: serviceHeaders });
    assert.equal(session.status, 200);
    assert.deepEqual(await session.json(), { platformOperator: true, readOnly: true });

    const clients = await fetch(`${base}/internal/v1/platform/clients`, { headers: serviceHeaders });
    assert.equal(clients.status, 200);

    for (const [method, path, init] of [
      ['POST', '/internal/v1/platform/actions/company-status', { headers: { ...serviceHeaders, authorization: `Bearer ${operatorToken()}`, 'content-type': 'application/json' }, body: JSON.stringify({ companyId: 'x', status: 'paused' }) }],
      ['POST', '/internal/v1/platform/refresh', { headers: serviceHeaders }],
      ['POST', '/internal/v1/platform/auth/login', { headers: { ...serviceHeaders, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.com', password: 'x' }) }],
      ['PUT', '/internal/v1/platform/office', { headers: serviceHeaders }],
    ]) {
      const response = await fetch(`${base}${path}`, { method, ...init });
      assert.equal(response.status, 403, `${method} ${path}`);
      assert.deepEqual(await response.json(), { error: 'service-token-read-only' }, `${method} ${path}`);
    }

    const wrongAudience = cloudflareToken({ aud: 'another-app-audience-tag-000000000000' });
    assert.equal((await fetch(`${base}/internal/v1/platform/office`, {
      headers: { 'cf-access-jwt-assertion': wrongAudience },
    })).status, 401);
    const forged = cloudflareToken({ key: otherRsaPrivateKey });
    assert.equal((await fetch(`${base}/internal/v1/platform/office`, {
      headers: { 'cf-access-jwt-assertion': forged },
    })).status, 401);
    const forbidden = cloudflareToken({ commonName: 'other-client.access' });
    assert.equal((await fetch(`${base}/internal/v1/platform/office`, {
      headers: { 'cf-access-jwt-assertion': forbidden },
    })).status, 403);
    const humanOnly = cloudflareToken({ sub: 'user-uuid', commonName: '' });
    assert.equal((await fetch(`${base}/internal/v1/platform/office`, {
      headers: { 'cf-access-jwt-assertion': humanOnly },
    })).status, 401);

    const rawAudit = await readFile(join(dataDir, 'audit.jsonl'), 'utf8');
    const entries = rawAudit.trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(entries.length, 7);
    assert.ok(entries.every((entry) => entry.actor.subject === 'atlas-service-token' && entry.actor.serviceToken === true));
    assert.deepEqual(entries.map((entry) => entry.action), [
      'service-token.office.read',
      'service-token.session.read',
      'service-token.clients.read',
      'service-token.write.denied',
      'service-token.write.denied',
      'service-token.write.denied',
      'service-token.write.denied',
    ]);
    assert.ok(entries.slice(3).every((entry) => entry.result === 'denied' && entry.error === 'service-token-read-only'));
    assert.equal(rawAudit.includes(serviceJwt), false);
    assert.equal(rawAudit.includes(clientId), false);

    const auditRoute = await fetch(`${base}/internal/v1/platform/audit?limit=50`, { headers: serviceHeaders });
    assert.equal(auditRoute.status, 200);
    const auditBody = await auditRoute.json();
    assert.equal(auditBody.entries[0].action, 'service-token.audit.read');
    assert.equal(auditBody.entries[0].actor.subject, 'atlas-service-token');
    const persisted = await readAudit(join(dataDir, 'audit.jsonl'), 50);
    assert.equal(persisted[0].action, 'service-token.audit.read');
  } finally { await close(server); }
});

test('service token não lê sem auditoria disponível e fica desabilitado sem configuração Cloudflare', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wandora-cf-failclosed-'));
  const file = join(dir, 'snapshot.json');
  await writeFile(file, JSON.stringify(officeSnapshot));
  const server = createPlatformAdminServer({
    port: 8790, auth: supabaseAuth, cloudflareAccess, clientsFile: file,
  });
  const base = await listen(server);
  const serviceHeaders = { 'cf-access-jwt-assertion': cloudflareToken() };
  try {
    const response = await fetch(`${base}/internal/v1/platform/office`, { headers: serviceHeaders });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'audit-unavailable' });
  } finally { await close(server); }

  const disabled = createPlatformAdminServer({ port: 8790, auth: supabaseAuth, clientsFile: file });
  const disabledBase = await listen(disabled);
  try {
    const response = await fetch(`${disabledBase}/internal/v1/platform/office`, { headers: serviceHeaders });
    assert.equal(response.status, 401);
  } finally { await close(disabled); }
});
