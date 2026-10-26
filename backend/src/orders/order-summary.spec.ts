import { buyerSummary, providerSummary } from './order-summary';

const o = (status: string, total: bigint, cur = 'USD') => ({ status, buyerCurrency: cur, buyerTotalMinor: total });

describe('buyerSummary', () => {
  it('counts only committed money, per currency', () => {
    const s = buyerSummary([o('COMPLETED', 1000n), o('PAID', 500n), o('REFUNDED', 700n), o('CANCELLED', 300n), o('AWAITING_PAYMENT', 200n), o('COMPLETED', 90_000n, 'KES')]);
    expect(s.spent).toEqual({ USD: 1500n, KES: 90_000n });
    expect(s.completed).toBe(2);
    expect(s.open).toBe(2); // the paid one and the unpaid one
    expect(s.orders).toBe(6);
  });
  it('is empty for a new buyer', () => {
    expect(buyerSummary([])).toEqual({ orders: 0, open: 0, completed: 0, spent: {} });
  });
  it('keeps disputed funds in the spend (they are held, not returned)', () => {
    expect(buyerSummary([o('DISPUTED', 400n)]).spent).toEqual({ USD: 400n });
  });
});

describe('providerSummary', () => {
  it('splits payouts into pending and paid per currency', () => {
    const s = providerSummary(
      [o('COMPLETED', 1n), o('SHIPPED', 1n), o('CANCELLED', 1n)],
      [{ status: 'PENDING', currency: 'USD', amountMinor: 900n }, { status: 'PAID', currency: 'USD', amountMinor: 400n }, { status: 'PENDING', currency: 'KES', amountMinor: 5n }, { status: 'PENDING', currency: 'USD', amountMinor: 100n }],
    );
    expect(s.pending).toEqual({ USD: 1000n, KES: 5n });
    expect(s.paid).toEqual({ USD: 400n });
    expect(s.completed).toBe(1);
    expect(s.open).toBe(1);
  });
});
