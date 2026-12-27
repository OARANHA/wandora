import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const EMPTY_STATE = () => ({ version: 1, events: {}, invites: {}, provisioning: {} });

function normalizeState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Activation state is invalid.');
  if (value.version !== 1) throw new Error('Activation state version is unsupported.');
  if (!value.events || typeof value.events !== 'object' || Array.isArray(value.events)) throw new Error('Activation state events are invalid.');
  if (!value.invites || typeof value.invites !== 'object' || Array.isArray(value.invites)) throw new Error('Activation state invites are invalid.');
  const provisioning = value.provisioning && typeof value.provisioning === 'object' && !Array.isArray(value.provisioning)
    ? value.provisioning
    : {};
  return structuredClone({ version: 1, events: value.events, invites: value.invites, provisioning });
}

export function createMemoryStateStore(initial = EMPTY_STATE()) {
  let state = normalizeState(initial);
  return {
    durable: false,
    async load() {
      return structuredClone(state);
    },
    async save(next) {
      state = normalizeState(next);
      return structuredClone(state);
    },
  };
}

export function createFileStateStore(file) {
  if (typeof file !== 'string' || !file.trim() || file.includes('\0')) {
    throw new Error('Activation state file is required.');
  }
  let queue = Promise.resolve();
  const read = async () => {
    try {
      return normalizeState(JSON.parse(await readFile(file, 'utf8')));
    } catch (error) {
      if (error && typeof error === 'object' && error.code === 'ENOENT') return EMPTY_STATE();
      throw error;
    }
  };
  const write = async (state) => {
    await mkdir(dirname(file), { recursive: true });
    const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
    await writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    await rename(temp, file);
  };
  return {
    durable: true,
    file,
    async load() {
      await queue;
      return read();
    },
    async save(next) {
      const normalized = normalizeState(next);
      const job = queue.then(async () => {
        const current = await read();
        // Preserve concurrent updates made by another writer while this process was idle.
        const merged = normalizeState({
          version: 1,
          events: { ...current.events, ...normalized.events },
          invites: { ...current.invites, ...normalized.invites },
          provisioning: { ...current.provisioning, ...normalized.provisioning },
        });
        await write(merged);
        return structuredClone(merged);
      });
      queue = job.catch(() => {});
      return job;
    },
  };
}
