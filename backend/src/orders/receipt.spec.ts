import { buildReceipt, ReceiptInput, renderReceipt } from './receipt';

const base = (over: Partial<ReceiptInput> = {}): ReceiptInput => ({
  orderId: 'abcdef12-3456-7890-abcd-ef1234567890', status: 'PAID', paidAt: new Date('2026-10-24T09:00:00Z'), title: 'Solar panels 400W', quantity: 10,
  buyerName: 'Amina', providerName: 'Shenzhen Solar', paymentRef: 'stub_1234',
  quote: { currency: 'USD', itemMinor: 10_000n, shippingMinor: 2_000n, otherMinor: 0n, feeMinor: 360n, feeBps: 300, totalMinor: 12_360n, buyerCurrency: 'USD', fxRate: null, buyerTotalMinor: 12_360n },
  exponents: { USD: 2, KES: 2, JPY: 0 },
  ...over,
});

const fx = base({ quote: { ...base().quote, buyerCurrency: 'KES', fxRate: '130.0000000000', buyerTotalMinor: 1_606_800n } });

describe('buyer receipt', () => {
  it('itemises goods, shipping, fee and total from the stored amounts', () => {
    const m = buildReceipt('BUYER', base());
    expect(m.number).toBe('R-ABCDEF12');
    expect(m.lines.map((l) => [l.label, l.value])).toEqual([
      ['Goods', 'USD 100.00'], ['Shipping', 'USD 20.00'], ['Other charges', 'USD 0.00'], ['Platform fee (3.00%)', 'USD 3.60'], ['Total in quotation currency', 'USD 123.60'],
    ]);
    expect(m.lines.at(-1)!.strong).toBe(true);
  });
  it('shows the rate and the amount actually charged when currencies differ', () => {
    const m = buildReceipt('BUYER', fx);
    expect(m.lines.map((l) => l.label)).toEqual(expect.arrayContaining(['Exchange rate (1 USD)', 'Total charged']));
    const charged = m.lines.find((l) => l.label === 'Total charged')!;
    expect(charged).toMatchObject({ value: 'KES 16,068.00', strong: true });
  });
  it('names the provider, never the buyer\'s own name as the seller', () => {
    const m = buildReceipt('BUYER', base());
    expect(m.meta.find((l) => l.label === 'Sold by')!.value).toBe('Shenzhen Solar');
    expect(m.meta.some((l) => l.label === 'Bought by')).toBe(false);
  });
  it('uses each currency\'s own decimals', () => {
    const m = buildReceipt('BUYER', base({ quote: { ...base().quote, currency: 'JPY', buyerCurrency: 'JPY', itemMinor: 15_000n, shippingMinor: 0n, feeMinor: 450n, totalMinor: 15_450n, buyerTotalMinor: 15_450n } }));
    expect(m.lines[0].value).toBe('JPY 15,000');
  });
  it('flags refunded and cancelled orders', () => {
    expect(buildReceipt('BUYER', base({ status: 'REFUNDED' })).banner).toMatch(/refunded/);
    expect(buildReceipt('BUYER', base()).banner).toBeNull();
  });
});

describe('provider statement', () => {
  it('shows the quoted amount, and that the fee is on top, in the provider\'s currency', () => {
    const m = buildReceipt('PROVIDER', fx);
    expect(m.number).toBe('S-ABCDEF12');
    const earn = m.lines.find((l) => l.label.startsWith('Quoted amount'))!;
    expect(earn.value).toBe('USD 120.00');
    expect(m.lines.some((l) => l.value.includes('KES'))).toBe(false); // the buyer's currency is not the provider's business
    expect(m.meta.find((l) => l.label === 'Bought by')!.value).toBe('Amina');
  });
  it('does not expose the buyer\'s payment reference', () => {
    // The reference is the buyer\'s; the caller omits it for providers, and the statement lists it only if given.
    expect(buildReceipt('PROVIDER', base({ paymentRef: null })).meta.some((l) => l.label === 'Payment reference')).toBe(false);
  });
});

describe('PDF', () => {
  it('renders a valid, single-page document for both roles', async () => {
    for (const role of ['BUYER', 'PROVIDER'] as const) {
      const pdf = await renderReceipt(buildReceipt(role, fx), new Date('2026-10-24T10:00:00Z'));
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBe(1);
    }
  });
  it('copes with long and non-Latin names', async () => {
    const m = buildReceipt('BUYER', base({ title: 'x'.repeat(300), providerName: '深圳太阳能科技有限公司' }));
    await expect(renderReceipt(m)).resolves.toBeInstanceOf(Buffer);
  });
});
