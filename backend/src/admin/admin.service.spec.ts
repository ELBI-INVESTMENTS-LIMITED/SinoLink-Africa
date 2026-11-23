import { jest } from '@jest/globals';
import { AdminService } from './admin.service';

const mk = (target: { role: string; status: string } | null) => {
  const tx = { user: { update: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue({}) }, session: { updateMany: jest.fn() } };
  const prisma: any = {
    user: { findUnique: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(target && { id: 't', ...target }) },
    $transaction: (fn: (t: unknown) => unknown) => fn(tx),
  };
  const audit: any = { record: jest.fn() };
  return { svc: new AdminService(prisma, audit, { invalidate: jest.fn() } as any, { enqueue: jest.fn() } as any), tx, audit };
};
const dto = { status: 'SUSPENDED' as const, reason: 'fraud report' };

describe('AdminService.setStatus', () => {
  it('refuses to change your own account', async () => {
    await expect(mk(null).svc.setStatus({ id: 'a', role: 'ADMIN_SUPER' }, 'a', dto)).rejects.toMatchObject({ code: 'SELF_CHANGE' });
  });

  it('only a super admin may change an admin account', async () => {
    const { svc } = mk({ role: 'ADMIN_FINANCE', status: 'ACTIVE' });
    await expect(svc.setStatus({ id: 'a', role: 'ADMIN_SUPPORT' }, 't', dto)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('suspension revokes sessions and writes an audit record with the reason', async () => {
    const { svc, tx, audit } = mk({ role: 'BUYER_INDIVIDUAL', status: 'ACTIVE' });
    await svc.setStatus({ id: 'a', role: 'ADMIN_SUPPORT' }, 't', dto);
    expect(tx.session.updateMany).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'USER_STATUS_CHANGED', after: { status: 'SUSPENDED', reason: 'fraud report' } }), tx);
  });
});

describe('AdminService.getOrder', () => {
  it('names the buyer and provider and shows only the destination country, never the street address', async () => {
    const order = { id: 'o1', requestId: 'r1', buyerId: 'b', providerId: 'p', status: 'PAID', shippingAddress: { line1: '1 Moi Ave', country: 'KE' }, history: [], shipment: null, disputes: [], payments: [] };
    const prisma: any = {
      order: { findUnique: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(order) },
      user: { findMany: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue([{ id: 'b', email: 'b@x.com', phone: null }, { id: 'p', email: null, phone: '+254700' }]) },
      sourcingRequest: { findMany: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue([{ id: 'r1', title: 'Lanterns' }]) },
    };
    const svc = new AdminService(prisma, {} as any, {} as any, {} as any);
    const got: any = await svc.getOrder('o1');
    expect(got).toMatchObject({ buyer: 'b@x.com', provider: '+254700', requestTitle: 'Lanterns', shipToCountry: 'KE' });
    expect(JSON.stringify(got)).not.toContain('Moi Ave');
  });

  it('says so when the order does not exist', async () => {
    const svc = new AdminService({ order: { findUnique: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(null) } } as any, {} as any, {} as any, {} as any);
    await expect(svc.getOrder('nope')).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
  });
});

describe('AdminService monitoring lists (FR-ADM-03)', () => {
  const fn = <T,>(v: T) => jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(v);
  const svc = (prisma: any) => new AdminService(prisma, { record: jest.fn() } as any, { invalidate: jest.fn() } as any, { enqueue: jest.fn() } as any);

  it('lists requests with the buyer name and quotation count, filtered by status', async () => {
    const prisma: any = {
      sourcingRequest: { findMany: fn([{ id: 'r1', title: 'Lanterns', status: 'OPEN', quantity: 200, destinationCountry: 'UG', buyerId: 'b1', createdAt: new Date(), _count: { quotations: 3 } }]) },
      profile: { findMany: fn([{ userId: 'b1', displayName: 'Amina' }]) },
    };
    const page = await svc(prisma).listRequests({ status: 'OPEN', limit: 20 } as any);
    expect(prisma.sourcingRequest.findMany.mock.calls[0][0].where).toEqual({ status: 'OPEN' });
    expect(page.items[0]).toMatchObject({ title: 'Lanterns', buyer: 'Amina', quotations: 3 });
    expect(page.items[0]).not.toHaveProperty('buyerId');
  });
  it('lists quotations and shipments with names, not contact details', async () => {
    const prisma: any = {
      quotation: { findMany: fn([{ id: 'q1', requestId: 'r1', providerId: 'p1', status: 'SUBMITTED', currentVersion: 2, createdAt: new Date(), request: { title: 'Lanterns' } }]) },
      shipment: { findMany: fn([{ id: 's1', orderId: 'o1', carrier: 'DHL', mode: 'AIR', trackingRef: 'X1', status: 'IN_TRANSIT', eta: null, logisticsPartnerId: 'l1', createdAt: new Date(), order: { reference: 'SLA-202611-000007' } }]) },
      profile: { findMany: fn([{ userId: 'p1', displayName: 'Shenzhen Solar' }, { userId: 'l1', displayName: 'Swift Freight' }]) },
    };
    const s = svc(prisma);
    expect((await s.listQuotations({ limit: 20 } as any)).items[0]).toMatchObject({ requestTitle: 'Lanterns', provider: 'Shenzhen Solar' });
    expect((await s.listShipments({ limit: 20 } as any)).items[0]).toMatchObject({ orderReference: 'SLA-202611-000007', partner: 'Swift Freight', status: 'IN_TRANSIT' });
  });
});
