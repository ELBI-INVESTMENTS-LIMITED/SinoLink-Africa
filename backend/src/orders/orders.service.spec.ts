import { jest } from '@jest/globals';
import sharp from 'sharp';
import { EscrowService } from '../payments/escrow.service';
import { OrdersService } from './orders.service';

type Fn = (...a: any[]) => Promise<any>;

const base = (o: any = {}) => ({
  id: 'o1', requestId: 'r1', buyerId: 'b1', providerId: 'p1', status: 'PAID', buyerCurrency: 'USD', buyerTotalMinor: 10_300n,
  totalMinor: 10_300n, feeMinor: 300n, releasedMinor: 0n, escrowFrozen: false, shippingAddress: { line1: 'x' }, deliveredAt: null, ...o,
});

function setup(o: { order?: any; due?: any[]; scheme?: any; file?: Buffer; head?: any } = {}) {
  const ledger: any[] = [];
  const order = o.order ?? base();
  const prisma: any = {
    order: {
      findUnique: jest.fn<Fn>().mockResolvedValue(order),
      findMany: jest.fn<Fn>().mockResolvedValue(o.due ?? []),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }),
    },
    sourcingRequest: { findUnique: jest.fn<Fn>().mockResolvedValue({ title: 'Solar panels', quantity: 10 }) },
    quotationVersion: { findFirst: jest.fn<Fn>().mockResolvedValue({ currency: 'USD', itemMinor: 10_000n, shippingMinor: 0n, otherMinor: 0n, feeMinor: 300n, feeBps: 300, totalMinor: 10_300n, buyerCurrency: 'USD', fxRate: null, buyerTotalMinor: 10_300n }) },
    profile: { findMany: jest.fn<Fn>().mockResolvedValue([{ userId: 'b1', displayName: 'Amina' }, { userId: 'p1', displayName: 'Shenzhen Solar' }]) },
    currency: { findMany: jest.fn<Fn>().mockResolvedValue([{ code: 'USD', minorUnit: 2 }]) },
    orderStatusEvent: { create: jest.fn<Fn>().mockResolvedValue({}), findMany: jest.fn<Fn>().mockResolvedValue([]) },
    orderEvidence: { create: jest.fn<Fn>().mockResolvedValue({}), findMany: jest.fn<Fn>().mockResolvedValue([]) },
    ledgerEntry: { createMany: jest.fn<Fn>().mockImplementation(async (a: any) => void ledger.push(...a.data)) },
    payout: { create: jest.fn<Fn>().mockResolvedValue({}) },
    payment: { updateMany: jest.fn<Fn>().mockResolvedValue({}), findFirst: jest.fn<Fn>().mockResolvedValue({ gatewayRef: 'g1' }) },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const storage: any = {
    presignUpload: jest.fn<Fn>().mockResolvedValue({}), presignDownload: jest.fn<Fn>().mockResolvedValue('https://signed'),
    head: jest.fn<Fn>().mockResolvedValue(o.head === undefined ? { size: 1 } : o.head), read: jest.fn<Fn>().mockResolvedValue(o.file ?? Buffer.from('x')), write: jest.fn<Fn>().mockResolvedValue(undefined),
  };
  const scanner: any = { scan: jest.fn<Fn>().mockResolvedValue('CLEAN') };
  const config: any = { get: jest.fn<Fn>().mockImplementation(async (_k: string, d: any) => (_k === 'escrow.release' ? o.scheme ?? d : d)) };
  const escrow = new EscrowService(config);
  const payments: any = { initiate: jest.fn<Fn>(), payBack: jest.fn<Fn>() };
  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  const svc = new OrdersService(prisma, storage, scanner, escrow, payments, audit, outbox, config, { get: () => 'test-secret' } as any);
  return { svc, prisma, ledger, payments, outbox };
}

describe('OrdersService visibility', () => {
  it('hides the delivery address from the provider until the buyer has paid (BRL-14)', async () => {
    const before = await setup({ order: base({ status: 'AWAITING_PAYMENT' }) }).svc.get('p1', 'o1');
    expect(before.shippingAddress).toBeNull();
    const after = await setup().svc.get('p1', 'o1');
    expect(after.shippingAddress).toEqual({ line1: 'x' });
  });
  it('shows the buyer their own address at any stage and refuses outsiders', async () => {
    expect((await setup({ order: base({ status: 'AWAITING_PAYMENT' }) }).svc.get('b1', 'o1')).shippingAddress).toEqual({ line1: 'x' });
    await expect(setup().svc.get('stranger', 'o1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('gives the delivery code to the buyer only, and only while it is useful', async () => {
    const s = setup();
    const { code } = await s.svc.deliveryCodeFor('b1', 'o1');
    expect(code).toMatch(/^\d{6}$/);
    expect(s.svc.deliveryCode('o1')).toBe(code);
    await expect(s.svc.deliveryCodeFor('p1', 'o1')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(setup({ order: base({ status: 'COMPLETED' }) }).svc.deliveryCodeFor('b1', 'o1')).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
  });
});

describe('OrdersService.receipt', () => {
  const paid = base({ paidAt: new Date('2026-10-20T00:00:00Z'), quotationId: 'q1', quotationVersion: 1 });
  it('gives the buyer a PDF receipt and the provider a PDF statement', async () => {
    for (const [user, prefix] of [['b1', 'r-'], ['p1', 's-']] as const) {
      const r = await setup({ order: paid }).svc.receipt(user, 'o1');
      expect(r.pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(r.filename.startsWith(prefix)).toBe(true);
    }
  });
  it('is not available before payment, or to people outside the order', async () => {
    await expect(setup({ order: base({ status: 'AWAITING_PAYMENT', paidAt: null }) }).svc.receipt('b1', 'o1')).rejects.toMatchObject({ code: 'RECEIPT_UNAVAILABLE' });
    await expect(setup({ order: paid }).svc.receipt('stranger', 'o1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('OrdersService.ship', () => {
  it('requires a tracking number or a photo', async () => {
    await expect(setup().svc.ship('p1', 'o1', {})).rejects.toMatchObject({ code: 'EVIDENCE_REQUIRED' });
  });
  it('ships with a tracking number, records evidence and releases nothing under RS-1', async () => {
    const s = setup();
    expect(await s.svc.ship('p1', 'o1', { trackingNumber: 'SF123456', carrier: 'SF' })).toEqual({ status: 'SHIPPED' });
    expect(s.prisma.orderEvidence.create.mock.calls[0][0].data).toMatchObject({ kind: 'SHIPMENT', trackingNumber: 'SF123456' });
    expect(s.ledger).toHaveLength(0);
  });
  it('under RS-2 the upfront share is released when the order ships', async () => {
    const s = setup({ scheme: { scheme: 'RS-2', upfrontBps: 3_000 } });
    await s.svc.ship('p1', 'o1', { trackingNumber: 'SF123456' });
    expect(s.ledger.filter((l) => l.account === 'ESCROW')[0].amountMinor).toBe(3_090n);
  });
  it('lets only the provider ship, and only a paid order', async () => {
    await expect(setup().svc.ship('b1', 'o1', { trackingNumber: 'SF123456' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(setup({ order: base({ status: 'AWAITING_PAYMENT' }) }).svc.ship('p1', 'o1', { trackingNumber: 'SF123456' })).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
  });
  it('accepts a real photo and refuses a foreign key or a non-image', async () => {
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).png().toBuffer();
    expect(await setup({ file: png }).svc.ship('p1', 'o1', { evidenceKey: 'orders/o1/a.png' })).toEqual({ status: 'SHIPPED' });
    await expect(setup().svc.ship('p1', 'o1', { evidenceKey: 'orders/other/a.png' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(setup().svc.ship('p1', 'o1', { evidenceKey: 'orders/o1/a.png' })).rejects.toMatchObject({ code: 'UPLOAD_REJECTED' });
  });
});

describe('OrdersService delivery and completion', () => {
  const shipped = base({ status: 'SHIPPED' });
  it('lets the buyer confirm delivery without a code', async () => {
    expect(await setup({ order: shipped }).svc.deliver('b1', 'o1')).toEqual({ status: 'DELIVERED' });
  });
  it('requires the buyer\'s code from a provider', async () => {
    const s = setup({ order: shipped });
    await expect(s.svc.deliver('p1', 'o1')).rejects.toMatchObject({ code: 'DELIVERY_CODE_INVALID' });
    await expect(s.svc.deliver('p1', 'o1', '000000' === s.svc.deliveryCode('o1') ? '111111' : '000000')).rejects.toMatchObject({ code: 'DELIVERY_CODE_INVALID' });
    expect(await s.svc.deliver('p1', 'o1', s.svc.deliveryCode('o1'))).toEqual({ status: 'DELIVERED' });
  });
  it('completion pays the provider and the platform, and only the buyer can trigger it', async () => {
    const s = setup({ order: base({ status: 'DELIVERED' }) });
    await expect(s.svc.complete('p1', 'o1')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.svc.complete('b1', 'o1')).toEqual({ status: 'COMPLETED' });
    expect(s.ledger.find((l) => l.account === 'PLATFORM_REVENUE').amountMinor).toBe(300n);
  });
  it('a frozen order cannot complete even if its status allowed it', async () => {
    const s = setup({ order: base({ status: 'DELIVERED', escrowFrozen: true }) });
    await expect(s.svc.complete('b1', 'o1')).rejects.toMatchObject({ code: 'ESCROW_FROZEN' });
    expect(s.ledger).toHaveLength(0);
  });
  it('two racing completions: the loser gets a conflict and no second payout', async () => {
    const s = setup({ order: base({ status: 'DELIVERED' }) });
    s.prisma.order.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(s.svc.complete('b1', 'o1')).rejects.toMatchObject({ code: 'ORDER_CHANGED' });
    expect(s.ledger).toHaveLength(0);
  });
});

describe('OrdersService.cancel', () => {
  it('cancels an unpaid order without touching money', async () => {
    const s = setup({ order: base({ status: 'AWAITING_PAYMENT' }) });
    expect(await s.svc.cancel('b1', 'o1')).toEqual({ status: 'CANCELLED' });
    expect(s.ledger).toHaveLength(0);
  });
  it('refunds a paid, unshipped order in full and pays the buyer back through the gateway', async () => {
    const s = setup();
    expect(await s.svc.cancel('p1', 'o1', 'out of stock')).toEqual({ status: 'REFUNDED' });
    expect(s.ledger.find((l) => l.account === 'GATEWAY').amountMinor).toBe(10_300n);
    expect(s.payments.payBack).toHaveBeenCalledWith('g1', 10_300n);
  });
  it('cannot cancel once shipped', async () => {
    await expect(setup({ order: base({ status: 'SHIPPED' }) }).svc.cancel('b1', 'o1')).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
  });
});

describe('OrdersService.autoCompleteDue', () => {
  it('completes delivered orders past the window and skips ones that lose a race', async () => {
    const old = new Date(Date.now() - 8 * 86_400_000);
    const s = setup({ due: [base({ id: 'o1', status: 'DELIVERED', deliveredAt: old }), base({ id: 'o2', status: 'DELIVERED', deliveredAt: old })] });
    s.prisma.order.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect(await s.svc.autoCompleteDue()).toBe(1);
    expect(s.prisma.order.findMany.mock.calls[0][0].where).toMatchObject({ status: 'DELIVERED', escrowFrozen: false });
  });
  it('leaves recently delivered orders alone', async () => {
    const s = setup({ due: [base({ status: 'DELIVERED', deliveredAt: new Date() })] });
    expect(await s.svc.autoCompleteDue()).toBe(0);
  });
});
