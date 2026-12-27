import { createHash } from 'node:crypto';

export class StripeSourceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StripeSourceError';
    this.code = code;
  }
}

export function assertStripeTestKey(secretKey) {
  if (typeof secretKey !== 'string' || !/^(sk|rk)_test_[A-Za-z0-9_]{8,}$/.test(secretKey.trim())) {
    throw new StripeSourceError('stripe-test-key-required', 'Somente chave secreta de teste do Stripe é aceita.');
  }
  return secretKey.trim();
}

const PRODUCT_LABELS = {
  'funcionario-digital': 'Funcionário Digital',
  elus360: 'ELUS360',
};

const productFromSubscription = (subscription, productNames = new Map()) => {
  const item = subscription?.items?.data?.[0];
  const price = item?.price ?? {};
  const rawProduct = price.product;
  const productName = typeof rawProduct === 'string'
    ? productNames.get(rawProduct)
    : (rawProduct && typeof rawProduct === 'object' ? rawProduct.name : null);
  const text = `${price.nickname ?? ''} ${price.lookup_key ?? ''} ${productName ?? ''} ${subscription?.metadata?.product ?? ''} ${item?.metadata?.product ?? ''}`;
  if (/elus|elus360/i.test(text)) return 'elus360';
  return 'funcionario-digital';
};

const productNameOf = (subscription) => {
  const price = subscription?.items?.data?.[0]?.price ?? {};
  return typeof price.product === 'object' && price.product ? (price.product.name || null) : null;
};

const periodEndOf = (subscription) => {
  if (Number.isInteger(subscription?.current_period_end) && subscription.current_period_end > 0) {
    return subscription.current_period_end;
  }
  const ends = (subscription?.items?.data ?? [])
    .map((item) => item?.current_period_end)
    .filter((value) => Number.isInteger(value) && value > 0);
  return ends.length ? Math.max(...ends) : null;
};

const customerOf = (object) => {
  const customer = object?.customer;
  if (customer && typeof customer === 'object') {
    return {
      id: typeof customer.id === 'string' ? customer.id : 'unknown',
      name: customer.name || customer.email || customer.id || 'Cliente sem nome',
      email: customer.email || null,
    };
  }
  return {
    id: typeof customer === 'string' ? customer : 'unknown',
    name: object?.customer_name || object?.customer_email || (typeof customer === 'string' ? customer : 'Cliente sem nome'),
    email: object?.customer_email || null,
  };
};

const assertAllTestMode = (items, label) => {
  for (const item of items) {
    if (item?.livemode !== false) {
      throw new StripeSourceError('stripe-live-data-rejected', `Stripe retornou dados fora do modo teste em ${label}.`);
    }
  }
};

const toIso = (seconds) => (Number.isInteger(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null);

export async function fetchStripeBilling({ secretKey, apiBase = 'https://api.stripe.com', fetchImpl = fetch, now = () => new Date() }) {
  const key = assertStripeTestKey(secretKey);
  const base = String(apiBase).replace(/\/+$/, '');
  const authorization = `Basic ${Buffer.from(`${key}:`).toString('base64')}`;

  const get = async (path) => {
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        headers: { authorization, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new StripeSourceError('stripe-unavailable', 'Stripe não respondeu.');
    }
    if (!response.ok) {
      if (response.status === 401) throw new StripeSourceError('stripe-unauthorized', 'Chave de teste do Stripe recusada.');
      throw new StripeSourceError('stripe-error', `Stripe retornou HTTP ${response.status}.`);
    }
    let payload;
    try { payload = await response.json(); } catch { throw new StripeSourceError('stripe-invalid', 'Resposta do Stripe inválida.'); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new StripeSourceError('stripe-invalid', 'Resposta do Stripe inválida.');
    return payload;
  };

  const [subscriptionsPayload, invoicesPayload] = await Promise.all([
    get('/v1/subscriptions?status=all&limit=100&expand[]=data.customer'),
    get('/v1/invoices?limit=100&expand[]=data.customer'),
  ]);
  if (!Array.isArray(subscriptionsPayload.data) || !Array.isArray(invoicesPayload.data)) {
    throw new StripeSourceError('stripe-invalid', 'Resposta do Stripe inválida.');
  }
  const subscriptions = subscriptionsPayload.data;
  const invoices = invoicesPayload.data;
  assertAllTestMode(subscriptions, 'subscriptions');
  assertAllTestMode(invoices, 'invoices');
  const productIds = new Set();
  for (const subscription of subscriptions) {
    for (const item of subscription?.items?.data ?? []) {
      if (typeof item?.price?.product === 'string' && /^[A-Za-z0-9._-]{1,120}$/.test(item.price.product)) {
        productIds.add(item.price.product);
      }
    }
  }
  const productNames = new Map();
  await Promise.all([...productIds].slice(0, 20).map(async (productId) => {
    try {
      const payload = await get(`/v1/products/${encodeURIComponent(productId)}`);
      if (payload?.livemode !== false) throw new StripeSourceError('stripe-live-data-rejected', 'Stripe retornou produto fora do modo teste.');
      if (typeof payload?.name === 'string' && payload.name.trim()) productNames.set(productId, payload.name.trim());
    } catch (error) {
      if (error instanceof StripeSourceError && error.code === 'stripe-live-data-rejected') throw error;
      /* product lookup is best effort; billing summary stays available */
    }
  }));

  const current = now();
  const nowSeconds = Math.floor(current.getTime() / 1000);
  const monthStart = Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), 1) / 1000;

  const revenueByCurrency = {};
  let paidThisMonth = 0;
  const paidByCustomer = new Map();
  for (const invoice of invoices) {
    const customer = customerOf(invoice);
    const currency = (invoice.currency || 'brl').toLowerCase();
    const amountPaid = Number.isInteger(invoice.amount_paid) ? invoice.amount_paid : 0;
    if (invoice.status === 'paid') {
      const paidAt = invoice.status_transitions?.paid_at ?? invoice.paid_at ?? invoice.created;
      if (Number.isInteger(paidAt) && paidAt >= monthStart && paidAt <= nowSeconds) {
        revenueByCurrency[currency] = (revenueByCurrency[currency] ?? 0) + amountPaid;
        paidThisMonth += 1;
      }
      const existing = paidByCustomer.get(customer.id);
      if (!existing || (paidAt ?? 0) >= existing.paidAtSeconds) {
        paidByCustomer.set(customer.id, {
          customerId: customer.id,
          name: customer.name,
          email: customer.email,
          lastPaidAt: toIso(paidAt),
          amountCents: amountPaid,
          currency,
          invoiceId: invoice.id ?? null,
          paidAtSeconds: paidAt ?? 0,
        });
      }
    }
  }

  const overdueByCustomer = new Map();
  const overdueSubscriptionStatuses = new Set(['past_due', 'unpaid', 'incomplete_expired']);
  for (const subscription of subscriptions) {
    if (!overdueSubscriptionStatuses.has(subscription.status)) continue;
    const customer = customerOf(subscription);
    overdueByCustomer.set(customer.id, {
      customerId: customer.id,
      name: customer.name,
      email: customer.email,
      reason: subscription.status === 'past_due' ? 'Assinatura em atraso (past_due)' : `Assinatura ${subscription.status}`,
      amountCents: Number.isInteger(subscription.items?.data?.[0]?.price?.unit_amount)
        ? subscription.items.data[0].price.unit_amount
        : null,
      currency: (subscription.currency || 'brl').toLowerCase(),
      since: toIso(subscription.created),
      source: 'subscription',
    });
  }
  let overdueAmountCents = 0;
  for (const invoice of invoices) {
    const currency = (invoice.currency || 'brl').toLowerCase();
    const isOpenOverdue = invoice.status === 'open'
      && Number.isInteger(invoice.due_date) && invoice.due_date < nowSeconds;
    if (!isOpenOverdue) continue;
    const customer = customerOf(invoice);
    const amount = Number.isInteger(invoice.amount_due) ? invoice.amount_due : 0;
    if (currency === 'brl') overdueAmountCents += amount;
    const existing = overdueByCustomer.get(customer.id);
    if (!existing) {
      overdueByCustomer.set(customer.id, {
        customerId: customer.id,
        name: customer.name,
        email: customer.email,
        reason: 'Fatura aberta vencida',
        amountCents: amount,
        currency,
        since: toIso(invoice.due_date),
        source: 'invoice',
      });
    }
  }

  const clientsByCustomer = new Map();
  const subscriptionRows = new Map();
  for (const subscription of subscriptions) {
    const customer = customerOf(subscription);
    const product = productFromSubscription(subscription, productNames);
    const price = subscription.items?.data?.[0]?.price ?? {};
    const status = typeof subscription.status === 'string' ? subscription.status : 'incomplete';
    const row = {
      product,
      productLabel: PRODUCT_LABELS[product],
      plan: price.nickname || productNameOf(subscription) || productNames.get(price.product) || PRODUCT_LABELS[product],
      status,
      billingCycle: price.recurring?.interval === 'year' ? 'annual' : 'monthly',
      amountCents: Number.isInteger(price.unit_amount) ? price.unit_amount : null,
      currentPeriodEnd: toIso(periodEndOf(subscription)),
      externalRef: subscription.id ?? null,
    };
    if (!clientsByCustomer.has(customer.id)) {
      clientsByCustomer.set(customer.id, { id: customer.id, name: customer.name, subscriptions: [] });
    }
    const sibling = subscriptionRows.get(`${customer.id}:${product}`);
    const priority = { active: 0, trialing: 1, past_due: 2, unpaid: 3, incomplete: 4, paused: 5, canceled: 6, incomplete_expired: 7 };
    if (!sibling || (priority[status] ?? 9) < (priority[sibling.status] ?? 9)) {
      if (sibling) {
        const list = clientsByCustomer.get(customer.id).subscriptions;
        const index = list.findIndex((item) => item.product === product);
        if (index >= 0) list[index] = row;
      } else {
        clientsByCustomer.get(customer.id).subscriptions.push(row);
      }
      subscriptionRows.set(`${customer.id}:${product}`, row);
    }
  }

  const nextChargeAt = subscriptions
    .filter((subscription) => ['active', 'trialing', 'past_due'].includes(subscription.status))
    .map(periodEndOf)
    .filter((value) => Number.isInteger(value) && value > nowSeconds)
    .sort((left, right) => left - right)
    .map(toIso)[0] ?? null;

  const currencies = Object.keys(revenueByCurrency);
  const currency = currencies.includes('brl') ? 'brl' : (currencies[0] || 'brl');
  const revenueMonthCents = revenueByCurrency[currency] ?? 0;
  const paidCustomers = [...paidByCustomer.values()]
    .sort((left, right) => right.paidAtSeconds - left.paidAtSeconds)
    .map(({ paidAtSeconds, ...rest }) => rest);
  const overdueCustomers = [...overdueByCustomer.values()]
    .sort((left, right) => String(left.name).localeCompare(String(right.name), 'pt-BR'));

  const billing = {
    configured: true,
    mode: 'test',
    livemode: false,
    generatedAt: current.toISOString(),
    currency,
    revenueMonthCents,
    revenueByCurrency,
    paidThisMonth,
    overdueCount: overdueCustomers.length,
    overdueAmountCents,
    nextChargeAt,
    paidCustomers: paidCustomers.slice(0, 50),
    overdueCustomers: overdueCustomers.slice(0, 50),
    warnings: [
      ...(subscriptionsPayload.has_more || invoicesPayload.has_more ? ['Lista limitada às 100 cobranças/assinaturas mais recentes do Stripe.'] : []),
      ...(currencies.length > 1 ? [`Receita do mês exibida em ${currency.toUpperCase()}; outras moedas: ${currencies.filter((item) => item !== currency).join(', ')}.`] : []),
    ],
    sourceDigest: createHash('sha256').update(`${subscriptions.length}:${invoices.length}:${revenueMonthCents}`).digest('hex').slice(0, 12),
  };
  const clients = [...clientsByCustomer.values()]
    .sort((left, right) => String(left.name).localeCompare(String(right.name), 'pt-BR'));
  return { billing, clients };
}
