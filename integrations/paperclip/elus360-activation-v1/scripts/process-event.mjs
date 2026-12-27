#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { createStripeActivationService } from '../src/handler.mjs';
import { ActivationError, PaperclipApi } from '../src/paperclip.mjs';

const path = process.argv[2];
if (!path) {
  process.stderr.write('usage: process-event.mjs <raw-stripe-event.json> (signature via STRIPE_SIGNATURE)\n');
  process.exit(2);
}

const rawBody = await readFile(path, 'utf8');
const api = new PaperclipApi({
  baseUrl: process.env.PAPERCLIP_API_BASE_URL,
  token: process.env.PAPERCLIP_API_TOKEN,
});
const service = createStripeActivationService({
  api,
  webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
});

try {
  const result = await service.handleRawEvent({
    rawBody,
    signatureHeader: process.env.STRIPE_SIGNATURE,
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  if (error instanceof ActivationError) {
    process.stderr.write(`${JSON.stringify({ error: error.code, message: error.message })}\n`);
    process.exit(1);
  }
  process.stderr.write(`${JSON.stringify({ error: 'activation-failed', message: String(error?.message ?? error) })}\n`);
  process.exit(1);
}
