import type { EmployeeProposal } from './contracts.js';

export type PolicyDecision =
  | { decision: 'allow' }
  | { decision: 'require-approval'; reason: string };

export type EmployeeApprovalCommitment = Exclude<EmployeeProposal['commitment'], 'none'>;

/**
 * Canonical list of proposal commitments that always require human approval.
 * Shared by the Ana policy and the read-only owner console projection so the
 * two views cannot drift apart.
 */
export const EMPLOYEE_APPROVAL_COMMITMENTS: readonly EmployeeApprovalCommitment[] = Object.freeze([
  'discount',
  'special-price',
  'delivery-deadline',
  'payment-terms',
  'contractual',
]);

const approvalReasons: Record<EmployeeApprovalCommitment, string> = {
  discount: 'Descontos exigem aprovação humana.',
  'special-price': 'Preço especial exige aprovação humana.',
  'delivery-deadline': 'Promessa de prazo exige aprovação humana.',
  'payment-terms': 'Condição de pagamento exige aprovação humana.',
  contractual: 'Compromisso contratual exige aprovação humana.',
};

export function evaluateProposal(proposal: EmployeeProposal): PolicyDecision {
  if (proposal.commitment === 'none') return { decision: 'allow' };
  return { decision: 'require-approval', reason: approvalReasons[proposal.commitment] };
}
