import { jest } from '@jest/globals';
import sharp from 'sharp';
import { EscrowService } from '../payments/escrow.service';
import { OrdersService } from './orders.service';

type Fn = (...a: any[]) => Promise<any>;

const base = (o: any = {}) => ({
  id: 'o1', requestId: 'r1', buyerId: 'b1', providerId: 'p1', status: 'PAID', buyerCurrency: 'USD', buyerTotalMinor: 10_300n,
  totalMinor: 10_300n, feeMinor: 300n, releasedMinor: 0n, escrowFrozen: false, shippingAddress: { line1: 'x' }, deliveredAt: null, ...o,
});

function setup(o: { order?: any; due?: any[]; scheme?: any; file?: Buffer; head?: any; shipment?: any; assigned?: any } = {}) {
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
    shipment: {
      create: jest.fn<Fn>().mockImplementation(async (a: any) => ({ id: 's1', status: 'SHIPPED', ...a.data })),
      findUnique: jest.fn<Fn>().mockResolvedValue(o.shipment ?? null),
      update: jest.fn<Fn>().mockResolvedValue({}),
    },
    shipmentEvent: { create: jest.fn<Fn>().mockResolvedValue({}) },
    shipmentRequest: { findFirst: jest.fn<Fn>().mockResolvedValue(o.assigned ?? null) },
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

describe('shipping orders together (FR-ORD-11)', () => {
  const mk = (rows: any[]) => {
    const s = setup();
    s.prisma.order.findMany = jest.fn<Fn>().mockResolvedValue(rows);
    s.prisma.order.updateMany = jest.fn<Fn>().mockResolvedValue({ count: rows.length });
    s.prisma.order.count = jest.fn<Fn>().mockResolvedValue(1);
    return s;
  };
  const row = (id: string, o: any = {}) => ({ id, buyerId: 'b1', providerId: 'p1', status: 'PAID', groupId: null, ...o });
  it('groups two or more unshipped orders of one buyer with one provider', async () => {
    const s = mk([row('o1'), row('o2', { status: 'AWAITING_PAYMENT' })]);
    const r = await s.svc.group('b1', ['o1', 'o2']);
    expect(r.orderIds).toEqual(['o1', 'o2']);
    expect(s.prisma.order.updateMany.mock.calls[0][0].data.groupId).toBe(r.groupId);
  });
  it('refuses one order, a stranger order, mixed providers, shipped or already grouped orders', async () => {
    await expect(mk([row('o1')]).svc.group('b1', ['o1'])).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(mk([row('o1'), row('o2', { buyerId: 'x' })]).svc.group('b1', ['o1', 'o2'])).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(mk([row('o1'), row('o2', { providerId: 'p2' })]).svc.group('b1', ['o1', 'o2'])).rejects.toMatchObject({ code: 'GROUP_MIXED_PROVIDERS' });
    await expect(mk([row('o1'), row('o2', { status: 'SHIPPED' })]).svc.group('b1', ['o1', 'o2'])).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
    await expect(mk([row('o1'), row('o2', { groupId: 'g' })]).svc.group('b1', ['o1', 'o2'])).rejects.toMatchObject({ code: 'ALREADY_GROUPED' });
  });
  it('shipping one order ships the paid ones in its group with the same tracking, and skips one that cannot ship', async () => {
    const s = setup({ order: base({ groupId: 'g1' }) });
    s.prisma.order.findMany = jest.fn<Fn>().mockResolvedValue([{ id: 'o2' }, { id: 'o3' }]);
    const calls: string[] = [];
    const real = (s.svc as any).shipOne.bind(s.svc);
    (s.svc as any).shipOne = async (pid: string, id: string, input: any) => {
      calls.push(id);
      if (id === 'o3') throw Object.assign(new (await import('../common/app-error')).AppError('ORDER_INVALID_STATE', 'no', 409));
      return id === 'o1' ? real(pid, id, input) : { status: 'SHIPPED' };
    };
    s.prisma.order.findUnique = jest.fn<Fn>().mockResolvedValue(base({ groupId: 'g1' }));
    await s.svc.ship('p1', 'o1', { trackingNumber: 'SF123456' });
    expect(calls).toEqual(['o1', 'o2', 'o3']);
    expect(s.prisma.order.findMany.mock.calls[0][0].where).toMatchObject({ groupId: 'g1', status: 'PAID', providerId: 'p1' });
  });
});

describe('OrdersService.markStage (FR-ORD-02, FR-ORD-05)', () => {
  const withDone = (stages: string[], o: any = {}) => {
    const s = setup(o);
    s.prisma.orderStatusEvent.findMany = jest.fn<Fn>().mockResolvedValue(stages.map((toState) => ({ toState })));
    return s;
  };
  it('records Purchased with a note, tells the buyer, and leaves the order paid', async () => {
    const s = withDone([]);
    expect(await s.svc.markStage('p1', 'o1', 'PURCHASED', { note: 'Bought from the factory, invoice 8841' })).toEqual({ stage: 'PURCHASED' });
    expect(s.prisma.orderStatusEvent.create.mock.calls[0][0].data).toMatchObject({ orderId: 'o1', fromState: 'PAID', toState: 'PURCHASED', actorId: 'p1' });
    expect(s.prisma.orderEvidence.create.mock.calls[0][0].data).toMatchObject({ kind: 'PURCHASED', note: 'Bought from the factory, invoice 8841' });
    expect(s.outbox.enqueue).toHaveBeenCalledWith('order.purchased', expect.objectContaining({ buyerId: 'b1' }), expect.anything());
    expect(s.prisma.order.updateMany).not.toHaveBeenCalled();
  });
  it('needs a note or a photo', async () => {
    await expect(withDone([]).svc.markStage('p1', 'o1', 'PURCHASED', {})).rejects.toMatchObject({ code: 'EVIDENCE_REQUIRED' });
    await expect(withDone([]).svc.markStage('p1', 'o1', 'PURCHASED', { note: '   ' })).rejects.toMatchObject({ code: 'EVIDENCE_REQUIRED' });
  });
  it('Inspection comes after Purchased, and each is recorded once', async () => {
    await expect(withDone([]).svc.markStage('p1', 'o1', 'INSPECTION', { note: 'Checked 20 units' })).rejects.toMatchObject({ code: 'STAGE_OUT_OF_ORDER' });
    expect(await withDone(['PURCHASED']).svc.markStage('p1', 'o1', 'INSPECTION', { note: 'Checked 20 units' })).toEqual({ stage: 'INSPECTION' });
    await expect(withDone(['PURCHASED']).svc.markStage('p1', 'o1', 'PURCHASED', { note: 'again' })).rejects.toMatchObject({ code: 'STAGE_ALREADY_RECORDED' });
  });
  it('only the provider, and only while the order is paid and not frozen', async () => {
    await expect(withDone([]).svc.markStage('b1', 'o1', 'PURCHASED', { note: 'x1234' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(withDone([], { order: base({ status: 'SHIPPED' }) }).svc.markStage('p1', 'o1', 'PURCHASED', { note: 'x1234' })).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
    await expect(withDone([], { order: base({ escrowFrozen: true }) }).svc.markStage('p1', 'o1', 'PURCHASED', { note: 'x1234' })).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
  });
});

describe('OrdersService shipment record (FR-LOG-01/02/03)', () => {
  const shippedOrder = () => base({ status: 'SHIPPED' });

  it('saves the carrier, mode, packages, weight and dates with the first timeline entry', async () => {
    const s = setup();
    await s.svc.ship('p1', 'o1', { trackingNumber: 'SF123456', carrier: 'SF', mode: 'AIR', packages: 3, weightKg: 12.5, volumeCbm: 0.08, etd: '2026-11-01', eta: '2026-11-09' });
    const data = s.prisma.shipment.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ orderId: 'o1', carrier: 'SF', mode: 'AIR', trackingRef: 'SF123456', packages: 3, weightKg: 12.5, volumeCbm: 0.08, createdBy: 'p1' });
    expect(data.eta).toEqual(new Date('2026-11-09'));
    expect(data.events.create).toMatchObject({ status: 'SHIPPED' });
  });
  it('refuses an arrival date before the departure date', async () => {
    await expect(setup().svc.ship('p1', 'o1', { trackingNumber: 'SF123456', etd: '2026-11-10', eta: '2026-11-01' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('adds a tracking step to the timeline and moves the shipment status on', async () => {
    const s = setup({ order: shippedOrder(), shipment: { id: 's1', status: 'IN_TRANSIT' } });
    await s.svc.addTracking('p1', 'o1', { note: 'Held for inspection', location: 'Mombasa', status: 'CUSTOMS' });
    expect(s.prisma.shipmentEvent.create.mock.calls[0][0].data).toMatchObject({ shipmentId: 's1', status: 'CUSTOMS', note: 'Held for inspection', locationText: 'Mombasa', createdBy: 'p1' });
    expect(s.prisma.shipment.update.mock.calls[0][0]).toMatchObject({ where: { id: 's1' }, data: { status: 'CUSTOMS' } });
    expect(s.outbox.enqueue).toHaveBeenCalledWith('order.tracking', expect.objectContaining({ orderId: 'o1', buyerId: 'b1' }), expect.anything());
  });
  it('defaults an update to in transit', async () => {
    const s = setup({ order: shippedOrder(), shipment: { id: 's1', status: 'SHIPPED' } });
    await s.svc.addTracking('p1', 'o1', { note: 'Left the warehouse' });
    expect(s.prisma.shipmentEvent.create.mock.calls[0][0].data.status).toBe('IN_TRANSIT');
  });
  it('records the time a late update really happened (sent after the phone was offline)', async () => {
    const s = setup({ order: shippedOrder(), shipment: { id: 's1', status: 'SHIPPED' } });
    const at = new Date(Date.now() - 3 * 3_600_000).toISOString();
    await s.svc.addTracking('p1', 'o1', { note: 'Left the depot', occurredAt: at });
    expect(s.prisma.shipmentEvent.create.mock.calls[0][0].data.createdAt).toEqual(new Date(at));
  });
  it('refuses a step time in the future or older than a week', async () => {
    const s = setup({ order: shippedOrder(), shipment: { id: 's1', status: 'SHIPPED' } });
    await expect(s.svc.addTracking('p1', 'o1', { note: 'From the future', occurredAt: new Date(Date.now() + 3_600_000).toISOString() })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(s.svc.addTracking('p1', 'o1', { note: 'Far too old', occurredAt: new Date(Date.now() - 8 * 86_400_000).toISOString() })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(s.svc.addTracking('p1', 'o1', { note: 'Not a date', occurredAt: 'yesterday' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(s.prisma.shipmentEvent.create).not.toHaveBeenCalled();
  });
  it('without a time, the step is stamped by the server as before', async () => {
    const s = setup({ order: shippedOrder(), shipment: { id: 's1', status: 'SHIPPED' } });
    await s.svc.addTracking('p1', 'o1', { note: 'Left the warehouse' });
    expect(s.prisma.shipmentEvent.create.mock.calls[0][0].data).not.toHaveProperty('createdAt');
  });
  it('never moves a shipment back to an earlier step', async () => {
    const s = setup({ order: shippedOrder(), shipment: { id: 's1', status: 'OUT_FOR_DELIVERY' } });
    await expect(s.svc.addTracking('p1', 'o1', { note: 'Back in customs', status: 'CUSTOMS' })).rejects.toMatchObject({ code: 'SHIPMENT_STATUS_BACKWARDS' });
    expect(s.prisma.shipmentEvent.create).not.toHaveBeenCalled();
  });
  it('creates the shipment record for an order shipped before they existed', async () => {
    const s = setup({ order: shippedOrder() });
    await s.svc.addTracking('p1', 'o1', { note: 'Arrived at the hub', status: 'IN_TRANSIT' });
    expect(s.prisma.shipment.create).toHaveBeenCalled();
    expect(s.prisma.shipmentEvent.create).toHaveBeenCalled();
  });
  it('allows tracking only on a shipped order and only from the provider', async () => {
    await expect(setup({ order: base({ status: 'PAID' }) }).svc.addTracking('p1', 'o1', { note: 'Too early to track' })).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
    await expect(setup({ order: shippedOrder() }).svc.addTracking('b1', 'o1', { note: 'Buyer cannot post' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('closes the timeline with a delivered step when delivery is confirmed', async () => {
    const s = setup({ order: shippedOrder(), shipment: { id: 's1', status: 'OUT_FOR_DELIVERY' } });
    await s.svc.deliver('b1', 'o1');
    expect(s.prisma.shipmentEvent.create.mock.calls[0][0].data).toMatchObject({ shipmentId: 's1', status: 'DELIVERED' });
    expect(s.prisma.shipment.update.mock.calls[0][0].data).toEqual({ status: 'DELIVERED' });
  });
  it('shows the buyer the shipment and its timeline, with photo links', async () => {
    const shipment = { id: 's1', orderId: 'o1', status: 'IN_TRANSIT', carrier: 'SF', events: [{ id: 'e1', status: 'SHIPPED', note: null, locationText: null, storageKey: 'orders/o1/a.jpg', createdAt: new Date() }] };
    const got = await setup({ order: shippedOrder(), shipment }).svc.get('b1', 'o1');
    expect(got.shipment).toMatchObject({ carrier: 'SF', status: 'IN_TRANSIT' });
    expect(got.shipment!.events[0]).toMatchObject({ status: 'SHIPPED', photoUrl: 'https://signed' });
    expect(got.shipment!.events[0]).not.toHaveProperty('storageKey');
  });
});

describe('OrdersService logistics partner (FR-LOG-04)', () => {
  const assigned = { id: 'r1', assignedPartnerId: 'l1' };
  it('remembers the assigned partner on the shipment when the order ships', async () => {
    const s = setup({ assigned });
    await s.svc.ship('p1', 'o1', { trackingNumber: 'SF123456' });
    expect(s.prisma.shipment.create.mock.calls[0][0].data.logisticsPartnerId).toBe('l1');
  });
  it('leaves the partner empty when none was assigned', async () => {
    const s = setup();
    await s.svc.ship('p1', 'o1', { trackingNumber: 'SF123456' });
    expect(s.prisma.shipment.create.mock.calls[0][0].data.logisticsPartnerId).toBeNull();
  });
  it('lets the assigned partner post tracking on a shipped order, as themselves', async () => {
    const s = setup({ order: base({ status: 'SHIPPED' }), assigned, shipment: { id: 's1', status: 'SHIPPED' } });
    await s.svc.addTrackingByPartner('l1', 'o1', { note: 'Cleared customs', status: 'CUSTOMS', location: 'Mombasa' });
    expect(s.prisma.shipmentEvent.create.mock.calls[0][0].data).toMatchObject({ status: 'CUSTOMS', locationText: 'Mombasa', createdBy: 'l1' });
    expect(s.prisma.shipmentRequest.findFirst.mock.calls[0][0].where).toEqual({ orderId: 'o1', assignedPartnerId: 'l1', status: 'ASSIGNED' });
  });
  it('refuses a partner who was not assigned to the order', async () => {
    const s = setup({ order: base({ status: 'SHIPPED' }) });
    await expect(s.svc.addTrackingByPartner('l2', 'o1', { note: 'Not my shipment' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(s.prisma.shipmentEvent.create).not.toHaveBeenCalled();
  });
  it('still requires the order to be shipped, and lets the partner add photos before and after shipping', async () => {
    await expect(setup({ order: base({ status: 'PAID' }), assigned }).svc.addTrackingByPartner('l1', 'o1', { note: 'Too early to track' })).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
    await expect(setup({ assigned }).svc.evidenceUploadForPartner('l1', 'o1', 'image/png', 1000)).resolves.toMatchObject({ key: expect.stringMatching(/^orders\/o1\//) });
    await expect(setup().svc.evidenceUploadForPartner('l9', 'o1', 'image/png', 1000)).rejects.toMatchObject({ code: 'NOT_FOUND' });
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

describe('OrdersService.cancelUnpaidDue', () => {
  it('cancels an order left unpaid past the timeout and moves no money', async () => {
    const old = new Date(Date.now() - 80 * 3_600_000);
    const s = setup({ due: [base({ id: 'o1', status: 'AWAITING_PAYMENT', createdAt: old })] });
    expect(await s.svc.cancelUnpaidDue()).toBe(1);
    expect(s.prisma.order.findMany.mock.calls[0][0].where).toMatchObject({ status: 'AWAITING_PAYMENT' });
    expect(s.ledger).toHaveLength(0);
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
