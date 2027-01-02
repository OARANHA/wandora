import { readFile } from 'node:fs/promises';

const enabled = (value, name) => {
  const normalized = (value ?? 'false').trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new Error(`${name} must be true or false.`);
};

const required = (env, name) => {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required when Platform Admin auth is enabled.`);
  return value;
};

const optionalFile = (env, name) => {
  const value = env[name]?.trim();
  if (!value) return undefined;
  if (value.length > 1024 || value.includes('\0')) throw new Error(`${name} is invalid.`);
  return value;
};

const optionalString = (env, name, pattern, max = 1024) => {
  const value = env[name]?.trim();
  if (!value) return undefined;
  if (value.length > max || value.includes('\0') || (pattern && !pattern.test(value))) {
    throw new Error(`${name} is invalid.`);
  }
  return value;
};

const port = (value) => {
  const parsed = Number(value ?? 8790);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) throw new Error('PORT is invalid.');
  return parsed;
};

const refreshMs = (value) => {
  if (value === undefined || value === null || String(value).trim() === '') return 60_000;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 10_000 || parsed > 3_600_000) {
    throw new Error('WANDORA_OFFICE_REFRESH_MS must be between 10000 and 3600000.');
  }
  return parsed;
};

const safeUrl = (value, name) => {
  let url;
  try { url = new URL(value); } catch { throw new Error(`${name} is invalid.`); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`${name} must use HTTP or HTTPS.`);
  return url.toString().replace(/\/+$/, '');
};

function parseCloudflareAccess(env) {
  const teamDomainRaw = optionalString(env, 'WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN', undefined, 255);
  const audience = optionalString(env, 'WANDORA_CLOUDFLARE_ACCESS_AUDIENCE', undefined, 128);
  const clientIdsRaw = optionalString(env, 'WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS', undefined, 1024);
  if (!teamDomainRaw && !audience && !clientIdsRaw) return undefined;
  if (!teamDomainRaw || !audience || !clientIdsRaw) {
    throw new Error('WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN, WANDORA_CLOUDFLARE_ACCESS_AUDIENCE and WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS must be set together.');
  }
  let teamUrl;
  try { teamUrl = new URL(teamDomainRaw); } catch { throw new Error('WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN is invalid.'); }
  if (
    teamUrl.protocol !== 'https:'
    || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(teamUrl.hostname)
    || teamUrl.port
    || teamUrl.username
    || teamUrl.password
    || teamUrl.search
    || teamUrl.hash
    || (teamUrl.pathname !== '/' && teamUrl.pathname !== '')
  ) {
    throw new Error('WANDORA_CLOUDFLARE_ACCESS_TEAM_DOMAIN must be the HTTPS team domain ending in .cloudflareaccess.com.');
  }
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(audience)) {
    throw new Error('WANDORA_CLOUDFLARE_ACCESS_AUDIENCE is invalid.');
  }
  const clientIds = clientIdsRaw.split(',').map((value) => value.trim()).filter(Boolean);
  if (clientIds.length < 1 || clientIds.length > 8 || new Set(clientIds).size !== clientIds.length
    || clientIds.some((value) => !/^[A-Za-z0-9._-]{8,255}$/.test(value))) {
    throw new Error('WANDORA_CLOUDFLARE_ACCESS_SERVICE_TOKEN_CLIENT_IDS is invalid.');
  }
  const issuer = `https://${teamUrl.hostname}`;
  return {
    issuer,
    certsUrl: `${issuer}/cdn-cgi/access/certs`,
    audience,
    clientIds: new Set(clientIds),
    service: 'atlas-service-token',
  };
}

export async function loadConfig(env = process.env) {
  for (const forbidden of [
    'WANDORA_PLATFORM_ADMIN_DB_PASSWORD',
    'WANDORA_PLATFORM_ADMIN_DB_PASSWORD_FILE',
    'WANDORA_PLATFORM_ADMIN_DATABASE_URL',
  ]) {
    if (env[forbidden]?.trim()) throw new Error(`${forbidden} is forbidden in Platform Admin Runtime V1.`);
  }

  const clientsFile = optionalFile(env, 'WANDORA_PLATFORM_ADMIN_CLIENTS_FILE');
  const officeDataDir = optionalFile(env, 'WANDORA_OFFICE_DATA_DIR');
  const hostDataPath = optionalFile(env, 'WANDORA_HOST_DATA_PATH');
  const paperclipApiBase = optionalString(env, 'WANDORA_PAPERCLIP_API_BASE', /^https?:\/\/\S+$/, 512);
  const paperclipAuthFile = optionalFile(env, 'WANDORA_PAPERCLIP_AUTH_FILE');
  const stripeKeyFile = optionalFile(env, 'WANDORA_STRIPE_TEST_SECRET_KEY_FILE');
  const stripeApiBase = optionalString(env, 'WANDORA_STRIPE_API_BASE', /^https?:\/\/\S+$/, 512);
  const elusPriceId = optionalString(env, 'WANDORA_STRIPE_ELUS360_PRICE_ID', /^price_[A-Za-z0-9]{8,}$/, 120);
  const funcionarioPriceId = optionalString(env, 'WANDORA_STRIPE_FUNCIONARIO_PRICE_ID', /^price_[A-Za-z0-9]{8,}$/, 120);
  const hireIntakeTokenFile = optionalFile(env, 'WANDORA_HIRE_INTAKE_TOKEN_FILE');
  const elusBridgeTokenFile = optionalFile(env, 'WANDORA_ELUS360_BRIDGE_TOKEN_FILE');
  const checkoutSuccessUrl = optionalString(env, 'WANDORA_ELUS360_CHECKOUT_SUCCESS_URL', /^https?:\/\/\S+$/, 1024);
  const checkoutCancelUrl = optionalString(env, 'WANDORA_ELUS360_CHECKOUT_CANCEL_URL', /^https?:\/\/\S+$/, 1024);
  const coreIdentityServicesUrl = optionalString(env, 'WANDORA_CORE_IDENTITY_SERVICES_URL', /^https?:\/\/\S+$/, 512);
  const coreIdentityServicesTokenFile = optionalFile(env, 'WANDORA_CORE_IDENTITY_SERVICES_TOKEN_FILE');
  const elus360ActivationStateFile = optionalFile(env, 'WANDORA_ELUS360_ACTIVATION_STATE_FILE');
  if (elus360ActivationStateFile && !elus360ActivationStateFile.startsWith('/')) {
    throw new Error('WANDORA_ELUS360_ACTIVATION_STATE_FILE must be an absolute mounted file.');
  }

  const extras = {};
  if (officeDataDir) extras.dataDir = officeDataDir;
  if (elus360ActivationStateFile) extras.elus360ActivationStateFile = elus360ActivationStateFile;
  if (hostDataPath) extras.hostDataPath = hostDataPath;
  if (paperclipApiBase || paperclipAuthFile) {
    if (!paperclipApiBase || !paperclipAuthFile) {
      throw new Error('WANDORA_PAPERCLIP_API_BASE and WANDORA_PAPERCLIP_AUTH_FILE must be set together.');
    }
    extras.paperclip = { apiBase: safeUrl(paperclipApiBase, 'WANDORA_PAPERCLIP_API_BASE'), authFile: paperclipAuthFile };
  }
  if (Boolean(coreIdentityServicesUrl) !== Boolean(coreIdentityServicesTokenFile)) {
    throw new Error('WANDORA_CORE_IDENTITY_SERVICES_URL and WANDORA_CORE_IDENTITY_SERVICES_TOKEN_FILE must be set together.');
  }
  if (coreIdentityServicesUrl && coreIdentityServicesTokenFile) {
    if (!coreIdentityServicesTokenFile.startsWith('/')) {
      throw new Error('WANDORA_CORE_IDENTITY_SERVICES_TOKEN_FILE must be an absolute mounted file.');
    }
    const url = safeUrl(coreIdentityServicesUrl, 'WANDORA_CORE_IDENTITY_SERVICES_URL');
    const parsed = new URL(url);
    if (
      parsed.protocol !== 'http:'
      || parsed.hostname !== 'wandora-core'
      || parsed.port !== '8788'
      || parsed.pathname !== '/internal/v1/office/identity-services'
      || parsed.search
      || parsed.hash
      || parsed.username
      || parsed.password
    ) {
      throw new Error('WANDORA_CORE_IDENTITY_SERVICES_URL must target the private canonical Core Office projection route.');
    }
    extras.coreIdentity = { url: parsed.toString(), tokenFile: coreIdentityServicesTokenFile };
  }
  if (stripeKeyFile) {
    let stripeKey;
    try {
      stripeKey = (await readFile(stripeKeyFile, 'utf8')).trim();
    } catch {
      throw new Error('Stripe test secret key file could not be read.');
    }
    if (!/^(sk|rk)_test_[A-Za-z0-9_]{8,}$/.test(stripeKey)) {
      throw new Error('Stripe key must be a test-mode secret key (sk_test_ or rk_test_).');
    }
    extras.stripe = {
      secretKey: stripeKey,
      apiBase: stripeApiBase ? safeUrl(stripeApiBase, 'WANDORA_STRIPE_API_BASE') : 'https://api.stripe.com',
      ...(elusPriceId ? { elus360PriceId: elusPriceId } : {}),
      ...(funcionarioPriceId ? { funcionarioPriceId } : {}),
      successUrl: checkoutSuccessUrl ? safeUrl(checkoutSuccessUrl, 'WANDORA_ELUS360_CHECKOUT_SUCCESS_URL') : 'https://control.wandora.com.br/escritorio/?checkout=sucesso',
      cancelUrl: checkoutCancelUrl ? safeUrl(checkoutCancelUrl, 'WANDORA_ELUS360_CHECKOUT_CANCEL_URL') : 'https://control.wandora.com.br/escritorio/?checkout=cancelado',
    };
  }
  if (env.WANDORA_OFFICE_REFRESH_MS?.trim()) extras.refreshMs = refreshMs(env.WANDORA_OFFICE_REFRESH_MS);

  let elusBridgeToken;
  if (elusBridgeTokenFile) {
    if (!elusBridgeTokenFile.startsWith('/')) {
      throw new Error('WANDORA_ELUS360_BRIDGE_TOKEN_FILE must be an absolute mounted file.');
    }
    let token;
    try {
      token = (await readFile(elusBridgeTokenFile, 'utf8')).trim();
    } catch {
      throw new Error('ELUS360 bridge token file could not be read.');
    }
    if (!/^[A-Za-z0-9._~-]{24,4096}$/.test(token)) {
      throw new Error('ELUS360 bridge token is invalid.');
    }
    elusBridgeToken = token;
  }
  if (elusBridgeToken) extras.elusBridgeToken = elusBridgeToken;

  const authEnabled = enabled(env.WANDORA_PLATFORM_ADMIN_AUTH_ENABLED, 'WANDORA_PLATFORM_ADMIN_AUTH_ENABLED');
  if (!authEnabled) {
    return { port: port(env.PORT), ...(clientsFile ? { clientsFile } : {}), ...extras, auth: undefined };
  }

  const jwksUrl = required(env, 'WANDORA_AUTH_JWKS_URL');
  const url = new URL(jwksUrl);
  if (url.protocol !== 'https:') throw new Error('WANDORA_AUTH_JWKS_URL must use HTTPS.');

  const issuer = required(env, 'WANDORA_AUTH_ISSUER');
  const issuerUrl = new URL(issuer);
  if (issuerUrl.protocol !== 'https:') throw new Error('WANDORA_AUTH_ISSUER must use HTTPS.');
  const tokenUrl = new URL('token?grant_type=password', issuer.endsWith('/') ? issuer : `${issuer}/`).toString();

  const subjectsFile = required(env, 'WANDORA_PLATFORM_OPERATOR_SUBJECTS_FILE');
  const subjects = (await readFile(subjectsFile, 'utf8'))
    .split(/\r?\n/)
    .map((value) => value.trim())
    .filter(Boolean);
  if (subjects.length < 1 || subjects.length > 32 || new Set(subjects).size !== subjects.length) {
    throw new Error('Platform operator subject allow-list is invalid.');
  }
  if (subjects.some((subject) => subject.length > 255)) throw new Error('Platform operator subject is invalid.');

  const publishableKeyFile = required(env, 'WANDORA_AUTH_PUBLISHABLE_KEY_FILE');
  let publishableKey;
  try {
    publishableKey = (await readFile(publishableKeyFile, 'utf8')).trim();
  } catch {
    throw new Error('Platform Auth publishable key file could not be read.');
  }
  if (!/^[A-Za-z0-9._-]{20,4096}$/.test(publishableKey)) {
    throw new Error('Platform Auth publishable key is invalid.');
  }

  const cloudflareAccess = parseCloudflareAccess(env);
  let hireIntake;
  if (hireIntakeTokenFile) {
    if (!hireIntakeTokenFile.startsWith('/')) {
      throw new Error('WANDORA_HIRE_INTAKE_TOKEN_FILE must be an absolute mounted file.');
    }
    let token;
    try {
      token = (await readFile(hireIntakeTokenFile, 'utf8')).trim();
    } catch {
      throw new Error('Hire intake token file could not be read.');
    }
    if (!/^[A-Za-z0-9._~-]{24,4096}$/.test(token)) {
      throw new Error('Hire intake token is invalid.');
    }
    hireIntake = { token };
  }
  return {
    port: port(env.PORT),
    ...(clientsFile ? { clientsFile } : {}),
    ...extras,
    ...(cloudflareAccess ? { cloudflareAccess } : {}),
    ...(hireIntake ? { hireIntake } : {}),
    auth: {
      jwksUrl,
      issuer,
      audience: required(env, 'WANDORA_AUTH_AUDIENCE'),
      subjects: new Set(subjects),
      publishableKey,
      tokenUrl,
    },
  };
}
