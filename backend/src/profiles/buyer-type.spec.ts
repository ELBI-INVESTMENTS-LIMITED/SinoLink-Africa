import { jest } from '@jest/globals';
import { ProfilesService } from './profiles.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(o: { role?: string; orders?: number; profile?: any } = {}) {
  const prisma: any = {
    user: { findUnique: jest.fn<Fn>().mockResolvedValue({ id: 'u1', role: o.role ?? 'BUYER_INDIVIDUAL' }), update: jest.fn<Fn>().mockResolvedValue({}) },
    order: { count: jest.fn<Fn>().mockResolvedValue(o.orders ?? 0) },
    profile: { findUnique: jest.fn<Fn>().mockResolvedValue(o.profile === undefined ? { userId: 'u1', businessName: null, taxId: null } : o.profile), update: jest.fn<Fn>().mockResolvedValue({}) },
    sourcingRequest: { updateMany: jest.fn<Fn>().mockResolvedValue({ count: 0 }) },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const audit: any = { record: jest.fn<Fn>().mockResolvedValue({ id: 'a' }) };
  return { svc: new ProfilesService(prisma, {} as any, {} as any, audit), prisma, audit };
}

describe('changing buyer type (FR-PRF-02)', () => {
  it('lets an individual become a business before any order, and records it', async () => {
    const { svc, prisma, audit } = setup();
    expect(await svc.setBuyerType('u1', 'BUYER_BUSINESS', { businessName: 'Otieno Traders' })).toEqual({ type: 'BUYER_BUSINESS' });
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { role: 'BUYER_BUSINESS' } });
    expect(prisma.profile.update.mock.calls[0][0].data).toEqual({ businessName: 'Otieno Traders' });
    expect(audit.record.mock.calls[0][0]).toMatchObject({ action: 'BUYER_TYPE_CHANGED', actorId: 'u1', before: { type: 'BUYER_INDIVIDUAL' }, after: { type: 'BUYER_BUSINESS' } });
  });

  it('asks for the business name when there is none on file', async () => {
    const { svc, prisma } = setup();
    await expect(svc.setBuyerType('u1', 'BUYER_BUSINESS')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('reuses the business name already on the profile', async () => {
    const { svc, prisma } = setup({ profile: { userId: 'u1', businessName: 'Old Co', taxId: 'T123' } });
    await svc.setBuyerType('u1', 'BUYER_BUSINESS');
    expect(prisma.profile.update.mock.calls[0][0].data).toEqual({ businessName: 'Old Co' });
  });

  it('going back to individual clears business details and bulk-order fields on drafts', async () => {
    const { svc, prisma } = setup({ role: 'BUYER_BUSINESS', profile: { userId: 'u1', businessName: 'Old Co', taxId: 'T123' } });
    await svc.setBuyerType('u1', 'BUYER_INDIVIDUAL');
    expect(prisma.profile.update.mock.calls[0][0].data).toEqual({ businessName: null, taxId: null });
    expect(prisma.sourcingRequest.updateMany.mock.calls[0][0]).toMatchObject({
      where: { buyerId: 'u1', status: 'DRAFT' },
      data: { qualityRequirements: null, targetUnitPriceMinor: null, packagingRequirements: null, tradeTerms: null },
    });
  });

  it('is locked once the buyer has an order', async () => {
    const { svc, prisma } = setup({ orders: 1 });
    await expect(svc.setBuyerType('u1', 'BUYER_BUSINESS', { businessName: 'X Ltd' })).rejects.toMatchObject({ code: 'BUYER_TYPE_LOCKED', status: 409 });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('lets an administrator change it after an order, under their own name', async () => {
    const { svc, prisma, audit } = setup({ orders: 3 });
    await svc.setBuyerType('u1', 'BUYER_BUSINESS', { businessName: 'X Ltd', admin: { id: 'adm', role: 'ADMIN_SUPPORT' } });
    expect(prisma.order.count).not.toHaveBeenCalled();
    expect(prisma.user.update).toHaveBeenCalled();
    expect(audit.record.mock.calls[0][0]).toMatchObject({ actorId: 'adm', actorRole: 'ADMIN_SUPPORT' });
  });

  it('does nothing when the type is already the one asked for', async () => {
    const { svc, prisma } = setup();
    expect(await svc.setBuyerType('u1', 'BUYER_INDIVIDUAL')).toEqual({ type: 'BUYER_INDIVIDUAL' });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('refuses anyone who is not a buyer', async () => {
    const { svc } = setup({ role: 'SUPPLIER' });
    await expect(svc.setBuyerType('u1', 'BUYER_BUSINESS', { businessName: 'X' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
