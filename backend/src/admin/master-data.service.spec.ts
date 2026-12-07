import { jest } from '@jest/globals';
import { isResource, MasterDataService } from './master-data.service';

type Fn = (...a: any[]) => Promise<any>;
const actor = { id: 'adm', role: 'ADMIN_SUPER' };

function setup(o: { existing?: any; createError?: any } = {}) {
  const model = {
    findMany: jest.fn<Fn>().mockResolvedValue([{ code: 'KE' }]),
    findUnique: jest.fn<Fn>().mockResolvedValue(o.existing === undefined ? { code: 'KE', name: 'Kenya', active: true } : o.existing),
    create: jest.fn<Fn>().mockImplementation(async (a: any) => {
      if (o.createError) throw o.createError;
      return { ...a.data };
    }),
    update: jest.fn<Fn>().mockImplementation(async (a: any) => ({ code: 'KE', name: 'Kenya', active: true, ...a.data })),
  };
  const prisma: any = { country: model, fxRate: model, $transaction: (fn: (t: unknown) => unknown) => fn(prisma) };
  const audit: any = { record: jest.fn<Fn>() };
  return { svc: new MasterDataService(prisma, audit), model, audit };
}

describe('MasterDataService (FR-ADM-06)', () => {
  it('knows its resources', () => {
    expect(isResource('countries')).toBe(true);
    expect(isResource('cities')).toBe(true);
    expect(isResource('users')).toBe(false);
  });

  it('lists a resource in its order', async () => {
    const s = setup();
    expect(await s.svc.list('countries')).toEqual([{ code: 'KE' }]);
    expect(s.model.findMany).toHaveBeenCalledWith({ orderBy: { code: 'asc' }, take: 500 });
  });

  it('creates a record from the allowed fields only, and audits it', async () => {
    const s = setup();
    const row = await s.svc.create(actor, 'countries', { code: 'UG', name: 'Uganda', dialCode: '+256', active: true, isAdmin: true });
    expect(row).toEqual({ code: 'UG', name: 'Uganda', dialCode: '+256', active: true });
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'MASTER_DATA_CREATED', entityId: 'UG' }), expect.anything());
  });

  it('updates a record, never changes its key, and audits before and after', async () => {
    const s = setup();
    const row = await s.svc.update(actor, 'countries', 'KE', { code: 'XX', name: 'Kenya Republic' });
    expect(s.model.update.mock.calls[0][0]).toEqual({ where: { code: 'KE' }, data: { name: 'Kenya Republic' } });
    expect(row.name).toBe('Kenya Republic');
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'MASTER_DATA_UPDATED', before: expect.objectContaining({ name: 'Kenya' }) }), expect.anything());
  });

  it('refuses to update a record that does not exist', async () => {
    await expect(setup({ existing: null }).svc.update(actor, 'countries', 'ZZ', { name: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('turns database errors into clear ones', async () => {
    await expect(setup({ createError: { code: 'P2002' } }).svc.create(actor, 'countries', { code: 'KE' })).rejects.toMatchObject({ code: 'DUPLICATE' });
    await expect(setup({ createError: { code: 'P2003' } }).svc.create(actor, 'countries', { code: 'KE' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(setup({ createError: new Error('boom') }).svc.create(actor, 'countries', { code: 'KE' })).rejects.toThrow('boom');
  });

  it('needs a positive exchange rate and reads its date', async () => {
    const s = setup();
    await expect(s.svc.create(actor, 'fx-rates', { base: 'USD', quote: 'KES', rate: 0 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await s.svc.create(actor, 'fx-rates', { base: 'USD', quote: 'KES', rate: 129.5, asOf: '2026-11-23' });
    expect(s.model.create.mock.calls[0][0].data.asOf).toEqual(new Date('2026-11-23'));
  });
});
