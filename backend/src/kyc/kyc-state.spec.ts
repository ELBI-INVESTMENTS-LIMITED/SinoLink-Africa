import { applyDecision, canClaim, canDecide, canSubmit, expire, isApproved } from './kyc-state';

describe('kyc state machine', () => {
  it('maps decisions on reviewable cases', () => {
    for (const from of ['SUBMITTED', 'UNDER_REVIEW'] as const) {
      expect(applyDecision(from, 'APPROVE')).toBe('APPROVED');
      expect(applyDecision(from, 'REJECT')).toBe('REJECTED');
      expect(applyDecision(from, 'REQUEST_INFO')).toBe('MORE_INFO_REQUESTED');
    }
  });

  it('refuses decisions on every other status', () => {
    for (const from of ['NOT_STARTED', 'MORE_INFO_REQUESTED', 'APPROVED', 'REJECTED', 'EXPIRED'] as const) {
      expect(canDecide(from)).toBe(false);
      expect(() => applyDecision(from, 'APPROVE')).toThrow();
    }
  });

  it('only submitted cases can be claimed; only fresh or info-requested cases can be submitted', () => {
    expect(canClaim('SUBMITTED')).toBe(true);
    expect(canClaim('UNDER_REVIEW')).toBe(false);
    expect(canSubmit('NOT_STARTED')).toBe(true);
    expect(canSubmit('MORE_INFO_REQUESTED')).toBe(true);
    expect(canSubmit('APPROVED')).toBe(false);
  });

  it('only approved cases expire, and only approved passes the gate', () => {
    expect(expire('APPROVED')).toBe('EXPIRED');
    expect(() => expire('REJECTED')).toThrow();
    expect(isApproved('APPROVED')).toBe(true);
    expect(isApproved('SUBMITTED')).toBe(false);
  });
});
