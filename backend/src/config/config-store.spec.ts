import { jest } from '@jest/globals';
import { ConfigStore } from './config-store.module';

type Fn = (...a: any[]) => Promise<any>;

function setup(cached: string | null, row: any = null) {
  const redis = { get: jest.fn<Fn>().mockResolvedValue(cached), set: jest.fn<Fn>().mockResolvedValue('OK'), del: jest.fn<Fn>().mockResolvedValue(1) };
  const prisma = { configSetting: { findFirst: jest.fn<Fn>().mockResolvedValue(row) } };
  return { store: new ConfigStore(prisma as any, redis as any), redis, prisma };
}

describe('ConfigStore', () => {
  it('serves cache hits without touching the database', async () => {
    const { store, prisma } = setup('{"pct":5}');
    expect(await store.get('fees', {})).toEqual({ pct: 5 });
    expect(prisma.configSetting.findFirst).not.toHaveBeenCalled();
  });

  it('loads from the database on a miss and caches it', async () => {
    const { store, redis } = setup(null, { value: { pct: 7 } });
    expect(await store.get('fees', {})).toEqual({ pct: 7 });
    expect(redis.set).toHaveBeenCalledWith('cfg:fees', '{"pct":7}', 'EX', 60);
  });

  it('returns the fallback for unset keys and caches the absence', async () => {
    const { store, redis } = setup(null, null);
    expect(await store.get('missing', { d: 1 })).toEqual({ d: 1 });
    expect(redis.set).toHaveBeenCalledWith('cfg:missing', '__unset__', 'EX', 60);
    const again = setup('__unset__');
    expect(await again.store.get('missing', { d: 2 })).toEqual({ d: 2 });
  });

  it('survives Redis being down', async () => {
    const { store, redis } = setup(null, { value: { a: 1 } });
    redis.get.mockRejectedValue(new Error('down'));
    redis.set.mockRejectedValue(new Error('down'));
    expect(await store.get('k', {})).toEqual({ a: 1 });
  });

  it('evaluates feature flags with a safe default and invalidates on change', async () => {
    expect(await setup('{"enabled":true}').store.isEnabled('catalogue')).toBe(true);
    expect(await setup(null, null).store.isEnabled('catalogue')).toBe(false);
    const { store, redis } = setup(null);
    await store.invalidate('fees');
    expect(redis.del).toHaveBeenCalledWith('cfg:fees');
  });
});
