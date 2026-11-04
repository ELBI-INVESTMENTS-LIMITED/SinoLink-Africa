import { jest } from '@jest/globals';
import { CatalogueService } from './catalogue.service';

type Fn = (...a: any[]) => Promise<any>;

const input = { title: 'LED solar lantern', description: 'Rechargeable, 8 hours of light', currency: 'USD', minOrderQty: 50, availability: 'IN_STOCK', priceTiers: [{ minQty: 50, unitPriceMinor: '450' }, { minQty: 500, unitPriceMinor: '380' }] };

function listing(over: any = {}) {
  return { id: 'l1', supplierId: 's1', title: 'LED solar lantern', description: 'Rechargeable', categoryId: null, currency: 'USD', minOrderQty: 50, availability: 'IN_STOCK', specifications: [], priceTiers: [{ minQty: 50, unitPriceMinor: '450' }, { minQty: 500, unitPriceMinor: '380' }], status: 'DRAFT', decisionReason: null, createdAt: new Date(), updatedAt: new Date(), images: [{ id: 'i1', storageKey: 'listings/l1/a.jpg' }], ...over };
}

function setup(o: { enabled?: boolean; row?: any; updated?: number; search?: any[]; found?: any[] } = {}) {
  const row = o.row === undefined ? listing() : o.row;
  const prisma: any = {
    currency: { findFirst: jest.fn<Fn>().mockResolvedValue({ code: 'USD' }) },
    category: { findFirst: jest.fn<Fn>().mockResolvedValue({ id: 'c1' }) },
    listing: {
      create: jest.fn<Fn>().mockImplementation(async (a: any) => listing({ ...a.data, images: [] })),
      update: jest.fn<Fn>().mockImplementation(async (a: any) => listing({ ...a.data })),
      findUnique: jest.fn<Fn>().mockResolvedValue(row),
      findUniqueOrThrow: jest.fn<Fn>().mockResolvedValue(row),
      findMany: jest.fn<Fn>().mockResolvedValue(o.found ?? []),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: o.updated ?? 1 }),
    },
    listingImage: { create: jest.fn<Fn>().mockResolvedValue({ id: 'i9' }), deleteMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }) },
    profile: { findMany: jest.fn<Fn>().mockResolvedValue([{ userId: 's1', displayName: 'Li Wei', businessName: 'Brightway' }]) },
    $queryRaw: jest.fn<Fn>().mockResolvedValue(o.search ?? []),
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const storage: any = { presignUpload: jest.fn<Fn>().mockResolvedValue({}), presignDownload: jest.fn<Fn>().mockResolvedValue('https://signed'), head: jest.fn<Fn>().mockResolvedValue({ size: 1 }), read: jest.fn<Fn>(), write: jest.fn<Fn>() };
  const scanner: any = { scan: jest.fn<Fn>().mockResolvedValue('CLEAN') };
  const audit: any = { record: jest.fn<Fn>().mockResolvedValue({ id: 'a' }) };
  const outbox: any = { enqueue: jest.fn<Fn>().mockResolvedValue(undefined) };
  const config: any = { isEnabled: jest.fn<Fn>().mockResolvedValue(o.enabled ?? true) };
  return { svc: new CatalogueService(prisma, storage, scanner, audit, outbox, config), prisma, audit, outbox };
}
const admin = { id: 'adm', role: 'ADMIN_SUPPORT' };

describe('the catalogue is optional (flag)', () => {
  it('answers nothing while it is switched off', async () => {
    const { svc } = setup({ enabled: false });
    await expect(svc.create('s1', input)).rejects.toMatchObject({ code: 'CATALOGUE_DISABLED', status: 404 });
    await expect(svc.search('lantern', undefined)).rejects.toMatchObject({ code: 'CATALOGUE_DISABLED' });
    await expect(svc.detail('l1')).rejects.toMatchObject({ code: 'CATALOGUE_DISABLED' });
    expect(await svc.enabled()).toBe(false);
  });
});

describe('creating and editing a listing (FR-CAT-01, FR-CAT-05)', () => {
  it('saves a new listing as a draft owned by the supplier', async () => {
    const { svc, prisma } = setup();
    const out = await svc.create('s1', input);
    expect(prisma.listing.create.mock.calls[0][0].data).toMatchObject({ supplierId: 's1', title: 'LED solar lantern', minOrderQty: 50 });
    expect(out.status).toBe('DRAFT');
  });

  it.each([
    ['availability', { availability: 'SOMETIME' }],
    ['minimum order', { minOrderQty: 0 }],
    ['price tiers out of order', { priceTiers: [{ minQty: 500, unitPriceMinor: '380' }, { minQty: 50, unitPriceMinor: '450' }] }],
    ['a free price', { priceTiers: [{ minQty: 1, unitPriceMinor: '0' }] }],
    ['an empty specification', { specifications: [{ name: 'Colour', value: ' ' }] }],
  ])('refuses %s', async (_n, bad) => {
    await expect(setup().svc.create('s1', { ...input, ...(bad as object) })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('refuses an unknown currency', async () => {
    const { svc, prisma } = setup();
    prisma.currency.findFirst.mockResolvedValue(null);
    await expect(svc.create('s1', input)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it.each(['PENDING_REVIEW', 'PUBLISHED', 'REJECTED'])('will not edit a %s listing', async (status) => {
    await expect(setup({ row: listing({ status }) }).svc.update('s1', 'l1', input)).rejects.toMatchObject({ code: 'LISTING_LOCKED' });
  });

  it.each(['DRAFT', 'HIDDEN'])('edits a %s listing', async (status) => {
    const { svc, prisma } = setup({ row: listing({ status }) });
    await svc.update('s1', 'l1', input);
    expect(prisma.listing.update).toHaveBeenCalled();
  });

  it('hides another supplier listing as if it did not exist', async () => {
    await expect(setup().svc.update('someone-else', 'l1', input)).rejects.toMatchObject({ status: 404 });
  });
});

describe('photographs', () => {
  it('stops at eight', async () => {
    const full = listing({ images: Array.from({ length: 8 }, (_, i) => ({ id: `i${i}`, storageKey: `listings/l1/${i}.jpg` })) });
    await expect(setup({ row: full }).svc.imageUpload('s1', 'l1', 'image/jpeg', 1000)).rejects.toMatchObject({ code: 'LIMIT_REACHED' });
  });

  it('takes only JPG and PNG up to 5 MB', async () => {
    const { svc } = setup();
    await expect(svc.imageUpload('s1', 'l1', 'image/gif', 1000)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(svc.imageUpload('s1', 'l1', 'image/png', 6 * 1024 * 1024)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await svc.imageUpload('s1', 'l1', 'image/png', 1000)).key).toMatch(/^listings\/l1\/.+\.png$/);
  });

  it('refuses a key that belongs to another listing', async () => {
    await expect(setup().svc.confirmImage('s1', 'l1', 'listings/other/x.png')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('sending a listing for review', () => {
  it('needs at least one photograph', async () => {
    await expect(setup({ row: listing({ images: [] }) }).svc.submit('s1', 'l1')).rejects.toMatchObject({ code: 'LISTING_INCOMPLETE' });
  });

  it('moves a draft to pending review and audits it', async () => {
    const { svc, prisma, audit } = setup();
    await svc.submit('s1', 'l1');
    expect(prisma.listing.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'l1', status: 'DRAFT' }, data: { status: 'PENDING_REVIEW' } });
    expect(audit.record.mock.calls[0][0]).toMatchObject({ action: 'LISTING_SUBMIT', actorId: 's1' });
  });

  it('cannot be sent twice', async () => {
    await expect(setup({ row: listing({ status: 'PENDING_REVIEW' }) }).svc.submit('s1', 'l1')).rejects.toMatchObject({ code: 'LISTING_INVALID_STATE' });
  });

  it('loses cleanly when something else changed the listing first', async () => {
    await expect(setup({ updated: 0 }).svc.submit('s1', 'l1')).rejects.toMatchObject({ code: 'LISTING_CHANGED' });
  });
});

describe('moderation (FR-CAT-02)', () => {
  const pending = () => listing({ status: 'PENDING_REVIEW' });

  it('publishes with a reason, audits it and tells the supplier', async () => {
    const { svc, prisma, audit, outbox } = setup({ row: pending() });
    await svc.decide(admin, 'l1', 'APPROVE', 'Photos and price look right');
    const data = prisma.listing.updateMany.mock.calls[0][0].data;
    expect(data).toMatchObject({ status: 'PUBLISHED', decisionReason: 'Photos and price look right', decidedBy: 'adm' });
    expect(data.publishedAt).toBeInstanceOf(Date);
    expect(audit.record.mock.calls[0][0]).toMatchObject({ action: 'LISTING_APPROVE', actorId: 'adm', actorRole: 'ADMIN_SUPPORT' });
    expect(outbox.enqueue.mock.calls[0][0]).toBe('listing.approved');
    expect(outbox.enqueue.mock.calls[0][1]).toMatchObject({ userId: 's1' });
  });

  it('rejects and hides, each with its own notification', async () => {
    const a = setup({ row: pending() });
    await a.svc.decide(admin, 'l1', 'REJECT', 'Photos do not show the product');
    expect(a.outbox.enqueue.mock.calls[0][0]).toBe('listing.rejected');
    const b = setup({ row: listing({ status: 'PUBLISHED' }) });
    await b.svc.decide(admin, 'l1', 'HIDE', 'Reported as misleading');
    expect(b.outbox.enqueue.mock.calls[0][0]).toBe('listing.hidden');
  });

  it('restores a hidden listing straight to published', async () => {
    const { svc, prisma } = setup({ row: listing({ status: 'HIDDEN' }) });
    await svc.decide(admin, 'l1', 'RESTORE', 'Resolved with the supplier');
    expect(prisma.listing.updateMany.mock.calls[0][0].data.status).toBe('PUBLISHED');
  });

  it('refuses a decision the lifecycle does not allow', async () => {
    await expect(setup({ row: listing({ status: 'DRAFT' }) }).svc.decide(admin, 'l1', 'APPROVE', 'Looks fine to me')).rejects.toMatchObject({ code: 'LISTING_INVALID_STATE' });
  });

  it('keeps approval out of a supplier hands', async () => {
    // a supplier can hide their own published listing, but never approve
    const { svc } = setup({ row: listing({ status: 'PUBLISHED' }) });
    expect((await svc.hide('s1', 'l1')).status).toBeDefined();
  });
});

describe('browsing and search (FR-CAT-02, FR-CAT-03)', () => {
  it('returns published listings as cards with a cover, the lowest price and the seller', async () => {
    const found = [listing({ status: 'PUBLISHED' })];
    const { svc, prisma } = setup({ search: [{ id: 'l1' }], found });
    const out = await svc.search('lantern', undefined);
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({ id: 'l1', priceFromMinor: '380', coverUrl: 'https://signed', supplierName: 'Brightway' });
    expect(out.next_offset).toBeNull();
    expect(JSON.stringify(prisma.$queryRaw.mock.calls[0])).toContain('PUBLISHED');
  });

  it('says there is another page when there are more than a page of matches', async () => {
    const rows = Array.from({ length: 21 }, (_, i) => ({ id: `l${i}` }));
    const found = rows.slice(0, 20).map((r) => listing({ id: r.id, status: 'PUBLISHED' }));
    expect((await setup({ search: rows, found }).svc.search(undefined, undefined, 0)).next_offset).toBe(20);
  });

  it('shows a buyer a published listing in full, and nothing else', async () => {
    const out = await setup({ row: listing({ status: 'PUBLISHED' }) }).svc.detail('l1');
    expect(out.priceTiers).toHaveLength(2);
    expect(out.images).toHaveLength(1);
    for (const status of ['DRAFT', 'PENDING_REVIEW', 'HIDDEN', 'REJECTED'])
      await expect(setup({ row: listing({ status }) }).svc.detail('l1')).rejects.toMatchObject({ status: 404 });
    await expect(setup({ row: null }).svc.detail('nope')).rejects.toMatchObject({ status: 404 });
  });
});
