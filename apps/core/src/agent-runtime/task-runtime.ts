import type { EmployeeContext, OrganizationId } from '../ana/contracts.js';
import type { ModelSelectionInput } from './model-catalog.js';

export type AssignedTask = {
  title: string;
  description: string | null;
};

export type RuntimeGroundingStatement = {
  content: string;
  provenance: {
    type: 'owner_statement' | 'approved_source' | 'approved_correction';
    sourceLabel: string | null;
  };
};

export type RuntimeEmployeeGuidance = {
  kind: 'responsibility' | 'behavior' | 'practice';
  content: string;
  provenance: {
    type: 'owner_statement' | 'approved_learning' | 'approved_correction';
    sourceLabel: string | null;
  };
};

export type RuntimeOrganizationGroundingProjection = {
  officialFacts: RuntimeGroundingStatement[];
  houseRules: RuntimeGroundingStatement[];
  workContext: AssignedTask;
};

export type RuntimeGroundingProjection = RuntimeOrganizationGroundingProjection & {
  employeeGuidance: RuntimeEmployeeGuidance[];
};

export type RuntimeSkillInstruction = {
  key: string;
  runtimeName: string;
  versionId: string | null;
  sha256: string;
  content: string;
};

export type RuntimeReadTool = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (parameters: unknown) => Promise<unknown>;
};

export class ModelCredentialUnavailableError extends Error {
  constructor() {
    super('Model credential is unavailable for this execution.');
    this.name = 'ModelCredentialUnavailableError';
  }
}

export type AssignedTaskInput = {
  organizationId: OrganizationId;
  employee: EmployeeContext;
  task: AssignedTask;
  grounding: RuntimeGroundingProjection;
  readTools?: RuntimeReadTool[];
  /** Skills released by the Paperclip control plane and validated by the execution bridge. */
  skills?: RuntimeSkillInstruction[];
  /**
   * Transient per-execution model API key resolved by Paperclip from company secret custody.
   * Never persist, log or include in returned usage/telemetry.
   */
  modelApiKey?: string;
  /** Per-agent provider/model selection defined in the Paperclip agent card. */
  model?: ModelSelectionInput;
};

export type NormalizedExecutionUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  totalTokens: number | null;
};

export type AssignedTaskResult = {
  model: string;
  summary: string;
  usage: NormalizedExecutionUsage;
};

export interface AgentTaskRuntime {
  executeAssignedTask(input: AssignedTaskInput): Promise<AssignedTaskResult>;
}
