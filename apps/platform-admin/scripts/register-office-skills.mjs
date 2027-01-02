#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OFFICE_SKILLS, SKILL_CATALOG_REFERENCE, SKILLS_SOURCE } from '../src/skills-catalog.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILLS_DIR = join(HERE, '..', 'skills');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith('--')) continue;
    if (key === '--apply') {
      args.apply = true;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${key}.`);
    args[key.slice(2)] = value;
    index += 1;
  }
  return args;
}

export function assertUuid(value, label) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw new Error(`${label} must be a UUID.`);
  return value;
}

export function hashMarkdown(markdown) {
  return createHash('sha256').update(markdown).digest('hex');
}

export async function readSkillMarkdown(skill) {
  return readFile(join(SKILLS_DIR, skill.file), 'utf8');
}

export function buildSkillCreationPayload(skill, markdown) {
  return {
    idempotencyKey: `office-skills-v1:${skill.slug}:${hashMarkdown(markdown).slice(0, 16)}`,
    name: skill.name,
    slug: skill.slug,
    description: skill.description,
    markdown,
    tagline: skill.resultLabel.slice(0, 120),
    authorName: 'Wandora (adaptado de awesome-muse-skills, MIT)',
    homepageUrl: SKILLS_SOURCE.url,
    categories: [...skill.categories],
    sharingScope: 'company',
  };
}

async function resolveToken({ authFile, apiBase }) {
  const envToken = process.env.PAPERCLIP_API_TOKEN?.trim();
  if (envToken) return envToken;
  if (!authFile) throw new Error('Provide --auth-file or PAPERCLIP_API_TOKEN.');
  const auth = JSON.parse(await readFile(authFile, 'utf8'));
  const credentials = auth?.credentials ?? {};
  const entries = Object.entries(credentials);
  const match = entries.find(([url]) => url.replace(/\/+$/, '') === apiBase.replace(/\/+$/, ''));
  const token = match?.[1]?.token ?? (entries.length === 1 ? entries[0][1]?.token : null);
  if (typeof token !== 'string' || token.trim().length < 8) throw new Error('No credential found for the given API base in the auth file.');
  return token.trim();
}

function createClient({ apiBase, token }) {
  const base = apiBase.replace(/\/+$/, '');
  return async function request(method, path, body) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let data = null;
    if (text.trim()) {
      try { data = JSON.parse(text); } catch { data = null; }
    }
    if (!response.ok) {
      const message = data && typeof data.error === 'string' ? data.error : `HTTP ${response.status}`;
      const error = new Error(`${method} ${path} failed: ${response.status} ${message}`);
      error.status = response.status;
      throw error;
    }
    return data;
  };
}

function skillSummary(skill) {
  return { id: skill.id, key: skill.key, slug: skill.slug, name: skill.name, sourceType: skill.sourceType };
}

export async function buildPlan({ request, companyId }) {
  const companySkills = await request('GET', `/api/companies/${companyId}/skills`);
  const existingBySlug = new Map((Array.isArray(companySkills) ? companySkills : []).map((skill) => [skill.slug, skill]));
  const plan = [];
  for (const skill of OFFICE_SKILLS) {
    const markdown = await readSkillMarkdown(skill);
    const hash = hashMarkdown(markdown);
    const existing = existingBySlug.get(skill.slug) ?? null;
    if (!existing) {
      plan.push({ slug: skill.slug, action: 'create', markdownHash: hash, markdown });
      continue;
    }
    let contentMatches = null;
    try {
      const file = await request('GET', `/api/companies/${companyId}/skills/${existing.id}/files?path=SKILL.md`);
      contentMatches = typeof file?.content === 'string' && file.content.trim() === markdown.trim();
    } catch {
      contentMatches = null;
    }
    plan.push({
      slug: skill.slug,
      action: contentMatches === false ? 'drift' : 'exists',
      existingId: existing.id,
      existingKey: existing.key,
      markdownHash: hash,
      contentMatches,
      markdown: contentMatches === true ? null : markdown,
    });
  }
  return { companySkills: Array.isArray(companySkills) ? companySkills.map(skillSummary) : [], plan };
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const apiBase = args['api-base'] ?? process.env.PAPERCLIP_API_BASE ?? 'http://127.0.0.1:3100';
  const companyId = assertUuid(args['company-id'], '--company-id');
  const agentId = args['agent-id'] === undefined ? null : assertUuid(args['agent-id'], '--agent-id');
  const apply = args.apply === true;
  const token = await resolveToken({ authFile: args['auth-file'], apiBase });
  const request = createClient({ apiBase, token });

  const health = await request('GET', '/api/health');
  const before = await buildPlan({ request, companyId });
  const evidence = {
    generatedAt: new Date().toISOString(),
    apiBase,
    apply,
    companyId,
    agentId,
    catalogReference: SKILL_CATALOG_REFERENCE,
    paperclip: { version: health?.version ?? null, commit: health?.commit ?? null },
    before: before.companySkills,
    plan: before.plan.map(({ markdown: _markdown, ...item }) => item),
    created: [],
    after: null,
    agent: null,
  };

  if (!apply) {
    if (before.plan.some((item) => item.action === 'drift')) {
      throw new Error('A skill with the same slug already exists with different content; resolve before applying.');
    }
    const keys = before.plan.map((item) => item.existingKey ?? `company/${companyId}/${item.slug}`);
    evidence.agent = agentId ? { wouldSyncDesiredSkills: keys, synced: false } : null;
    if (args.evidence) await writeFile(args.evidence, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
    return evidence;
  }

  if (before.plan.some((item) => item.action === 'drift')) {
    throw new Error('A skill with the same slug already exists with different content; resolve before applying.');
  }

  for (const item of before.plan) {
    const skill = OFFICE_SKILLS.find((candidate) => candidate.slug === item.slug);
    if (item.action === 'create') {
      const payload = buildSkillCreationPayload(skill, item.markdown);
      const created = await request('POST', `/api/companies/${companyId}/skills`, payload);
      evidence.created.push({ slug: skill.slug, id: created.id, key: created.key });
    }
  }

  const afterList = await request('GET', `/api/companies/${companyId}/skills`);
  evidence.after = Array.isArray(afterList) ? afterList.map(skillSummary) : [];
  const finalBySlug = new Map((Array.isArray(afterList) ? afterList : []).map((skill) => [skill.slug, skill]));
  const keys = OFFICE_SKILLS.map((skill) => finalBySlug.get(skill.slug)?.key ?? null);
  if (keys.some((key) => typeof key !== 'string' || !key)) {
    throw new Error('Not all office skills were found in the company library after apply.');
  }

  if (agentId) {
    const agent = await request('GET', `/api/agents/${agentId}`);
    if (!agent || agent.companyId !== companyId) throw new Error('Target agent does not belong to the given company.');
    const skillsBefore = await request('GET', `/api/agents/${agentId}/skills`);
    const sync = await request('POST', `/api/agents/${agentId}/skills/sync`, { mode: 'add', desiredSkills: keys });
    const skillsAfter = await request('GET', `/api/agents/${agentId}/skills`);
    const desired = Array.isArray(skillsAfter?.desiredSkills) ? skillsAfter.desiredSkills : [];
    evidence.agent = {
      id: agent.id,
      name: agent.name,
      companyId: agent.companyId,
      status: agent.status,
      adapterType: agent.adapterType,
      noRunStarted: true,
      before: skillsBefore ?? null,
      syncResponse: sync ?? null,
      after: skillsAfter ?? null,
      desiredSkillsIncludeAll: keys.every((key) => desired.includes(key)),
    };
    if (!evidence.agent.desiredSkillsIncludeAll) throw new Error('Desired skills were not persisted on the agent.');
  }

  if (args.evidence) await writeFile(args.evidence, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
  return evidence;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'registration failed'}\n`);
    process.exit(1);
  });
}
