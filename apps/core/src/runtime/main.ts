import { Pool } from 'pg';
import { PostgresEmployeeDevelopmentProjection } from '../agent-runtime/employee-development.js';
import { MastraDeterministicAgentRuntime } from '../agent-runtime/mastra-deterministic.js';
import { MastraSupervisedModelAgentRuntime } from '../agent-runtime/mastra-supervised-model.js';
import { PostgresOrganizationGroundingProjection } from '../agent-runtime/organization-grounding.js';
import { PostgresAnaRepository } from '../ana/postgres-repository.js';
import { AnaSupervisedIngressService } from '../ana/supervised-ingress.js';
import { createEmployeeMailboxAdapterFromEnv } from '../employee-mailbox/adapter.js';
import { Es256JwksHumanTokenVerifier } from '../human-auth/es256-jwks.js';
import { createOfficeIdentityServicesHandler } from '../office-identity-services/handler.js';
import { createPostgresIdentityServicesScopeRepository } from '../office-identity-services/postgres-scope-repository.js';
import { createOfficeIdentityServicesProjectionService } from '../office-identity-services/projection.js';
import {
  createOwnerWhatsappChannelAdapterFromEnv,
  resolveOwnerWhatsappChannelConfig,
} from '../owner-whatsapp-channel/adapter.js';
import { createPrivateGatewayClient } from '../messaging/private-gateway.js';
import { createPaperclipExecutionHandler } from '../paperclip-execution/handler.js';
import { createPaperclipRunIdentityClient } from '../paperclip-execution/paperclip-run-identity.js';
import { createPaperclipToolGatewayReadBridge } from '../paperclip-execution/tool-gateway-read-bridge.js';
import { PaperclipExecutionService } from '../paperclip-execution/service.js';
import { BrasilApiCompanyRegistryLookup } from '../supervision/company-registry-lookup.js';
import { HumanCompanyProfileService } from '../supervision/human-company-profile.js';
import { HumanDigitalEmployeeActivationService } from '../supervision/human-digital-employee-activation.js';
import { HumanDigitalEmployeeDevelopmentService } from '../supervision/human-digital-employee-development.js';
import { HumanDigitalEmployeesReadService } from '../supervision/human-digital-employees-read.js';
import { HumanStarterWorkforceReadinessService } from '../supervision/human-starter-workforce-readiness.js';
import { HumanGroundingService } from '../supervision/human-grounding.js';
import { HumanSupervisionReadService } from '../supervision/human-read.js';
import { HumanOwnerConsoleReadService } from '../supervision/human-owner-console.js';
import { HumanOfficeConnectionsReadService } from '../supervision/human-office-connections.js';
import {
  OfficeWhatsappConnectionService,
  PostgresOfficeWhatsappStore,
} from '../supervision/human-office-whatsapp.js';
import { Elus360WhatsappProvider } from '../elus360-whatsapp/client.js';
import { OwnerConsoleElus360FileProjection, ownerConsoleElus360StateFileFromEnv } from '../supervision/owner-console-plan.js';
import { createOwnerConsoleServicesProjectionFromEnv } from '../supervision/owner-console-services.js';
import { HumanSendProposalService } from '../supervision/human-send-proposal.js';
import {
  PaperclipApprovalService,
  createPaperclipApprovalsClient,
} from '../supervision/paperclip-approvals.js';
import { loadRuntimeConfig } from './config.js';
import { createGatewayIngressHandler } from './gateway-ingress.js';
import { createHumanSupervisionHandler } from './human-supervision.js';
import { VigiaPublicTelemetryClient } from '../vigia/telemetry.js';
import { createRuntimeOrganizationAdapter } from './organization-adapter.js';
import { createRuntimeReadinessChecker } from './readiness.js';
import { Elus360ProvisioningService } from '../provisioning/elus360-provisioning.js';
import { createElus360ProvisioningHandler } from '../provisioning/handler.js';
import { createRuntimeServer } from './server.js';

const config = await loadRuntimeConfig();

const pool = config.mode === 'database' && config.database
  ? new Pool({
      host: config.database.host,
      port: config.database.port,
      database: config.database.database,
      user: config.database.user,
      password: config.database.password,
      max: 4,
      connectionTimeoutMillis: 3_000,
      idleTimeoutMillis: 30_000,
      application_name: 'wandora-core',
    })
  : undefined;

const agentRuntime = config.agentRuntime?.mode === 'mastra-deterministic'
  ? new MastraDeterministicAgentRuntime()
  : config.agentRuntime?.mode === 'mastra-supervised-model'
    ? new MastraSupervisedModelAgentRuntime(config.agentRuntime.model)
    : undefined;

const organizationAdapterService = pool && config.organizationAdapter
  ? createRuntimeOrganizationAdapter(pool, config.organizationAdapter)
  : undefined;

const vigiaTelemetry = config.vigiaTelemetry
  ? new VigiaPublicTelemetryClient(config.vigiaTelemetry)
  : undefined;

const elus360ProvisioningService = pool && config.elus360Provisioning && organizationAdapterService
  ? new Elus360ProvisioningService(pool, organizationAdapterService)
  : undefined;

const checkReady = createRuntimeReadinessChecker(pool, {
  organizationAdapterEnabled: Boolean(organizationAdapterService),
  customerCompanyOnboardingEnabled: Boolean(config.customerCompanyOnboarding),
  elus360ProvisioningEnabled: Boolean(config.elus360Provisioning),
  customerHireEnabled: Boolean(config.humanDigitalEmployeeHire),
  customerWorkEnabled: Boolean(config.humanDigitalEmployeeWork),
  paperclipExecutionBridgeEnabled: Boolean(config.paperclipExecutionBridge),
});

const handleGatewayInbound = pool && config.gatewayIngress
  ? createGatewayIngressHandler({
      secret: config.gatewayIngress.secret,
      processInbound: (() => {
        const service = new AnaSupervisedIngressService({
          repository: new PostgresAnaRepository(pool),
          pool,
          ...(agentRuntime ? { runtime: agentRuntime } : {}),
        });
        return (organizationId, event) => service.handle(organizationId, event);
      })(),
    })
  : undefined;

const handleElus360Provisioning = config.elus360Provisioning && elus360ProvisioningService
  ? createElus360ProvisioningHandler({
      secret: config.elus360Provisioning.secret,
      service: elus360ProvisioningService,
    })
  : undefined;

const handlePaperclipExecution = pool
  && agentRuntime
  && config.paperclipExecutionBridge
  ? createPaperclipExecutionHandler({
      secret: config.paperclipExecutionBridge.secret,
      verifyRunIdentity: createPaperclipRunIdentityClient({
        agentMeUrl: config.paperclipExecutionBridge.agentMeUrl,
      }),
      service: new PaperclipExecutionService(
        pool,
        agentRuntime,
        new PostgresOrganizationGroundingProjection(pool),
        config.humanDigitalEmployeeWork ? organizationAdapterService : undefined,
        config.agentRuntime?.mode === 'mastra-supervised-model'
          ? createPaperclipToolGatewayReadBridge({
              agentMeUrl: config.paperclipExecutionBridge.agentMeUrl,
            })
          : undefined,
        new PostgresEmployeeDevelopmentProjection(pool),
        vigiaTelemetry,
      ),
    })
  : undefined;

const humanVerifier = pool && config.humanApi
  ? new Es256JwksHumanTokenVerifier({
      jwksUrl: config.humanApi.jwksUrl,
      issuer: config.humanApi.issuer,
      audience: config.humanApi.audience,
    })
  : undefined;

const humanReadService = pool && humanVerifier
  ? new HumanSupervisionReadService(pool, humanVerifier)
  : undefined;

const humanGroundingService = pool && humanReadService
  ? new HumanGroundingService(pool, humanReadService)
  : undefined;

const humanDigitalEmployeeDevelopmentService = pool && humanReadService
  ? new HumanDigitalEmployeeDevelopmentService(pool, humanReadService)
  : undefined;

const humanCompanyProfileService = pool && humanVerifier && humanReadService && config.customerCompanyOnboarding
  ? new HumanCompanyProfileService(pool, humanVerifier, humanReadService)
  : undefined;

const companyRegistryLookup = humanVerifier && config.customerCompanyOnboarding
  ? new BrasilApiCompanyRegistryLookup(humanVerifier)
  : undefined;

const humanStarterWorkforceReadinessService = pool && humanReadService
  ? new HumanStarterWorkforceReadinessService(pool, humanReadService)
  : undefined;

const humanDigitalEmployeesReadService = pool && humanReadService
  ? new HumanDigitalEmployeesReadService(
      pool,
      humanReadService,
      Boolean(config.humanDigitalEmployeeHire && organizationAdapterService),
      Boolean(config.humanDigitalEmployeeActivation && organizationAdapterService && config.paperclipExecutionBridge && agentRuntime),
      Boolean(config.humanDigitalEmployeeWork && organizationAdapterService && config.paperclipExecutionBridge && agentRuntime),
    )
  : undefined;

const humanSendProposalService = pool && humanVerifier
  ? new HumanSendProposalService(
      pool,
      humanVerifier,
      config.humanSendProposal
        ? createPrivateGatewayClient({
            url: config.humanSendProposal.gatewayUrl,
            secret: config.humanSendProposal.gatewaySecret,
          })
        : undefined,
      config.humanSendProposal?.connectionId,
    )
  : undefined;

const paperclipApprovalService = pool && humanVerifier && config.paperclipApprovals
  ? new PaperclipApprovalService(
      pool,
      humanVerifier,
      createPaperclipApprovalsClient({
        apiBase: config.paperclipApprovals.apiBase,
        operatorToken: config.paperclipApprovals.operatorToken,
      }),
    )
  : undefined;

const humanDigitalEmployeeHireService = pool
  && humanVerifier
  && config.humanDigitalEmployeeHire
  && organizationAdapterService
  ? organizationAdapterService
  : undefined;

const humanDigitalEmployeeActivationService = organizationAdapterService
  && humanVerifier
  && config.humanDigitalEmployeeActivation
  && config.paperclipExecutionBridge
  && agentRuntime
  ? new HumanDigitalEmployeeActivationService(organizationAdapterService, checkReady)
  : undefined;

const humanDigitalEmployeeWorkService = organizationAdapterService
  && humanVerifier
  && config.humanDigitalEmployeeWork
  && config.paperclipExecutionBridge
  && agentRuntime
  ? organizationAdapterService
  : undefined;

const ownerConsoleElus360StateFile = ownerConsoleElus360StateFileFromEnv(process.env);
const ownerConsolePlanProjection = ownerConsoleElus360StateFile
  ? new OwnerConsoleElus360FileProjection(ownerConsoleElus360StateFile)
  : undefined;
const ownerConsoleServicesProjection = createOwnerConsoleServicesProjectionFromEnv(process.env);
const humanOwnerConsoleService = pool && humanReadService
  ? new HumanOwnerConsoleReadService(
      pool,
      humanReadService,
      ownerConsolePlanProjection,
      ownerConsoleServicesProjection,
    )
  : undefined;
const ownerWhatsappSimulated = (() => {
  try {
    const ownerWhatsappConfig = resolveOwnerWhatsappChannelConfig(process.env);
    return ownerWhatsappConfig.state === 'configured' && ownerWhatsappConfig.provider === 'simulated';
  } catch {
    return false;
  }
})();
const elus360WhatsappProvider = config.elus360Whatsapp
  ? new Elus360WhatsappProvider({
      tokenDirectory: config.elus360Whatsapp.tokenDirectory,
      baseUrl: config.elus360Whatsapp.baseUrl,
      timeoutMs: config.elus360Whatsapp.timeoutMs,
    })
  : undefined;
const humanOfficeWhatsappService = pool && humanReadService
  ? new OfficeWhatsappConnectionService(
      humanReadService,
      new PostgresOfficeWhatsappStore(pool),
      elus360WhatsappProvider,
    )
  : undefined;
const humanOfficeConnectionsService = pool && humanReadService
  ? new HumanOfficeConnectionsReadService(
      pool,
      humanReadService,
      ownerWhatsappSimulated,
      humanOfficeWhatsappService
        ? (organizationId) => humanOfficeWhatsappService.getOfficeState(organizationId)
        : undefined,
    )
  : undefined;

const handleHumanSupervision = humanReadService
  ? createHumanSupervisionHandler(
      humanReadService,
      humanSendProposalService,
      humanDigitalEmployeesReadService,
      humanDigitalEmployeeHireService,
      humanDigitalEmployeeActivationService,
      humanDigitalEmployeeWorkService,
      humanGroundingService,
      humanCompanyProfileService,
      companyRegistryLookup,
      humanStarterWorkforceReadinessService,
      humanDigitalEmployeeDevelopmentService,
      paperclipApprovalService,
      humanOwnerConsoleService,
      humanOfficeConnectionsService,
      humanOfficeWhatsappService,
    )
  : undefined;

const handleOfficeIdentityServices = pool && config.officeIdentityProjection
  ? (() => {
      const mailboxAdapter = createEmployeeMailboxAdapterFromEnv(process.env, { audit: () => {} });
      const ownerChannelAdapter = createOwnerWhatsappChannelAdapterFromEnv(process.env, { audit: () => {} });
      const projectionService = createOfficeIdentityServicesProjectionService({
        mailboxSource: mailboxAdapter,
        ownerChannelSource: ownerChannelAdapter,
        scopeRepository: createPostgresIdentityServicesScopeRepository(pool),
      });
      return createOfficeIdentityServicesHandler({
        token: config.officeIdentityProjection.token,
        service: projectionService,
      });
    })()
  : undefined;

const server = createRuntimeServer({
  mode: config.mode,
  checkReady,
  ...(handleGatewayInbound ? { handleGatewayInbound } : {}),
  ...(handlePaperclipExecution ? { handlePaperclipExecution } : {}),
  ...(handleElus360Provisioning ? { handleElus360Provisioning } : {}),
  ...(handleOfficeIdentityServices ? { handleOfficeIdentityServices } : {}),
  ...(handleHumanSupervision ? { handleHumanSupervision } : {}),
});
server.listen(config.port, '0.0.0.0', () => {
  console.log(JSON.stringify({
    event: 'wandora-core.started',
    mode: config.mode,
    port: config.port,
    gatewayIngress: Boolean(handleGatewayInbound),
    paperclipExecutionBridge: Boolean(handlePaperclipExecution),
    elus360Provisioning: Boolean(handleElus360Provisioning),
    officeIdentityProjection: Boolean(handleOfficeIdentityServices),
    humanApi: Boolean(handleHumanSupervision),
    customerCompanyOnboarding: Boolean(humanCompanyProfileService),
    humanApprovalQueue: Boolean(humanSendProposalService),
    humanSendProposal: Boolean(config.humanSendProposal),
    paperclipApprovals: Boolean(paperclipApprovalService),
    humanDigitalEmployeeHire: Boolean(humanDigitalEmployeeHireService),
    humanDigitalEmployeeActivation: Boolean(humanDigitalEmployeeActivationService),
    humanDigitalEmployeeWork: Boolean(humanDigitalEmployeeWorkService),
    organizationGrounding: Boolean(humanGroundingService),
    digitalEmployeeDevelopment: Boolean(humanDigitalEmployeeDevelopmentService),
    organizationAdapter: Boolean(organizationAdapterService),
    vigiaTelemetry: Boolean(vigiaTelemetry),
    agentRuntime: config.agentRuntime?.mode ?? 'disabled',
  }));
});

let shuttingDown = false;
const shutdown = async (signal: string): Promise<void> => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ event: 'wandora-core.stopping', signal }));

  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (pool) await pool.end();
  process.exitCode = 0;
};

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));