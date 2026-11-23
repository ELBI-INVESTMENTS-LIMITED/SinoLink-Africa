import { jest } from '@jest/globals';
import { pickFeeTier } from './quotation-calc';
import { QuotationsService } from './quotations.service';

type Fn = (...a: any[]) => Promise<any>;
const future = (days: number) => new Date(Date.now() + days * 86_400_000);

function setup(o: { request?: any; existing?: any; fx?: any; quotation?: any; version?: any; claim?: number; fee?: any; priorAsk?: any; asks?: any[]; tiers?: any[] } = {}) {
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
    quotationFeedback: {
      create: jest.fn<Fn>().mockResolvedValue({}),
      findFirst: jest.fn<Fn>().mockResolvedValue(o.priorAsk ?? null),
      findMany: jest.fn<Fn>().mockResolvedValue(o.asks ?? []),
    },
    profile: { findMany: jest.fn<Fn>().mockResolvedValue([{ userId: 'p1', displayName: 'Shenzhen Solar', countryCode: 'CN' }]) },
    reputation: { findMany: jest.fn<Fn>().mockResolvedValue([]) },
    user: { findUnique: jest.fn<Fn>().mockResolvedValue({ role: 'SUPPLIER' }) },
    order: { create: jest.fn<Fn>().mockResolvedValue({ id: 'o1' }) },
    $queryRaw: jest.fn<Fn>().mockResolvedValue([{ n: 42n }]),
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  const config: any = { get: jest.fn<Fn>().mockImplementation(async (k: string) => (k === 'fee.tiers' ? { tiers: o.tiers ?? [] } : o.fee ?? { bps: 300 })) };
  const storage: any = { presignUpload: jest.fn<Fn>().mockResolvedValue({ url: 'https://up' }), presignDownload: jest.fn<Fn>().mockResolvedValue('https://dl'), head: jest.fn<Fn>().mockResolvedValue(true), read: jest.fn<Fn>().mockResolvedValue(Buffer.from('%PDF-1.4')), write: jest.fn<Fn>() };
  const scanner: any = { scan: jest.fn<Fn>().mockResolvedValue('CLEAN') };
  return { svc: new QuotationsService(prisma, audit, outbox, config, storage, scanner), prisma, outbox, storage };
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

describe('fee tiers (FR-ADM-05)', () => {
  it('charges the tier for the category and provider type while it is in force', async () => {
    const tiers = [{ categoryId: 'cat1', providerRole: 'SUPPLIER', bps: 100 }];
    const { svc, prisma } = setup({ tiers, request: { id: 'r1', buyerId: 'b1', status: 'OPEN', currency: 'USD', categoryId: 'cat1' } });
    await svc.submit('p1', 'r1', input);
    expect(prisma.quotationVersion.create.mock.calls[0][0].data.feeBps).toBe(100);
  });
  it('picks the most specific tier, ignores ones outside their dates, and falls back to the base fee', () => {
    const now = new Date('2026-11-23T00:00:00Z');
    const tiers = [
      { bps: 250 },
      { providerRole: 'SUPPLIER', bps: 200 },
      { categoryId: 'c1', bps: 150 },
      { categoryId: 'c1', providerRole: 'SUPPLIER', bps: 100 },
      { categoryId: 'c1', providerRole: 'SUPPLIER', bps: 50, effectiveFrom: '2027-01-01' },
      { categoryId: 'c2', bps: 10, effectiveTo: '2026-06-01' },
    ];
    expect(pickFeeTier(tiers, { categoryId: 'c1', providerRole: 'SUPPLIER', at: now })!.bps).toBe(100);
    expect(pickFeeTier(tiers, { categoryId: 'c1', providerRole: 'AGENT', at: now })!.bps).toBe(150);
    expect(pickFeeTier(tiers, { categoryId: 'c9', providerRole: 'SUPPLIER', at: now })!.bps).toBe(200);
    expect(pickFeeTier(tiers, { categoryId: 'c2', providerRole: 'AGENT', at: now })!.bps).toBe(250);
    expect(pickFeeTier(tiers, { categoryId: 'c1', providerRole: 'SUPPLIER', at: new Date('2027-02-01') })!.bps).toBe(50);
    expect(pickFeeTier([], { categoryId: 'c1' })).toBeNull();
  });
});

describe('QuotationsService attachments (FR-QUO-10)', () => {
  it('hands out an upload slot only for JPG, PNG and PDF within 10 MB', async () => {
    const { svc } = setup();
    const r = await svc.attachmentUpload('p1', 'application/pdf', 1000);
    expect(r.key).toMatch(/^quotations\/p1\/.+\.pdf$/);
    await expect(svc.attachmentUpload('p1', 'application/zip', 1000)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(svc.attachmentUpload('p1', 'image/png', 11 * 1024 * 1024)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('keeps a proforma PDF with the version', async () => {
    const { svc, prisma } = setup();
    await svc.submit('p1', 'r1', { ...input, attachmentKeys: ['quotations/p1/a.pdf'] });
    expect(prisma.quotationVersion.create.mock.calls[0][0].data.attachmentKeys).toEqual(['quotations/p1/a.pdf']);
  });
  it('refuses another provider\'s file, too many files, and a fake PDF', async () => {
    await expect(setup().svc.submit('p1', 'r1', { ...input, attachmentKeys: ['quotations/p2/a.pdf'] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const many = Array.from({ length: 6 }, (_, i) => `quotations/p1/${i}.pdf`);
    await expect(setup().svc.submit('p1', 'r1', { ...input, attachmentKeys: many })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const s = setup();
    s.storage.read.mockResolvedValue(Buffer.from('not a pdf'));
    await expect(s.svc.submit('p1', 'r1', { ...input, attachmentKeys: ['quotations/p1/a.pdf'] })).rejects.toMatchObject({ code: 'UPLOAD_REJECTED' });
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
    expect(prisma.order.create.mock.calls[0][0].data.reference).toMatch(/^SLA-\d{6}-000042$/);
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

const open = { id: 'q1', requestId: 'r1', providerId: 'p1', status: 'SUBMITTED', currentVersion: 2, request: { id: 'r1', buyerId: 'b1', status: 'OPEN' } };

describe('QuotationsService.reject', () => {
  it('turns the quotation down, keeps the comment for the provider, and tells them', async () => {
    const { svc, prisma, outbox } = setup({ quotation: open });
    expect(await svc.reject('b1', 'q1', 2, '  Too slow for our deadline  ')).toEqual({ id: 'q1', status: 'REJECTED' });
    expect(prisma.quotation.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'q1', status: 'SUBMITTED', currentVersion: 2 }, data: { status: 'REJECTED' } });
    expect(prisma.quotationFeedback.create.mock.calls[0][0].data).toEqual({ quotationId: 'q1', version: 2, kind: 'REJECTION', comment: 'Too slow for our deadline' });
    expect(outbox.enqueue).toHaveBeenCalledWith('quotation.rejected', { quotationId: 'q1', requestId: 'r1', providerId: 'p1', buyerId: 'b1' }, expect.anything());
  });
  it("is refused for another buyer's quotation, a closed one, a closed request, or terms the buyer has not seen", async () => {
    await expect(setup({ quotation: open }).svc.reject('other', 'q1', 2, 'no thanks')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ quotation: { ...open, status: 'ACCEPTED' } }).svc.reject('b1', 'q1', 2, 'no thanks')).rejects.toMatchObject({ code: 'QUOTATION_LOCKED' });
    await expect(setup({ quotation: { ...open, request: { ...open.request, status: 'ACCEPTED' } } }).svc.reject('b1', 'q1', 2, 'no thanks')).rejects.toMatchObject({ code: 'REQUEST_CLOSED' });
    await expect(setup({ quotation: open }).svc.reject('b1', 'q1', 1, 'no thanks')).rejects.toMatchObject({ code: 'QUOTATION_CHANGED' });
  });
  it('loses cleanly to a concurrent accept or revision, recording nothing', async () => {
    const { svc, prisma, outbox } = setup({ quotation: open });
    prisma.quotation.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.reject('b1', 'q1', 2, 'no thanks')).rejects.toMatchObject({ code: 'QUOTATION_LOCKED' });
    expect(prisma.quotationFeedback.create).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });
});

describe('QuotationsService.requestChanges', () => {
  it('records the request for the current version, leaves the quotation open, and tells the provider', async () => {
    const { svc, prisma, outbox } = setup({ quotation: open });
    expect(await svc.requestChanges('b1', 'q1', 2, 'Can you include inspection?')).toEqual({ id: 'q1', status: 'SUBMITTED', version: 2 });
    expect(prisma.quotation.updateMany).not.toHaveBeenCalled();
    expect(prisma.quotationFeedback.create.mock.calls[0][0].data).toEqual({ quotationId: 'q1', version: 2, kind: 'CHANGES_REQUESTED', comment: 'Can you include inspection?' });
    expect(outbox.enqueue).toHaveBeenCalledWith('quotation.changes_requested', { quotationId: 'q1', requestId: 'r1', providerId: 'p1', buyerId: 'b1' }, expect.anything());
  });
  it('does not ask twice for the same version', async () => {
    const { svc, prisma } = setup({ quotation: open, priorAsk: { id: 'f1' } });
    await expect(svc.requestChanges('b1', 'q1', 2, 'Again please')).rejects.toMatchObject({ code: 'CHANGES_ALREADY_REQUESTED' });
    expect(prisma.quotationFeedback.create).not.toHaveBeenCalled();
  });
  it('shares the same guards as every other decision on a quotation', async () => {
    await expect(setup({ quotation: open }).svc.requestChanges('other', 'q1', 2, 'change it')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ quotation: { ...open, status: 'REJECTED' } }).svc.requestChanges('b1', 'q1', 2, 'change it')).rejects.toMatchObject({ code: 'QUOTATION_LOCKED' });
    await expect(setup({ quotation: open }).svc.requestChanges('b1', 'q1', 1, 'change it')).rejects.toMatchObject({ code: 'QUOTATION_CHANGED' });
  });
});

describe('QuotationsService.compare change requests', () => {
  const version = { quotationId: 'q1', version: 2, currency: 'USD', itemMinor: 1n, shippingMinor: 1n, otherMinor: 0n, feeMinor: 1n, totalMinor: 3n, buyerCurrency: 'USD', buyerTotalMinor: 3n, fxRate: null, leadTimeDays: 7, validUntil: future(5), note: null };
  const run = async (asks: any[]) => {
    const { svc, prisma } = setup({ asks, request: { id: 'r1', buyerId: 'b1' } });
    prisma.sourcingRequest.findUnique = jest.fn<Fn>().mockResolvedValue({ id: 'r1', buyerId: 'b1' });
    prisma.quotation.findMany = jest.fn<Fn>().mockResolvedValue([{ id: 'q1', providerId: 'p1', status: 'SUBMITTED', currentVersion: 2 }]);
    prisma.quotationVersion.findMany = jest.fn<Fn>().mockResolvedValue([version]);
    return svc.compare('b1', 'r1');
  };
  it('shows the open change request for the version being looked at', async () => {
    const items = await run([{ quotationId: 'q1', version: 2, comment: 'Add inspection', createdAt: new Date('2026-10-26') }]);
    expect(items[0].changeRequest).toEqual({ comment: 'Add inspection', createdAt: new Date('2026-10-26') });
  });
  it('shows none once the provider has answered with a newer version', async () => {
    const items = await run([{ quotationId: 'q1', version: 1, comment: 'Old ask', createdAt: new Date('2026-10-20') }]);
    expect(items[0].changeRequest).toBeNull();
  });
});
