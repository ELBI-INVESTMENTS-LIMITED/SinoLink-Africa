import { jest } from '@jest/globals';
import { LogisticsService } from './logistics.service';

type Fn = (...a: any[]) => Promise<any>;

const paidOrder = (o: any = {}) => ({ id: 'o1', providerId: 'p1', buyerId: 'b1', status: 'PAID', buyerCurrency: 'USD', buyerTotalMinor: 100_000n, totalMinor: 100_000n, feeMinor: 5_000n, releasedMinor: 0n, shippingAddress: { city: 'Nairobi' }, ...o });
const openRequest = (o: any = {}) => ({
  id: 'r1', orderId: 'o1', createdBy: 'p1', originCountry: 'CN', destinationCountry: 'KE', mode: null, packages: 3, weightKg: '12.50', volumeCbm: null,
  readyDate: null, notes: null, status: 'OPEN', assignedPartnerId: null, assignedQuoteId: null, createdAt: new Date(), ...o,
});

function setup(o: { order?: any; request?: any; requests?: any[]; quotes?: any[]; existingQuote?: any; role?: string; approved?: boolean; lanes?: string[]; modes?: string[]; countries?: number; currency?: boolean; claim?: number; openElsewhere?: any; payouts?: any[] } = {}) {
  const request = o.request === undefined ? openRequest() : o.request;
  const prisma: any = {
    order: { findUnique: jest.fn<Fn>().mockResolvedValue(o.order === undefined ? paidOrder() : o.order), updateMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }) },
    payout: { findMany: jest.fn<Fn>().mockResolvedValue(o.payouts ?? []) },
    country: { count: jest.fn<Fn>().mockResolvedValue(o.countries ?? 2) },
    currency: { findFirst: jest.fn<Fn>().mockResolvedValue(o.currency === false ? null : { code: 'USD' }) },
    profile: { findMany: jest.fn<Fn>().mockResolvedValue([{ userId: 'l1', displayName: 'Mombasa Freight', businessName: null }]) },
    user: { findFirst: jest.fn<Fn>().mockResolvedValue(o.role === 'NONE' ? null : { id: 'l1', profile: { serviceLanes: o.lanes ?? ['CN-KE'], transportModes: o.modes ?? [] } }) },
    kycCase: { findFirst: jest.fn<Fn>().mockResolvedValue(o.approved === false ? null : { id: 'k1' }) },
    shipment: { findUnique: jest.fn<Fn>().mockResolvedValue(null) },
    shipmentRequest: {
      findFirst: jest.fn<Fn>().mockResolvedValue(o.openElsewhere ?? null),
      findUnique: jest.fn<Fn>().mockResolvedValue(request),
      findMany: jest.fn<Fn>().mockResolvedValue(o.requests ?? [request]),
      create: jest.fn<Fn>().mockImplementation(async (a: any) => ({ id: 'r1', ...a.data })),
      update: jest.fn<Fn>().mockResolvedValue({}),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: o.claim ?? 1 }),
    },
    shipmentQuote: {
      findMany: jest.fn<Fn>().mockResolvedValue(o.quotes ?? []),
      findUnique: jest.fn<Fn>().mockResolvedValue(o.existingQuote ?? null),
      create: jest.fn<Fn>().mockImplementation(async (a: any) => ({ id: 'q1', ...a.data })),
      update: jest.fn<Fn>().mockImplementation(async (a: any) => ({ id: 'q1', ...a.data })),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }),
    },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const orders: any = { addTrackingByPartner: jest.fn<Fn>().mockResolvedValue(undefined), evidenceUploadForPartner: jest.fn<Fn>().mockResolvedValue({ key: 'k' }) };
  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  return { svc: new LogisticsService(prisma, orders, audit, outbox), prisma, orders, audit, outbox };
}

const input = { originCountry: 'cn', destinationCountry: 'ke', packages: 3 };

describe('LogisticsService provider side', () => {
  it('opens a shipment request on a paid order, upper-casing the countries', async () => {
    const s = setup();
    await s.svc.createRequest('p1', 'o1', input);
    expect(s.prisma.shipmentRequest.create.mock.calls[0][0].data).toMatchObject({ orderId: 'o1', createdBy: 'p1', originCountry: 'CN', destinationCountry: 'KE', packages: 3 });
  });
  it('is only for the order\'s own provider, a paid order, and one request at a time', async () => {
    await expect(setup().svc.createRequest('x', 'o1', input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ order: paidOrder({ status: 'SHIPPED' }) }).svc.createRequest('p1', 'o1', input)).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
    await expect(setup({ openElsewhere: { id: 'r0' } }).svc.createRequest('p1', 'o1', input)).rejects.toMatchObject({ code: 'REQUEST_EXISTS' });
  });
  it('needs two different, supported countries', async () => {
    await expect(setup().svc.createRequest('p1', 'o1', { originCountry: 'CN', destinationCountry: 'cn' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(setup({ countries: 1 }).svc.createRequest('p1', 'o1', input)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('shows the provider the quotes with each partner\'s name, leaving out withdrawn ones', async () => {
    const quotes = [
      { id: 'q1', partnerId: 'l1', amountMinor: 45_000n, currency: 'USD', transitDays: 12, status: 'SUBMITTED' },
      { id: 'q2', partnerId: 'l2', amountMinor: 30_000n, currency: 'USD', transitDays: 20, status: 'WITHDRAWN' },
    ];
    const s = setup({ request: { ...openRequest(), quotes } });
    s.prisma.shipmentRequest.findFirst.mockResolvedValue({ ...openRequest(), quotes });
    const got = await s.svc.requestForOrder('p1', 'o1');
    expect(got.request!.quotes).toHaveLength(1);
    expect(got.request!.quotes[0]).toMatchObject({ id: 'q1', partnerName: 'Mombasa Freight' });
  });
  it('answers with no request when none was made', async () => {
    expect(await setup().svc.requestForOrder('p1', 'o1')).toEqual({ request: null });
  });

  const withQuotes = (o: any = {}) => setup({ request: { ...openRequest(), quotes: [{ id: 'q1', partnerId: 'l1', status: 'SUBMITTED', currency: 'USD', amountMinor: 20_000n }, { id: 'q2', partnerId: 'l2', status: 'SUBMITTED', currency: 'USD', amountMinor: 30_000n }], ...o } });
  it('assigns the chosen partner, rejects the other quotes and tells the partner', async () => {
    const s = withQuotes();
    expect(await s.svc.accept('p1', 'r1', 'q1')).toEqual({ status: 'ASSIGNED', partnerId: 'l1' });
    expect(s.prisma.shipmentRequest.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'r1', status: 'OPEN' }, data: { status: 'ASSIGNED', assignedPartnerId: 'l1', assignedQuoteId: 'q1' } });
    expect(s.prisma.shipmentQuote.update.mock.calls[0][0]).toMatchObject({ where: { id: 'q1' }, data: { status: 'ACCEPTED' } });
    expect(s.prisma.shipmentQuote.updateMany.mock.calls[0][0]).toMatchObject({ where: { requestId: 'r1', id: { not: 'q1' }, status: 'SUBMITTED' }, data: { status: 'REJECTED' } });
    expect(s.outbox.enqueue).toHaveBeenCalledWith('shipment.assigned', { recipientId: 'l1', orderId: 'o1' }, expect.anything());
  });
  it('assigns only once, even if two taps race', async () => {
    // The second tap finds the request already claimed: the guarded update matches nothing.
    const racing = setup({ request: { ...openRequest(), quotes: [{ id: 'q1', partnerId: 'l1', status: 'SUBMITTED', currency: 'USD', amountMinor: 20_000n }] }, claim: 0 });
    await expect(racing.svc.accept('p1', 'r1', 'q1')).rejects.toMatchObject({ code: 'REQUEST_CLOSED' });
    expect(racing.prisma.shipmentQuote.update).not.toHaveBeenCalled();
  });
  it('reserves the freight on the order out of the provider share', async () => {
    const s = withQuotes();
    await s.svc.accept('p1', 'r1', 'q1');
    expect(s.prisma.order.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'o1', status: 'PAID', releasedMinor: 0n }, data: { freightMinor: 20_000n, freightPartnerId: 'l1' } });
  });
  it('refuses a quote in another currency, or more than the provider share, or an order that has moved on', async () => {
    const other = setup({ request: { ...openRequest(), quotes: [{ id: 'q1', partnerId: 'l1', status: 'SUBMITTED', currency: 'KES', amountMinor: 20_000n }] } });
    await expect(other.svc.accept('p1', 'r1', 'q1')).rejects.toMatchObject({ code: 'CURRENCY_MISMATCH' });
    const dear = setup({ request: { ...openRequest(), quotes: [{ id: 'q1', partnerId: 'l1', status: 'SUBMITTED', currency: 'USD', amountMinor: 96_000n }] } });
    await expect(dear.svc.accept('p1', 'r1', 'q1')).rejects.toMatchObject({ code: 'FREIGHT_TOO_HIGH' });
    await expect(setup({ order: paidOrder({ status: 'SHIPPED' }), request: { ...openRequest(), quotes: [{ id: 'q1', partnerId: 'l1', status: 'SUBMITTED', currency: 'USD', amountMinor: 1n }] } }).svc.accept('p1', 'r1', 'q1')).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
    expect(other.prisma.order.updateMany).not.toHaveBeenCalled();
  });
  it('refuses another provider, a closed request, or a quote that is not on offer', async () => {
    await expect(withQuotes().svc.accept('x', 'r1', 'q1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(withQuotes({ status: 'ASSIGNED' }).svc.accept('p1', 'r1', 'q1')).rejects.toMatchObject({ code: 'REQUEST_CLOSED' });
    await expect(withQuotes().svc.accept('p1', 'r1', 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('can be cancelled until the goods ship', async () => {
    const ok = setup();
    expect(await ok.svc.cancel('p1', 'r1')).toEqual({ status: 'CANCELLED' });
    expect(ok.prisma.shipmentRequest.update.mock.calls[0][0]).toMatchObject({ data: { status: 'CANCELLED' } });
    expect(ok.prisma.order.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'o1', freightSettledMinor: 0n }, data: { freightMinor: 0n, freightPartnerId: null } });
    await expect(setup({ order: paidOrder({ status: 'SHIPPED' }) }).svc.cancel('p1', 'r1')).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
  });
});

describe('LogisticsService partner side', () => {
  it('lists open requests on the partner\'s lanes without revealing the order, buyer or address', async () => {
    const mine = { requestId: 'r1', partnerId: 'l1', amountMinor: 45_000n, currency: 'USD', transitDays: 12, note: null, status: 'SUBMITTED' };
    const s = setup({ quotes: [mine] });
    const { items } = await s.svc.listOpen('l1');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 'r1', originCountry: 'CN', destinationCountry: 'KE', myQuote: { amountMinor: 45_000n } });
    expect(items[0]).not.toHaveProperty('orderId');
    expect(items[0]).not.toHaveProperty('createdBy');
    expect(s.prisma.shipmentRequest.findMany.mock.calls[0][0].where).toMatchObject({ status: 'OPEN', OR: [{ originCountry: 'CN', destinationCountry: 'KE' }] });
  });
  it('hides a request that needs a way of moving goods the partner does not offer', async () => {
    const s = setup({ modes: ['SEA'], requests: [openRequest({ mode: 'AIR' })] });
    expect((await s.svc.listOpen('l1')).items).toHaveLength(0);
  });
  it('shows nothing to a partner with no lanes, and refuses anyone not an approved logistics partner', async () => {
    expect(await setup({ lanes: [] }).svc.listOpen('l1')).toEqual({ items: [] });
    await expect(setup({ approved: false }).svc.listOpen('l1')).rejects.toMatchObject({ code: 'KYC_REQUIRED' });
    await expect(setup({ role: 'NONE' }).svc.listOpen('p1')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('opens a request the partner covers or already quoted on, and nothing else', async () => {
    expect((await setup().svc.get('l1', 'r1')).id).toBe('r1');
    await expect(setup({ lanes: ['CN-UG'] }).svc.get('l1', 'r1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const quoted = setup({ lanes: ['CN-UG'], existingQuote: { amountMinor: 1n, currency: 'USD', transitDays: 3, note: null, status: 'SUBMITTED' } });
    expect((await quoted.svc.get('l1', 'r1')).myQuote).toMatchObject({ transitDays: 3 });
  });

  const quote = { amountMinor: '45000', currency: 'USD', transitDays: 12, note: 'Weekly sailing' };
  it('records a quote and tells the provider', async () => {
    const s = setup();
    await s.svc.quote('l1', 'r1', quote);
    expect(s.prisma.shipmentQuote.create.mock.calls[0][0].data).toMatchObject({ requestId: 'r1', partnerId: 'l1', amountMinor: 45_000n, currency: 'USD', transitDays: 12, status: 'SUBMITTED' });
    expect(s.outbox.enqueue).toHaveBeenCalledWith('shipment.quote', { recipientId: 'p1', orderId: 'o1' }, expect.anything());
  });
  it('revises an open or withdrawn quote instead of adding a second', async () => {
    const s = setup({ existingQuote: { id: 'q1', status: 'WITHDRAWN' } });
    await s.svc.quote('l1', 'r1', quote);
    expect(s.prisma.shipmentQuote.update.mock.calls[0][0]).toMatchObject({ where: { id: 'q1' }, data: { status: 'SUBMITTED' } });
    expect(s.prisma.shipmentQuote.create).not.toHaveBeenCalled();
  });
  it('refuses a quote on a closed or foreign-lane request, a decided quote, a zero price or an unknown currency', async () => {
    await expect(setup({ request: openRequest({ status: 'ASSIGNED' }) }).svc.quote('l1', 'r1', quote)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ lanes: ['CN-UG'] }).svc.quote('l1', 'r1', quote)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ existingQuote: { id: 'q1', status: 'REJECTED' } }).svc.quote('l1', 'r1', quote)).rejects.toMatchObject({ code: 'QUOTE_CLOSED' });
    await expect(setup().svc.quote('l1', 'r1', { ...quote, amountMinor: '0' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(setup({ currency: false }).svc.quote('l1', 'r1', quote)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('withdraws an open quote only', async () => {
    expect(await setup().svc.withdraw('l1', 'r1')).toEqual({ status: 'WITHDRAWN' });
    const none = setup();
    none.prisma.shipmentQuote.updateMany.mockResolvedValue({ count: 0 });
    await expect(none.svc.withdraw('l1', 'r1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('gives an assigned partner the job with where the goods go', async () => {
    const s = setup({ requests: [openRequest({ status: 'ASSIGNED', assignedPartnerId: 'l1' })] });
    const { items } = await s.svc.jobs('l1');
    expect(items[0]).toMatchObject({ orderId: 'o1', orderStatus: 'PAID', deliverTo: { city: 'Nairobi' } });
    expect(s.prisma.shipmentRequest.findMany.mock.calls[0][0].where).toEqual({ assignedPartnerId: 'l1', status: 'ASSIGNED' });
  });
  it('shows a job only to the partner it was assigned to', async () => {
    const mine = setup();
    mine.prisma.shipmentRequest.findFirst.mockResolvedValue(openRequest({ status: 'ASSIGNED', assignedPartnerId: 'l1' }));
    expect((await mine.svc.jobFor('l1', 'o1')).orderId).toBe('o1');
    await expect(setup().svc.jobFor('l2', 'o1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('hands tracking updates and photo uploads to the order service as the partner', async () => {
    const s = setup();
    await s.svc.addTracking('l1', 'o1', { note: 'Cleared customs', status: 'CUSTOMS' });
    expect(s.orders.addTrackingByPartner).toHaveBeenCalledWith('l1', 'o1', { note: 'Cleared customs', status: 'CUSTOMS' });
    await s.svc.evidenceUpload('l1', 'o1', 'image/png', 100);
    expect(s.orders.evidenceUploadForPartner).toHaveBeenCalledWith('l1', 'o1', 'image/png', 100);
  });
});

describe('LogisticsService earnings', () => {
  it('totals the freight payouts by status and currency', async () => {
    const mk = (id: string, status: string, amountMinor: bigint) => ({ id, orderId: 'abcdef12-0000', amountMinor, currency: 'USD', status, paidAt: null, reference: null, createdAt: new Date() });
    const s = setup({ payouts: [mk('a', 'PENDING', 20_000n), mk('b', 'PAID', 5_000n), mk('c', 'PENDING', 1_000n)] });
    const e = await s.svc.earnings('l1');
    expect(s.prisma.payout.findMany.mock.calls[0][0].where).toEqual({ providerId: 'l1', kind: 'LOGISTICS' });
    expect(e.pending).toEqual({ USD: 21_000n });
    expect(e.paid).toEqual({ USD: 5_000n });
    expect(e.items[0]).toMatchObject({ orderRef: 'abcdef12', status: 'PENDING' });
  });
});
