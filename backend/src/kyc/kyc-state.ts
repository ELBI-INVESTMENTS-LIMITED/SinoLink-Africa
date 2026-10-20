// Pure KYC case state machine (FR-KYC-03). No framework imports so it can be unit-tested exhaustively.
export type KycStatus =
  | 'NOT_STARTED' | 'SUBMITTED' | 'UNDER_REVIEW' | 'MORE_INFO_REQUESTED' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
export type KycDecision = 'APPROVE' | 'REJECT' | 'REQUEST_INFO';

const DECISION_RESULT: Record<KycDecision, KycStatus> = {
  APPROVE: 'APPROVED',
  REJECT: 'REJECTED',
  REQUEST_INFO: 'MORE_INFO_REQUESTED',
};

// Reviewers may decide only on cases that are waiting for them.
const REVIEWABLE: KycStatus[] = ['SUBMITTED', 'UNDER_REVIEW'];

export const canDecide = (s: KycStatus) => REVIEWABLE.includes(s);

export function applyDecision(current: KycStatus, decision: KycDecision): KycStatus {
  if (!canDecide(current)) throw new Error(`Cannot ${decision} a case in status ${current}`);
  return DECISION_RESULT[decision];
}

export const canClaim = (s: KycStatus) => s === 'SUBMITTED';

// Providers submit a fresh case, or resubmit after a request for information.
export const canSubmit = (s: KycStatus) => s === 'NOT_STARTED' || s === 'MORE_INFO_REQUESTED';

// Approval lapses when a document expires (FR-KYC-08).
export function expire(s: KycStatus): KycStatus {
  if (s !== 'APPROVED') throw new Error(`Only approved cases expire, not ${s}`);
  return 'EXPIRED';
}

// BRL-02 / FR-KYC-05 gate.
export const isApproved = (s: KycStatus) => s === 'APPROVED';
