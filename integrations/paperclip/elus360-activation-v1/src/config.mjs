import { readFile } from 'node:fs/promises';

const readSecret = async (readFileImpl, filePath, envValue, label) => {
  if (filePath) {
    try {
      const value = (await readFileImpl(filePath, 'utf8')).trim();
      if (value) return value;
    } catch {
      throw new Error(`${label} file could not be read.`);
    }
    throw new Error(`${label} file is empty.`);
  }
  const value = envValue?.trim();
  if (value) return value;
  throw new Error(`${label} is required.`);
};

export const readPaperclipOperatorToken = async (authFile, apiBase, readFileImpl = readFile) => {
  const parsed = JSON.parse(await readFileImpl(authFile, 'utf8'));
  const credentials = parsed?.credentials && typeof parsed.credentials === 'object' ? parsed.credentials : {};
  const entries = Object.entries(credentials);
  const normalizedBase = String(apiBase).replace(/\/+$/, '');
  const match = entries.find(([url]) => String(url).replace(/\/+$/, '') === normalizedBase);
  const token = match?.[1]?.token ?? (entries.length === 1 ? entries[0][1]?.token : null);
  if (typeof token !== 'string' || token.trim().length < 8) {
    throw new Error('Paperclip operator token could not be read from auth file.');
  }
  return token.trim();
};

export async function loadActivationConfig(env = process.env, { readFileImpl = readFile } = {}) {
  if (env.STRIPE_MODE && env.STRIPE_MODE.trim().toLowerCase() !== 'test') {
    throw new Error('STRIPE_MODE must be test in this phase.');
  }
  const port = Number(env.PORT ?? '8787');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT is invalid.');
  const host = env.HOST?.trim() || '127.0.0.1';
  if (!/^[A-Za-z0-9.:-]{1,120}$/.test(host)) throw new Error('HOST is invalid.');

  const webhookSecret = await readSecret(readFileImpl, env.STRIPE_WEBHOOK_SECRET_FILE?.trim(), env.STRIPE_WEBHOOK_SECRET, 'STRIPE_WEBHOOK_SECRET');
  if (!/^whsec_[A-Za-z0-9_]{8,}$/.test(webhookSecret)) {
    throw new Error('STRIPE_WEBHOOK_SECRET must be a Stripe webhook secret.');
  }

  const paperclipApiBaseUrl = env.PAPERCLIP_API_BASE_URL?.trim();
  if (!paperclipApiBaseUrl) throw new Error('PAPERCLIP_API_BASE_URL is required.');
  let apiUrl;
  try { apiUrl = new URL(paperclipApiBaseUrl); } catch { throw new Error('PAPERCLIP_API_BASE_URL is invalid.'); }
  if (apiUrl.protocol !== 'http:' && apiUrl.protocol !== 'https:') throw new Error('PAPERCLIP_API_BASE_URL must use HTTP or HTTPS.');
  const base = apiUrl.toString().replace(/\/+$/, '');

  let paperclipToken;
  if (env.PAPERCLIP_API_TOKEN_FILE?.trim()) {
    paperclipToken = await readSecret(readFileImpl, env.PAPERCLIP_API_TOKEN_FILE.trim(), undefined, 'PAPERCLIP_API_TOKEN');
  } else if (env.PAPERCLIP_OPERATOR_AUTH_FILE?.trim()) {
    paperclipToken = await readPaperclipOperatorToken(env.PAPERCLIP_OPERATOR_AUTH_FILE.trim(), base, readFileImpl);
  } else {
    paperclipToken = await readSecret(readFileImpl, undefined, env.PAPERCLIP_API_TOKEN, 'PAPERCLIP_API_TOKEN');
  }
  if (paperclipToken.length < 8 || paperclipToken.length > 4096) throw new Error('Paperclip token is invalid.');

  const supabaseAuthUrl = env.SUPABASE_AUTH_URL?.trim() || 'https://supabase.wandora.com.br';
  let authUrl;
  try { authUrl = new URL(supabaseAuthUrl); } catch { throw new Error('SUPABASE_AUTH_URL is invalid.'); }
  if (authUrl.protocol !== 'https:') throw new Error('SUPABASE_AUTH_URL must use HTTPS.');
  const supabaseSecretKey = await readSecret(readFileImpl, env.SUPABASE_SECRET_KEY_FILE?.trim(), env.SUPABASE_SECRET_KEY, 'SUPABASE_SECRET_KEY');
  if (supabaseSecretKey.length < 16 || supabaseSecretKey.length > 4096) throw new Error('Supabase secret key is invalid.');

  const inviteRedirectTo = env.INVITE_REDIRECT_TO?.trim() || 'https://app.wandora.com.br/accept-invite';
  let redirect;
  try { redirect = new URL(inviteRedirectTo); } catch { throw new Error('INVITE_REDIRECT_TO is invalid.'); }
  if (redirect.protocol !== 'https:' || redirect.pathname !== '/accept-invite' || redirect.search || redirect.hash) {
    throw new Error('INVITE_REDIRECT_TO must be an HTTPS /accept-invite URL without query or fragment.');
  }

  const stateFile = env.ACTIVATION_STATE_FILE?.trim() || '/data/activation-state.json';
  if (!stateFile.startsWith('/') || stateFile.includes('\0') || stateFile.length > 512) {
    throw new Error('ACTIVATION_STATE_FILE is invalid.');
  }

  const modelSourceKeyFile = env.WANDORA_MODEL_SOURCE_KEY_FILE?.trim();
  let modelSourceKey;
  if (modelSourceKeyFile) {
    if (!modelSourceKeyFile.startsWith('/') || modelSourceKeyFile.includes('\0') || modelSourceKeyFile.length > 512) {
      throw new Error('WANDORA_MODEL_SOURCE_KEY_FILE is invalid.');
    }
    const value = await readSecret(readFileImpl, modelSourceKeyFile, undefined, 'WANDORA_MODEL_SOURCE_KEY');
    if (value.length < 16 || value.length > 4_096 || /[\r\n\0]/.test(value)) {
      throw new Error('WANDORA_MODEL_SOURCE_KEY is invalid.');
    }
    modelSourceKey = value;
  }

  const provisioningUrlRaw = env.WANDORA_CORE_PROVISIONING_URL?.trim();
  const provisioningSecretFile = env.WANDORA_ELUS360_PROVISIONING_SECRET_FILE?.trim();
  let provisioning;
  if (provisioningUrlRaw || provisioningSecretFile) {
    if (!provisioningUrlRaw || !provisioningSecretFile) {
      throw new Error('WANDORA_CORE_PROVISIONING_URL and WANDORA_ELUS360_PROVISIONING_SECRET_FILE must be set together.');
    }
    let provisioningUrl;
    try { provisioningUrl = new URL(provisioningUrlRaw); } catch { throw new Error('WANDORA_CORE_PROVISIONING_URL is invalid.'); }
    if (
      !['http:', 'https:'].includes(provisioningUrl.protocol)
      || provisioningUrl.username
      || provisioningUrl.password
      || provisioningUrl.pathname !== '/internal/v1/provisioning/elus360'
      || provisioningUrl.search
      || provisioningUrl.hash
    ) {
      throw new Error('WANDORA_CORE_PROVISIONING_URL must target /internal/v1/provisioning/elus360.');
    }
    const secret = await readSecret(readFileImpl, provisioningSecretFile, undefined, 'WANDORA_ELUS360_PROVISIONING_SECRET');
    if (secret.length < 32 || secret.length > 8_192) {
      throw new Error('WANDORA_ELUS360_PROVISIONING_SECRET must contain between 32 and 8192 characters.');
    }
    provisioning = { url: provisioningUrl.toString(), secret };
  }

  return {
    port,
    host,
    webhookSecret,
    paperclip: { apiBase: base, token: paperclipToken },
    invite: { authUrl: authUrl.toString().replace(/\/+$/, ''), secretKey: supabaseSecretKey, redirectTo: redirect.toString() },
    stateFile,
    ...(provisioning ? { provisioning } : {}),
    ...(modelSourceKey ? { modelSourceKey } : {}),
  };
}
