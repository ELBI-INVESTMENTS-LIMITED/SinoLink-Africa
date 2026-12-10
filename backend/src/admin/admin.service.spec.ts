import { jest } from '@jest/globals';
import { AdminService } from './admin.service';

const mk = (target: { role: string; status: string } | null) => {
  const tx = { user: { update: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue({}), count: jest.fn<(...a: any[]) => Promise<number>>().mockResolvedValue(1) }, session: { updateMany: jest.fn() } };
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

describe('AdminService.setRole', () => {
  const asSuper = { id: 'a', role: 'ADMIN_SUPER' };
  const dto = { role: 'ADMIN_FINANCE' as const, reason: 'moved to finance' };

  it('refuses to change your own role', async () => {
    await expect(mk(null).svc.setRole(asSuper, 'a', dto)).rejects.toMatchObject({ code: 'SELF_CHANGE' });
  });
  it('is for administrator accounts only', async () => {
    await expect(mk({ role: 'BUYER_INDIVIDUAL', status: 'ACTIVE' }).svc.setRole(asSuper, 't', dto)).rejects.toMatchObject({ code: 'NOT_AN_ADMIN' });
  });
  it('changes the role, ends the sessions and audits it with the reason', async () => {
    const { svc, tx, audit } = mk({ role: 'ADMIN_SUPPORT', status: 'ACTIVE' });
    await svc.setRole(asSuper, 't', dto);
    expect(tx.user.update.mock.calls[0][0]).toMatchObject({ where: { id: 't' }, data: { role: 'ADMIN_FINANCE' } });
    expect(tx.session.updateMany).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'ADMIN_ROLE_CHANGED', before: { role: 'ADMIN_SUPPORT' }, after: { role: 'ADMIN_FINANCE', reason: 'moved to finance' } }), tx);
  });
  it('does nothing when the role is already that one', async () => {
    const { svc, tx } = mk({ role: 'ADMIN_FINANCE', status: 'ACTIVE' });
    await svc.setRole(asSuper, 't', dto);
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('will not move the last active Super Administrator', async () => {
    const { svc, tx } = mk({ role: 'ADMIN_SUPER', status: 'ACTIVE' });
    tx.user.count.mockResolvedValue(0);
    await expect(svc.setRole(asSuper, 't', dto)).rejects.toMatchObject({ code: 'LAST_SUPER_ADMIN' });
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('moves a Super Administrator when another one remains', async () => {
    const { svc, tx } = mk({ role: 'ADMIN_SUPER', status: 'ACTIVE' });
    await svc.setRole(asSuper, 't', dto);
    expect(tx.user.update).toHaveBeenCalled();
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

describe('AdminService templates (FR-NOT-06)', () => {
  function mkT(existing: any = {}) {
    const store = { get: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(existing), invalidate: jest.fn() };
    const tx = { configSetting: { findUnique: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(null), create: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue({}), update: jest.fn() } };
    const prisma: any = { $transaction: (fn: (t: unknown) => unknown) => fn(tx) };
    const svc = new AdminService(prisma, { record: jest.fn() } as any, store as any, { enqueue: jest.fn() } as any);
    return { svc, tx };
  }
  const actor = { id: 'a', role: 'ADMIN_SUPER' };
  it('saves reworded text in the config store and lists it as custom', async () => {
    const { svc, tx } = mkT();
    await svc.setTemplate(actor, { type: 'order.shipped', audience: 'BUYER', locale: 'en', title: '  On its way ', body: 'Left the warehouse.' });
    expect(tx.configSetting.create.mock.calls[0][0].data.value).toEqual({ 'order.shipped': { BUYER: { en: { title: 'On its way', body: 'Left the warehouse.' } } } });
    const listed = await mkT({ 'order.shipped': { BUYER: { en: { title: 'On its way', body: 'x' } } } }).svc.listTemplates();
    expect(listed.find((t) => t.type === 'order.shipped' && t.audience === 'BUYER' && t.locale === 'en')).toMatchObject({ title: 'On its way', custom: true });
    expect(listed.find((t) => t.type === 'order.shipped' && t.audience === 'BUYER' && t.locale === 'zh')!.custom).toBe(false);
  });
  it('puts the original back, and refuses unknown messages and empty text', async () => {
    const { svc, tx } = mkT({ 'order.shipped': { BUYER: { en: { title: 'a', body: 'b' } } } });
    await svc.setTemplate(actor, { type: 'order.shipped', audience: 'BUYER', locale: 'en', reset: true } as any);
    expect(tx.configSetting.create.mock.calls[0][0].data.value['order.shipped'].BUYER).toEqual({});
    await expect(svc.setTemplate(actor, { type: 'nope', audience: 'BUYER', locale: 'en', title: 'a', body: 'b' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(svc.setTemplate(actor, { type: 'order.shipped', audience: 'BUYER', locale: 'en', title: ' ', body: 'b' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('AdminService.retentionReport (FR-ADM-09, FR-AUD-05)', () => {
  it('defaults to seven years, counts what is past it, and says nothing is deleted automatically', async () => {
    const c = (n: number) => jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(n);
    const prisma: any = { auditLog: { count: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValueOnce(100).mockResolvedValueOnce(4) }, order: { count: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValueOnce(50).mockResolvedValueOnce(2) }, ledgerEntry: { count: c(9) } };
    const svc = new AdminService(prisma, { record: jest.fn() } as any, { get: jest.fn<(...a: any[]) => Promise<any>>().mockImplementation(async (_k: string, d: any) => d), invalidate: jest.fn() } as any, { enqueue: jest.fn() } as any);
    const r = await svc.retentionReport();
    expect(r.policy).toMatchObject({ auditYears: 7, transactionYears: 7, deletesAutomatically: false });
    expect(r).toMatchObject({ audit: { total: 100, pastRetention: 4 }, orders: { total: 50, finishedPastRetention: 2 }, ledger: { pastRetention: 9 } });
    const cutoff = prisma.auditLog.count.mock.calls[1][0].where.ts.lt as Date;
    expect(new Date().getUTCFullYear() - cutoff.getUTCFullYear()).toBe(7);
  });
});

describe('AdminService.resetMfa', () => {
  const asSuper = { id: 'a', role: 'ADMIN_SUPER' };
  it('refuses to reset your own authenticator', async () => {
    await expect(mk(null).svc.resetMfa(asSuper, 'a', 'lost phone')).rejects.toMatchObject({ code: 'SELF_CHANGE' });
  });
  it('is for administrator accounts only', async () => {
    await expect(mk({ role: 'BUYER_INDIVIDUAL', status: 'ACTIVE' }).svc.resetMfa(asSuper, 't', 'lost phone')).rejects.toMatchObject({ code: 'NOT_AN_ADMIN' });
  });
  it('clears the authenticator, ends the sessions and audits it with the reason', async () => {
    const { svc, tx, audit } = mk({ role: 'ADMIN_FINANCE', status: 'ACTIVE' });
    await svc.resetMfa(asSuper, 't', 'lost phone');
    expect(tx.user.update.mock.calls[0][0]).toMatchObject({ where: { id: 't' }, data: { totpSecret: null, totpEnabledAt: null } });
    expect(tx.session.updateMany).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'ADMIN_MFA_RESET', after: { mfaEnabled: false, reason: 'lost phone' } }), tx);
  });
});

describe('AdminService.simulateFee', () => {
  const fn = <T,>(v: T) => jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(v);
  const withConfig = (cfg: Record<string, unknown>) =>
    new AdminService({} as any, {} as any, { get: jest.fn<(...a: any[]) => Promise<any>>().mockImplementation(async (k: string, fb: unknown) => (k in cfg ? cfg[k] : fb)) } as any, {} as any);

  it('falls back to 3% when nothing is configured', async () => {
    const r = await withConfig({}).simulateFee({ subtotalMinor: '100000' });
    expect(r).toMatchObject({ source: 'default', bps: 300, feeMinor: '3000', totalMinor: '103000' });
  });
  it('uses the base rule, with its floor and cap', async () => {
    const svc = withConfig({ 'fee.quotation': { bps: 100, minMinor: 2000, maxMinor: 5000 } });
    expect((await svc.simulateFee({ subtotalMinor: '100000' })).feeMinor).toBe('2000');
    expect((await svc.simulateFee({ subtotalMinor: '900000' })).feeMinor).toBe('5000');
    expect((await svc.simulateFee({ subtotalMinor: '300000' })).source).toBe('base');
  });
  it('prefers a tier for the category over the base rule', async () => {
    const svc = withConfig({ 'fee.quotation': { bps: 300 }, 'fee.tiers': { tiers: [{ categoryId: 'c1', bps: 150 }] } });
    expect(await svc.simulateFee({ subtotalMinor: '100000', categoryId: 'c1' })).toMatchObject({ source: 'tier', bps: 150, feeMinor: '1500' });
    expect(await svc.simulateFee({ subtotalMinor: '100000', categoryId: 'other' })).toMatchObject({ source: 'base', bps: 300 });
  });
});

describe('AdminService.metrics paid value', () => {
  it('sums the value paid per currency and never across currencies', async () => {
    const n = (v: number) => jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue(v);
    const prisma: any = {
      user: { groupBy: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue([]), count: n(0), findMany: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue([]) },
      outboxEvent: { count: n(0) },
      kycCase: { findMany: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue([]), count: n(0) },
      sourcingRequest: { count: n(0) },
      payment: { count: n(0) },
      dispute: { count: n(0) },
      opsException: { count: n(0) },
      order: {
        count: n(0),
        findMany: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValueOnce([{ createdAt: new Date() }, { createdAt: new Date() }]).mockResolvedValueOnce([{ paidAt: new Date() }]),
        groupBy: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue([
          { buyerCurrency: 'KES', _sum: { buyerTotalMinor: 2_500_000n }, _count: { _all: 1 } },
          { buyerCurrency: 'USD', _sum: { buyerTotalMinor: 123_456n }, _count: { _all: 3 } },
        ]),
      },
    };
    const svc = new AdminService(prisma, {} as any, {} as any, {} as any);
    const m = await svc.metrics();
    expect(m.paidValue).toEqual([
      { currency: 'USD', totalMinor: '123456', orders: 3 },
      { currency: 'KES', totalMinor: '2500000', orders: 1 },
    ]);
    expect(m.daily).toHaveLength(7);
    expect(m.daily[0]).not.toHaveProperty('gmv');
    expect(m.daily.reduce((n, d) => n + d.orders, 0)).toBe(2);
    expect(m.daily.reduce((n, d) => n + d.paid, 0)).toBe(1);
  });
});
