#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const SAFE_MODEL_PROVIDER = /^[a-z][a-z0-9_-]{1,40}$/;
const SAFE_MODEL_ID = /^[A-Za-z0-9._/-]{1,160}$/;
const SAFE_IDENTITY = /^[A-Za-z0-9._-]{1,80}$/;
const SAFE_SOURCE = /^[A-Za-z0-9._:-]{1,120}$/;

function agentModel(agent) {
  const raw = agent?.adapterConfig?.model;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const providerId = raw.providerId;
  const modelId = raw.modelId;
  if (typeof providerId !== 'string' || !SAFE_MODEL_PROVIDER.test(providerId)) return null;
  if (typeof modelId !== 'string' || !SAFE_MODEL_ID.test(modelId)) return null;
  return { providerId, modelId, source: 'agent' };
}

function agentKeyCustody(agent) {
  if (agent?.adapterType !== 'wandora_mastra') return 'not_applicable';
  const binding = agent?.adapterConfig?.env?.WANDORA_MODEL_API_KEY;
  return binding && typeof binding === 'object' && binding.type === 'secret_ref'
    ? 'paperclip_secret_ref'
    : 'missing';
}

function normalizeAgents(value) {
  const list = Array.isArray(value) ? value : Array.isArray(value?.agents) ? value.agents : [];
  return list
    .filter((agent) => SAFE_IDENTITY.test(agent?.id ?? '') && typeof agent?.name === 'string' && agent.name.trim())
    .map((agent) => ({
      id: agent.id,
      name: agent.name.trim(),
      title: typeof agent.title === 'string' ? agent.title.trim().slice(0, 120) : null,
      role: typeof agent.role === 'string' ? agent.role.trim().slice(0, 80) : null,
      status: typeof agent.status === 'string' ? agent.status : 'unknown',
      adapterType: typeof agent.adapterType === 'string' ? agent.adapterType.slice(0, 80) : null,
      reportsTo: typeof agent.reportsTo === 'string' ? agent.reportsTo : null,
      model: agentModel(agent),
      keyCustody: agentKeyCustody(agent),
    }));
}

function connectorSource(connection) {
  const raw = connection?.config?.sourceTemplateKey ?? connection?.sourceTemplateKey;
  return typeof raw === 'string' && SAFE_SOURCE.test(raw) ? raw : null;
}

function normalizeConnections(value) {
  const list = Array.isArray(value) ? value : Array.isArray(value?.connections) ? value.connections : [];
  return list
    .filter((connection) => SAFE_IDENTITY.test(connection?.id ?? '') && typeof connection?.name === 'string' && connection.name.trim())
    .map((connection) => ({
      id: connection.id,
      name: connection.name.trim(),
      status: typeof connection.status === 'string' ? connection.status : 'unknown',
      enabled: connection.enabled === true,
      source: connectorSource(connection),
      installedAgents: Number.isInteger(connection.installedAgents) ? connection.installedAgents : null,
      askFirstTools: Number.isInteger(connection.askFirstTools) ? connection.askFirstTools : null,
    }));
}

function companyPackages(companyStatus, connections) {
  const packages = companyStatus === 'archived' ? [] : ['funcionario-digital'];
  const hasElus360 = connections.some(
    (connection) => connection.enabled
      && connection.status === 'active'
      && (/elus360/i.test(connection.name) || (connection.source && /elus360/i.test(connection.source))),
  );
  if (hasElus360) packages.push('elus360');
  return packages;
}

export async function collectPaperclipSnapshot({
  apiBase,
  token,
  fetchImpl = fetch,
  clients = [],
  now = () => new Date(),
}) {
  if (typeof apiBase !== 'string' || !apiBase.trim()) throw new Error('Paperclip API base is required.');
  if (typeof token !== 'string' || token.trim().length < 8) throw new Error('Paperclip operator token is required.');
  const base = apiBase.replace(/\/+$/, '');

  const get = async (path) => {
    const response = await fetchImpl(`${base}${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Paperclip API ${path} returned HTTP ${response.status}.`);
    return response.json();
  };

  const companiesPayload = await get('/api/companies');
  const companiesList = Array.isArray(companiesPayload)
    ? companiesPayload
    : Array.isArray(companiesPayload?.companies) ? companiesPayload.companies : [];
  const companies = [];
  for (const company of companiesList) {
    if (!SAFE_IDENTITY.test(company?.id ?? '') || typeof company?.name !== 'string' || !company.name.trim()) continue;
    const [agentsPayload, connectionsPayload] = await Promise.all([
      get(`/api/companies/${encodeURIComponent(company.id)}/agents`),
      get(`/api/companies/${encodeURIComponent(company.id)}/tools/connections`),
    ]);
    const agents = normalizeAgents(agentsPayload);
    const connectors = normalizeConnections(connectionsPayload);
    const status = typeof company.status === 'string' ? company.status : 'active';
    companies.push({
      id: company.id,
      name: company.name.trim(),
      prefix: typeof company.issuePrefix === 'string' ? company.issuePrefix : null,
      status,
      packages: companyPackages(status, connectors),
      agents,
      connectors,
    });
  }
  companies.sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
  return {
    generatedAt: now().toISOString(),
    clients,
    companies,
  };
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith('--')) continue;
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${key}.`);
    args[key.slice(2)] = value;
    index += 1;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiBase = args['api-base'] ?? process.env.PAPERCLIP_API_BASE ?? 'http://127.0.0.1:3100';
  let token = process.env.PAPERCLIP_API_TOKEN?.trim();
  if (!token && args['auth-file']) {
    const auth = JSON.parse(await readFile(args['auth-file'], 'utf8'));
    const credentials = auth?.credentials ?? {};
    const match = Object.entries(credentials).find(([url]) => url.replace(/\/+$/, '') === apiBase.replace(/\/+$/, ''));
    token = match?.[1]?.token;
  }
  if (!token) throw new Error('Provide PAPERCLIP_API_TOKEN or --auth-file with credentials for the API base.');
  let clients = [];
  if (args['clients-file']) {
    const existing = JSON.parse(await readFile(args['clients-file'], 'utf8'));
    if (Array.isArray(existing.clients)) clients = existing.clients;
  }
  const snapshot = await collectPaperclipSnapshot({ apiBase, token, clients });
  process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'snapshot collection failed'}\n`);
    process.exit(1);
  });
}
