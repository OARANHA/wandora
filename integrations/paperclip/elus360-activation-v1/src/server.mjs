import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createStripeActivationService } from './handler.mjs';
import { createSupabaseInviteClient } from './invite.mjs';
import { createCoreProvisioningClient } from './provisioning.mjs';
import { ActivationError, PaperclipApi, PaperclipApiError } from './paperclip.mjs';
import { createFileStateStore, createMemoryStateStore } from './state.mjs';
import { loadActivationConfig } from './config.mjs';

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new ActivationError('body-too-large', 'Stripe event body is too large.', 413));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function sanitizeResponse(value) {
  if (Array.isArray(value)) return value.map(sanitizeResponse);
  if (!value || typeof value !== 'object') return value;
  const clean = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === 'secretId') continue;
    clean[key] = sanitizeResponse(child);
  }
  return clean;
}

export function createActivationHttpServer(options) {
  const service = createStripeActivationService(options);

  return createServer(async (request, response) => {
    const write = (status, payload) => {
      response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      response.end(JSON.stringify(payload));
    };

    if (request.method === 'GET' && request.url === '/health') {
      write(200, {
        status: 'ok',
        mode: 'stripe-test-only',
        inviteConfigured: Boolean(options.inviteClient),
        provisioningConfigured: Boolean(options.provisioningClient),
        modelCredentialCopyConfigured: Boolean(options.modelSourceKey),
        durableState: Boolean(options.stateStore?.durable),
      });
      return;
    }
    if (request.method !== 'POST' || request.url !== '/internal/stripe/elus360-activation') {
      write(404, { error: 'not_found' });
      return;
    }
    try {
      const rawBody = await readBody(request);
      const result = await service.handleRawEvent({
        rawBody,
        signatureHeader: request.headers['stripe-signature'],
      });
      write(200, sanitizeResponse(result));
    } catch (error) {
      if (error instanceof ActivationError) {
        write(error.status, { error: error.code, message: error.message });
        return;
      }
      if (error instanceof PaperclipApiError) {
        write(502, { error: 'paperclip-api-error', message: error.message, paperclipStatus: error.status });
        return;
      }
      write(500, { error: 'internal-error', message: 'Activation failed without exposing request data.' });
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const config = await loadActivationConfig(process.env);
  const api = new PaperclipApi({
    baseUrl: config.paperclip.apiBase,
    token: config.paperclip.token,
  });
  const inviteClient = createSupabaseInviteClient({
    authUrl: config.invite.authUrl,
    secretKey: config.invite.secretKey,
    redirectTo: config.invite.redirectTo,
  });
  const stateStore = createFileStateStore(config.stateFile);
  const provisioningClient = config.provisioning
    ? createCoreProvisioningClient(config.provisioning)
    : null;
  const server = createActivationHttpServer({
    api,
    webhookSecret: config.webhookSecret,
    inviteClient,
    stateStore,
    ...(provisioningClient ? { provisioningClient } : {}),
    ...(config.modelSourceKey ? { modelSourceKey: config.modelSourceKey } : {}),
  });
  server.listen(config.port, config.host, () => {
    process.stdout.write(`elus360-activation listening on http://${config.host}:${config.port}\n`);
  });
}

export { createMemoryStateStore };
