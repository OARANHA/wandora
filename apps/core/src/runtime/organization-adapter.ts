import type { Pool } from 'pg';
import { OrganizationAdapterService } from '../organization-adapter/service.js';
import { createPaperclipOrganizationAdapterProvider } from '../organization-adapter/paperclip-provider.js';
import { createPaperclipOrganizationAdapterFileSecretResolver, derivePaperclipOrganizationAdapterHmacSecret } from '../organization-adapter/secret-custody.js';

export type RuntimeOrganizationAdapterConfig = {
  webhookUrl: string;
  activationWebhookUrl?: string;
  workWebhookUrl?: string;
  secretDirectory: string;
  /** Test-only provisioning derivation key; existing per-company files still take precedence. */
  provisioningSecret?: string;
};

export function createRuntimeOrganizationAdapter(
  pool: Pool,
  config: RuntimeOrganizationAdapterConfig,
  options: {
    fetchImpl?: typeof fetch;
    now?: () => number;
    readSecretFile?: (path: string) => Promise<string>;
  } = {},
): OrganizationAdapterService {
  const resolveHmacSecret = createPaperclipOrganizationAdapterFileSecretResolver({
    secretDirectory: config.secretDirectory,
    ...(options.readSecretFile ? { readSecretFile: options.readSecretFile } : {}),
    ...(config.provisioningSecret
      ? {
          deriveSecret: (providerCompanyRef: string) => derivePaperclipOrganizationAdapterHmacSecret(
            config.provisioningSecret as string,
            providerCompanyRef,
          ),
        }
      : {}),
  });

  const provider = createPaperclipOrganizationAdapterProvider({
    webhookUrl: config.webhookUrl,
    ...(config.activationWebhookUrl ? { activationWebhookUrl: config.activationWebhookUrl } : {}),
    ...(config.workWebhookUrl ? { workWebhookUrl: config.workWebhookUrl } : {}),
    resolveHmacSecret,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.now ? { now: options.now } : {}),
  });

  return new OrganizationAdapterService(pool, provider);
}
