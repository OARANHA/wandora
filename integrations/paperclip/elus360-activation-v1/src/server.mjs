import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createStripeActivationService } from './handler.mjs';
import { ActivationError, PaperclipApi, PaperclipApiError } from './paperclip.mjs';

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

export function createActivationHttpServer(options) {
  const service = createStripeActivationService(options);

  return createServer(async (request, response) => {
    const write = (status, payload) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(payload));
    };

    if (request.method === 'GET' && request.url === '/health') {
      write(200, { status: 'ok', mode: 'stripe-test-only' });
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
      write(200, result);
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
  const port = Number(process.env.PORT ?? '8787');
  const host = process.env.HOST ?? '127.0.0.1';
  const api = new PaperclipApi({
    baseUrl: process.env.PAPERCLIP_API_BASE_URL,
    token: process.env.PAPERCLIP_API_TOKEN,
  });
  const server = createActivationHttpServer({
    api,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  });
  server.listen(port, host, () => {
    process.stdout.write(`elus360-activation listening on http://${host}:${port}\n`);
  });
}
