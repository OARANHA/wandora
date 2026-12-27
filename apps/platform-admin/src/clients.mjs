import { readFile } from 'node:fs/promises';

export const PRODUCTS = [
  { key: 'funcionario-digital', label: 'Funcionário Digital' },
  { key: 'elus360', label: 'ELUS360' },
];

const PRODUCT_KEYS = new Set(PRODUCTS.map((product) => product.key));
const PRODUCT_LABELS = new Map(PRODUCTS.map((product) => [product.key, product.label]));
const SUBSCRIPTION_STATUSES = new Set([
  'active', 'trialing', 'past_due', 'unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused',
]);
const BILLING_CYCLES = new Set(['monthly', 'annual']);
const HEALTH_LABELS = { green: 'Saudável', yellow: 'Atenção', red: 'Crítico' };
const HEALTH_VALUES = new Set(Object.keys(HEALTH_LABELS));
const IDENTITY = /^[A-Za-z0-9._-]{1,80}$/;
const EXTERNAL_REF = /^[A-Za-z0-9._:-]{1,128}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ClientsSourceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ClientsSourceError';
    this.code = code;
  }
}

const nonEmpty = (value, max = 200) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
const optionalString = (value, max) => value === undefined || value === null || (typeof value === 'string' && value.trim().length <= max);
const isoDate = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value));

function deriveHealth(subscriptions, explicit) {
  if (explicit !== undefined) {
    if (!HEALTH_VALUES.has(explicit)) throw new ClientsSourceError('clients-source-invalid', 'Invalid client health status.');
    return explicit;
  }
  const statuses = subscriptions.map((subscription) => subscription.status);
  if (statuses.some((status) => ['canceled', 'unpaid', 'incomplete_expired'].includes(status))) return 'red';
  if (statuses.length === 0) return 'yellow';
  if (statuses.some((status) => ['past_due', 'incomplete', 'paused', 'trialing'].includes(status))) return 'yellow';
  return 'green';
}

function normalizeClient(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ClientsSourceError('clients-source-invalid', 'Client entry must be an object.');
  }
  if (!IDENTITY.test(value.id ?? '') || !nonEmpty(value.name)) {
    throw new ClientsSourceError('clients-source-invalid', 'Client id or name is invalid.');
  }
  if (!Array.isArray(value.subscriptions) || value.subscriptions.length > 10) {
    throw new ClientsSourceError('clients-source-invalid', 'Client subscriptions must be an array of up to 10 items.');
  }
  const seenProducts = new Set();
  const subscriptions = value.subscriptions.map((subscription) => {
    if (typeof subscription !== 'object' || subscription === null || Array.isArray(subscription)) {
      throw new ClientsSourceError('clients-source-invalid', 'Subscription entry must be an object.');
    }
    if (!PRODUCT_KEYS.has(subscription.product) || seenProducts.has(subscription.product)) {
      throw new ClientsSourceError('clients-source-invalid', 'Subscription product is invalid or duplicated.');
    }
    seenProducts.add(subscription.product);
    if (!SUBSCRIPTION_STATUSES.has(subscription.status)) {
      throw new ClientsSourceError('clients-source-invalid', 'Subscription status is invalid.');
    }
    if (subscription.billingCycle !== undefined && !BILLING_CYCLES.has(subscription.billingCycle)) {
      throw new ClientsSourceError('clients-source-invalid', 'Subscription billing cycle is invalid.');
    }
    if (subscription.amountCents !== undefined
      && (!Number.isInteger(subscription.amountCents) || subscription.amountCents < 0 || subscription.amountCents > 100_000_000)) {
      throw new ClientsSourceError('clients-source-invalid', 'Subscription amount is invalid.');
    }
    if (!optionalString(subscription.plan, 80)) {
      throw new ClientsSourceError('clients-source-invalid', 'Subscription plan is invalid.');
    }
    if (subscription.currentPeriodEnd !== undefined && subscription.currentPeriodEnd !== null
      && !isoDate(subscription.currentPeriodEnd)) {
      throw new ClientsSourceError('clients-source-invalid', 'Subscription period end is invalid.');
    }
    if (subscription.externalRef !== undefined && subscription.externalRef !== null
      && !EXTERNAL_REF.test(subscription.externalRef)) {
      throw new ClientsSourceError('clients-source-invalid', 'Subscription external reference is invalid.');
    }
    if (subscription.companyId !== undefined && subscription.companyId !== null
      && !UUID_RE.test(subscription.companyId)) {
      throw new ClientsSourceError('clients-source-invalid', 'Subscription company reference is invalid.');
    }
    return {
      product: subscription.product,
      productLabel: PRODUCT_LABELS.get(subscription.product),
      plan: subscription.plan?.trim() || null,
      status: subscription.status,
      billingCycle: subscription.billingCycle ?? null,
      amountCents: subscription.amountCents ?? null,
      currentPeriodEnd: subscription.currentPeriodEnd ?? null,
      externalRef: subscription.externalRef ?? null,
      companyId: subscription.companyId ?? null,
    };
  });
  const health = deriveHealth(subscriptions, value.health);
  return {
    id: value.id,
    name: value.name.trim(),
    subscriptions,
    health: { status: health, label: HEALTH_LABELS[health] },
  };
}

export async function loadClientsSnapshot(filePath) {
  if (!filePath) {
    throw new ClientsSourceError('clients-source-unconfigured', 'Clients snapshot file is not configured.');
  }
  let raw;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch {
    throw new ClientsSourceError('clients-source-unavailable', 'Clients snapshot could not be read.');
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ClientsSourceError('clients-source-invalid', 'Clients snapshot is not valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)
    || !isoDate(parsed.generatedAt) || !Array.isArray(parsed.clients) || parsed.clients.length > 5000) {
    throw new ClientsSourceError('clients-source-invalid', 'Clients snapshot header is invalid.');
  }
  const clients = parsed.clients.map(normalizeClient);
  if (new Set(clients.map((client) => client.id)).size !== clients.length) {
    throw new ClientsSourceError('clients-source-invalid', 'Clients snapshot contains duplicate ids.');
  }
  clients.sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));

  const summary = {
    clients: clients.length,
    subscriptionsByProduct: Object.fromEntries(PRODUCTS.map((product) => [product.key, 0])),
    health: { green: 0, yellow: 0, red: 0 },
  };
  for (const client of clients) {
    summary.health[client.health.status] += 1;
    for (const subscription of client.subscriptions) summary.subscriptionsByProduct[subscription.product] += 1;
  }
  return { generatedAt: parsed.generatedAt, products: PRODUCTS, clients, summary };
}
