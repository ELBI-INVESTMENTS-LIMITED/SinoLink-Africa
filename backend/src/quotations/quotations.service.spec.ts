import { jest } from '@jest/globals';
import { QuotationsService } from './quotations.service';

type Fn = (...a: any[]) => Promise<any>;
const future = (days: number) => new Date(Date.now() + days * 86_400_000);

function setup(o: { request?: any; existing?: any; fx?: any; quotation?: any; version?: any; claim?: number; fee?: any } = {}) {
  const prisma: any = {
    requestRecipient: { findUnique: jest.fn<Fn>().mockResolvedValue({ declinedAt: null }) },
    sourcingRequest: {
      findUniqueOrThrow: jest.fn<Fn>().mockResolvedValue(o.request ?? { id: 'r1', buyerId: 'b1', status: 'OPEN', currency: 'USD' }),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: o.claim ?? 1 }),
    },
    currency: { findFirst: jest.fn<Fn>().mockImplementation(async (a: any) => ({ code: a.where.code, minorUnit: 2 })) },
    fxRate: { findFirst: jest.fn<Fn>().mockResolvedValue(o.fx ?? null) },
    quotation: {
      findUnique: jest.fn<Fn>().mockResolvedValue(o.quotation ?? o.existing ?? null),
      create: jest.fn<Fn>().mockResolvedValue({ id: 'q1', currentVersion: 0, status: 'SUBMITTED' }),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }),
      update: jest.fn<Fn>().mockResolvedValue({}),
    },
    quotationVersion: {
      create: jest.fn<Fn>().mockResolvedValue({}),
      findUniqueOrThrow: jest.fn<Fn>().mockResolvedValue(o.version ?? { currency: 'USD', totalMinor: 1000n, buyerCurrency: 'USD', buyerTotalMinor: 1000n, validUntil: future(5) }),
    },
    reputation: { findMany: jest.fn<Fn>().mockResolvedValue([]) },
    order: { create: jest.fn<Fn>().mockResolvedValue({ id: 'o1' }) },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  const config: any = { get: jest.fn<Fn>().mockResolvedValue(o.fee ?? { bps: 300 }) };
  return { svc: new QuotationsService(prisma, audit, outbox, config), prisma, outbox };
}

const input = { currency: 'USD', itemMinor: '10000', shippingMinor: '2000', otherMinor: '0', leadTimeDays: 7, validUntil: future(10).toISOString() };

describe('QuotationsService.submit', () => {
  it('computes totals on the server and stores version 1', async () => {
    const { svc, prisma } = setup();
    const r = await svc.submit('p1', 'r1', input);
    expect(r).toMatchObject({ version: 1, feeMinor: 360n, totalMinor: 12_360n, buyerTotalMinor: 12_360n });
    expect(prisma.quotationVersion.create.mock.calls[0][0].data).toMatchObject({ feeBps: 300, totalMinor: 12_360n });
  });
  it('adds a new version instead of editing the old one', async () => {
    const { svc, prisma } = setup({ existing: { id: 'q1', status: 'SUBMITTED', currentVersion: 2 } });
    expect(await svc.submit('p1', 'r1', input)).toMatchObject({ version: 3 });
    expect(prisma.quotationVersion.create).toHaveBeenCalledTimes(1);
  });
  it('refuses providers the request was not routed to, closed requests and locked quotations', async () => {
    const a = setup();
    a.prisma.requestRecipient.findUnique.mockResolvedValue(null);
    await expect(a.svc.submit('p1', 'r1', input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ request: { status: 'ACCEPTED', currency: 'USD' } }).svc.submit('p1', 'r1', input)).rejects.toMatchObject({ code: 'REQUEST_CLOSED' });
    await expect(setup({ existing: { id: 'q1', status: 'ACCEPTED', currentVersion: 1 } }).svc.submit('p1', 'r1', input)).rejects.toMatchObject({ code: 'QUOTATION_LOCKED' });
  });
  it('rejects validity in the past or beyond 90 days, and negative amounts', async () => {
    const { svc } = setup();
    await expect(svc.submit('p1', 'r1', { ...input, validUntil: future(-1).toISOString() })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(svc.submit('p1', 'r1', { ...input, validUntil: future(91).toISOString() })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(svc.submit('p1', 'r1', { ...input, itemMinor: '0' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('snapshots the FX rate when currencies differ and fails without one', async () => {
    const req = { id: 'r1', buyerId: 'b1', status: 'OPEN', currency: 'KES' };
    await expect(setup({ request: req }).svc.submit('p1', 'r1', input)).rejects.toMatchObject({ code: 'FX_UNAVAILABLE' });
    const { svc, prisma } = setup({ request: req, fx: { rate: { toFixed: () => '130.0000000000' } } });
    const r = await svc.submit('p1', 'r1', input);
    expect(r.buyerTotalMinor).toBe(12_360n * 130n);
    expect(prisma.quotationVersion.create.mock.calls[0][0].data.fxRate).toBe('130.0000000000');
  });
});

describe('QuotationsService.accept', () => {
  const quote = { id: 'q1', providerId: 'p1', status: 'SUBMITTED', currentVersion: 2, requestId: 'r1', request: { buyerId: 'b1', status: 'OPEN' } };

  it('creates the order and rejects the other quotations in one transaction', async () => {
    const { svc, prisma, outbox } = setup({ quotation: quote });
    expect(await svc.accept('b1', 'q1', 2)).toMatchObject({ id: 'o1' });
    expect(prisma.order.create.mock.calls[0][0].data).toMatchObject({ quotationVersion: 2, totalMinor: 1000n, providerId: 'p1' });
    expect(prisma.quotation.updateMany.mock.calls[0][0].data).toEqual({ status: 'REJECTED' });
    expect(outbox.enqueue).toHaveBeenCalledWith('order.created', expect.anything(), expect.anything());
  });
  it('refuses when the provider revised after the buyer looked', async () => {
    await expect(setup({ quotation: quote }).svc.accept('b1', 'q1', 1)).rejects.toMatchObject({ code: 'QUOTATION_CHANGED' });
  });
  it('refuses another buyer, expired quotations and a lost race', async () => {
    await expect(setup({ quotation: quote }).svc.accept('other', 'q1', 2)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const expired = { currency: 'USD', totalMinor: 1n, buyerCurrency: 'USD', buyerTotalMinor: 1n, validUntil: future(-1) };
    await expect(setup({ quotation: quote, version: expired }).svc.accept('b1', 'q1', 2)).rejects.toMatchObject({ code: 'QUOTATION_EXPIRED' });
    await expect(setup({ quotation: quote, claim: 0 }).svc.accept('b1', 'q1', 2)).rejects.toMatchObject({ code: 'REQUEST_CLOSED' });
  });
  it('does not accept on a request that is already closed', async () => {
    await expect(setup({ quotation: { ...quote, request: { buyerId: 'b1', status: 'ACCEPTED' } } }).svc.accept('b1', 'q1', 2)).rejects.toThrow();
  });
});
