import { createHash } from 'node:crypto';
import { verifyStripeSignature } from './stripe.mjs';
import { normalizeInviteEmail } from './invite.mjs';
import {
  ActivationError,
  activateElus360ForCompany,
  ensureOrganizationAdapterConfig,
} from './paperclip.mjs';
import { createMemoryStateStore } from './state.mjs';
import { extractProvisioningMetadata } from './provisioning.mjs';

export const ELIGIBLE_ELUS360_EVENT_TYPES = Object.freeze([
  'checkout.session.completed',
  'invoice.paid',
  'customer.subscription.created',
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRODUCT = 'elus360';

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

function productMetadata(object) {
  const candidates = [
    object?.metadata,
    object?.subscription_details?.metadata,
    object?.parent?.subscription_details?.metadata,
  ];
  return candidates.find((metadata) => metadata && typeof metadata === 'object') ?? null;
}

export function isElus360ProductEvent(event) {
  const object = event?.data?.object;
  const metadata = productMetadata(object);
  return metadata?.product === PRODUCT;
}

export function extractInviteEmailFromEvent(event) {
  const object = event?.data?.object;
  if (!object || typeof object !== 'object') return null;
  return normalizeInviteEmail(object.customer_details?.email) ?? normalizeInviteEmail(object.customer_email);
}

function emailHashOf(email) {
  return createHash('sha256').update(email).digest('hex').slice(0, 16);
}

function provisioningSummary(record) {
  if (!record) return null;
  return {
    status: record.status ?? null,
    ...(record.organizationId ? { organizationId: record.organizationId } : {}),
    ...(record.userId ? { userId: record.userId } : {}),
    ...(record.employeeId ? { employeeId: record.employeeId } : {}),
    ...(record.employeeStatus ? { employeeStatus: record.employeeStatus } : {}),
    ...(record.reason ? { reason: record.reason } : {}),
  };
}

function activationSummary(activation) {
  return {
    status: activation?.status ?? null,
    companyId: activation?.companyId ?? null,
    connectionId: activation?.connectionId ?? null,
    agentId: activation?.agentId ?? null,
    catalog: activation?.catalog ?? null,
  };
}

export function createStripeActivationService({
  api,
  webhookSecret,
  inviteClient = null,
  stateStore = createMemoryStateStore(),
  toleranceSeconds = 300,
  nowSeconds = () => Math.floor(Date.now() / 1000),
  now = () => new Date(nowSeconds() * 1000),
  processedEvents = new Set(),
  provisioningClient = null,
  resolveAgent = true,
  agentId,
}) {
  if (!api) throw new Error('Paperclip API client is required');
  if (!webhookSecret) throw new Error('Stripe webhook secret is required');
  if (!stateStore || typeof stateStore.load !== 'function' || typeof stateStore.save !== 'function') {
    throw new Error('Activation state store is required');
  }

  let queue = Promise.resolve();
  const serialized = (task) => {
    const run = queue.then(task, task);
    queue = run.then(() => undefined, () => undefined);
    return run;
  };

  async function processRawEvent({ rawBody, signatureHeader }) {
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
    const object = event?.data?.object;
    if (event.type === 'checkout.session.completed'
      && typeof object?.payment_status === 'string'
      && !['paid', 'no_payment_required'].includes(object.payment_status)) {
      return { status: 'ignored', eventId: event.id, reason: 'checkout-not-paid' };
    }
    const companyId = extractCompanyIdFromEvent(event);
    if (!companyId) {
      throw new ActivationError(
        'company-reference-missing',
        'Stripe event has no paperclip_company_id/client_reference_id uuid.',
        422,
      );
    }
    if (!isElus360ProductEvent(event)) {
      throw new ActivationError(
        'product-not-eligible',
        'Stripe event is not marked as the reviewed ELUS360 product.',
        422,
      );
    }
    if (processedEvents.has(event.id)) {
      return { status: 'duplicate-event', eventId: event.id, companyId };
    }

    const state = await stateStore.load();
    const existingEvent = state.events[event.id];
    if (existingEvent?.status === 'processed') {
      processedEvents.add(event.id);
      return {
        status: 'duplicate-event',
        eventId: event.id,
        companyId: existingEvent.companyId ?? companyId,
        activation: existingEvent.activation ?? null,
        invite: existingEvent.invite ?? null,
        ...(existingEvent.provisioning ? { provisioning: existingEvent.provisioning } : {}),
      };
    }

    const email = extractInviteEmailFromEvent(event);
    const provisioningIntent = extractProvisioningMetadata(event, email);
    if (provisioningIntent?.error) {
      throw new ActivationError(provisioningIntent.error, 'Provisioning profile metadata is invalid.', 422);
    }
    if (provisioningIntent?.profile && !provisioningClient) {
      throw new ActivationError('provisioning-not-configured', 'Core provisioning client is not configured.', 503);
    }

    let activation;
    if (existingEvent?.status === 'activated' && existingEvent.activation) {
      activation = existingEvent.activation;
    } else {
      activation = await activateElus360ForCompany(api, {
        companyId,
        ...(agentId ? { agentId } : {}),
        resolveAgent,
      });
      state.events[event.id] = {
        status: 'activated',
        companyId,
        activation: activationSummary(activation),
        updatedAt: now().toISOString(),
      };
      await stateStore.save(state);
    }

    const hash = email ? emailHashOf(email) : null;
    let inviteResult = null;
    const priorInvite = state.invites[companyId];
    if (priorInvite) {
      const status = priorInvite.status === 'sent' ? 'already-sent' : priorInvite.status;
      inviteResult = { status, ...(priorInvite.emailHash ? { emailHash: priorInvite.emailHash } : {}) };
    } else if (!email) {
      inviteResult = { status: 'skipped-no-email' };
    } else if (!inviteClient) {
      inviteResult = { status: 'invite-not-configured', emailHash: hash };
    } else {
      state.invites[companyId] = {
        status: 'attempted',
        emailHash: hash,
        eventId: event.id,
        attemptedAt: now().toISOString(),
      };
      await stateStore.save(state);
      try {
        const invited = await inviteClient.invite({ email });
        state.invites[companyId] = {
          status: 'sent',
          emailHash: hash,
          eventId: event.id,
          attemptedAt: state.invites[companyId].attemptedAt,
          sentAt: now().toISOString(),
          providerStatus: invited?.httpStatus ?? null,
          userId: invited?.userId ?? null,
        };
        inviteResult = { status: 'sent', emailHash: hash };
      } catch (error) {
        const ambiguous = error?.ambiguous === true;
        state.invites[companyId] = {
          status: ambiguous ? 'ambiguous' : 'failed',
          emailHash: hash,
          eventId: event.id,
          attemptedAt: state.invites[companyId].attemptedAt,
          failedAt: now().toISOString(),
          errorCode: typeof error?.code === 'string' ? error.code.slice(0, 80) : 'invite-error',
          providerStatus: Number.isInteger(error?.status) ? error.status : null,
        };
        inviteResult = {
          status: state.invites[companyId].status,
          emailHash: hash,
          errorCode: state.invites[companyId].errorCode,
        };
      }
      await stateStore.save(state);
    }

    let provisioning = null;
    if (provisioningIntent?.profile) {
      const requestKey = `elus360:provision:${companyId}`;
      const prior = state.provisioning[requestKey];
      if (prior?.status === 'completed') {
        provisioning = provisioningSummary(prior);
      } else {
        const invitedUserId = state.invites[companyId]?.userId ?? null;
        if (!invitedUserId) {
          provisioning = { status: 'pending-invite', reason: 'invite-user-id-unavailable' };
          state.provisioning[requestKey] = {
            status: 'pending-invite',
            reason: 'invite-user-id-unavailable',
            companyId,
            eventId: event.id,
            updatedAt: now().toISOString(),
          };
          await stateStore.save(state);
        } else {
          try {
            const adapterSecret = provisioningClient.deriveOrganizationAdapterSecret(companyId);
            await ensureOrganizationAdapterConfig(api, { companyId, secret: adapterSecret });
            const provisioned = await provisioningClient.provision({
              requestKey,
              paperclipCompanyId: companyId,
              supabaseUserId: invitedUserId,
              profile: provisioningIntent.profile,
            });
            provisioning = {
              status: 'completed',
              organizationId: provisioned.organizationId,
              userId: provisioned.userId,
              employeeId: provisioned.employeeId,
              employeeStatus: provisioned.employeeStatus,
            };
            state.provisioning[requestKey] = {
              ...provisioning,
              companyId,
              eventId: event.id,
              updatedAt: now().toISOString(),
            };
            await stateStore.save(state);
          } catch (error) {
            const errorCode = typeof error?.code === 'string' ? error.code.slice(0, 80) : 'provisioning-error';
            const terminal = error?.retryable === false || error?.status === 409 || error?.status === 422;
            state.provisioning[requestKey] = {
              status: terminal ? 'failed' : 'uncertain',
              errorCode,
              companyId,
              eventId: event.id,
              updatedAt: now().toISOString(),
            };
            state.events[event.id] = {
              status: 'activated',
              companyId,
              activation: activationSummary(activation),
              invite: inviteResult,
              updatedAt: now().toISOString(),
            };
            await stateStore.save(state);
            throw new ActivationError(
              'provisioning-failed',
              `Core provisioning failed (${errorCode}); retry the same event safely.`,
              error?.status === 409 ? 409 : 503,
            );
          }
        }
      }
    }

    state.events[event.id] = {
      status: 'processed',
      companyId,
      activation: activationSummary(activation),
      invite: inviteResult,
      ...(provisioning ? { provisioning } : {}),
      updatedAt: now().toISOString(),
    };
    await stateStore.save(state);
    processedEvents.add(event.id);
    return {
      status: 'processed',
      eventId: event.id,
      companyId,
      activation,
      invite: inviteResult,
      ...(provisioning ? { provisioning } : {}),
    };
  }

  return {
    handleRawEvent(input) {
      return serialized(() => processRawEvent(input));
    },
    processedEvents,
  };
}
