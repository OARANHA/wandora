import { readFile, stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RuntimeMode = 'standby' | 'database';
export type RuntimeAgentMode = 'disabled' | 'mastra-deterministic' | 'mastra-supervised-model';

export type RuntimeDatabaseConfig = {
  host: string;
  port: number;
  database: string;
  user: 'wandora_core_runtime';
  password: string;
};

export type RuntimeGatewayIngressConfig = {
  secret: string;
};

export type RuntimeAgentConfig =
  | { mode: 'mastra-deterministic' }
  | {
      mode: 'mastra-supervised-model';
      model: {
        providerId: 'mistral' | 'deepinfra';
        modelId:
          | 'mistral-small-2603'
          | 'deepseek-ai/DeepSeek-V4.1-Flash-1017'
          | 'deepseek-ai/DeepSeek-V4.1-Flash-1214';
        baseUrl: 'https://api.mistral.ai/v1' | 'https://api.deepinfra.com/v1/openai';
        /** Present only for the legacy mounted-file Mistral path. DeepInfra credentials arrive per execution. */
        apiKey?: string;
        maxOutputTokens: number;
        requestTimeoutMs: number;
        logicalModel: 'wandora-supervised-v1';
      };
    };

export type RuntimeHumanApiConfig = {
  jwksUrl: string;
  issuer: string;
  audience: string;
};

export type RuntimeCustomerCompanyOnboardingConfig = {
  enabled: true;
};

export type RuntimeHumanSendProposalConfig = {
  connectionId: string;
  gatewayUrl: string;
  gatewaySecret: string;
};

export type RuntimeOrganizationAdapterConfig = {
  webhookUrl: string;
  activationWebhookUrl?: string;
  workWebhookUrl?: string;
  secretDirectory: string;
  provisioningSecret?: string;
};

export type RuntimeElus360ProvisioningConfig = {
  secret: string;
};

export type RuntimeHumanDigitalEmployeeHireConfig = {
  enabled: true;
};

export type RuntimeHumanDigitalEmployeeActivationConfig = {
  enabled: true;
};

export type RuntimeHumanDigitalEmployeeWorkConfig = {
  enabled: true;
};

export type RuntimePaperclipExecutionBridgeConfig = {
  secret: string;
  agentMeUrl: string;
};

export type RuntimePaperclipApprovalsConfig = {
  apiBase: string;
  operatorToken: string;
};

export type RuntimeOfficeIdentityProjectionConfig = {
  token: string;
};

export type RuntimeElus360WhatsappConfig = {
  tokenDirectory: string;
  baseUrl: 'https://elus.wandora.com.br';
  timeoutMs: number;
};

export type RuntimeVigiaTelemetryConfig = {
  baseUrl: string;
  projectSlug: string;
  apiKey: string;
  requestTimeoutMs: number;
};

export type RuntimeConfig = {
  port: number;
  mode: RuntimeMode;
  database?: RuntimeDatabaseConfig;
  gatewayIngress?: RuntimeGatewayIngressConfig;
  agentRuntime?: RuntimeAgentConfig;
  humanApi?: RuntimeHumanApiConfig;
  customerCompanyOnboarding?: RuntimeCustomerCompanyOnboardingConfig;
  humanSendProposal?: RuntimeHumanSendProposalConfig;
  organizationAdapter?: RuntimeOrganizationAdapterConfig;
  elus360Provisioning?: RuntimeElus360ProvisioningConfig;
  humanDigitalEmployeeHire?: RuntimeHumanDigitalEmployeeHireConfig;
  humanDigitalEmployeeActivation?: RuntimeHumanDigitalEmployeeActivationConfig;
  humanDigitalEmployeeWork?: RuntimeHumanDigitalEmployeeWorkConfig;
  paperclipExecutionBridge?: RuntimePaperclipExecutionBridgeConfig;
  paperclipApprovals?: RuntimePaperclipApprovalsConfig;
  officeIdentityProjection?: RuntimeOfficeIdentityProjectionConfig;
  elus360Whatsapp?: RuntimeElus360WhatsappConfig;
  vigiaTelemetry?: RuntimeVigiaTelemetryConfig;
};

const parsePort = (value: string | undefined, fallback: number, name: string): number => {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`${name} must be an integer between 1 and 65535.`);
  }
  return parsed;
};

const parseBoundedInteger = (
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
  name: string,
): number => {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return parsed;
};

const required = (env: NodeJS.ProcessEnv, name: string): string => {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required in database mode.`);
  return value;
};

const parseEnabled = (value: string | undefined, name: string): boolean => {
  const normalized = (value ?? 'false').trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new Error(`${name} must be true or false.`);
};

const parseAgentRuntimeMode = (value: string | undefined): RuntimeAgentMode => {
  const normalized = (value ?? 'disabled').trim().toLowerCase();
  if (
    normalized === 'disabled'
    || normalized === 'mastra-deterministic'
    || normalized === 'mastra-supervised-model'
  ) return normalized;
  throw new Error(
    'WANDORA_AGENT_RUNTIME_MODE must be disabled, mastra-deterministic or mastra-supervised-model.',
  );
};

const canonicalUuid = (value: string, name: string): string => {
  if (!UUID_RE.test(value)) throw new Error(`${name} must be a canonical UUID.`);
  return value.toLowerCase();
};

const validateMessagingGatewayOutboundUrl = (value: string): string => {
  const url = new URL(value);
  if (
    url.protocol !== 'http:'
    || url.hostname !== 'wandora-messaging-gateway'
    || url.port !== '8787'
    || url.pathname !== '/internal/v1/core/outbound/text'
    || url.username
    || url.password
    || url.search
    || url.hash
  ) {
    throw new Error(
      'WANDORA_MESSAGING_GATEWAY_OUTBOUND_URL must target the private canonical Messaging Gateway route.',
    );
  }
  return url.toString();
};

const validatePaperclipApprovalsApiBaseUrl = (value: string): string => {
  const url = new URL(value);
  if (
    url.protocol !== 'http:'
    || url.hostname !== 'wandora-paperclip'
    || url.port !== '3100'
    || (url.pathname !== '/' && url.pathname !== '')
    || url.username
    || url.password
    || url.search
    || url.hash
  ) {
    throw new Error(
      'WANDORA_PAPERCLIP_APPROVALS_API_BASE must target the private canonical Paperclip API origin.',
    );
  }
  return url.origin;
};

const readPaperclipOperatorToken = (rawAuthFile: string, apiBase: string): string => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawAuthFile) as unknown;
  } catch {
    throw new Error('WANDORA_PAPERCLIP_APPROVALS_AUTH_FILE is not valid JSON.');
  }
  const credentials = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    && 'credentials' in parsed
    && parsed.credentials && typeof parsed.credentials === 'object'
    && !Array.isArray(parsed.credentials)
    ? parsed.credentials as Record<string, unknown>
    : {};
  const entries = Object.entries(credentials);
  const normalizedBase = apiBase.replace(/\/+$/, '');
  const match = entries.find(([url]) => url.replace(/\/+$/, '') === normalizedBase);
  const candidate = match?.[1] ?? (entries.length === 1 ? entries[0]?.[1] : null);
  const token = candidate && typeof candidate === 'object' && !Array.isArray(candidate)
    && 'token' in candidate && typeof candidate.token === 'string'
    ? candidate.token.trim()
    : '';
  if (token.length < 8 || token.length > 4_096 || /\s/.test(token)) {
    throw new Error('WANDORA_PAPERCLIP_APPROVALS_AUTH_FILE has no usable operator token.');
  }
  return token;
};

const validatePaperclipAgentMeUrl = (value: string): string => {
  const url = new URL(value);
  if (
    url.protocol !== 'http:'
    || url.hostname !== 'wandora-paperclip'
    || url.port !== '3100'
    || url.pathname !== '/api/agents/me'
    || url.username
    || url.password
    || url.search
    || url.hash
  ) {
    throw new Error(
      'WANDORA_PAPERCLIP_AGENT_ME_URL must target the private canonical Paperclip agent identity route.',
    );
  }
  return url.toString();
};

const validateVigiaBaseUrl = (value: string): string => {
  const url = new URL(value);
  if (
    url.protocol !== 'https:'
    || url.pathname !== '/'
    || url.username
    || url.password
    || url.search
    || url.hash
  ) {
    throw new Error('WANDORA_VIGIA_BASE_URL must be an HTTPS origin without path, credentials, query or fragment.');
  }
  return url.origin;
};

const validateVigiaProjectSlug = (value: string): string => {
  const normalized = value.trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized) || normalized.length > 160) {
    throw new Error('WANDORA_VIGIA_PROJECT_SLUG must be a canonical Vigia project slug.');
  }
  return normalized;
};

const validateOrganizationAdapterActivationWebhookUrl = (value: string): string => {
  const url = new URL(value);
  if (
    url.protocol !== 'http:'
    || url.hostname !== 'wandora-paperclip'
    || url.port !== '3100'
    || url.pathname !== '/api/plugins/wandora.organization-adapter-v1/webhooks/employee-activate'
    || url.username
    || url.password
    || url.search
    || url.hash
  ) {
    throw new Error(
      'WANDORA_ORGANIZATION_ADAPTER_ACTIVATION_WEBHOOK_URL must target the private canonical Paperclip activation route.',
    );
  }
  return url.toString();
};

const validateOrganizationAdapterWorkWebhookUrl = (value: string): string => {
  const url = new URL(value);
  if (
    url.protocol !== 'http:'
    || url.hostname !== 'wandora-paperclip'
    || url.port !== '3100'
    || url.pathname !== '/api/plugins/wandora.organization-adapter-v1/webhooks/employee-work'
    || url.username
    || url.password
    || url.search
    || url.hash
  ) {
    throw new Error(
      'WANDORA_ORGANIZATION_ADAPTER_WORK_WEBHOOK_URL must target the private canonical Paperclip work route.',
    );
  }
  return url.toString();
};

const validateOrganizationAdapterWebhookUrl = (value: string): string => {
  const url = new URL(value);
  if (
    url.protocol !== 'http:'
    || url.hostname !== 'wandora-paperclip'
    || url.port !== '3100'
    || url.pathname !== '/api/plugins/wandora.organization-adapter-v1/webhooks/employee-reconcile'
    || url.username
    || url.password
    || url.search
    || url.hash
  ) {
    throw new Error(
      'WANDORA_ORGANIZATION_ADAPTER_WEBHOOK_URL must target the private canonical Paperclip plugin route.',
    );
  }
  return url.toString();
};

export async function loadRuntimeConfig(env: NodeJS.ProcessEnv = process.env): Promise<RuntimeConfig> {
  const port = parsePort(env.PORT, 8788, 'PORT');
  const mode = (env.WANDORA_CORE_MODE ?? 'standby').trim();
  if (mode !== 'standby' && mode !== 'database') {
    throw new Error('WANDORA_CORE_MODE must be standby or database.');
  }

  const gatewayIngressEnabled = parseEnabled(
    env.WANDORA_GATEWAY_INGRESS_ENABLED,
    'WANDORA_GATEWAY_INGRESS_ENABLED',
  );
  const humanApiEnabled = parseEnabled(
    env.WANDORA_HUMAN_API_ENABLED,
    'WANDORA_HUMAN_API_ENABLED',
  );
  const customerCompanyOnboardingEnabled = parseEnabled(
    env.WANDORA_CUSTOMER_COMPANY_ONBOARDING_ENABLED,
    'WANDORA_CUSTOMER_COMPANY_ONBOARDING_ENABLED',
  );
  const humanSendProposalEnabled = parseEnabled(
    env.WANDORA_HUMAN_SEND_PROPOSAL_ENABLED,
    'WANDORA_HUMAN_SEND_PROPOSAL_ENABLED',
  );
  const organizationAdapterEnabled = parseEnabled(
    env.WANDORA_ORGANIZATION_ADAPTER_ENABLED,
    'WANDORA_ORGANIZATION_ADAPTER_ENABLED',
  );
  const elus360ProvisioningEnabled = parseEnabled(
    env.WANDORA_ELUS360_PROVISIONING_ENABLED,
    'WANDORA_ELUS360_PROVISIONING_ENABLED',
  );
  const humanDigitalEmployeeHireEnabled = parseEnabled(
    env.WANDORA_HUMAN_DIGITAL_EMPLOYEE_HIRE_ENABLED,
    'WANDORA_HUMAN_DIGITAL_EMPLOYEE_HIRE_ENABLED',
  );
  const humanDigitalEmployeeActivationEnabled = parseEnabled(
    env.WANDORA_HUMAN_DIGITAL_EMPLOYEE_ACTIVATION_ENABLED,
    'WANDORA_HUMAN_DIGITAL_EMPLOYEE_ACTIVATION_ENABLED',
  );
  const humanDigitalEmployeeWorkEnabled = parseEnabled(
    env.WANDORA_HUMAN_DIGITAL_EMPLOYEE_WORK_ENABLED,
    'WANDORA_HUMAN_DIGITAL_EMPLOYEE_WORK_ENABLED',
  );
  const paperclipExecutionBridgeEnabled = parseEnabled(
    env.WANDORA_PAPERCLIP_EXECUTION_BRIDGE_ENABLED,
    'WANDORA_PAPERCLIP_EXECUTION_BRIDGE_ENABLED',
  );
  const paperclipApprovalsEnabled = parseEnabled(
    env.WANDORA_PAPERCLIP_APPROVALS_BRIDGE_ENABLED,
    'WANDORA_PAPERCLIP_APPROVALS_BRIDGE_ENABLED',
  );
  const vigiaTelemetryEnabled = parseEnabled(
    env.WANDORA_VIGIA_TELEMETRY_ENABLED,
    'WANDORA_VIGIA_TELEMETRY_ENABLED',
  );
  const officeIdentityProjectionEnabled = parseEnabled(
    env.WANDORA_OFFICE_IDENTITY_PROJECTION_ENABLED,
    'WANDORA_OFFICE_IDENTITY_PROJECTION_ENABLED',
  );
  const elus360WhatsappEnabled = parseEnabled(
    env.WANDORA_ELUS360_WHATSAPP_ENABLED,
    'WANDORA_ELUS360_WHATSAPP_ENABLED',
  );
  const agentRuntimeMode = parseAgentRuntimeMode(env.WANDORA_AGENT_RUNTIME_MODE);

  if (mode === 'standby') {
    if (gatewayIngressEnabled) {
      throw new Error('Gateway ingress cannot be enabled while Wandora Core is in standby mode.');
    }
    if (humanApiEnabled) {
      throw new Error('Human API cannot be enabled while Wandora Core is in standby mode.');
    }
    if (customerCompanyOnboardingEnabled) {
      throw new Error('Customer Company Onboarding cannot be enabled while Wandora Core is in standby mode.');
    }
    if (humanSendProposalEnabled) {
      throw new Error('Human Send Proposal cannot be enabled while Wandora Core is in standby mode.');
    }
    if (organizationAdapterEnabled) {
      throw new Error('Organization Adapter cannot be enabled while Wandora Core is in standby mode.');
    }
    if (elus360ProvisioningEnabled) {
      throw new Error('ELUS360 provisioning cannot be enabled while Wandora Core is in standby mode.');
    }
    if (humanDigitalEmployeeHireEnabled) {
      throw new Error('Human Digital Employee Hire cannot be enabled while Wandora Core is in standby mode.');
    }
    if (humanDigitalEmployeeActivationEnabled) {
      throw new Error('Human Digital Employee Activation cannot be enabled while Wandora Core is in standby mode.');
    }
    if (humanDigitalEmployeeWorkEnabled) {
      throw new Error('Human Digital Employee Work cannot be enabled while Wandora Core is in standby mode.');
    }
    if (paperclipExecutionBridgeEnabled) {
      throw new Error('Paperclip Execution Bridge cannot be enabled while Wandora Core is in standby mode.');
    }
    if (paperclipApprovalsEnabled) {
      throw new Error('Paperclip Approvals cannot be enabled while Wandora Core is in standby mode.');
    }
    if (vigiaTelemetryEnabled) {
      throw new Error('Vigia telemetry cannot be enabled while Wandora Core is in standby mode.');
    }
    if (officeIdentityProjectionEnabled) {
      throw new Error('Office identity projection cannot be enabled while Wandora Core is in standby mode.');
    }
    if (elus360WhatsappEnabled) {
      throw new Error('ELUS360 WhatsApp connection cannot be enabled while Wandora Core is in standby mode.');
    }
    if (agentRuntimeMode !== 'disabled') {
      throw new Error('Agent Runtime cannot be enabled while Wandora Core is in standby mode.');
    }
    return { port, mode };
  }

  if (agentRuntimeMode !== 'disabled' && !gatewayIngressEnabled) {
    throw new Error('Agent Runtime requires supervised Gateway ingress to be enabled.');
  }
  if (customerCompanyOnboardingEnabled && !humanApiEnabled) {
    throw new Error('Customer Company Onboarding requires the Human API to be enabled.');
  }
  if (humanSendProposalEnabled && !humanApiEnabled) {
    throw new Error('Human Send Proposal requires the Human API to be enabled.');
  }
  if (humanDigitalEmployeeHireEnabled && !humanApiEnabled) {
    throw new Error('Human Digital Employee Hire requires the Human API to be enabled.');
  }
  if (humanDigitalEmployeeHireEnabled && !organizationAdapterEnabled) {
    throw new Error('Human Digital Employee Hire requires the Organization Adapter to be enabled.');
  }
  if (elus360ProvisioningEnabled && !organizationAdapterEnabled) {
    throw new Error('ELUS360 provisioning requires the Organization Adapter to be enabled.');
  }
  if (elus360ProvisioningEnabled && !humanDigitalEmployeeActivationEnabled) {
    throw new Error('ELUS360 provisioning requires Digital Employee Activation to be enabled.');
  }
  if (paperclipExecutionBridgeEnabled && agentRuntimeMode === 'disabled') {
    throw new Error('Paperclip Execution Bridge requires an Agent Runtime to be enabled.');
  }
  if (paperclipApprovalsEnabled && !humanApiEnabled) {
    throw new Error('Paperclip Approvals requires the Human API to be enabled.');
  }
  if (humanDigitalEmployeeActivationEnabled && !humanApiEnabled) {
    throw new Error('Human Digital Employee Activation requires the Human API to be enabled.');
  }
  if (humanDigitalEmployeeActivationEnabled && !organizationAdapterEnabled) {
    throw new Error('Human Digital Employee Activation requires the Organization Adapter to be enabled.');
  }
  if (humanDigitalEmployeeActivationEnabled && !paperclipExecutionBridgeEnabled) {
    throw new Error('Human Digital Employee Activation requires the Paperclip Execution Bridge to be enabled.');
  }
  if (humanDigitalEmployeeActivationEnabled && agentRuntimeMode === 'disabled') {
    throw new Error('Human Digital Employee Activation requires an Agent Runtime to be configured.');
  }
  if (humanDigitalEmployeeWorkEnabled && !humanApiEnabled) {
    throw new Error('Human Digital Employee Work requires the Human API to be enabled.');
  }
  if (humanDigitalEmployeeWorkEnabled && !organizationAdapterEnabled) {
    throw new Error('Human Digital Employee Work requires the Organization Adapter to be enabled.');
  }
  if (humanDigitalEmployeeWorkEnabled && !paperclipExecutionBridgeEnabled) {
    throw new Error('Human Digital Employee Work requires the Paperclip Execution Bridge to be enabled.');
  }
  if (humanDigitalEmployeeWorkEnabled && agentRuntimeMode === 'disabled') {
    throw new Error('Human Digital Employee Work requires an Agent Runtime to be configured.');
  }

  const user = (env.WANDORA_CORE_DB_USER ?? 'wandora_core_runtime').trim();
  if (user !== 'wandora_core_runtime') {
    throw new Error('WANDORA_CORE_DB_USER must be wandora_core_runtime.');
  }

  const passwordFile = required(env, 'WANDORA_CORE_DB_PASSWORD_FILE');
  const password = (await readFile(passwordFile, 'utf8')).trim();
  if (!password) throw new Error('Wandora Core database password file is empty.');

  let agentRuntime: RuntimeAgentConfig | undefined;
  if (agentRuntimeMode === 'mastra-deterministic') {
    agentRuntime = { mode: 'mastra-deterministic' };
  } else if (agentRuntimeMode === 'mastra-supervised-model') {
    const providerId = required(env, 'WANDORA_MODEL_PROVIDER');
    const modelId = required(env, 'WANDORA_MODEL_ID');
    const maxOutputTokens = parseBoundedInteger(
      env.WANDORA_MODEL_MAX_OUTPUT_TOKENS,
      768,
      64,
      2048,
      'WANDORA_MODEL_MAX_OUTPUT_TOKENS',
    );
    const requestTimeoutMs = parseBoundedInteger(
      env.WANDORA_MODEL_REQUEST_TIMEOUT_MS,
      45_000,
      1_000,
      50_000,
      'WANDORA_MODEL_REQUEST_TIMEOUT_MS',
    );

    if (providerId === 'mistral') {
      if (modelId !== 'mistral-small-2603') {
        throw new Error('WANDORA_MODEL_ID must be mistral-small-2603 for mastra-supervised-model V1.');
      }
      const baseUrl = (env.WANDORA_MODEL_BASE_URL ?? 'https://api.mistral.ai/v1').trim().replace(/\/$/, '');
      if (baseUrl !== 'https://api.mistral.ai/v1') {
        throw new Error('WANDORA_MODEL_BASE_URL must be the approved Mistral API base URL.');
      }
      const apiKeyFile = required(env, 'WANDORA_MODEL_API_KEY_FILE');
      if (!isAbsolute(apiKeyFile)) {
        throw new Error('WANDORA_MODEL_API_KEY_FILE must be an absolute mounted file.');
      }
      const apiKeyStat = await stat(apiKeyFile).catch(() => null);
      if (!apiKeyStat?.isFile()) {
        throw new Error('WANDORA_MODEL_API_KEY_FILE must be a mounted regular file.');
      }
      const apiKey = (await readFile(apiKeyFile, 'utf8')).trim();
      if (apiKey.length < 20 || apiKey.length > 4096 || /\s/.test(apiKey)) {
        throw new Error('Wandora model API key is invalid.');
      }

      agentRuntime = {
        mode: 'mastra-supervised-model',
        model: {
          providerId: 'mistral',
          modelId: 'mistral-small-2603',
          baseUrl: 'https://api.mistral.ai/v1',
          apiKey,
          maxOutputTokens,
          requestTimeoutMs,
          logicalModel: 'wandora-supervised-v1',
        },
      };
    } else if (providerId === 'deepinfra') {
      if (
        modelId !== 'deepseek-ai/DeepSeek-V4.1-Flash-1017'
        && modelId !== 'deepseek-ai/DeepSeek-V4.1-Flash-1214'
      ) {
        throw new Error(
          'WANDORA_MODEL_ID must be deepseek-ai/DeepSeek-V4.1-Flash-1017 or deepseek-ai/DeepSeek-V4.1-Flash-1214 for the DeepInfra supervised runtime.',
        );
      }
      const baseUrl = (env.WANDORA_MODEL_BASE_URL ?? 'https://api.deepinfra.com/v1/openai')
        .trim()
        .replace(/\/$/, '');
      if (baseUrl !== 'https://api.deepinfra.com/v1/openai') {
        throw new Error('WANDORA_MODEL_BASE_URL must be the approved DeepInfra OpenAI-compatible base URL.');
      }
      if (env.WANDORA_MODEL_API_KEY_FILE?.trim()) {
        throw new Error(
          'WANDORA_MODEL_API_KEY_FILE must be absent for deepinfra; the key is resolved per execution from Paperclip custody.',
        );
      }

      agentRuntime = {
        mode: 'mastra-supervised-model',
        model: {
          providerId: 'deepinfra',
          modelId,
          baseUrl: 'https://api.deepinfra.com/v1/openai',
          maxOutputTokens,
          requestTimeoutMs,
          logicalModel: 'wandora-supervised-v1',
        },
      };
    } else {
      throw new Error(
        'WANDORA_MODEL_PROVIDER must be mistral or deepinfra for mastra-supervised-model V1.',
      );
    }
  }

  let gatewayIngress: RuntimeGatewayIngressConfig | undefined;
  if (gatewayIngressEnabled) {
    const secretFile = required(env, 'WANDORA_GATEWAY_INGRESS_SECRET_FILE');
    const secret = (await readFile(secretFile, 'utf8')).trim();
    if (secret.length < 32) {
      throw new Error('Wandora Gateway ingress secret must contain at least 32 characters.');
    }
    gatewayIngress = { secret };
  }

  let humanApi: RuntimeHumanApiConfig | undefined;
  if (humanApiEnabled) {
    humanApi = {
      jwksUrl: required(env, 'WANDORA_AUTH_JWKS_URL'),
      issuer: required(env, 'WANDORA_AUTH_ISSUER'),
      audience: required(env, 'WANDORA_AUTH_AUDIENCE'),
    };
  }

  let humanSendProposal: RuntimeHumanSendProposalConfig | undefined;
  if (humanSendProposalEnabled) {
    const secretFile = required(env, 'WANDORA_CORE_OUTBOUND_SECRET_FILE');
    const gatewaySecret = (await readFile(secretFile, 'utf8')).trim();
    if (gatewaySecret.length < 32) {
      throw new Error('Wandora Core outbound secret must contain at least 32 characters.');
    }
    if (gatewayIngress?.secret === gatewaySecret) {
      throw new Error('Core outbound and Gateway ingress must use distinct HMAC secrets.');
    }

    humanSendProposal = {
      connectionId: canonicalUuid(
        required(env, 'WANDORA_HUMAN_SEND_PROPOSAL_CONNECTION_ID'),
        'WANDORA_HUMAN_SEND_PROPOSAL_CONNECTION_ID',
      ),
      gatewayUrl: validateMessagingGatewayOutboundUrl(
        env.WANDORA_MESSAGING_GATEWAY_OUTBOUND_URL?.trim()
          || 'http://wandora-messaging-gateway:8787/internal/v1/core/outbound/text',
      ),
      gatewaySecret,
    };
  }

  let paperclipExecutionBridge: RuntimePaperclipExecutionBridgeConfig | undefined;
  if (paperclipExecutionBridgeEnabled) {
    const secretFile = required(env, 'WANDORA_PAPERCLIP_EXECUTION_BRIDGE_SECRET_FILE');
    if (!isAbsolute(secretFile)) {
      throw new Error('WANDORA_PAPERCLIP_EXECUTION_BRIDGE_SECRET_FILE must be an absolute mounted file.');
    }
    const secret = (await readFile(secretFile, 'utf8')).trim();
    if (secret.length < 32 || secret.length > 8_192) {
      throw new Error('Wandora Paperclip execution bridge secret must contain between 32 and 8192 characters.');
    }
    if (gatewayIngress?.secret === secret || humanSendProposal?.gatewaySecret === secret) {
      throw new Error('Paperclip execution bridge HMAC must be distinct from messaging HMAC secrets.');
    }
    paperclipExecutionBridge = {
      secret,
      agentMeUrl: validatePaperclipAgentMeUrl(
        env.WANDORA_PAPERCLIP_AGENT_ME_URL?.trim()
          || 'http://wandora-paperclip:3100/api/agents/me',
      ),
    };
  }

  let paperclipApprovals: RuntimePaperclipApprovalsConfig | undefined;
  if (paperclipApprovalsEnabled) {
    const authFile = required(env, 'WANDORA_PAPERCLIP_APPROVALS_AUTH_FILE');
    if (!isAbsolute(authFile)) {
      throw new Error('WANDORA_PAPERCLIP_APPROVALS_AUTH_FILE must be an absolute mounted file.');
    }
    const authFileStat = await stat(authFile).catch(() => null);
    if (!authFileStat?.isFile()) {
      throw new Error('WANDORA_PAPERCLIP_APPROVALS_AUTH_FILE must be a mounted regular file.');
    }
    const rawAuthFile = await readFile(authFile, 'utf8');
    const apiBase = validatePaperclipApprovalsApiBaseUrl(
      env.WANDORA_PAPERCLIP_APPROVALS_API_BASE?.trim() || 'http://wandora-paperclip:3100',
    );
    paperclipApprovals = {
      apiBase,
      operatorToken: readPaperclipOperatorToken(rawAuthFile, apiBase),
    };
  }

  let elus360Provisioning: RuntimeElus360ProvisioningConfig | undefined;
  if (elus360ProvisioningEnabled) {
    const secretFile = required(env, 'WANDORA_ELUS360_PROVISIONING_SECRET_FILE');
    if (!isAbsolute(secretFile)) {
      throw new Error('WANDORA_ELUS360_PROVISIONING_SECRET_FILE must be an absolute mounted file.');
    }
    const secretFileStat = await stat(secretFile).catch(() => null);
    if (!secretFileStat?.isFile()) {
      throw new Error('WANDORA_ELUS360_PROVISIONING_SECRET_FILE must be a mounted regular file.');
    }
    const secret = (await readFile(secretFile, 'utf8')).trim();
    if (secret.length < 32 || secret.length > 8_192) {
      throw new Error('Wandora ELUS360 provisioning secret must contain between 32 and 8192 characters.');
    }
    if (
      gatewayIngress?.secret === secret
      || humanSendProposal?.gatewaySecret === secret
      || paperclipExecutionBridge?.secret === secret
    ) {
      throw new Error('ELUS360 provisioning HMAC must be distinct from other Core HMAC secrets.');
    }
    elus360Provisioning = { secret };
  }

  let officeIdentityProjection: RuntimeOfficeIdentityProjectionConfig | undefined;
  if (officeIdentityProjectionEnabled) {
    if (mode !== 'database') {
      throw new Error('Office identity projection requires database mode.');
    }
    const tokenFile = required(env, 'WANDORA_OFFICE_IDENTITY_PROJECTION_TOKEN_FILE');
    if (!isAbsolute(tokenFile)) {
      throw new Error('WANDORA_OFFICE_IDENTITY_PROJECTION_TOKEN_FILE must be an absolute mounted file.');
    }
    const tokenFileStat = await stat(tokenFile).catch(() => null);
    if (!tokenFileStat?.isFile()) {
      throw new Error('WANDORA_OFFICE_IDENTITY_PROJECTION_TOKEN_FILE must be a mounted regular file.');
    }
    const token = (await readFile(tokenFile, 'utf8')).trim();
    if (token.length < 32 || token.length > 8_192 || /\s/.test(token)) {
      throw new Error('Wandora Office identity projection token must contain 32 to 8192 non-whitespace characters.');
    }
    if (
      gatewayIngress?.secret === token
      || humanSendProposal?.gatewaySecret === token
      || paperclipExecutionBridge?.secret === token
      || elus360Provisioning?.secret === token
    ) {
      throw new Error('Office identity projection token must be distinct from other Core secrets.');
    }
    officeIdentityProjection = { token };
  }

  let elus360Whatsapp: RuntimeElus360WhatsappConfig | undefined;
  if (elus360WhatsappEnabled) {
    if (mode !== 'database') {
      throw new Error('ELUS360 WhatsApp connection requires database mode.');
    }
    const tokenDirectory = required(env, 'WANDORA_ELUS360_WHATSAPP_TOKEN_DIR');
    if (!isAbsolute(tokenDirectory)) {
      throw new Error('WANDORA_ELUS360_WHATSAPP_TOKEN_DIR must be an absolute mounted directory.');
    }
    const tokenDirectoryStat = await stat(tokenDirectory).catch(() => null);
    if (!tokenDirectoryStat?.isDirectory()) {
      throw new Error('WANDORA_ELUS360_WHATSAPP_TOKEN_DIR must be a mounted directory.');
    }
    elus360Whatsapp = {
      tokenDirectory,
      baseUrl: 'https://elus.wandora.com.br',
      timeoutMs: parseBoundedInteger(
        env.WANDORA_ELUS360_WHATSAPP_TIMEOUT_MS,
        8_000,
        500,
        15_000,
        'WANDORA_ELUS360_WHATSAPP_TIMEOUT_MS',
      ),
    };
  }

  let vigiaTelemetry: RuntimeVigiaTelemetryConfig | undefined;
  if (vigiaTelemetryEnabled) {
    const apiKeyFile = required(env, 'WANDORA_VIGIA_API_KEY_FILE');
    if (!isAbsolute(apiKeyFile)) {
      throw new Error('WANDORA_VIGIA_API_KEY_FILE must be an absolute mounted file.');
    }
    const apiKeyStat = await stat(apiKeyFile).catch(() => null);
    if (!apiKeyStat?.isFile()) {
      throw new Error('WANDORA_VIGIA_API_KEY_FILE must be a mounted regular file.');
    }
    const apiKey = (await readFile(apiKeyFile, 'utf8')).trim();
    if (apiKey.length < 20 || apiKey.length > 4096 || /\s/.test(apiKey)) {
      throw new Error('Wandora Vigia API key is invalid.');
    }
    vigiaTelemetry = {
      baseUrl: validateVigiaBaseUrl(
        env.WANDORA_VIGIA_BASE_URL?.trim() || 'https://vigia.wandora.com.br',
      ),
      projectSlug: validateVigiaProjectSlug(required(env, 'WANDORA_VIGIA_PROJECT_SLUG')),
      apiKey,
      requestTimeoutMs: parseBoundedInteger(
        env.WANDORA_VIGIA_REQUEST_TIMEOUT_MS,
        3_000,
        500,
        10_000,
        'WANDORA_VIGIA_REQUEST_TIMEOUT_MS',
      ),
    };
  }

  let organizationAdapter: RuntimeOrganizationAdapterConfig | undefined;
  if (organizationAdapterEnabled) {
    const secretDirectory = required(env, 'WANDORA_ORGANIZATION_ADAPTER_SECRET_DIRECTORY');
    if (!isAbsolute(secretDirectory)) {
      throw new Error('WANDORA_ORGANIZATION_ADAPTER_SECRET_DIRECTORY must be an absolute mounted directory.');
    }
    const secretDirectoryStat = await stat(secretDirectory).catch(() => null);
    if (!secretDirectoryStat?.isDirectory()) {
      throw new Error('WANDORA_ORGANIZATION_ADAPTER_SECRET_DIRECTORY must be a mounted directory.');
    }
    organizationAdapter = {
      webhookUrl: validateOrganizationAdapterWebhookUrl(
        required(env, 'WANDORA_ORGANIZATION_ADAPTER_WEBHOOK_URL'),
      ),
      ...(humanDigitalEmployeeActivationEnabled
        ? {
            activationWebhookUrl: validateOrganizationAdapterActivationWebhookUrl(
              required(env, 'WANDORA_ORGANIZATION_ADAPTER_ACTIVATION_WEBHOOK_URL'),
            ),
          }
        : {}),
      ...(humanDigitalEmployeeWorkEnabled
        ? {
            workWebhookUrl: validateOrganizationAdapterWorkWebhookUrl(
              required(env, 'WANDORA_ORGANIZATION_ADAPTER_WORK_WEBHOOK_URL'),
            ),
          }
        : {}),
      secretDirectory,
      ...(elus360Provisioning ? { provisioningSecret: elus360Provisioning.secret } : {}),
    };
  }

  return {
    port,
    mode,
    database: {
      host: (env.WANDORA_CORE_DB_HOST ?? 'wandora-postgres').trim(),
      port: parsePort(env.WANDORA_CORE_DB_PORT, 5432, 'WANDORA_CORE_DB_PORT'),
      database: (env.WANDORA_CORE_DB_NAME ?? 'postgres').trim(),
      user: 'wandora_core_runtime',
      password,
    },
    ...(gatewayIngress ? { gatewayIngress } : {}),
    ...(humanApi ? { humanApi } : {}),
    ...(customerCompanyOnboardingEnabled
      ? { customerCompanyOnboarding: { enabled: true as const } }
      : {}),
    ...(humanSendProposal ? { humanSendProposal } : {}),
    ...(organizationAdapter ? { organizationAdapter } : {}),
    ...(elus360Provisioning ? { elus360Provisioning } : {}),
    ...(paperclipExecutionBridge ? { paperclipExecutionBridge } : {}),
    ...(paperclipApprovals ? { paperclipApprovals } : {}),
    ...(officeIdentityProjection ? { officeIdentityProjection } : {}),
    ...(elus360Whatsapp ? { elus360Whatsapp } : {}),
    ...(vigiaTelemetry ? { vigiaTelemetry } : {}),
    ...(humanDigitalEmployeeHireEnabled
      ? { humanDigitalEmployeeHire: { enabled: true as const } }
      : {}),
    ...(humanDigitalEmployeeActivationEnabled
      ? { humanDigitalEmployeeActivation: { enabled: true as const } }
      : {}),
    ...(humanDigitalEmployeeWorkEnabled
      ? { humanDigitalEmployeeWork: { enabled: true as const } }
      : {}),
    ...(agentRuntime ? { agentRuntime } : {}),
  };
}
