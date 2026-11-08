import { jest } from '@jest/globals';
import { RequestsService } from './requests.service';
import { RoutingService } from './routing.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(o: { request?: any; images?: number; due?: any[]; claim?: number } = {}) {
  const prisma: any = {
    currency: { findFirst: jest.fn<Fn>().mockResolvedValue({ code: 'USD' }) },
    country: { findFirst: jest.fn<Fn>().mockResolvedValue({ code: 'KE' }) },
    category: { findFirst: jest.fn<Fn>().mockResolvedValue({ id: 'c' }) },
    sourcingRequest: {
      findUnique: jest.fn<Fn>().mockResolvedValue(o.request ?? { id: 'r1', buyerId: 'b1', status: 'DRAFT' }),
      findUniqueOrThrow: jest.fn<Fn>().mockResolvedValue({ id: 'r1' }),
      findMany: jest.fn<Fn>().mockResolvedValue(o.due ?? []),
      create: jest.fn<Fn>().mockImplementation(async (a: any) => a.data),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: o.claim ?? 1 }),
    },
    requestImage: {
      count: jest.fn<Fn>().mockResolvedValue(o.images ?? 0),
      findFirst: jest.fn<Fn>().mockResolvedValue(null),
      create: jest.fn<Fn>().mockResolvedValue({ id: 'i1' }),
    },
    requestRecipient: {
  createMany: jest.fn<Fn>().mockResolvedValue({ count: 2 }),
  findMany: jest.fn<Fn>().mockResolvedValue([]),
},
    quotation: {
  updateMany: jest.fn<Fn>().mockResolvedValue({ count: 0 }),
  findMany: jest.fn<Fn>().mockResolvedValue([]),
},
    kycCase: {
  findMany: jest.fn<Fn>().mockResolvedValue([
    { userId: 'p1', version: 2, status: 'APPROVED', documents: [] },
    { userId: 'p2', version: 1, status: 'APPROVED', documents: [] },
  ]),
},
  reputation: {
  findMany: jest.fn<Fn>().mockResolvedValue([
    { userId: 'p1', score: 500 },
    { userId: 'p2', score: 400 },
  ]),
},

    user: { findMany: jest.fn<Fn>().mockResolvedValue([{ id: 'p1', profile: { availability: 'AVAILABLE' } }, { id: 'p2', profile: { availability: 'BUSY' } }, { id: 'p3', profile: { availability: 'AVAILABLE' } }]) },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };


  const storage: any = { presignUpload: jest.fn<Fn>().mockResolvedValue({}), presignDownload: jest.fn<Fn>().mockResolvedValue('u'), head: jest.fn<Fn>().mockResolvedValue(null) };
  const scanner: any = { scan: jest.fn<Fn>().mockResolvedValue('CLEAN') };
  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  const config: any = { get: jest.fn<Fn>().mockImplementation(async (_k: string, d: any) => d) };
  return { svc: new RequestsService(prisma, storage, scanner, audit, outbox, config), prisma, outbox, config, storage };
}

const dto = { title: 'Solar panels', description: 'Ten 400W panels, delivered to Nairobi', quantity: 10, currency: 'USD', destinationCountry: 'KE' };

const bulk = { qualityRequirements: 'ISO 9001 supplier, 2% defect limit', targetUnitPriceMinor: '4500', packagingRequirements: 'Export cartons, 10 units each', tradeTerms: 'FOB' };

describe('RequestsService business buyer details', () => {
  it('keeps the bulk fields for a business buyer', async () => {
    const { svc } = setup();
    const r = await svc.create('b1', 'BUYER_BUSINESS', { ...dto, ...bulk, destinationCity: 'Nairobi', requiredBy: '2999-01-31' });
    expect(r).toMatchObject({ qualityRequirements: bulk.qualityRequirements, targetUnitPriceMinor: 4500n, packagingRequirements: bulk.packagingRequirements, tradeTerms: 'FOB', destinationCity: 'Nairobi' });
    expect((r as any).requiredBy.toISOString()).toBe('2999-01-31T00:00:00.000Z');
  });
  it('refuses the bulk fields from an individual buyer, naming each one', async () => {
    const err: any = await setup().svc.create('b1', 'BUYER_INDIVIDUAL', { ...dto, ...bulk }).catch((e) => e);
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(err.details.map((d: any) => d.field).sort()).toEqual(['packagingRequirements', 'qualityRequirements', 'targetUnitPriceMinor', 'tradeTerms']);
  });
  it('accepts a required-by date and city from any buyer', async () => {
    await expect(setup().svc.create('b1', 'BUYER_INDIVIDUAL', { ...dto, destinationCity: 'Kampala', requiredBy: '2999-01-31' })).resolves.toBeDefined();
  });
  it('rejects an unknown trade term, a past date and a malformed date', async () => {
    const { svc } = setup();
    await expect(svc.create('b1', 'BUYER_BUSINESS', { ...dto, tradeTerms: 'XYZ' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(svc.create('b1', 'BUYER_BUSINESS', { ...dto, requiredBy: '2001-01-01' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(svc.create('b1', 'BUYER_BUSINESS', { ...dto, requiredBy: '2999-02-31' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('RequestsService provider view of a bulk request', () => {
  it('asks for the bulk fields but never for who the buyer is beyond the id it strips', async () => {
    const { svc, prisma } = setup();
    prisma.requestRecipient.findUnique = jest.fn<Fn>().mockResolvedValue({ id: 'rec', viewedAt: new Date(), declinedAt: null });
    prisma.sourcingRequest.findUniqueOrThrow.mockResolvedValue({ id: 'r1', title: 't', buyerId: 'b1', images: [], tradeTerms: 'FOB' });
    const out: any = await svc.inboxItem('p1', 'r1');
    const select = prisma.sourcingRequest.findUniqueOrThrow.mock.calls[0][0].select;
    for (const f of ['qualityRequirements', 'targetUnitPriceMinor', 'packagingRequirements', 'tradeTerms', 'requiredBy', 'destinationCity']) expect(select[f]).toBe(true);
    expect(out.buyerId).toBeUndefined();
    expect(out.tradeTerms).toBe('FOB');
  });
});

describe('RequestsService drafts', () => {
  it('limits and sanitises links', async () => {
    const { svc } = setup();
    await expect(svc.create('b1', 'BUYER_INDIVIDUAL', { ...dto, links: ['https://a.cn', 'https://b.cn', 'https://c.cn', 'https://d.cn'] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(svc.create('b1', 'BUYER_INDIVIDUAL', { ...dto, links: ['javascript:alert(1)'] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(svc.create('b1', 'BUYER_INDIVIDUAL', { ...dto, links: ['https://a.cn'] })).resolves.toBeDefined();
  });
  it('rejects unsupported currencies and countries', async () => {
    const a = setup();
    a.prisma.currency.findFirst.mockResolvedValue(null);
    await expect(a.svc.create('b1', 'BUYER_INDIVIDUAL', dto)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const b = setup();
    b.prisma.country.findFirst.mockResolvedValue(null);
    await expect(b.svc.create('b1', 'BUYER_INDIVIDUAL', dto)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('hides other buyers requests and locks published ones', async () => {
    await expect(setup().svc.update('other', 'BUYER_INDIVIDUAL', 'r1', dto)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ request: { id: 'r1', buyerId: 'b1', status: 'OPEN' } }).svc.update('b1', 'BUYER_INDIVIDUAL', 'r1', dto)).rejects.toMatchObject({ code: 'REQUEST_LOCKED' });
  });
  it('caps images at five', async () => {
    await expect(setup({ images: 5 }).svc.requestImageUpload('b1', 'r1', 'image/png', 100)).rejects.toMatchObject({ code: 'LIMIT_REACHED' });
    await expect(setup({ images: 5 }).svc.confirmImage('b1', 'r1', 'requests/r1/x.png')).rejects.toMatchObject({ code: 'LIMIT_REACHED' });
  });
  it('refuses image keys from another request', async () => {
    await expect(setup().svc.confirmImage('b1', 'r1', 'requests/other/x.png')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('RequestsService.publish and expiry', () => {
  it('publishes once, sets the deadline and emits the routing event', async () => {
    const { svc, outbox, prisma } = setup();
    await svc.publish('b1', 'r1');
    const data = prisma.sourcingRequest.updateMany.mock.calls[0][0].data;
    expect(data.status).toBe('OPEN');
    expect(+data.expiresAt - +data.publishedAt).toBe(14 * 86_400_000);
    expect(outbox.enqueue).toHaveBeenCalledWith('request.published', { requestId: 'r1', buyerId: 'b1' }, expect.anything());
  });
  it('a double publish loses the race instead of emitting twice', async () => {
    const { svc, outbox } = setup({ claim: 0 });
    await expect(svc.publish('b1', 'r1')).rejects.toMatchObject({ code: 'REQUEST_LOCKED' });
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });
  it('does not publish a request that is not a draft', async () => {
    await expect(setup({ request: { id: 'r1', buyerId: 'b1', status: 'EXPIRED' } }).svc.publish('b1', 'r1')).rejects.toThrow();
  });
  it('expires due requests and their pending quotations', async () => {
    const { svc, prisma, outbox } = setup({ due: [{ id: 'r1', buyerId: 'b1' }, { id: 'r2', buyerId: 'b2' }] });
    expect(await svc.expireDue()).toBe(2);
    expect(prisma.quotation.updateMany.mock.calls[0][0].data).toEqual({ status: 'EXPIRED' });
    expect(outbox.enqueue).toHaveBeenCalledWith('request.expired', expect.anything(), expect.anything());
  });
  it('skips requests that were accepted while the job ran', async () => {
    expect(await setup({ due: [{ id: 'r1', buyerId: 'b1' }], claim: 0 }).svc.expireDue()).toBe(0);
  });
});

describe('RoutingService', () => {
  function routing(maxProviders = 10, request: any = {}) {
    const s = setup({
      request: {
        id: 'r1',
        buyerId: 'b1',
        status: 'OPEN',
        quantity: 10,
        categoryId: 'c',
        destinationCountry: 'KE',
        ...request,
      },
    });
    s.config.get.mockResolvedValue({ max: maxProviders });
    const bus: any = { on: jest.fn() };
    return {
      svc: new RoutingService(s.prisma, bus, s.config, s.svc),
      prisma: s.prisma,
    };
  }

  it('does nothing for requests that are not open', async () => {
    const { svc, prisma } = routing();
    prisma.sourcingRequest.findUnique.mockResolvedValue({
      id: 'r1',
      status: 'CANCELLED',
    });

    expect(await svc.route('r1')).toBe(0);
    expect(prisma.requestRecipient.createMany).not.toHaveBeenCalled();
  });

  it('loads KYC cases in latest-version order', async () => {
    const { svc, prisma } = routing();
    await svc.route('r1');

    expect(prisma.kycCase.findMany.mock.calls[0][0]).toMatchObject({
      orderBy: [{ userId: 'asc' }, { version: 'desc' }],
      include: { documents: { select: { expiryDate: true } } },
    });
  });

  it('only queries available providers and matches supplier destination coverage', async () => {
    const { svc, prisma } = routing();
    await svc.route('r1');

    const where = prisma.user.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
  status: 'ACTIVE',
  role: { in: ['AGENT', 'SUPPLIER'] },
  profile: {
    is: {
      availability: 'AVAILABLE',
      categories: {
        some: { categoryId: 'c' },
      },
    },
  },
  OR: [
    { role: 'AGENT' },
    {
      role: 'SUPPLIER',
      profile: {
        is: {
          deliveryCountries: { has: 'KE' },
        },
      },
    },
  ],
});
  });

  it('ranks providers by reputation, then average response time, with no-history providers last', async () => {
  const { svc, prisma } = routing(10);

  const providerIds = ['p1', 'p2', 'p3', 'p4'];

  prisma.user.findMany.mockResolvedValue(
    providerIds.map((id) => ({ id })),
  );

  prisma.kycCase.findMany.mockResolvedValue(
    providerIds.map((userId, index) => ({
      userId,
      version: 1,
      status: 'APPROVED',
      documents: [],
    })),
  );

  prisma.reputation.findMany.mockResolvedValue([
    { userId: 'p1', score: 500 },
    { userId: 'p2', score: 500 },
    { userId: 'p3', score: 600 },
    { userId: 'p4', score: 500 },
  ]);

  const routedAt = new Date('2026-01-01T10:00:00.000Z');

  prisma.requestRecipient.findMany.mockResolvedValue([
    { providerId: 'p1', requestId: 'old1', routedAt },
    { providerId: 'p2', requestId: 'old2', routedAt },
    { providerId: 'p3', requestId: 'old3', routedAt },
  ]);

  prisma.quotation.findMany.mockResolvedValue([
    {
      providerId: 'p1',
      requestId: 'old1',
      createdAt: new Date('2026-01-01T11:00:00.000Z'),
    },
    {
      providerId: 'p2',
      requestId: 'old2',
      createdAt: new Date('2026-01-01T10:10:00.000Z'),
    },
    {
      providerId: 'p3',
      requestId: 'old3',
      createdAt: new Date('2026-01-01T10:30:00.000Z'),
    },
  ]);

  await svc.route('r1');

  const selected = prisma.requestRecipient.createMany.mock.calls[0][0].data;

  expect(selected.map((item: any) => item.providerId)).toEqual([
    'p3',
    'p2',
    'p1',
    'p4',
  ]);
});

  it('applies the retail provider cap even when configuration is higher', async () => {
  const { svc, prisma } = routing(20);

  const ids = Array.from({ length: 8 }, (_, i) => `p${i + 1}`);

  prisma.user.findMany.mockResolvedValue(ids.map((id) => ({ id })));
  prisma.kycCase.findMany.mockResolvedValue(
    ids.map((userId) => ({
      userId,
      version: 1,
      status: 'APPROVED',
      documents: [],
    })),
  );

  await svc.route('r1');

  const selected = prisma.requestRecipient.createMany.mock.calls[0][0].data;

  expect(selected).toHaveLength(5);
});

it('applies the wholesale provider cap even when configuration is higher', async () => {
  const { svc, prisma } = routing(20, { quantity: 100 });

  const ids = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);

  prisma.user.findMany.mockResolvedValue(ids.map((id) => ({ id })));
  prisma.kycCase.findMany.mockResolvedValue(
    ids.map((userId) => ({
      userId,
      version: 1,
      status: 'APPROVED',
      documents: [],
    })),
  );

  await svc.route('r1');

  const selected = prisma.requestRecipient.createMany.mock.calls[0][0].data;

  expect(selected).toHaveLength(10);
});
});
//   function routing(maxProviders = 10) {
//     const s = setup({ request: { id: 'r1', buyerId: 'b1', status: 'OPEN' } });
//     s.config.get.mockResolvedValue({ max: maxProviders });
//     const bus: any = { on: jest.fn() };
//     return { svc: new RoutingService(s.prisma, bus, s.config, s.svc), prisma: s.prisma };
//   }
//   it('routes only to the approved candidates the query returned, best availability first', async () => {
//     const { svc, prisma } = routing(1);
//     await svc.route('r1');
//     const data = prisma.requestRecipient.createMany.mock.calls[0][0];
//     expect(data.data).toHaveLength(1);
//     expect(data.skipDuplicates).toBe(true);
//     expect(prisma.user.findMany.mock.calls[0][0].where).toMatchObject({ id: { in: ['p1', 'p2'] }, status: 'ACTIVE', role: { in: ['AGENT', 'SUPPLIER'] } });
//     expect(data.data[0].providerId).not.toBe('p2'); // BUSY ranks behind AVAILABLE
//   });
//   it('does nothing for requests that are not open', async () => {
//     const { svc, prisma } = routing();
//     prisma.sourcingRequest.findUnique.mockResolvedValue({ id: 'r1', status: 'CANCELLED' });
//     expect(await svc.route('r1')).toBe(0);
//     expect(prisma.requestRecipient.createMany).not.toHaveBeenCalled();
//   });
// });
