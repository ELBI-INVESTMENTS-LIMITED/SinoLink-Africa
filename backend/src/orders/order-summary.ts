// Pure roll-up for the purchase-history and earnings views (FR-HIS). Amounts stay bigint minor units, grouped by
// currency, because adding euros to shillings would be meaningless.
export interface OrderRow {
  status: string;
  buyerCurrency: string;
  buyerTotalMinor: bigint;
}

export interface PayoutRow {
  status: 'PENDING' | 'PAID';
  currency: string;
  amountMinor: bigint;
}

type Money = Record<string, bigint>;
const add = (m: Money, cur: string, v: bigint) => void (m[cur] = (m[cur] ?? 0n) + v);

// A buyer's spend counts money actually committed: paid orders onward, minus refunds and cancellations.
const SPENT = ['PAID', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'DISPUTED'];
const OPEN = ['AWAITING_PAYMENT', 'PAID', 'SHIPPED', 'DELIVERED', 'DISPUTED'];

export function buyerSummary(orders: OrderRow[]) {
  const spent: Money = {};
  let open = 0;
  let completed = 0;
  for (const o of orders) {
    if (SPENT.includes(o.status)) add(spent, o.buyerCurrency, o.buyerTotalMinor);
    if (OPEN.includes(o.status)) open++;
    if (o.status === 'COMPLETED') completed++;
  }
  return { orders: orders.length, open, completed, spent };
}

export function providerSummary(orders: OrderRow[], payouts: PayoutRow[]) {
  const pending: Money = {};
  const paid: Money = {};
  for (const p of payouts) add(p.status === 'PAID' ? paid : pending, p.currency, p.amountMinor);
  return {
    orders: orders.length,
    open: orders.filter((o) => OPEN.includes(o.status)).length,
    completed: orders.filter((o) => o.status === 'COMPLETED').length,
    pending,
    paid,
  };
}
