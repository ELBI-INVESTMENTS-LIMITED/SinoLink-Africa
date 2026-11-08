// Pure quotation arithmetic (FR-QUO). All money is integer minor units held as bigint; no floats touch an amount.
// The server is the only place totals are computed, so clients cannot influence what a buyer pays.

export interface FeeRule {
  bps: number; // platform fee in basis points of the subtotal
  minMinor: bigint; // floor, in the quotation currency
  maxMinor?: bigint; // optional cap
}

export const DEFAULT_FEE_RULE: FeeRule = { bps: 300, minMinor: 0n };

export interface QuoteInput {
  itemMinor: bigint;
  shippingMinor: bigint;
  otherMinor: bigint;
  sourcingFeeMinor?: bigint;
  sourcingFeeBps?: number;
  inspectionFeeMinor?: bigint;
  handlingMinor?: bigint;
  fee: FeeRule;
  // Conversion to the buyer's currency, snapshotted at submit time. Omit when both currencies match.
  fx?: { rate: string; quoteExponent: number; buyerExponent: number };
}

export interface QuoteTotals {
  subtotalMinor: bigint;
  feeMinor: bigint;
  totalMinor: bigint;
  buyerTotalMinor: bigint | null;
}

const RATE_SCALE = 10_000_000_000n; // FxRate is Decimal(20,10)

// Rounds half up on non-negative operands.
const divRound = (n: bigint, d: bigint) => (n * 2n + d) / (d * 2n);

export function computeFee(subtotal: bigint, rule: FeeRule): bigint {
  if (rule.bps < 0 || rule.bps > 10_000) throw new RangeError('fee bps out of range');
  let fee = divRound(subtotal * BigInt(rule.bps), 10_000n);
  if (fee < rule.minMinor) fee = rule.minMinor;
  if (rule.maxMinor !== undefined && fee > rule.maxMinor) fee = rule.maxMinor;
  return fee;
}

// "12.3456" -> 123456000000n. Rejects anything that is not a positive plain decimal with at most 10 places.
export function parseRate(rate: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,10}))?$/.exec(rate);
  if (!m) throw new RangeError('invalid fx rate');
  const v = BigInt(m[1]) * RATE_SCALE + BigInt((m[2] ?? '').padEnd(10, '0'));
  if (v <= 0n) throw new RangeError('fx rate must be positive');
  return v;
}

export function convertMinor(amount: bigint, fx: NonNullable<QuoteInput['fx']>): bigint {
  const rate = parseRate(fx.rate);
  const shift = fx.buyerExponent - fx.quoteExponent; // e.g. USD (2) to JPY (0) divides by 100
  let num = amount * rate;
  let den = RATE_SCALE;
  if (shift >= 0) num *= 10n ** BigInt(shift);
  else den *= 10n ** BigInt(-shift);
  return divRound(num, den);
}

export function computeQuote(i: QuoteInput): QuoteTotals {
  for (const [k, v] of Object.entries({
    item: i.itemMinor,
    shipping: i.shippingMinor,
    other: i.otherMinor,
    sourcingFee: i.sourcingFeeMinor ?? 0n,
    inspectionFee: i.inspectionFeeMinor ?? 0n,
    handling: i.handlingMinor ?? 0n,
  })) {
    if (v < 0n) throw new RangeError(`${k} amount cannot be negative`);
  }
  if (i.itemMinor === 0n) throw new RangeError('item amount must be greater than zero');
  const sourcingFee = i.sourcingFeeBps === undefined
    ? (i.sourcingFeeMinor ?? 0n)
    : computeFee(i.itemMinor, { bps: i.sourcingFeeBps, minMinor: 0n });
  const subtotalMinor = i.itemMinor + i.shippingMinor + i.otherMinor + sourcingFee + (i.inspectionFeeMinor ?? 0n) + (i.handlingMinor ?? 0n);
  const feeMinor = computeFee(subtotalMinor, i.fee);
  const totalMinor = subtotalMinor + feeMinor;
  return { subtotalMinor, feeMinor, totalMinor, buyerTotalMinor: i.fx ? convertMinor(totalMinor, i.fx) : null };
}
