import { verifyStripeSignature } from './stripe.mjs';
import {
  ActivationError,
  activateElus360ForCompany,
} from './paperclip.mjs';

export const ELIGIBLE_ELUS360_EVENT_TYPES = Object.freeze([
  'checkout.session.completed',
  'invoice.paid',
  'customer.subscription.created',
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function companyIdFromMetadata(value) {
  if (!value || typeof value !== 'object') return null;
  const metadata = value.metadata;
  if (!metadata || typeof metadata !== 'object') return null;
  return typeof metadata.paperclip_company_id === 'string' ? metadata.paperclip_company_id : null;
}

export function extractCompanyIdFromEvent(event) {
  const object = event?.data?.object;
  if (!object || typeof object !== 'object') return null;
  const candidates = [
    object.client_reference_id,
    companyIdFromMetadata(object),
    companyIdFromMetadata(object.subscription_details),
    companyIdFromMetadata(object.parent?.subscription_details),
    object.subscription_details?.metadata?.paperclip_company_id,
    object.parent?.subscription_details?.metadata?.paperclip_company_id,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && UUID_RE.test(candidate)) return candidate;
  }
  return null;
}

export function createStripeActivationService({
  api,
  webhookSecret,
  toleranceSeconds = 300,
  nowSeconds = () => Math.floor(Date.now() / 1000),
  processedEvents = new Set(),
  resolveAgent = true,
  agentId,
}) {
  if (!api) throw new Error('Paperclip API client is required');
  if (!webhookSecret) throw new Error('Stripe webhook secret is required');

  async function handleRawEvent({ rawBody, signatureHeader }) {
    const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
    if (typeof body !== 'string') {
      throw new ActivationError('invalid-body', 'Raw request body is required.', 400);
    }
    if (!verifyStripeSignature({
      rawBody: body,
      signatureHeader,
      secret: webhookSecret,
      toleranceSeconds,
      nowSeconds: nowSeconds(),
    })) {
      throw new ActivationError('invalid-signature', 'Stripe-Signature verification failed.', 400);
    }

    let event;
    try {
      event = JSON.parse(body);
    } catch {
      throw new ActivationError('invalid-json', 'Stripe event body is not valid JSON.', 400);
    }
    if (!event || typeof event !== 'object' || typeof event.id !== 'string') {
      throw new ActivationError('invalid-event', 'Stripe event is missing an id.', 400);
    }
    if (event.livemode !== false) {
      throw new ActivationError(
        'live-mode-rejected',
        'Only Stripe test-mode events (livemode=false) may activate ELUS360 in this phase.',
        403,
      );
    }
    if (!ELIGIBLE_ELUS360_EVENT_TYPES.includes(event.type)) {
      return { status: 'ignored', eventId: event.id, reason: 'event-type-not-eligible' };
    }
    const companyId = extractCompanyIdFromEvent(event);
    if (!companyId) {
      throw new ActivationError(
        'company-reference-missing',
        'Stripe event has no paperclip_company_id/client_reference_id uuid.',
        422,
      );
    }
    if (processedEvents.has(event.id)) {
      return { status: 'duplicate-event', eventId: event.id, companyId };
    }

    const activation = await activateElus360ForCompany(api, {
      companyId,
      ...(agentId ? { agentId } : {}),
      resolveAgent,
    });
    processedEvents.add(event.id);
    return { status: 'processed', eventId: event.id, companyId, activation };
  }

  return { handleRawEvent, processedEvents };
}
