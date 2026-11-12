// Pure double-entry postings (BRL-10). Money is bigint minor units in the buyer's currency; no floats.
export type Account = 'GATEWAY' | 'ESCROW' | 'PROVIDER_PAYABLE' | 'LOGISTICS_PAYABLE' | 'PLATFORM_REVENUE';

export interface Posting {
  account: Account;
  side: 'DEBIT' | 'CREDIT';
  amountMinor: bigint;
  memo: string;
}

export function assertBalanced(postings: Posting[]): void {
  let net = 0n;
  for (const p of postings) {
    if (p.amountMinor <= 0n) throw new RangeError('posting amounts must be positive');
    net += p.side === 'DEBIT' ? p.amountMinor : -p.amountMinor;
  }
  if (postings.length < 2 || net !== 0n) throw new RangeError(`unbalanced ledger transaction (net ${net})`);
}

const divRound = (n: bigint, d: bigint) => (n * 2n + d) / (d * 2n);

// Splits what the buyer paid into the provider's share and the platform fee. The fee was fixed in the quotation
// currency, so it is carried over in proportion; the provider share is the remainder, so the two always sum exactly.
export function splitEscrow(buyerTotalMinor: bigint, quoteTotalMinor: bigint, quoteFeeMinor: bigint) {
  if (quoteTotalMinor <= 0n || quoteFeeMinor < 0n || quoteFeeMinor > quoteTotalMinor) throw new RangeError('invalid quotation totals');
  const feeMinor = divRound(buyerTotalMinor * quoteFeeMinor, quoteTotalMinor);
  return { feeMinor, providerMinor: buyerTotalMinor - feeMinor };
}

// Buyer's payment lands in escrow.
export const capturePostings = (amount: bigint): Posting[] => [
  { account: 'GATEWAY', side: 'DEBIT', amountMinor: amount, memo: 'payment captured' },
  { account: 'ESCROW', side: 'CREDIT', amountMinor: amount, memo: 'held in escrow' },
];

// Releases `amount` from escrow. The platform fee is taken proportionally, so a partial release (RS-2) and the final
// one together pay out exactly the provider share and fee. `isFinal` sweeps any rounding remainder.
export function releasePostings(
  amount: bigint, split: { feeMinor: bigint; providerMinor: bigint }, alreadyReleased: bigint, isFinal: boolean, freightDue = 0n,
): Posting[] {
  const total = split.feeMinor + split.providerMinor;
  if (amount <= 0n || alreadyReleased + amount > total) throw new RangeError('release exceeds escrow');
  // Fee released so far is the proportional share of what has been released, so sums stay exact across steps.
  const feeAfter = isFinal ? split.feeMinor : divRound((alreadyReleased + amount) * split.feeMinor, total);
  const feeBefore = divRound(alreadyReleased * split.feeMinor, total);
  const fee = feeAfter - feeBefore;
  // Freight the provider agreed with a carrier comes out of their share first, so the carrier is paid from the same release.
  const freight = freightDue < 0n ? 0n : freightDue < amount - fee ? freightDue : amount - fee;
  const provider = amount - fee - freight;
  const out: Posting[] = [{ account: 'ESCROW', side: 'DEBIT', amountMinor: amount, memo: 'released from escrow' }];
  if (provider > 0n) out.push({ account: 'PROVIDER_PAYABLE', side: 'CREDIT', amountMinor: provider, memo: 'provider share' });
  if (freight > 0n) out.push({ account: 'LOGISTICS_PAYABLE', side: 'CREDIT', amountMinor: freight, memo: 'freight for the logistics partner' });
  if (fee > 0n) out.push({ account: 'PLATFORM_REVENUE', side: 'CREDIT', amountMinor: fee, memo: 'platform fee' });
  return out;
}

// Finance has paid the provider: the liability we owed is cleared against cash leaving the gateway account.
export const payoutPostings = (amount: bigint, account: 'PROVIDER_PAYABLE' | 'LOGISTICS_PAYABLE' = 'PROVIDER_PAYABLE'): Posting[] => [
  { account, side: 'DEBIT', amountMinor: amount, memo: account === 'LOGISTICS_PAYABLE' ? 'logistics partner payout' : 'provider payout' },
  { account: 'GATEWAY', side: 'CREDIT', amountMinor: amount, memo: 'payout sent' },
];

// What the buyer gets back: whatever is still in escrow. Money already released is not clawed back by this path.
export const refundPostings = (remaining: bigint): Posting[] => [
  { account: 'ESCROW', side: 'DEBIT', amountMinor: remaining, memo: 'refund from escrow' },
  { account: 'GATEWAY', side: 'CREDIT', amountMinor: remaining, memo: 'refund paid to buyer' },
];

// Amount to release at a milestone. RS-1 pays everything on completion; RS-2 pays `upfrontBps` when the order ships.
export type ReleaseScheme = { scheme: 'RS-1' } | { scheme: 'RS-2'; upfrontBps: number };
export type ReleaseMilestone = 'SHIPPED' | 'COMPLETED';

export function releaseDue(total: bigint, alreadyReleased: bigint, scheme: ReleaseScheme, milestone: ReleaseMilestone): bigint {
  let target: bigint;
  if (milestone === 'COMPLETED') target = total;
  else if (scheme.scheme === 'RS-2') {
    if (scheme.upfrontBps < 0 || scheme.upfrontBps > 9_000) throw new RangeError('upfront share must be between 0 and 90%');
    target = divRound(total * BigInt(scheme.upfrontBps), 10_000n);
  } else target = 0n;
  const due = target - alreadyReleased;
  return due > 0n ? due : 0n;
}
