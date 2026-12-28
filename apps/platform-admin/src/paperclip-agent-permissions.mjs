const SAFE_NAME = /^[A-Za-z0-9À-ÿ._ -]{1,80}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PermissionRemediationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PermissionRemediationError';
    this.code = code;
  }
}

const fail = (code, message) => { throw new PermissionRemediationError(code, message); };
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function normalizeId(value, label) {
  if (typeof value !== 'string' || !UUID.test(value.trim())) fail('config-invalid', `${label} must be a UUID.`);
  return value.trim();
}

function normalizeName(value, label) {
  if (typeof value !== 'string' || !SAFE_NAME.test(value.trim())) fail('config-invalid', `${label} is invalid.`);
  return value.trim();
}

function normalizeDesired(value, label) {
  if (!isRecord(value)) fail('config-invalid', `${label} must be an object.`);
  if (Object.keys(value).some((key) => !['canCreateAgents', 'canAssignTasks'].includes(key))) {
    fail('config-invalid', `${label} contains unsupported fields.`);
  }
  if (typeof value.canCreateAgents !== 'boolean' || typeof value.canAssignTasks !== 'boolean') {
    fail('config-invalid', `${label} requires boolean canCreateAgents and canAssignTasks.`);
  }
  return { canCreateAgents: value.canCreateAgents, canAssignTasks: value.canAssignTasks };
}

export function validatePermissionPolicyConfig(raw) {
  if (!isRecord(raw)) fail('config-invalid', 'Permission policy config must be an object.');
  if (raw.schemaVersion !== 1) fail('config-invalid', 'Permission policy schemaVersion must be 1.');
  const companyId = normalizeId(raw.companyId, 'companyId');
  if (!Array.isArray(raw.agents) || raw.agents.length === 0 || raw.agents.length > 10) {
    fail('config-invalid', 'Permission policy requires 1 to 10 target agents.');
  }
  if (!Array.isArray(raw.protectedAgents ?? []) || (raw.protectedAgents ?? []).length > 10) {
    fail('config-invalid', 'Permission policy protectedAgents must be an array.');
  }
  const seen = new Set();
  const claimId = (agentId, label) => {
    if (seen.has(agentId)) fail('config-invalid', `${label} repeats agent ${agentId}.`);
    seen.add(agentId);
  };
  const agents = raw.agents.map((entry, index) => {
    if (!isRecord(entry)) fail('config-invalid', `agents[${index}] must be an object.`);
    const name = normalizeName(entry.name, `agents[${index}].name`);
    const agentId = normalizeId(entry.agentId, `agents[${index}].agentId`);
    claimId(agentId, `agents[${index}]`);
    return { name, agentId, desired: normalizeDesired(entry.desired, `agents[${index}].desired`) };
  });
  const protectedAgents = (raw.protectedAgents ?? []).map((entry, index) => {
    if (!isRecord(entry)) fail('config-invalid', `protectedAgents[${index}] must be an object.`);
    const name = normalizeName(entry.name, `protectedAgents[${index}].name`);
    const agentId = normalizeId(entry.agentId, `protectedAgents[${index}].agentId`);
    claimId(agentId, `protectedAgents[${index}]`);
    const expectedRaw = entry.expected;
    if (!isRecord(expectedRaw)) fail('config-invalid', `protectedAgents[${index}].expected must be an object.`);
    if (Object.keys(expectedRaw).some((key) => !['role', 'canCreateAgents', 'canAssignTasks', 'taskAssignSource'].includes(key))) {
      fail('config-invalid', `protectedAgents[${index}].expected contains unsupported fields.`);
    }
    const expected = {};
    if (typeof expectedRaw.role !== 'string' || !SAFE_NAME.test(expectedRaw.role.trim())) {
      fail('config-invalid', `protectedAgents[${index}].expected.role is invalid.`);
    }
    expected.role = expectedRaw.role.trim();
    for (const key of ['canCreateAgents', 'canAssignTasks']) {
      if (typeof expectedRaw[key] !== 'boolean') fail('config-invalid', `protectedAgents[${index}].expected.${key} must be boolean.`);
      expected[key] = expectedRaw[key];
    }
    if (typeof expectedRaw.taskAssignSource !== 'string' || !/^[A-Za-z0-9._:-]{1,60}$/.test(expectedRaw.taskAssignSource)) {
      fail('config-invalid', `protectedAgents[${index}].expected.taskAssignSource is invalid.`);
    }
    expected.taskAssignSource = expectedRaw.taskAssignSource;
    return { name, agentId, expected };
  });
  return { schemaVersion: 1, companyId, agents, protectedAgents };
}

function normalizeAgentDetail(detail, expected, companyId) {
  if (!isRecord(detail)) fail('permission-unreadable', `Agent ${expected.name} detail is unreadable.`);
  if (detail.id !== expected.agentId) fail('permission-unreadable', `Agent ${expected.name} returned an unexpected id.`);
  if (detail.companyId !== companyId) fail('cross-company', `Agent ${expected.name} belongs to another company.`);
  if (detail.name !== expected.name) fail('agent-identity-mismatch', `Agent ${expected.name} id does not match the expected name.`);
  const permissions = detail.permissions;
  const access = detail.access;
  if (!isRecord(permissions) || typeof permissions.canCreateAgents !== 'boolean') {
    fail('permission-unreadable', `Agent ${expected.name} canCreateAgents is unreadable.`);
  }
  const canCreateSkills = typeof permissions.canCreateSkills === 'boolean' ? permissions.canCreateSkills : null;
  const storedCanAssignTasks = typeof permissions.canAssignTasks === 'boolean' ? permissions.canAssignTasks : null;
  if (!isRecord(access) || typeof access.canAssignTasks !== 'boolean') {
    fail('permission-unreadable', `Agent ${expected.name} canAssignTasks is unreadable.`);
  }
  const taskAssignSource = typeof access.taskAssignSource === 'string' && /^[A-Za-z0-9._:-]{1,60}$/.test(access.taskAssignSource)
    ? access.taskAssignSource
    : null;
  const grants = Array.isArray(access.grants)
    ? access.grants
      .filter((grant) => isRecord(grant) && typeof grant.permissionKey === 'string')
      .map((grant) => grant.permissionKey)
      .sort()
    : null;
  return {
    id: detail.id,
    companyId: detail.companyId,
    name: detail.name,
    role: typeof detail.role === 'string' ? detail.role : null,
    status: typeof detail.status === 'string' ? detail.status : null,
    permissions: { canCreateAgents: permissions.canCreateAgents, canCreateSkills, storedCanAssignTasks },
    access: { canAssignTasks: access.canAssignTasks, taskAssignSource },
    grants,
    updatedAt: typeof detail.updatedAt === 'string' ? detail.updatedAt : null,
  };
}

async function readAgentDetail({ fetchImpl, apiBase, token, expected, companyId }) {
  const response = await fetchImpl(`${apiBase}/api/agents/${expected.agentId}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) fail('permission-unreadable', `Agent ${expected.name} read returned HTTP ${response.status}.`);
  let payload;
  try {
    payload = await response.json();
  } catch {
    fail('permission-unreadable', `Agent ${expected.name} returned invalid JSON.`);
  }
  return normalizeAgentDetail(payload, expected, companyId);
}

export async function readPermissionPolicyState({ config, apiBase, token, fetchImpl = fetch }) {
  const policy = validatePermissionPolicyConfig(config);
  if (typeof apiBase !== 'string' || !/^https?:\/\/\S+$/.test(apiBase)) fail('config-invalid', 'Paperclip API base is invalid.');
  if (typeof token !== 'string' || token.trim().length < 8) fail('permission-unreadable', 'Paperclip operator token is unavailable.');
  const base = apiBase.replace(/\/+$/, '');
  const details = {};
  for (const target of policy.agents) {
    details[target.agentId] = await readAgentDetail({ fetchImpl, apiBase: base, token, expected: target, companyId: policy.companyId });
  }
  const protectedDetails = {};
  for (const guarded of policy.protectedAgents) {
    protectedDetails[guarded.agentId] = await readAgentDetail({ fetchImpl, apiBase: base, token, expected: guarded, companyId: policy.companyId });
  }
  return { policy, details, protectedDetails };
}

function assertProtectedAgents(policy, protectedDetails, stage) {
  for (const guarded of policy.protectedAgents) {
    const detail = protectedDetails[guarded.agentId];
    if (!isRecord(detail) || detail.companyId !== policy.companyId) {
      fail('permission-unreadable', `Protected agent ${guarded.name} is unreadable.`);
    }
    const matches = detail.role === guarded.expected.role
      && detail.permissions.canCreateAgents === guarded.expected.canCreateAgents
      && detail.access.canAssignTasks === guarded.expected.canAssignTasks
      && detail.access.taskAssignSource === guarded.expected.taskAssignSource;
    if (!matches) fail('protected-agent-drift', `Protected agent ${guarded.name} drifted ${stage}; refusing to write.`);
  }
}

export function planPermissionRemediation({ policy, details, protectedDetails }) {
  assertProtectedAgents(policy, protectedDetails, 'before planning');
  const steps = [];
  const residuals = [];
  for (const target of policy.agents) {
    const detail = details[target.agentId];
    if (!isRecord(detail) || detail.companyId !== policy.companyId) {
      fail('cross-company', `Target ${target.name} is outside the configured company.`);
    }
    const hasTaskAssignGrant = Array.isArray(detail.grants) && detail.grants.includes('tasks:assign');
    const needsCreateWrite = detail.permissions.canCreateAgents !== target.desired.canCreateAgents;
    const needsAssignWrite = detail.permissions.storedCanAssignTasks !== target.desired.canAssignTasks
      || (target.desired.canAssignTasks === false && hasTaskAssignGrant);
    if (needsCreateWrite || needsAssignWrite) {
      steps.push({
        agentId: target.agentId,
        name: target.name,
        patch: { canCreateAgents: target.desired.canCreateAgents, canAssignTasks: target.desired.canAssignTasks },
        before: detail,
      });
    }
    if (target.desired.canAssignTasks === false && detail.access.canAssignTasks === true) {
      residuals.push({
        agentId: target.agentId,
        name: target.name,
        code: detail.access.taskAssignSource === 'simple_default' ? 'simple-default-assignment-residual' : 'assignment-residual',
        source: detail.access.taskAssignSource,
        reason: 'Paperclip v2026.1221.0 keeps effective task assignment for active agent members via simple_default even after canAssignTasks=false and grant removal; no official API/config turns it off without an upstream patch or membership/status change.',
      });
    }
  }
  return {
    companyId: policy.companyId,
    steps,
    protectedAgents: policy.protectedAgents.map(({ name, agentId }) => ({ name, agentId, preserved: true })),
    residuals,
  };
}

export async function applyPermissionRemediation({
  config,
  apiBase,
  token,
  fetchImpl = fetch,
  apply = false,
  now = () => new Date(),
}) {
  const { policy, details, protectedDetails } = await readPermissionPolicyState({ config, apiBase, token, fetchImpl });
  const plan = planPermissionRemediation({ policy, details, protectedDetails });
  const before = { targets: details, protected: protectedDetails };
  if (!apply || plan.steps.length === 0) {
    return {
      generatedAt: now().toISOString(),
      applied: false,
      plan,
      before,
      after: before,
      residuals: plan.residuals,
      audit: { expectedAction: 'agent.permissions_updated', targets: plan.steps.map((step) => step.agentId) },
    };
  }
  const base = apiBase.replace(/\/+$/, '');
  for (const step of plan.steps) {
    const response = await fetchImpl(`${base}/api/agents/${step.agentId}/permissions`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        'content-type': 'application/json',
      },
      redirect: 'error',
      body: JSON.stringify(step.patch),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) fail('permission-write-failed', `Agent ${step.name} permission write returned HTTP ${response.status}.`);
  }
  const afterState = await readPermissionPolicyState({ config, apiBase, token, fetchImpl });
  assertProtectedAgents(afterState.policy, afterState.protectedDetails, 'after write');
  for (const target of afterState.policy.agents) {
    const detail = afterState.details[target.agentId];
    if (detail.permissions.canCreateAgents !== target.desired.canCreateAgents) {
      fail('postcondition-failed', `Agent ${target.name} canCreateAgents did not reach the desired value.`);
    }
    if (target.desired.canAssignTasks === false && Array.isArray(detail.grants) && detail.grants.includes('tasks:assign')) {
      fail('postcondition-failed', `Agent ${target.name} still has the explicit tasks:assign grant.`);
    }
  }
  const afterPlan = planPermissionRemediation({
    policy: afterState.policy,
    details: afterState.details,
    protectedDetails: afterState.protectedDetails,
  });
  return {
    generatedAt: now().toISOString(),
    applied: true,
    plan,
    before,
    after: { targets: afterState.details, protected: afterState.protectedDetails },
    residuals: afterPlan.residuals,
    audit: { expectedAction: 'agent.permissions_updated', targets: plan.steps.map((step) => step.agentId) },
  };
}

export function buildRollbackPlan({ config, before }) {
  const policy = validatePermissionPolicyConfig(config);
  if (!isRecord(before) || !isRecord(before.targets)) fail('rollback-invalid', 'Rollback requires the before target snapshot.');
  const steps = [];
  for (const target of policy.agents) {
    const detail = before.targets[target.agentId];
    if (!isRecord(detail) || detail.companyId !== policy.companyId) {
      fail('rollback-invalid', `Rollback snapshot for ${target.name} is missing or outside the company.`);
    }
    const restoreBody = {
      canCreateAgents: detail.permissions.canCreateAgents,
      canAssignTasks: detail.access.canAssignTasks,
    };
    if (typeof detail.permissions.canCreateSkills === 'boolean') restoreBody.canCreateSkills = detail.permissions.canCreateSkills;
    const followUps = [];
    const hadTaskGrant = Array.isArray(detail.grants) && detail.grants.includes('tasks:assign');
    if (restoreBody.canAssignTasks === true && !hadTaskGrant) {
      followUps.push({
        method: 'PATCH',
        path: `/api/agents/${target.agentId}/permission-grants`,
        body: { permissionKey: 'tasks:assign', enabled: false },
        reason: 'Restore the original state without an explicit tasks:assign grant.',
      });
    }
    steps.push({
      agentId: target.agentId,
      name: target.name,
      method: 'PATCH',
      path: `/api/agents/${target.agentId}/permissions`,
      body: restoreBody,
      followUps,
    });
  }
  return { companyId: policy.companyId, steps };
}
