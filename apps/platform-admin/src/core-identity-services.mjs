/**
 * Read-only Core identity services projection for the Office identity sheet
 * (ADR 0442, follow-up to ADRs 0437/0438/0440).
 *
 * Consumes only the private Core route on the `wandora-core` network with a
 * service bearer token. The payload is validated fail-closed and mapped to
 * the Office snapshot contract (`identityServices`): only simulated addresses
 * under `@simulado.wandora.invalid` for an existing agent of the same company,
 * and only a boolean-like simulated owner channel state. Anything outside the
 * contract is dropped, so the sheet stays "não configurado" without showing it.
 */

const NOT_CONFIGURED = 'not-configured';
const SIMULATED = 'simulated';
const SAFE_IDENTITY = /^[A-Za-z0-9._-]{1,80}$/;
const SAFE_CATALOG_KEY = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const SIMULATED_MAILBOX_ADDRESS = /^[a-z0-9][a-z0-9._-]{0,63}@simulado\.wandora\.invalid$/;
const SERVICE_STATES = new Set([NOT_CONFIGURED, SIMULATED]);
const MAX_ORGANIZATIONS = 100;
const MAX_MAILBOXES = 50;
const FETCH_TIMEOUT_MS = 10_000;

const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const hasOnlyKeys = (value, allowed) => Object.keys(value).every((key) => allowed.includes(key));

function normalizeMailboxBlock(value) {
  if (!isPlainObject(value)) return null;
  if (!hasOnlyKeys(value, ['state', 'mailboxes'])) return null;
  if (!SERVICE_STATES.has(value.state)) return null;
  const mailboxes = value.mailboxes ?? [];
  if (!Array.isArray(mailboxes) || mailboxes.length > MAX_MAILBOXES) return null;
  if (value.state === NOT_CONFIGURED && mailboxes.length > 0) return null;
  const seenEmployees = new Set();
  const seenCatalogKeys = new Set();
  const seenAddresses = new Set();
  const normalized = [];
  for (const entry of mailboxes) {
    if (!isPlainObject(entry) || !hasOnlyKeys(entry, ['employeeId', 'catalogKey', 'address'])) return null;
    const { employeeId, catalogKey, address } = entry;
    if (typeof employeeId !== 'string' || !SAFE_IDENTITY.test(employeeId)) return null;
    if (typeof catalogKey !== 'string' || !SAFE_CATALOG_KEY.test(catalogKey)) return null;
    if (typeof address !== 'string' || !SIMULATED_MAILBOX_ADDRESS.test(address)) return null;
    if (seenEmployees.has(employeeId) || seenCatalogKeys.has(catalogKey) || seenAddresses.has(address)) return null;
    seenEmployees.add(employeeId);
    seenCatalogKeys.add(catalogKey);
    seenAddresses.add(address);
    normalized.push({ employeeId, catalogKey, address });
  }
  return { state: value.state, mailboxes: normalized };
}

function normalizeOwnerBlock(value) {
  if (!isPlainObject(value)) return null;
  if (!hasOnlyKeys(value, ['state'])) return null;
  if (!SERVICE_STATES.has(value.state)) return null;
  return { state: value.state };
}

export function normalizeCoreIdentityProjection(value) {
  if (!isPlainObject(value)) return null;
  if (!hasOnlyKeys(value, ['generatedAt', 'organizations'])) return null;
  if (typeof value.generatedAt !== 'string' || value.generatedAt.length > 40 || Number.isNaN(Date.parse(value.generatedAt))) {
    return null;
  }
  if (!Array.isArray(value.organizations) || value.organizations.length > MAX_ORGANIZATIONS) return null;
  const organizations = [];
  const seenCompanies = new Set();
  for (const entry of value.organizations) {
    if (!isPlainObject(entry)) return null;
    if (!hasOnlyKeys(entry, ['providerCompanyRef', 'employeeMailbox', 'ownerWhatsappChannel'])) return null;
    const { providerCompanyRef, employeeMailbox, ownerWhatsappChannel } = entry;
    if (typeof providerCompanyRef !== 'string' || !SAFE_IDENTITY.test(providerCompanyRef)) return null;
    if (seenCompanies.has(providerCompanyRef)) return null;
    seenCompanies.add(providerCompanyRef);
    const mailbox = normalizeMailboxBlock(employeeMailbox);
    const owner = normalizeOwnerBlock(ownerWhatsappChannel);
    if (!mailbox || !owner) return null;
    organizations.push({
      providerCompanyRef,
      employeeMailbox: mailbox,
      ownerWhatsappChannel: owner,
    });
  }
  return { generatedAt: value.generatedAt, organizations };
}

export async function fetchCoreIdentityServices({
  url,
  token,
  fetchImpl = fetch,
  timeoutMs = FETCH_TIMEOUT_MS,
} = {}) {
  if (typeof url !== 'string' || !url) return null;
  if (typeof token !== 'string' || token.length < 32 || token.length > 8192 || /\s/.test(token)) return null;
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return null;
  }
  if (!response || response.status !== 200) return null;
  let parsed;
  try {
    parsed = await response.json();
  } catch {
    return null;
  }
  return normalizeCoreIdentityProjection(parsed);
}

/**
 * Merges the Core projection into the raw collected snapshot without touching
 * anything outside `identityServices`. A mailbox is included only when its
 * hired catalog key resolves to exactly one existing agent of that same
 * company; ambiguous or unknown mappings are skipped (fail-closed).
 */
export function mergeCoreIdentityServices(rawSnapshot, projection) {
  if (!isPlainObject(rawSnapshot) || !Array.isArray(rawSnapshot.companies)) return rawSnapshot;
  if (!projection || !Array.isArray(projection.organizations)) return rawSnapshot;
  const byCompany = new Map(projection.organizations.map((entry) => [entry.providerCompanyRef, entry]));
  if (byCompany.size === 0) return rawSnapshot;
  const companies = rawSnapshot.companies.map((company) => {
    if (!isPlainObject(company) || typeof company.id !== 'string') return company;
    const projected = byCompany.get(company.id);
    if (!projected) return company;
    const agents = Array.isArray(company.agents) ? company.agents : [];
    const mailboxes = [];
    const seenAgents = new Set();
    for (const mailbox of projected.employeeMailbox.mailboxes) {
      const matches = agents.filter((agent) => (
        isPlainObject(agent)
        && typeof agent.id === 'string'
        && SAFE_IDENTITY.test(agent.id)
        && isPlainObject(agent.signals)
        && agent.signals.agentKey === mailbox.catalogKey
      ));
      if (matches.length !== 1) continue;
      const agentId = matches[0].id;
      if (seenAgents.has(agentId)) continue;
      seenAgents.add(agentId);
      mailboxes.push({ agentId, address: mailbox.address });
    }
    const employeeMailbox = mailboxes.length > 0
      ? { state: SIMULATED, mailboxes }
      : { state: NOT_CONFIGURED };
    const ownerWhatsappChannel = projected.ownerWhatsappChannel.state === SIMULATED
      ? { state: SIMULATED }
      : { state: NOT_CONFIGURED };
    if (employeeMailbox.state === NOT_CONFIGURED && ownerWhatsappChannel.state === NOT_CONFIGURED) {
      return company;
    }
    return {
      ...company,
      identityServices: { employeeMailbox, ownerWhatsappChannel },
    };
  });
  return { ...rawSnapshot, companies };
}
