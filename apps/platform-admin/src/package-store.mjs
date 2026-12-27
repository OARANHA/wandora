import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PACKAGE_IDS } from './packages.mjs';

export const PACKAGE_ASSIGNMENTS_FILE = 'plugin-packages.json';

export async function readPackageAssignments(dataDir) {
  if (!dataDir) return {};
  const file = join(dataDir, PACKAGE_ASSIGNMENTS_FILE);
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if (error && typeof error === 'object' && error.code === 'ENOENT') return {};
    throw error;
  }
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('package-assignments-invalid'); }
  const assignments = parsed && typeof parsed === 'object' && parsed.assignments && typeof parsed.assignments === 'object'
    ? parsed.assignments
    : {};
  const clean = {};
  for (const [companyId, value] of Object.entries(assignments)) {
    if (!PACKAGE_IDS.includes(value?.segment)) continue;
    clean[companyId] = {
      segment: value.segment,
      updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null,
      updatedBy: value.updatedBy && typeof value.updatedBy === 'object' ? value.updatedBy : null,
    };
  }
  return clean;
}

export async function writePackageAssignment(dataDir, companyId, entry) {
  if (!dataDir) throw new Error('package-assignments-unavailable');
  const assignments = await readPackageAssignments(dataDir);
  assignments[companyId] = entry;
  const file = join(dataDir, PACKAGE_ASSIGNMENTS_FILE);
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temp, `${JSON.stringify({ version: 1, assignments }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await rename(temp, file);
  return assignments;
}
