import { jest } from '@jest/globals';
import { RequestsService } from './requests.service';
import { RoutingService } from './routing.service';

type Fn = (...a: any[]) => Promise<any>;

describe('a request started from a listing (FR-CAT-04)', () => {
  function validation(listing: any) {
    const prisma: any = {
      currency: { findFirst: jest.fn<Fn>().mockResolvedValue({ code: 'USD' }) },
      country: { findFirst: jest.fn<Fn>().mockResolvedValue({ code: 'KE' }) },
      category: { findFirst: jest.fn<Fn>().mockResolvedValue({ id: 'c' }) },
      listing: { findFirst: jest.fn<Fn>().mockResolvedValue(listing) },
      sourcingRequest: { create: jest.fn<Fn>().mockImplementation(async (a: any) => a.data) },
    };
    return { svc: new RequestsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any), prisma };
  }
  const base = { title: 'LED lanterns', description: 'Two hundred lanterns please', quantity: 200, currency: 'USD', destinationCountry: 'KE' };

  it('keeps the link on the request', async () => {
    const { svc, prisma } = validation({ id: 'l1' });
    await svc.create('b1', 'BUYER_INDIVIDUAL', { ...base, listingId: 'l1' });
    expect(prisma.sourcingRequest.create.mock.calls[0][0].data.listingId).toBe('l1');
    expect(prisma.listing.findFirst.mock.calls[0][0].where).toEqual({ id: 'l1', status: 'PUBLISHED' });
  });

  it('refuses a listing that is not published', async () => {
    await expect(validation(null).svc.create('b1', 'BUYER_INDIVIDUAL', { ...base, listingId: 'gone' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('needs no listing at all', async () => {
    const { svc, prisma } = validation(null);
    await svc.create('b1', 'BUYER_INDIVIDUAL', base);
    expect(prisma.listing.findFirst).not.toHaveBeenCalled();
  });

  describe('routing', () => {
    function routing(o: { supplierApproved: boolean; alreadyChosen?: boolean }) {
      const prisma: any = {
        sourcingRequest: { findUnique: jest.fn<Fn>().mockResolvedValue({ id: 'r1', status: 'OPEN', listingId: 'l1' }) },
        kycCase: {
  findMany: jest.fn<Fn>().mockResolvedValue(
    (o.supplierApproved ? ['sup', 'p2'] : ['p2']).map((userId) => ({
      userId,
      status: 'APPROVED',
      documents: [],
    })),
  ),
},
        user: {
          findMany: jest.fn<Fn>().mockResolvedValue([...(o.alreadyChosen ? [{ id: 'sup', profile: { availability: 'AVAILABLE' } }] : []), { id: 'p2', profile: { availability: 'AVAILABLE' } }]),
          findFirst: jest.fn<Fn>().mockResolvedValue({ id: 'sup' }),
        },
        listing: { findUnique: jest.fn<Fn>().mockResolvedValue({ supplierId: 'sup' }) },
reputation: { findMany: jest.fn<Fn>().mockResolvedValue([]) },
requestRecipient: {
  findMany: jest.fn<Fn>().mockResolvedValue([]),
  createMany: jest.fn<Fn>().mockResolvedValue({ count: 2 }),
},
quotation: { findMany: jest.fn<Fn>().mockResolvedValue([]) },
      };
      const svc = new RoutingService(prisma, { on: jest.fn() } as any, { get: jest.fn<Fn>().mockResolvedValue({ max: 10 }) } as any, {} as any);
      return { svc, prisma };
    }
    const routed = (prisma: any) => prisma.requestRecipient.createMany.mock.calls[0][0].data.map((d: any) => d.providerId).sort();

    it('always reaches the listing supplier, even if they were not among the chosen', async () => {
      const { svc, prisma } = routing({ supplierApproved: true });
      await svc.route('r1');
      expect(routed(prisma)).toEqual(['p2', 'sup']);
    });

    it('does not add them twice', async () => {
      const { svc, prisma } = routing({ supplierApproved: true, alreadyChosen: true });
      await svc.route('r1');
      expect(routed(prisma)).toEqual(['p2', 'sup']);
    });

    it('never adds a supplier who is not approved', async () => {
      const { svc, prisma } = routing({ supplierApproved: false });
      await svc.route('r1');
      expect(routed(prisma)).toEqual(['p2']);
    });
  });
});
