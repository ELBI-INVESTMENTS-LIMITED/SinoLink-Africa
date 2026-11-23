import { jest } from '@jest/globals';
import { StubPaymentGateway } from './gateway';
import { EscrowService } from './escrow.service';
import { PaymentsService } from './payments.service';

type Fn = (...a: any[]) => Promise<any>;

const order = (o: any = {}) => ({
  id: 'o1', buyerId: 'b1', providerId: 'p1', status: 'AWAITING_PAYMENT', buyerCurrency: 'USD', buyerTotalMinor: 12_875n,
  totalMinor: 12_875n, feeMinor: 375n, releasedMinor: 0n, escrowFrozen: false, ...o,
});

function setup(o: { payment?: any; order?: any; dupe?: boolean; orderUpdate?: number; config?: any; realGateway?: boolean } = {}) {
  const ledger: any[] = [];
  const prisma: any = {
    order: {
      findUnique: jest.fn<Fn>().mockResolvedValue(o.order ?? order()),
      findUniqueOrThrow: jest.fn<Fn>().mockResolvedValue(o.order ?? order()),
      update: jest.fn<Fn>().mockResolvedValue({}),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: o.orderUpdate ?? 1 }),
    },
    address: { findUnique: jest.fn<Fn>().mockResolvedValue({ id: 'a1', userId: 'b1', createdAt: new Date(), line1: 'x', city: 'Nairobi' }) },
    payment: {
      create: jest.fn<Fn>().mockResolvedValue({}),
      findUnique: jest.fn<Fn>().mockResolvedValue(o.payment === undefined ? { id: 'pay1', orderId: 'o1', gatewayRef: 'g1', status: 'INITIATED', amountMinor: 12_875n, currency: 'USD' } : o.payment),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }),
      update: jest.fn<Fn>().mockResolvedValue({}),
    },
    webhookEvent: {
      create: jest.fn<Fn>().mockImplementation(async () => {
        if (o.dupe) throw Object.assign(new Error('dup'), { code: 'P2002' });
        return {};
      }),
    },
    orderStatusEvent: { create: jest.fn<Fn>().mockResolvedValue({}) },
    ledgerEntry: { createMany: jest.fn<Fn>().mockImplementation(async (a: any) => void ledger.push(...a.data)) },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const gateway = new StubPaymentGateway({ get: () => 'whsec' } as any);
  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  const escrow = new EscrowService({ get: jest.fn<Fn>().mockResolvedValue({ scheme: 'RS-1' }) } as any);
  const refund = jest.spyOn(gateway, 'refund');
  const gw: any = o.realGateway ? { initiate: jest.fn<Fn>().mockResolvedValue({ gatewayRef: 'real1', checkoutUrl: 'https://pay.example/x' }), refund: jest.fn<Fn>() } : gateway;
  return { svc: new PaymentsService(prisma, gw, escrow, audit, outbox, o.config), prisma, gateway, ledger, outbox, refund };
}

const event = (g: ReturnType<typeof setup>['gateway'], e: any = {}) => {
  const raw = Buffer.from(JSON.stringify({ id: 'e1', type: 'payment.succeeded', gatewayRef: 'g1', amountMinor: '12875', currency: 'USD', ...e }));
  return { raw, sig: g.sign(raw) };
};

describe('PaymentsService.initiate', () => {
  it('snapshots the address and creates a payment for the quoted amount', async () => {
    const { svc, prisma } = setup();
    const r = await svc.initiate('b1', 'o1', 'a1');
    expect(r).toMatchObject({ amountMinor: 12_875n, currency: 'USD' });
    const data = prisma.order.update.mock.calls[0][0].data.shippingAddress;
    expect(data).toMatchObject({ line1: 'x' });
    expect(data).not.toHaveProperty('userId');
  });
  it('stores how the buyer chose to pay, but never the phone number', async () => {
    const { svc, prisma } = setup();
    await svc.initiate('b1', 'o1', 'a1', { method: 'MTN_MOMO', phone: '+256700000000' });
    const data = prisma.payment.create.mock.calls[0][0].data;
    expect(data.method).toBe('MTN_MOMO');
    expect(JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toContain('256700000000');
    const s2 = setup();
    await s2.svc.initiate('b1', 'o1', 'a1', { method: 'BITCOIN' });
    expect(s2.prisma.payment.create.mock.calls[0][0].data.method).toBeNull();
  });
  it('refuses other buyers, paid orders and foreign addresses', async () => {
    await expect(setup().svc.initiate('other', 'o1', 'a1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ order: order({ status: 'PAID' }) }).svc.initiate('b1', 'o1', 'a1')).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
    const s = setup();
    s.prisma.address.findUnique.mockResolvedValue({ id: 'a1', userId: 'someone-else' });
    await expect(s.svc.initiate('b1', 'o1', 'a1')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('PaymentsService.handleWebhook', () => {
  it('rejects a bad or missing signature before touching anything', async () => {
    const s = setup();
    const { raw } = event(s.gateway);
    await expect(s.svc.handleWebhook(raw, 'deadbeef')).rejects.toMatchObject({ code: 'INVALID_SIGNATURE' });
    await expect(s.svc.handleWebhook(raw, undefined)).rejects.toMatchObject({ code: 'INVALID_SIGNATURE' });
    expect(s.prisma.webhookEvent.create).not.toHaveBeenCalled();
  });
  it('a tampered body fails the signature', async () => {
    const s = setup();
    const { raw, sig } = event(s.gateway);
    const tampered = Buffer.from(raw.toString().replace('12875', '1'));
    await expect(s.svc.handleWebhook(tampered, sig)).rejects.toMatchObject({ code: 'INVALID_SIGNATURE' });
  });
  it('captures into escrow, marks the order paid and writes balanced ledger rows', async () => {
    const s = setup();
    const { raw, sig } = event(s.gateway);
    expect(await s.svc.handleWebhook(raw, sig)).toEqual({ result: 'captured' });
    expect(s.ledger.map((l) => [l.account, l.side, l.amountMinor])).toEqual([['GATEWAY', 'DEBIT', 12_875n], ['ESCROW', 'CREDIT', 12_875n]]);
    expect(s.prisma.order.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'PAID' });
    expect(s.outbox.enqueue).toHaveBeenCalledWith('payment.captured', expect.anything(), expect.anything());
  });
  it('a replayed event id is acknowledged without doing anything', async () => {
    const s = setup({ dupe: true });
    const { raw, sig } = event(s.gateway);
    expect(await s.svc.handleWebhook(raw, sig)).toEqual({ result: 'duplicate' });
    expect(s.ledger).toHaveLength(0);
    expect(s.prisma.payment.updateMany).not.toHaveBeenCalled();
  });
  it('a new event for an already captured payment does not capture twice', async () => {
    const s = setup({ payment: { id: 'pay1', orderId: 'o1', gatewayRef: 'g1', status: 'CAPTURED', amountMinor: 12_875n, currency: 'USD' } });
    const { raw, sig } = event(s.gateway, { id: 'e2' });
    expect(await s.svc.handleWebhook(raw, sig)).toEqual({ result: 'ignored' });
    expect(s.ledger).toHaveLength(0);
  });
  it('a failure after a capture is ignored', async () => {
    const s = setup({ payment: { id: 'pay1', orderId: 'o1', gatewayRef: 'g1', status: 'CAPTURED', amountMinor: 12_875n, currency: 'USD' } });
    const { raw, sig } = event(s.gateway, { id: 'e3', type: 'payment.failed' });
    expect(await s.svc.handleWebhook(raw, sig)).toEqual({ result: 'ignored' });
  });
  it('a success arriving after a failure still captures', async () => {
    const s = setup({ payment: { id: 'pay1', orderId: 'o1', gatewayRef: 'g1', status: 'FAILED', amountMinor: 12_875n, currency: 'USD' } });
    const { raw, sig } = event(s.gateway, { id: 'e4' });
    expect(await s.svc.handleWebhook(raw, sig)).toEqual({ result: 'captured' });
  });
  it('flags an amount or currency mismatch instead of capturing', async () => {
    const s = setup();
    for (const bad of [{ amountMinor: '100' }, { currency: 'EUR' }]) {
      const { raw, sig } = event(s.gateway, { id: `m${JSON.stringify(bad)}`, ...bad });
      expect(await s.svc.handleWebhook(raw, sig)).toEqual({ result: 'mismatch' });
    }
    expect(s.ledger).toHaveLength(0);
    expect(s.outbox.enqueue).toHaveBeenCalledWith('payment.mismatch', expect.anything(), expect.anything());
  });
  it('acknowledges events for unknown payments', async () => {
    const s = setup({ payment: null });
    const { raw, sig } = event(s.gateway);
    expect(await s.svc.handleWebhook(raw, sig)).toEqual({ result: 'unknown' });
  });
  it('sends money straight back when the order can no longer take it', async () => {
    const s = setup({ order: order({ status: 'CANCELLED' }) });
    const { raw, sig } = event(s.gateway);
    expect(await s.svc.handleWebhook(raw, sig)).toEqual({ result: 'refunded' });
    const net = s.ledger.reduce((a, l) => a + (l.side === 'DEBIT' ? l.amountMinor : -l.amountMinor), 0n);
    expect(net).toBe(0n);
    expect(s.ledger.filter((l) => l.account === 'ESCROW').reduce((a, l) => a + (l.side === 'CREDIT' ? l.amountMinor : -l.amountMinor), 0n)).toBe(0n);
    expect(s.refund).toHaveBeenCalledWith('g1', 12_875n);
    expect(s.prisma.order.updateMany).not.toHaveBeenCalled(); // the order's own counters are untouched
  });
  it('asks the gateway to retry when the payment changed underneath us', async () => {
    const s = setup();
    s.prisma.payment.updateMany.mockResolvedValue({ count: 0 });
    const { raw, sig } = event(s.gateway);
    await expect(s.svc.handleWebhook(raw, sig)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('PaymentsService.initiate: demonstration mode', () => {
  const demo = { get: (k: string) => (k === 'DEMO_PAYMENTS' ? 'true' : undefined) };
  it('with DEMO_PAYMENTS on and the stub gateway, the payment is confirmed at once through the webhook path', async () => {
    const s = setup({ config: demo });
    const r = await s.svc.initiate('b1', 'o1', 'a1', { method: 'MTN_MOMO', phone: '+256700000000' });
    expect(r).toMatchObject({ demo: true, checkoutUrl: null, currency: 'USD' });
    expect(s.ledger.some((l) => l.account === 'ESCROW' && l.side === 'CREDIT' && l.amountMinor === 12_875n)).toBe(true);
    expect(s.outbox.enqueue).toHaveBeenCalledWith('payment.captured', expect.objectContaining({ orderId: 'o1' }), expect.anything());
  });
  it('is off by default: the buyer gets a checkout link and nothing is captured', async () => {
    const s = setup();
    const r = await s.svc.initiate('b1', 'o1', 'a1');
    expect(r).toMatchObject({ demo: false });
    expect(r.checkoutUrl).toContain('stub-gateway');
    expect(s.ledger).toHaveLength(0);
  });
  it('never simulates a payment on a real gateway, whatever the setting says', async () => {
    const s = setup({ config: demo, realGateway: true });
    const r = await s.svc.initiate('b1', 'o1', 'a1');
    expect(r).toMatchObject({ demo: false, checkoutUrl: 'https://pay.example/x' });
    expect(s.ledger).toHaveLength(0);
  });
});
