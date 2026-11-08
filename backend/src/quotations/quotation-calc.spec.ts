import { computeFee, computeQuote, convertMinor, parseRate } from './quotation-calc';

const base = { itemMinor: 10_000n, shippingMinor: 2_000n, otherMinor: 500n };

describe('computeQuote', () => {
  it('adds the fee on top of the subtotal', () => {
    const t = computeQuote({ ...base, fee: { bps: 300, minMinor: 0n } });
    expect(t).toEqual({ subtotalMinor: 12_500n, feeMinor: 375n, totalMinor: 12_875n, buyerTotalMinor: null });
  });
  it('supports the China sourcing cost breakdown from the product example', () => {
    const t = computeQuote({
      itemMinor: 250_000n,
      shippingMinor: 145_000n,
      otherMinor: 0n,
      sourcingFeeMinor: 12_500n,
      inspectionFeeMinor: 8_000n,
      handlingMinor: 6_000n,
      fee: { bps: 300, minMinor: 0n },
    });
    expect(t).toMatchObject({ subtotalMinor: 421_500n, feeMinor: 12_645n, totalMinor: 434_145n });
  });
  it('applies the minimum and the cap', () => {
    expect(computeFee(1_000n, { bps: 300, minMinor: 100n })).toBe(100n);
    expect(computeFee(1_000_000n, { bps: 300, maxMinor: 5_000n, minMinor: 0n })).toBe(5_000n);
  });
  it('rounds half up', () => {
    expect(computeFee(50n, { bps: 100, minMinor: 0n })).toBe(1n); // 0.5 -> 1
    expect(computeFee(49n, { bps: 100, minMinor: 0n })).toBe(0n);
  });
  it('rejects negative or zero item amounts and bad fee rules', () => {
    expect(() => computeQuote({ ...base, shippingMinor: -1n, fee: { bps: 0, minMinor: 0n } })).toThrow(RangeError);
    expect(() => computeQuote({ ...base, itemMinor: 0n, fee: { bps: 0, minMinor: 0n } })).toThrow(RangeError);
    expect(() => computeFee(100n, { bps: 10_001, minMinor: 0n })).toThrow(RangeError);
  });
  it('handles amounts beyond Number precision', () => {
    const t = computeQuote({ itemMinor: 9_007_199_254_740_993n, shippingMinor: 0n, otherMinor: 0n, fee: { bps: 0, minMinor: 0n } });
    expect(t.totalMinor).toBe(9_007_199_254_740_993n);
  });
});

describe('fx conversion', () => {
  it('converts with the snapshot rate', () => {
    // 100.00 USD at 130.5 KES per USD -> 13,050.00 KES
    expect(convertMinor(10_000n, { rate: '130.5', quoteExponent: 2, buyerExponent: 2 })).toBe(1_305_000n);
  });
  it('adjusts for currencies with different minor units', () => {
    // 10.00 USD at 150 JPY per USD -> 1500 JPY (no minor unit)
    expect(convertMinor(1_000n, { rate: '150', quoteExponent: 2, buyerExponent: 0 })).toBe(1_500n);
    // 1500 JPY at 0.0067 USD per JPY -> 10.05 USD
    expect(convertMinor(1_500n, { rate: '0.0067', quoteExponent: 0, buyerExponent: 2 })).toBe(1_005n);
  });
  it('includes the converted total in the quote', () => {
    const t = computeQuote({ ...base, fee: { bps: 0, minMinor: 0n }, fx: { rate: '2', quoteExponent: 2, buyerExponent: 2 } });
    expect(t.buyerTotalMinor).toBe(25_000n);
  });
  it('rejects malformed rates', () => {
    for (const r of ['', '-1', '0', '1e3', '1.12345678901', 'abc']) expect(() => parseRate(r)).toThrow(RangeError);
  });
});
