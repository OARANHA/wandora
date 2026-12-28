import assert from 'node:assert/strict';
import test from 'node:test';
import { EMPLOYEE_APPROVAL_COMMITMENTS, evaluateProposal } from '../src/ana/policy.js';
import {
  createOwnerConsoleServicesProjection,
  createOwnerConsoleServicesProjectionFromEnv,
} from '../src/supervision/owner-console-services.js';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const EMP_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EMP_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('policy commitments stay aligned with proposal approval decisions', () => {
  assert.deepEqual([...EMPLOYEE_APPROVAL_COMMITMENTS], [
    'discount',
    'special-price',
    'delivery-deadline',
    'payment-terms',
    'contractual',
  ]);
  for (const commitment of EMPLOYEE_APPROVAL_COMMITMENTS) {
    const decision = evaluateProposal({
      kind: 'send-text',
      text: 'proposta',
      commitment,
      rationale: 'motivo',
    });
    assert.equal(decision.decision, 'require-approval');
  }
  assert.equal(evaluateProposal({
    kind: 'send-text',
    text: 'proposta',
    commitment: 'none',
    rationale: 'motivo',
  }).decision, 'allow');
});

test('services projection fails closed when sources are absent, empty or throw', async () => {
  const projection = createOwnerConsoleServicesProjection({
    mailboxSource: { listSimulatedMailboxes: () => [] },
    ownerChannelSource: { listActiveSimulatedOrganizationIds: () => [] },
  });
  assert.deepEqual(await projection.resolve(ORG_A, [EMP_A]), {
    mailboxes: new Map([[EMP_A, { state: 'not-configured', address: null }]]),
    ownerWhatsappChannel: { state: 'not-configured' },
  });

  const throwing = createOwnerConsoleServicesProjection({
    mailboxSource: { listSimulatedMailboxes: () => { throw new Error('boom'); } },
    ownerChannelSource: { listActiveSimulatedOrganizationIds: () => { throw new Error('boom'); } },
  });
  assert.deepEqual(await throwing.resolve(ORG_A, [EMP_A]), {
    mailboxes: new Map([[EMP_A, { state: 'unavailable', address: null }]]),
    ownerWhatsappChannel: { state: 'unavailable' },
  });

  const malformed = createOwnerConsoleServicesProjection({
    mailboxSource: { listSimulatedMailboxes: () => [{ organizationId: ORG_A, employeeId: EMP_A, address: 'ana@example.com', status: 'simulated' }] as never },
    ownerChannelSource: { listActiveSimulatedOrganizationIds: () => [ORG_A, 42] as never },
  });
  assert.deepEqual(await malformed.resolve(ORG_A, [EMP_A]), {
    mailboxes: new Map([[EMP_A, { state: 'unavailable', address: null }]]),
    ownerWhatsappChannel: { state: 'unavailable' },
  });
});

test('services projection isolates organizations and rejects ambiguous or invalid identities', async () => {
  const projection = createOwnerConsoleServicesProjection({
    mailboxSource: {
      listSimulatedMailboxes: () => [
        { organizationId: ORG_A, employeeId: EMP_A, address: 'ana@simulado.wandora.invalid', status: 'simulated' },
        { organizationId: ORG_B, employeeId: EMP_B, address: 'vendas@simulado.wandora.invalid', status: 'simulated' },
        { organizationId: ORG_A, employeeId: EMP_B, address: 'outra@simulado.wandora.invalid', status: 'simulated' },
      ],
    },
    ownerChannelSource: { listActiveSimulatedOrganizationIds: () => [ORG_B] },
  });
  assert.deepEqual(await projection.resolve(ORG_A, [EMP_A]), {
    mailboxes: new Map([[EMP_A, { state: 'simulated', address: 'ana@simulado.wandora.invalid' }]]),
    ownerWhatsappChannel: { state: 'not-configured' },
  });
  assert.deepEqual(await projection.resolve(ORG_B, [EMP_B]), {
    mailboxes: new Map([[EMP_B, { state: 'simulated', address: 'vendas@simulado.wandora.invalid' }]]),
    ownerWhatsappChannel: { state: 'simulated' },
  });

  const ambiguous = createOwnerConsoleServicesProjection({
    mailboxSource: {
      listSimulatedMailboxes: () => [
        { organizationId: ORG_A, employeeId: EMP_A, address: 'ana@simulado.wandora.invalid', status: 'simulated' },
        { organizationId: ORG_A, employeeId: EMP_A, address: 'ana2@simulado.wandora.invalid', status: 'simulated' },
      ],
    },
    ownerChannelSource: { listActiveSimulatedOrganizationIds: () => [] },
  });
  assert.deepEqual(await ambiguous.resolve(ORG_A, [EMP_A]), {
    mailboxes: new Map([[EMP_A, { state: 'unavailable', address: null }]]),
    ownerWhatsappChannel: { state: 'not-configured' },
  });

  const invalidScope = await ambiguous.resolve('not-a-uuid', [EMP_A]);
  assert.deepEqual(invalidScope.mailboxes, new Map());
  assert.deepEqual(invalidScope.ownerWhatsappChannel, { state: 'unavailable' });
});

test('env projection is disabled by default and fails closed on invalid secret-bearing config', async () => {
  const disabled = createOwnerConsoleServicesProjectionFromEnv({});
  assert.deepEqual(await disabled.resolve(ORG_A, [EMP_A]), {
    mailboxes: new Map([[EMP_A, { state: 'not-configured', address: null }]]),
    ownerWhatsappChannel: { state: 'not-configured' },
  });

  const simulated = createOwnerConsoleServicesProjectionFromEnv({
    WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true',
    WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'simulated',
    WANDORA_OWNER_WHATSAPP_ENABLED: 'true',
    WANDORA_OWNER_WHATSAPP_PROVIDER: 'simulated',
  });
  assert.deepEqual(await simulated.resolve(ORG_A, [EMP_A]), {
    mailboxes: new Map([[EMP_A, { state: 'not-configured', address: null }]]),
    ownerWhatsappChannel: { state: 'not-configured' },
  });

  const invalid = createOwnerConsoleServicesProjectionFromEnv({
    WANDORA_EMPLOYEE_MAILBOX_ENABLED: 'true',
    WANDORA_EMPLOYEE_MAILBOX_PROVIDER: 'agentmail',
    WANDORA_EMPLOYEE_MAILBOX_API_KEY: 'must-not-be-accepted',
  });
  assert.deepEqual(await invalid.resolve(ORG_A, [EMP_A]), {
    mailboxes: new Map([[EMP_A, { state: 'unavailable', address: null }]]),
    ownerWhatsappChannel: { state: 'unavailable' },
  });
});
