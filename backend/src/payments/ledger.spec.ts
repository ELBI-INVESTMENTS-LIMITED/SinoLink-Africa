import { assertBalanced, capturePostings, payoutPostings, refundPostings, releaseDue, releasePostings, splitEscrow } from './ledger';

const sum = (ps: { account: string; side: string; amountMinor: bigint }[], account: string, side: string) =>
  ps.filter((p) => p.account === account && p.side === side).reduce((a, p) => a + p.amountMinor, 0n);

describe('assertBalanced', () => {
  it('accepts balanced transactions and rejects the rest', () => {
    expect(() => assertBalanced(capturePostings(1000n))).not.toThrow();
    expect(() => assertBalanced([{ account: 'GATEWAY', side: 'DEBIT', amountMinor: 5n, memo: '' }])).toThrow(RangeError);
    expect(() => assertBalanced([
      { account: 'GATEWAY', side: 'DEBIT', amountMinor: 5n, memo: '' },
      { account: 'ESCROW', side: 'CREDIT', amountMinor: 4n, memo: '' },
    ])).toThrow(RangeError);
    expect(() => assertBalanced([
      { account: 'GATEWAY', side: 'DEBIT', amountMinor: 0n, memo: '' },
      { account: 'ESCROW', side: 'CREDIT', amountMinor: 0n, memo: '' },
    ])).toThrow(RangeError);
  });
});

describe('splitEscrow', () => {
  it('carries the fee over in proportion and always sums exactly', () => {
    // 3% fee on a 12,500 quote (375), buyer paid in a currency worth 130x
    const s = splitEscrow(12_875n * 130n, 12_875n, 375n);
    expect(s.feeMinor).toBe(375n * 130n);
    expect(s.feeMinor + s.providerMinor).toBe(12_875n * 130n);
  });
  it('rounds without losing a unit', () => {
    const s = splitEscrow(1_001n, 3n, 1n);
    expect(s.feeMinor + s.providerMinor).toBe(1_001n);
  });
  it('rejects nonsense totals', () => {
    expect(() => splitEscrow(100n, 0n, 0n)).toThrow(RangeError);
    expect(() => splitEscrow(100n, 10n, 11n)).toThrow(RangeError);
  });
});

describe('release postings', () => {
  const split = { feeMinor: 375n, providerMinor: 12_500n };
  it('a full release pays the provider and the platform and balances', () => {
    const ps = releasePostings(12_875n, split, 0n, true);
    expect(() => assertBalanced(ps)).not.toThrow();
    expect(sum(ps, 'PROVIDER_PAYABLE', 'CREDIT')).toBe(12_500n);
    expect(sum(ps, 'PLATFORM_REVENUE', 'CREDIT')).toBe(375n);
  });
  it('two-step release (RS-2) pays out exactly the totals across both steps', () => {
    const first = releasePostings(3_863n, split, 0n, false);
    const second = releasePostings(12_875n - 3_863n, split, 3_863n, true);
    for (const ps of [first, second]) expect(() => assertBalanced(ps)).not.toThrow();
    expect(sum(first, 'PROVIDER_PAYABLE', 'CREDIT') + sum(second, 'PROVIDER_PAYABLE', 'CREDIT')).toBe(12_500n);
    expect(sum(first, 'PLATFORM_REVENUE', 'CREDIT') + sum(second, 'PLATFORM_REVENUE', 'CREDIT')).toBe(375n);
  });
  it('cannot release more than was paid', () => {
    expect(() => releasePostings(12_876n, split, 0n, true)).toThrow(RangeError);
    expect(() => releasePostings(1n, split, 12_875n, true)).toThrow(RangeError);
  });
});

describe('refund and release schedule', () => {
  it('refunds the remaining escrow and balances', () => {
    expect(() => assertBalanced(refundPostings(9_012n))).not.toThrow();
  });
  it('a payout clears the provider payable and balances', () => {
    const ps = payoutPostings(9_500n);
    expect(() => assertBalanced(ps)).not.toThrow();
    expect(ps[0]).toMatchObject({ account: 'PROVIDER_PAYABLE', side: 'DEBIT' });
  });
  it('RS-1 releases everything only on completion', () => {
    expect(releaseDue(10_000n, 0n, { scheme: 'RS-1' }, 'SHIPPED')).toBe(0n);
    expect(releaseDue(10_000n, 0n, { scheme: 'RS-1' }, 'COMPLETED')).toBe(10_000n);
  });
  it('RS-2 releases the upfront share on shipment and the remainder on completion', () => {
    const rs2 = { scheme: 'RS-2', upfrontBps: 3_000 } as const;
    expect(releaseDue(10_000n, 0n, rs2, 'SHIPPED')).toBe(3_000n);
    expect(releaseDue(10_000n, 3_000n, rs2, 'SHIPPED')).toBe(0n); // a repeated event pays nothing more
    expect(releaseDue(10_000n, 3_000n, rs2, 'COMPLETED')).toBe(7_000n);
  });
  it('refuses an upfront share that leaves too little in escrow', () => {
    expect(() => releaseDue(10_000n, 0n, { scheme: 'RS-2', upfrontBps: 9_500 }, 'SHIPPED')).toThrow(RangeError);
  });
});

import { assertBalanced as assertBalancedFreight, payoutPostings as payoutFreight, releasePostings as releaseFreight } from './ledger';

describe('freight carved out of the provider share (logistics payouts)', () => {
  const split = { feeMinor: 5_000n, providerMinor: 95_000n };
  it('pays the carrier from the same release, the provider gets the rest, and the entries balance', () => {
    const p = releaseFreight(100_000n, split, 0n, true, 20_000n);
    const by = (a: string) => p.filter((x) => x.account === a).reduce((n, x) => n + x.amountMinor, 0n);
    expect(by('LOGISTICS_PAYABLE')).toBe(20_000n);
    expect(by('PROVIDER_PAYABLE')).toBe(75_000n);
    expect(by('PLATFORM_REVENUE')).toBe(5_000n);
    expect(by('ESCROW')).toBe(100_000n);
    assertBalancedFreight(p);
  });
  it('never takes more freight than the provider share of a partial release', () => {
    const p = releaseFreight(30_000n, split, 0n, false, 90_000n);
    const logi = p.find((x) => x.account === 'LOGISTICS_PAYABLE')!.amountMinor;
    expect(logi).toBeLessThanOrEqual(30_000n);
    assertBalancedFreight(p);
  });
  it('with no freight the postings are unchanged', () => {
    expect(releaseFreight(100_000n, split, 0n, true).some((x) => x.account === 'LOGISTICS_PAYABLE')).toBe(false);
  });
  it('a partner payout clears the logistics liability', () => {
    expect(payoutFreight(20_000n, 'LOGISTICS_PAYABLE')[0]).toMatchObject({ account: 'LOGISTICS_PAYABLE', side: 'DEBIT' });
  });
});
