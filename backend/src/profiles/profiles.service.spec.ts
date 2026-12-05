import { jest } from '@jest/globals';
import sharp from 'sharp';
import { ProfilesService } from './profiles.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(opts: { addresses?: any[]; user?: any; kyc?: any; head?: any; scan?: string; file?: Buffer; currency?: boolean } = {}) {
  const addrs = opts.addresses ?? [];
  const prisma: any = {
    country: { findFirst: jest.fn<Fn>().mockResolvedValue({ code: 'KE' }), count: jest.fn<Fn>().mockImplementation(async (a: any) => a.where.code.in.length) },
    currency: { findFirst: jest.fn<Fn>().mockResolvedValue(opts.currency === false ? null : { code: 'UGX' }) },
    city: { findMany: jest.fn<Fn>().mockResolvedValue([{ name: 'Kampala' }, { name: 'Entebbe' }]) },
    category: { findMany: jest.fn<Fn>().mockResolvedValue([{ id: 'c1', nameEn: 'Lighting', nameZh: '照明', parentId: null }]) },
    profile: {
      findUnique: jest.fn<Fn>().mockResolvedValue({ userId: 'u', avatarKey: null }),
      update: jest.fn<Fn>().mockImplementation(async (a: any) => ({ userId: 'u', avatarKey: null, ...a.data })),
      upsert: jest.fn<Fn>().mockImplementation(async (a: any) => ({ userId: 'u', avatarKey: null, ...a.create })),
    },
    user: { findFirst: jest.fn<Fn>().mockResolvedValue(opts.user ?? null) },
    reputation: { findUnique: jest.fn<Fn>().mockResolvedValue({ ratingCount: 4, score: 450, completed: 7 }) },
    kycCase: { findFirst: jest.fn<Fn>().mockResolvedValue(opts.kyc ?? null) },
    address: {
      count: jest.fn<Fn>().mockResolvedValue(addrs.length),
      updateMany: jest.fn<Fn>().mockResolvedValue({}),
      create: jest.fn<Fn>().mockImplementation(async (a: any) => a.data),
      findUnique: jest.fn<Fn>().mockImplementation(async (a: any) => addrs.find((x) => x.id === a.where.id) ?? null),
      findFirst: jest.fn<Fn>().mockResolvedValue({ id: 'next' }),
      update: jest.fn<Fn>().mockResolvedValue({}),
      delete: jest.fn<Fn>().mockResolvedValue({}),
    },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const storage: any = {
    presignUpload: jest.fn<Fn>().mockResolvedValue({ url: 'u', fields: {} }),
    presignDownload: jest.fn<Fn>().mockResolvedValue('https://signed'),
    head: jest.fn<Fn>().mockResolvedValue(opts.head === undefined ? { size: 1 } : opts.head),
    read: jest.fn<Fn>().mockResolvedValue(opts.file ?? Buffer.from('not an image')),
    write: jest.fn<Fn>().mockResolvedValue(undefined),
  };
  const scanner: any = { scan: jest.fn<Fn>().mockResolvedValue(opts.scan ?? 'CLEAN') };
  return { svc: new ProfilesService(prisma, storage, scanner, { record: jest.fn<(...a: any[]) => Promise<any>>().mockResolvedValue({ id: 'a' }) } as any), prisma, storage };
}

const addr = { label: 'Home', recipient: 'A', line1: 'x', city: 'Nairobi', countryCode: 'KE' };

describe('ProfilesService business buyers', () => {
  const base = { displayName: 'Amina Otieno', countryCode: 'KE' };
  it('requires a business name from a business buyer', async () => {
    await expect(setup().svc.upsert('u', 'BUYER_BUSINESS', base)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(setup().svc.upsert('u', 'BUYER_BUSINESS', { ...base, businessName: '   ' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('keeps the business name and the optional tax number', async () => {
    const { svc } = setup();
    await expect(svc.upsert('u', 'BUYER_BUSINESS', { ...base, businessName: 'Otieno Traders Ltd', taxId: 'P051234567Z' })).resolves.toMatchObject({ businessName: 'Otieno Traders Ltd', taxId: 'P051234567Z' });
    await expect(svc.upsert('u', 'BUYER_BUSINESS', { ...base, businessName: 'Otieno Traders Ltd' })).resolves.toBeDefined();
  });
  it('keeps a supplier licence number and refuses it from a buyer', async () => {
    await expect(setup().svc.upsert('u', 'SUPPLIER', { ...base, licenceRef: 'GD-2019-004411' })).resolves.toMatchObject({ licenceRef: 'GD-2019-004411' });
    await expect(setup().svc.upsert('u', 'BUYER_INDIVIDUAL', { ...base, licenceRef: 'GD-2019-004411' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('refuses a tax number from an individual buyer', async () => {
    await expect(setup().svc.upsert('u', 'BUYER_INDIVIDUAL', { ...base, taxId: 'P051234567Z' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('never puts the tax number on a public provider page', async () => {
    const { svc } = setup({ user: { id: 'p1', role: 'SUPPLIER', profile: { displayName: 'S', taxId: 'SECRET-1', avatarKey: null } }, kyc: { id: 'k' } });
    expect(JSON.stringify(await svc.publicProvider('p1'))).not.toContain('SECRET-1');
  });
});

describe('ProfilesService preferred currency (FR-PRF-09)', () => {
  const base = { displayName: 'Amina Otieno', countryCode: 'KE' };
  it('saves a supported currency on the profile', async () => {
    await expect(setup().svc.upsert('u', 'BUYER_INDIVIDUAL', { ...base, preferredCurrency: 'UGX' })).resolves.toMatchObject({ preferredCurrency: 'UGX' });
  });
  it('refuses one that is not supported', async () => {
    await expect(setup({ currency: false }).svc.upsert('u', 'BUYER_INDIVIDUAL', { ...base, preferredCurrency: 'XXX' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('is optional, and nothing is looked up when it is left out', async () => {
    const { svc, prisma } = setup();
    await svc.upsert('u', 'BUYER_INDIVIDUAL', base);
    expect(prisma.currency.findFirst).not.toHaveBeenCalled();
  });
});

describe('ProfilesService categories', () => {
  it('lists only active categories, in the order the administrator set', async () => {
    const { svc, prisma } = setup();
    expect(await svc.categories()).toEqual([{ id: 'c1', nameEn: 'Lighting', nameZh: '照明', parentId: null }]);
    const q = prisma.category.findMany.mock.calls[0][0];
    expect(q.where).toEqual({ active: true });
    expect(q.orderBy).toEqual([{ sortOrder: 'asc' }, { nameEn: 'asc' }]);
  });
});

describe('ProfilesService cities (profile dropdown)', () => {
  it('lists the active cities of one country, bigger cities first', async () => {
    const { svc, prisma } = setup();
    expect(await svc.cities(' ug ')).toEqual([{ name: 'Kampala' }, { name: 'Entebbe' }]);
    const q = prisma.city.findMany.mock.calls[0][0];
    expect(q.where).toEqual({ countryCode: 'UG', active: true });
    expect(q.orderBy).toEqual([{ sortOrder: 'asc' }, { name: 'asc' }]);
  });
  it('answers an empty list without touching the database for a missing or malformed country', async () => {
    const { svc, prisma } = setup();
    expect(await svc.cities()).toEqual([]);
    expect(await svc.cities('Uganda')).toEqual([]);
    expect(await svc.cities('1; --')).toEqual([]);
    expect(prisma.city.findMany).not.toHaveBeenCalled();
  });
});

describe('ProfilesService addresses', () => {
  it('makes the first address the default', async () => {
    const { svc } = setup();
    expect(await svc.addAddress('u', addr)).toMatchObject({ isDefault: true });
  });
  it('caps saved addresses at ten', async () => {
    const { svc } = setup({ addresses: Array.from({ length: 10 }, (_, i) => ({ id: `${i}` })) });
    await expect(svc.addAddress('u', addr)).rejects.toMatchObject({ code: 'LIMIT_REACHED' });
  });
  it('hides other users addresses', async () => {
    const { svc } = setup({ addresses: [{ id: 'a1', userId: 'other' }] });
    await expect(svc.deleteAddress('u', 'a1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(svc.updateAddress('u', 'a1', addr)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('promotes another address when the default is deleted', async () => {
    const { svc, prisma } = setup({ addresses: [{ id: 'a1', userId: 'u', isDefault: true }] });
    await svc.deleteAddress('u', 'a1');
    expect(prisma.address.update).toHaveBeenCalledWith({ where: { id: 'next' }, data: { isDefault: true } });
  });
});

describe('ProfilesService logistics partner profile (FR-PRF-05)', () => {
  const base = { displayName: 'Mombasa Freight', countryCode: 'KE' };

  it('saves clean lanes, modes, contact person and transit times for a logistics partner', async () => {
    const s = setup();
    await s.svc.upsert('u', 'LOGISTICS', { ...base, serviceLanes: [' cn-ke ', 'CN-KE', 'cn-ug'], transportModes: ['AIR', 'SEA'], contactPerson: 'Wanjiru', transitTimes: 'Air 5 days, sea 30 days' });
    expect(s.prisma.profile.upsert.mock.calls[0][0].create).toMatchObject({ serviceLanes: ['CN-KE', 'CN-UG'], transportModes: ['AIR', 'SEA'], contactPerson: 'Wanjiru', transitTimes: 'Air 5 days, sea 30 days' });
  });
  it('leaves the lanes alone when a save does not mention them', async () => {
    const s = setup();
    await s.svc.upsert('u', 'LOGISTICS', base);
    expect(s.prisma.profile.upsert.mock.calls[0][0].update).not.toHaveProperty('serviceLanes');
  });
  it('is for logistics partners only', async () => {
    await expect(setup().svc.upsert('u', 'SUPPLIER', { ...base, serviceLanes: ['CN-KE'] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(setup().svc.upsert('u', 'BUYER_INDIVIDUAL', { ...base, contactPerson: 'X' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('refuses something that is not a lane, and lanes in unsupported countries', async () => {
    await expect(setup().svc.upsert('u', 'LOGISTICS', { ...base, serviceLanes: ['China-Kenya'] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const s = setup();
    s.prisma.country.count.mockResolvedValue(1);
    await expect(s.svc.upsert('u', 'LOGISTICS', { ...base, serviceLanes: ['CN-KE'] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('shows an approved logistics partner\'s lanes and modes publicly, but not their contact person', async () => {
    const { svc } = setup({
      user: { id: 'l', role: 'LOGISTICS', profile: { avatarKey: null, displayName: 'Mombasa Freight', userId: 'l', countryCode: 'KE', languages: [], serviceLanes: ['CN-KE'], transportModes: ['SEA'], transitTimes: 'Sea 30 days', contactPerson: 'Wanjiru' } },
      kyc: { id: 'k' },
    });
    const out = await svc.publicProvider('l');
    expect(out).toMatchObject({ serviceLanes: ['CN-KE'], transportModes: ['SEA'], transitTimes: 'Sea 30 days' });
    expect(out).not.toHaveProperty('contactPerson');
  });
});

describe('ProfilesService provider and avatar rules', () => {
  it('rejects availability changes from buyers', async () => {
    const { svc } = setup();
    await expect(svc.setAvailability('u', 'BUYER_INDIVIDUAL', 'AWAY')).rejects.toMatchObject({ status: 403 });
  });
  it('hides providers without an approved KYC case', async () => {
    const { svc } = setup({ user: { id: 'p', role: 'SUPPLIER', profile: { avatarKey: null, displayName: 'S' } } });
    await expect(svc.publicProvider('p')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('exposes only public fields for approved providers', async () => {
    const { svc } = setup({
      user: { id: 'p', role: 'SUPPLIER', profile: { avatarKey: null, displayName: 'S', userId: 'p', countryCode: 'CN', languages: [] } },
      kyc: { id: 'k' },
    });
    const out = await svc.publicProvider('p');
    expect(out).toMatchObject({ displayName: 'S', countryCode: 'CN' });
    expect(out).not.toHaveProperty('userId');
    expect(out).toMatchObject({ rating: { stars: 4.5, count: 4 }, completedOrders: 7 });
  });
  it('refuses avatar keys that belong to someone else', async () => {
    const { svc } = setup();
    await expect(svc.confirmAvatar('u', 'avatars/other/x.png')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('requires the avatar object to exist', async () => {
    const { svc } = setup({ head: null });
    await expect(svc.confirmAvatar('u', 'avatars/u/x.png')).rejects.toMatchObject({ code: 'UPLOAD_MISSING' });
  });
  it('rejects infected or undecodable avatars', async () => {
    await expect(setup({ scan: 'INFECTED' }).svc.confirmAvatar('u', 'avatars/u/x.png')).rejects.toMatchObject({ code: 'UPLOAD_REJECTED' });
    await expect(setup().svc.confirmAvatar('u', 'avatars/u/x.png')).rejects.toMatchObject({ code: 'UPLOAD_REJECTED' });
  });
  it('re-encodes a valid avatar before saving it', async () => {
    const file = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#0a0' } }).png().toBuffer();
    const { svc, storage } = setup({ file });
    await svc.confirmAvatar('u', 'avatars/u/x.png');
    const written: Buffer = storage.write.mock.calls[0][1];
    expect((await sharp(written).metadata()).width).toBe(1024);
  });
});
