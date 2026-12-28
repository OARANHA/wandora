import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { collectPaperclipSnapshot } from '../scripts/collect-paperclip-snapshot.mjs';
import { fetchCoreIdentityServices, mergeCoreIdentityServices } from './core-identity-services.mjs';
import { loadOfficeSnapshot } from './office.mjs';
import { collectDiskUsage, computeAlerts } from './health.mjs';
import { fetchStripeBilling } from './stripe.mjs';

export const readOperatorToken = async (authFile, apiBase) => {
  const raw = await readFile(authFile, 'utf8');
  const parsed = JSON.parse(raw);
  const credentials = parsed?.credentials && typeof parsed.credentials === 'object' ? parsed.credentials : {};
  const entries = Object.entries(credentials);
  const normalizedBase = apiBase.replace(/\/+$/, '');
  const match = entries.find(([url]) => url.replace(/\/+$/, '') === normalizedBase);
  const token = match?.[1]?.token ?? (entries.length === 1 ? entries[0][1]?.token : null);
  if (typeof token !== 'string' || token.trim().length < 8) {
    throw new Error('paperclip-operator-token-unavailable');
  }
  return token.trim();
};

const readCoreIdentityToken = async (tokenFile) => {
  const token = (await readFile(tokenFile, 'utf8')).trim();
  if (token.length < 32 || token.length > 8192 || /\s/.test(token)) {
    throw new Error('core-identity-token-invalid');
  }
  return token;
};

const readJsonSafe = async (filePath) => {
  if (!filePath) return null;
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
};

const writeJsonAtomic = async (filePath, value) => {
  await mkdir(dirname(filePath), { recursive: true });
  const temp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await rename(temp, filePath);
};

export function createOfficeRefresher(config, { fetchImpl = fetch, now = () => new Date(), logger = console } = {}) {
  const dataDir = config.dataDir;
  const snapshotPath = dataDir ? join(dataDir, 'office-snapshot.json') : config.clientsFile;
  const billingPath = dataDir ? join(dataDir, 'billing-test.json') : null;
  const intervalMs = config.refreshMs ?? 60_000;
  const state = {
    billing: { configured: false, reason: 'stripe-test-key-not-configured' },
    disk: null,
    alerts: [],
    refresh: {
      intervalMs,
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastError: null,
      running: false,
    },
  };
  let inFlight = null;
  let timer = null;

  const refresh = async () => {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      if (!config.paperclip || !dataDir) throw new Error('office-refresh-unconfigured');
      const attemptAt = now().toISOString();
      state.refresh.lastAttemptAt = attemptAt;
      state.refresh.running = true;
      try {
        const token = await readOperatorToken(config.paperclip.authFile, config.paperclip.apiBase);
        let billing;
        let clients = [];
        if (config.stripe?.secretKey) {
          try {
            const result = await fetchStripeBilling({
              secretKey: config.stripe.secretKey,
              apiBase: config.stripe.apiBase,
              fetchImpl,
              now,
            });
            billing = result.billing;
            clients = result.clients;
          } catch (error) {
            billing = {
              configured: true,
              mode: 'test',
              livemode: false,
              error: error?.code ?? 'stripe-error',
              generatedAt: attemptAt,
            };
            const previous = await readJsonSafe(snapshotPath);
            clients = Array.isArray(previous?.clients) ? previous.clients : [];
          }
        } else {
          billing = { configured: false, reason: 'stripe-test-key-not-configured' };
          const previous = await readJsonSafe(snapshotPath);
          clients = Array.isArray(previous?.clients) ? previous.clients : [];
        }

        let rawSnapshot = await collectPaperclipSnapshot({
          apiBase: config.paperclip.apiBase,
          token,
          fetchImpl,
          clients,
          now,
        });
        if (config.coreIdentity) {
          try {
            const coreToken = await readCoreIdentityToken(config.coreIdentity.tokenFile);
            const projection = await fetchCoreIdentityServices({
              url: config.coreIdentity.url,
              token: coreToken,
              fetchImpl,
            });
            if (projection) rawSnapshot = mergeCoreIdentityServices(rawSnapshot, projection);
          } catch (error) {
            const reason = error instanceof Error ? error.message.slice(0, 120) : 'unavailable';
            logger.error?.(`office identity projection skipped: ${reason}`);
          }
        }
        await writeJsonAtomic(snapshotPath, rawSnapshot);
        const snapshot = await loadOfficeSnapshot(snapshotPath);
        const disk = collectDiskUsage(config.hostDataPath, now);
        const alerts = computeAlerts(snapshot, { disk, billing });
        state.billing = billing;
        state.disk = disk;
        state.alerts = alerts;
        if (billingPath) await writeJsonAtomic(billingPath, billing);
        state.refresh.lastSuccessAt = now().toISOString();
        state.refresh.lastError = null;
        return { ok: true, generatedAt: snapshot.generatedAt, companies: snapshot.summary.companies, alerts: alerts.length };
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 300) : 'refresh-failed';
        state.refresh.lastError = message;
        logger.error?.(`office refresh failed: ${message}`);
        return { ok: false, error: message };
      } finally {
        state.refresh.running = false;
      }
    })();
    try {
      return await inFlight;
    } finally {
      inFlight = null;
    }
  };

  const start = () => {
    if (!config.paperclip || !dataDir || timer) return;
    refresh().catch(() => {});
    timer = setInterval(() => { refresh().catch(() => {}); }, intervalMs);
    timer.unref?.();
  };

  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };

  return {
    snapshotPath,
    billingPath,
    state,
    refresh,
    start,
    stop,
  };
}
