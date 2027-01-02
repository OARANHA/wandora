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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function stripeRequest({ fetchImpl, base, authorization, method = 'GET', path, formBody }) {
  return (async () => {
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers: {
          authorization,
          accept: 'application/json',
          ...(formBody !== undefined ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
        },
        ...(formBody !== undefined ? { body: formBody } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new StripeSourceError('stripe-unavailable', 'Stripe não respondeu.');
    }
    let payload;
    try { payload = await response.json(); } catch { payload = null; }
    if (!response.ok) {
      if (response.status === 401) throw new StripeSourceError('stripe-unauthorized', 'Chave de teste do Stripe recusada.');
      if (response.status === 400 || response.status === 404) {
        throw new StripeSourceError('stripe-rejected', 'Stripe recusou a operação de teste.');
      }
      throw new StripeSourceError('stripe-error', `Stripe retornou HTTP ${response.status}.`);
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new StripeSourceError('stripe-invalid', 'Resposta do Stripe inválida.');
    }
    return payload;
  })();
}

export function subscriptionCompanyId(subscription) {
  const candidates = [
    subscription?.metadata?.paperclip_company_id,
    subscription?.subscription_details?.metadata?.paperclip_company_id,
    subscription?.items?.data?.[0]?.metadata?.paperclip_company_id,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && UUID_RE.test(candidate)) return candidate;
  }
  return null;
}


const PROVISIONING_PROFILE_FIELDS = Object.freeze({
  org: ['organizationDisplayName', 1, 120],
  entity: ['entityType', 2, 2],
  legal: ['legalName', 1, 160],
  tax: ['taxId', 11, 18],
  resp: ['responsibleName', 1, 120],
  email: ['contactEmail', 3, 254],
  phone: ['phone', 8, 32],
  postal: ['postalCode', 8, 9],
  line1: ['addressLine1', 1, 180],
  number: ['addressNumber', 1, 32],
  comp: ['addressComplement', 0, 120],
  district: ['district', 1, 120],
  city: ['city', 1, 120],
  state: ['stateCode', 2, 2],
  website: ['website', 0, 512],
  segment: ['businessSegment', 0, 120],
  timezone: ['timezone', 1, 64],
});

export function provisioningMetadata(profile, email) {
  if (profile === null || profile === undefined) return null;
  if (typeof profile !== 'object' || Array.isArray(profile)) {
    throw new StripeSourceError('stripe-profile-invalid', 'Perfil de onboarding inválido.');
  }
  const allowed = new Set(Object.values(PROVISIONING_PROFILE_FIELDS).map(([key]) => key));
  if (Object.keys(profile).some((key) => !allowed.has(key))) {
    throw new StripeSourceError('stripe-profile-invalid', 'Perfil de onboarding inválido.');
  }
  const entries = {};
  for (const [shortKey, [fullKey, min, max]] of Object.entries(PROVISIONING_PROFILE_FIELDS)) {
    const optional = min === 0;
    let value = profile[fullKey];
    if (value === null || value === undefined) {
      if (!optional) throw new StripeSourceError('stripe-profile-invalid', 'Perfil de onboarding inválido.');
      continue;
    }
    if (typeof value !== 'string') throw new StripeSourceError('stripe-profile-invalid', 'Perfil de onboarding inválido.');
    value = value.trim();
    if (value.length < min || value.length > max) {
      throw new StripeSourceError('stripe-profile-invalid', 'Perfil de onboarding inválido.');
    }
    if (!value && optional) continue;
    if (value.length > 500) throw new StripeSourceError('stripe-profile-invalid', 'Perfil de onboarding inválido.');
    entries[`prov_${shortKey}`] = value;
  }
  const contactEmail = String(entries.prov_email ?? '').toLowerCase();
  if (!EMAIL_RE.test(contactEmail)) throw new StripeSourceError('stripe-profile-invalid', 'Perfil de onboarding inválido.');
  if (email !== null && contactEmail !== email) {
    throw new StripeSourceError('stripe-profile-invalid', 'E-mail do perfil difere do e-mail de cobrança.');
  }
  const entityType = entries.prov_entity;
  if (entityType !== 'pj' && entityType !== 'pf') {
    throw new StripeSourceError('stripe-profile-invalid', 'Perfil de onboarding inválido.');
  }
  return { entries, contactEmail };
}

export async function loadElus360TestPriceContext({
  secretKey,
  apiBase,
  priceId,
  fetchImpl,
  expectedAmountCents = null,
  expectedInterval = null,
  productPattern = /elus\s*360|elus360/i,
}) {
  const key = assertStripeTestKey(secretKey);
  if (typeof priceId !== 'string' || !/^price_[A-Za-z0-9]{8,}$/.test(priceId)) {
    throw new StripeSourceError('stripe-price-missing', 'Preço de teste do ELUS360 não configurado.');
  }
  const base = String(apiBase).replace(/\/+$/, '');
  const authorization = `Basic ${Buffer.from(`${key}:`).toString('base64')}`;
  const price = await stripeRequest({
    fetchImpl, base, authorization, path: `/v1/prices/${encodeURIComponent(priceId)}?expand[]=product`,
  });
  if (price.livemode !== false) throw new StripeSourceError('stripe-live-data-rejected', 'Preço fora do modo teste.');
  if (price.active !== true) throw new StripeSourceError('stripe-price-inactive', 'Preço de teste inativo.');
  if (!price.recurring || typeof price.recurring !== 'object') {
    throw new StripeSourceError('stripe-price-not-recurring', 'Preço do ELUS360 precisa ser recorrente.');
  }
  if (expectedInterval && price.recurring.interval !== expectedInterval) {
    throw new StripeSourceError('stripe-price-interval-mismatch', 'Ciclo do preço de teste diferente do plano exibido.');
  }
  if (!Number.isInteger(price.unit_amount) || price.unit_amount <= 0) {
    throw new StripeSourceError('stripe-price-invalid', 'Valor do preço de teste inválido.');
  }
  if (expectedAmountCents !== null && price.unit_amount !== expectedAmountCents) {
    throw new StripeSourceError('stripe-price-amount-mismatch', 'Valor do preço de teste diferente do plano exibido.');
  }
  let product = price.product;
  if (typeof product === 'string') {
    product = await stripeRequest({ fetchImpl, base, authorization, path: `/v1/products/${encodeURIComponent(product)}` });
  }
  if (!product || typeof product !== 'object' || product.livemode !== false) {
    throw new StripeSourceError('stripe-live-data-rejected', 'Produto fora do modo teste.');
  }
  if (typeof product.name !== 'string' || !productPattern.test(product.name)) {
    throw new StripeSourceError('stripe-product-mismatch', 'O preço configurado não pertence ao produto ELUS360.');
  }
  return { base, authorization, price, product };
}

function appendElus360ProductMetadata(params, companyId, provisioning) {
  params.set('metadata[paperclip_company_id]', companyId);
  params.set('metadata[product]', 'elus360');
  params.set('subscription_data[metadata][paperclip_company_id]', companyId);
  params.set('subscription_data[metadata][product]', 'elus360');
  if (!provisioning) return;
  params.set('metadata[provisioning_version]', 'elus360-v1');
  params.set('subscription_data[metadata][provisioning_version]', 'elus360-v1');
  for (const [key, value] of Object.entries(provisioning.entries)) {
    params.set(`metadata[${key}]`, value);
    params.set(`subscription_data[metadata][${key}]`, value);
  }
}

export async function createElus360CheckoutSession({
  secretKey,
  apiBase = 'https://api.stripe.com',
  priceId,
  companyId,
  customerEmail = null,
  provisioningProfile = null,
  successUrl,
  cancelUrl,
  fetchImpl = fetch,
}) {
  if (typeof companyId !== 'string' || !UUID_RE.test(companyId)) {
    throw new StripeSourceError('stripe-company-invalid', 'Empresa inválida para checkout.');
  }
  let email = typeof customerEmail === 'string' && customerEmail.trim()
    ? customerEmail.trim().toLowerCase()
    : null;
  if (email !== null && (email.length > 320 || !EMAIL_RE.test(email))) {
    throw new StripeSourceError('stripe-email-invalid', 'E-mail de cobrança inválido.');
  }
  const provisioning = provisioningMetadata(provisioningProfile, email);
  if (provisioning && email === null) email = provisioning.contactEmail;
  if (provisioning) {
    email = provisioning.contactEmail;
  }
  for (const [label, value] of [['successUrl', successUrl], ['cancelUrl', cancelUrl]]) {
    let url;
    try { url = new URL(value); } catch { throw new StripeSourceError('stripe-url-invalid', `${label} inválida.`); }
    if (url.protocol !== 'https:') throw new StripeSourceError('stripe-url-invalid', `${label} deve usar HTTPS.`);
  }
  const { base, authorization, price, product } = await loadElus360TestPriceContext({
    secretKey, apiBase, priceId, fetchImpl,
  });

  const params = new URLSearchParams();
  params.set('mode', 'subscription');
  params.set('line_items[0][price]', priceId);
  params.set('line_items[0][quantity]', '1');
  params.set('client_reference_id', companyId);
  appendElus360ProductMetadata(params, companyId, provisioning);
  params.set('success_url', successUrl);
  params.set('cancel_url', cancelUrl);
  params.set('locale', 'pt-BR');
  params.set('allow_promotion_codes', 'false');
  if (email) params.set('customer_email', email);

  const session = await stripeRequest({
    fetchImpl, base, authorization, method: 'POST', path: '/v1/checkout/sessions', formBody: params.toString(),
  });
  if (session.livemode !== false || typeof session.id !== 'string' || !session.id.startsWith('cs_test_')) {
    throw new StripeSourceError('stripe-live-data-rejected', 'Sessão de checkout fora do modo teste.');
  }
  if (typeof session.url !== 'string' || !/^https:\/\/checkout\.stripe\.com\//.test(session.url)) {
    throw new StripeSourceError('stripe-checkout-url-invalid', 'Stripe não retornou URL de checkout válida.');
  }
  return {
    sessionId: session.id,
    url: session.url,
    expiresAt: toIso(session.expires_at),
    priceId,
    productId: typeof product.id === 'string' ? product.id : null,
    productName: product.name.trim(),
    currency: typeof price.currency === 'string' ? price.currency.toLowerCase() : 'brl',
    amountCents: price.unit_amount,
    billingCycle: price.recurring.interval === 'year' ? 'annual' : 'monthly',
    testMode: true,
    companyId,
  };
}

export async function createElus360PaymentLink({
  secretKey,
  apiBase = 'https://api.stripe.com',
  priceId,
  companyId,
  customerEmail = null,
  provisioningProfile = null,
  expectedAmountCents = null,
  expectedInterval = null,
  productPattern = null,
  fetchImpl = fetch,
}) {
  if (typeof companyId !== 'string' || !UUID_RE.test(companyId)) {
    throw new StripeSourceError('stripe-company-invalid', 'Empresa inválida para checkout.');
  }
  let email = typeof customerEmail === 'string' && customerEmail.trim()
    ? customerEmail.trim().toLowerCase()
    : null;
  if (email !== null && (email.length > 320 || !EMAIL_RE.test(email))) {
    throw new StripeSourceError('stripe-email-invalid', 'E-mail de cobrança inválido.');
  }
  if (provisioningProfile === null || provisioningProfile === undefined) {
    throw new StripeSourceError('stripe-profile-invalid', 'Perfil de onboarding completo é obrigatório para o link de pagamento.');
  }
  const provisioning = provisioningMetadata(provisioningProfile, email);
  if (!provisioning) {
    throw new StripeSourceError('stripe-profile-invalid', 'Perfil de onboarding completo é obrigatório para o link de pagamento.');
  }
  const { base, authorization, price, product } = await loadElus360TestPriceContext({
    secretKey,
    apiBase,
    priceId,
    fetchImpl,
    expectedAmountCents,
    expectedInterval,
    ...(productPattern ? { productPattern } : {}),
  });

  const params = new URLSearchParams();
  params.set('line_items[0][price]', priceId);
  params.set('line_items[0][quantity]', '1');
  appendElus360ProductMetadata(params, companyId, provisioning);
  params.set('after_completion[type]', 'hosted_confirmation');
  params.set('after_completion[hosted_confirmation][custom_message]', 'Pagamento confirmado! Em instantes você receberá o convite de acesso da Wandora.');

  const link = await stripeRequest({
    fetchImpl, base, authorization, method: 'POST', path: '/v1/payment_links', formBody: params.toString(),
  });
  if (link.livemode !== false || typeof link.id !== 'string' || !link.id.startsWith('plink_')) {
    throw new StripeSourceError('stripe-live-data-rejected', 'Link de pagamento fora do modo teste.');
  }
  if (typeof link.url !== 'string' || !/^https:\/\/buy\.stripe\.com\//.test(link.url)) {
    throw new StripeSourceError('stripe-payment-link-invalid', 'Stripe não retornou URL de link de pagamento válida.');
  }
  const url = new URL(link.url);
  url.searchParams.set('client_reference_id', companyId);
  return {
    paymentLinkId: link.id,
    url: url.toString(),
    priceId,
    productId: typeof product.id === 'string' ? product.id : null,
    productName: product.name.trim(),
    currency: typeof price.currency === 'string' ? price.currency.toLowerCase() : 'brl',
    amountCents: price.unit_amount,
    billingCycle: price.recurring.interval === 'year' ? 'annual' : 'monthly',
    testMode: true,
    provisioningProfile: true,
    companyId,
  };
}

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
      companyId: subscriptionCompanyId(subscription),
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
