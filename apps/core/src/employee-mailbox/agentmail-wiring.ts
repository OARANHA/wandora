import { constants as fsConstants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { AgentMailCredentialResolver } from './agentmail-provider.js';

/**
 * AgentMail custody wiring names (ADR 0469).
 *
 * Configuration carries only names/paths: the secret value itself never enters
 * Core env, the repository, logs or audit. The host secret file is read at
 * call time so a missing key fails closed per operation without crashing the
 * runtime, and pasting the key on the server takes effect without rebuilding.
 */

export const EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_ENV = 'WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE' as const;
export const EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_HOST_ENV = 'WANDORA_EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_HOST' as const;
export const EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_CONTAINER_PATH = '/run/secrets/wandora/agentmail.api-key' as const;
export const EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_HOST_PATH = '/opt/wandora/stacks/core/secrets/agentmail-api-key' as const;
export const EMPLOYEE_MAILBOX_AGENTMAIL_PAPERCLIP_SECRET_REF_KEY = 'wandora.employee-mailbox.agentmail-api-key' as const;
export const EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY = 'ana-wandora@agentmail.to' as const;
export const EMPLOYEE_MAILBOX_AGENTMAIL_ONBOARDING_TEST_USER = 'teste-onboarding@agentmail.to' as const;

const SECRET_MIN_LENGTH = 16;
const SECRET_MAX_LENGTH = 4_096;
const SECRET_MAX_FILE_PATH = 512;
const SAFE_SECRET_VALUE = /^[^\s\u0000-\u001f\u007f]+$/;
const STATUS_ORGANIZATION_ID = 'wiring-status-probe';

export type AgentMailWiringStatus = {
  secretFileEnv: typeof EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_ENV;
  secretRefKey: typeof EMPLOYEE_MAILBOX_AGENTMAIL_PAPERCLIP_SECRET_REF_KEY;
  secretFileConfigured: boolean;
  secretFileAvailable: boolean;
  secretFileReason: 'configured-available' | 'configured-unavailable' | 'not-configured' | 'invalid-path';
  identities: {
    ana: typeof EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY;
    onboardingTestUser: typeof EMPLOYEE_MAILBOX_AGENTMAIL_ONBOARDING_TEST_USER;
  };
  onboardingInviteState: 'waiting-custody' | 'ready';
};

export type ReadAgentMailSecretFile = (path: string) => Promise<string>;

export function resolveAgentMailSecretFilePath(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const raw = env[EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_ENV]?.trim();
  if (!raw) return null;
  if (raw.length > SECRET_MAX_FILE_PATH || raw.includes('\0') || !isAbsolute(raw)) return null;
  return raw;
}

function defaultReadSecretFile(path: string): Promise<string> {
  return (async () => {
    const handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    try {
      return await handle.readFile('utf8');
    } finally {
      await handle.close();
    }
  })();
}

function normalizeSecret(raw: string): string | null {
  const value = raw.trim();
  if (value.length < SECRET_MIN_LENGTH || value.length > SECRET_MAX_LENGTH) return null;
  if (!SAFE_SECRET_VALUE.test(value)) return null;
  return value;
}

export function createAgentMailCredentialFileResolver(options: {
  secretFile: string;
  readSecretFile?: ReadAgentMailSecretFile;
}): AgentMailCredentialResolver {
  const readSecretFile = options.readSecretFile ?? defaultReadSecretFile;
  return async () => {
    try {
      return normalizeSecret(await readSecretFile(options.secretFile));
    } catch {
      return null;
    }
  };
}

export function createEmployeeMailboxAgentMailCustodyFromEnv(
  env: Record<string, string | undefined> = process.env,
  options: { readSecretFile?: ReadAgentMailSecretFile } = {},
): AgentMailCredentialResolver | undefined {
  const secretFile = resolveAgentMailSecretFilePath(env);
  if (!secretFile) return undefined;
  return createAgentMailCredentialFileResolver({
    secretFile,
    ...(options.readSecretFile ? { readSecretFile: options.readSecretFile } : {}),
  });
}

/**
 * Safe readiness description for fail-closed proofs and operator checks. It
 * never returns or logs the secret value; only whether the configured name
 * currently resolves to a usable value.
 */
export async function describeAgentMailWiring(
  env: Record<string, string | undefined> = process.env,
  options: { readSecretFile?: ReadAgentMailSecretFile } = {},
): Promise<AgentMailWiringStatus> {
  const raw = env[EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_ENV]?.trim();
  const secretFile = resolveAgentMailSecretFilePath(env);
  let available = false;
  if (secretFile) {
    const resolver = createAgentMailCredentialFileResolver({
      secretFile,
      ...(options.readSecretFile ? { readSecretFile: options.readSecretFile } : {}),
    });
    available = (await resolver({ organizationId: STATUS_ORGANIZATION_ID })) !== null;
  }
  const secretFileReason: AgentMailWiringStatus['secretFileReason'] = !raw
    ? 'not-configured'
    : !secretFile
      ? 'invalid-path'
      : available
        ? 'configured-available'
        : 'configured-unavailable';
  return {
    secretFileEnv: EMPLOYEE_MAILBOX_AGENTMAIL_SECRET_FILE_ENV,
    secretRefKey: EMPLOYEE_MAILBOX_AGENTMAIL_PAPERCLIP_SECRET_REF_KEY,
    secretFileConfigured: Boolean(secretFile),
    secretFileAvailable: available,
    secretFileReason,
    identities: {
      ana: EMPLOYEE_MAILBOX_AGENTMAIL_ANA_IDENTITY,
      onboardingTestUser: EMPLOYEE_MAILBOX_AGENTMAIL_ONBOARDING_TEST_USER,
    },
    onboardingInviteState: available ? 'ready' : 'waiting-custody',
  };
}
