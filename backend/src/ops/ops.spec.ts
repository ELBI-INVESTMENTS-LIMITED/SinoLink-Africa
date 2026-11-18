import { describe, expect, it, jest } from '@jest/globals';
import { OpsJobs } from './ops-jobs.service';
import { OpsService } from './ops.service';

type Fn = (...a: any[]) => Promise<any>;

describe('OpsService', () => {
  function setup(updated = 1, exists: any = { id: 'x1' }) {
    const prisma: any = {
      opsException: {
        createMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }),
        updateMany: jest.fn<Fn>().mockResolvedValue({ count: updated }),
        findUnique: jest.fn<Fn>().mockResolvedValue(exists),
      },
    };
    const audit: any = { record: jest.fn<Fn>() };
    return { svc: new OpsService(prisma, audit), prisma, audit };
  }
  it('raises once per kind and reference', async () => {
    const { svc, prisma } = setup();
    expect(await svc.raise('PAYMENT_AMOUNT_MISMATCH', 'g1', 'd')).toBe(true);
    expect(prisma.opsException.createMany.mock.calls[0][0].skipDuplicates).toBe(true);
    prisma.opsException.createMany.mockResolvedValue({ count: 0 });
    expect(await svc.raise('PAYMENT_AMOUNT_MISMATCH', 'g1', 'd')).toBe(false);
  });
  it('signs off with a note, and audits it', async () => {
    const { svc, audit } = setup();
    await svc.resolve('adm1', 'ADMIN_FINANCE', 'x1', ' Gateway fee, adjusted in the ledger ');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'OPS_EXCEPTION_RESOLVED', entityId: 'x1', after: { note: 'Gateway fee, adjusted in the ledger' } }));
  });
  it('says so when it is already signed off or does not exist', async () => {
    await expect(setup(0).svc.resolve('a', 'ADMIN_FINANCE', 'x1', 'twice over')).rejects.toMatchObject({ code: 'ALREADY_RESOLVED' });
    await expect(setup(0, null).svc.resolve('a', 'ADMIN_FINANCE', 'nope', 'not there')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('OpsJobs', () => {
  function setup(o: { url?: string; currencies?: string[]; broken?: string | null; first?: any } = {}) {
    const prisma: any = {
      currency: { findMany: jest.fn<Fn>().mockResolvedValue((o.currencies ?? ['USD', 'KES', 'UGX']).map((code) => ({ code }))) },
      fxRate: { createMany: jest.fn<Fn>().mockImplementation(async (a: any) => ({ count: a.data.length })) },
      auditLog: { findFirst: jest.fn<Fn>().mockResolvedValue(o.first === undefined ? { seq: 1n } : o.first) },
    };
    const config: any = { get: jest.fn((k: string) => (k === 'FX_RATES_URL' ? o.url : undefined)) };
    const audit: any = { flush: jest.fn<Fn>(), verify: jest.fn<Fn>().mockResolvedValue(o.broken ?? null) };
    const ops: any = { raise: jest.fn<Fn>().mockResolvedValue(true) };
    return { jobs: new OpsJobs(prisma, config, audit, ops), prisma, audit, ops };
  }
  const feed = (rates: Record<string, number>, ok = true): any => jest.fn<Fn>().mockResolvedValue({ ok, status: ok ? 200 : 500, json: async () => ({ rates }) });
  const NOW = new Date('2026-11-18T08:00:00Z');

  it('does nothing without a rate source', async () => {
    const { jobs, prisma } = setup();
    expect(await jobs.refreshRates(NOW, feed({}))).toBe(0);
    expect(prisma.fxRate.createMany).not.toHaveBeenCalled();
  });
  it('stores the rate between every pair of active currencies, through USD, for the day', async () => {
    const { jobs, prisma } = setup({ url: 'https://rates.example/usd' });
    await jobs.refreshRates(NOW, feed({ KES: 130, UGX: 3700 }));
    const { data, skipDuplicates } = prisma.fxRate.createMany.mock.calls[0][0];
    expect(skipDuplicates).toBe(true); // a rate an administrator typed for the day is kept
    expect(data).toHaveLength(6);
    const rate = (b: string, q: string) => Number(data.find((r: any) => r.base === b && r.quote === q).rate);
    expect(rate('USD', 'KES')).toBeCloseTo(130, 6);
    expect(rate('KES', 'USD')).toBeCloseTo(1 / 130, 8);
    expect(rate('KES', 'UGX')).toBeCloseTo(3700 / 130, 6);
    expect(data[0].asOf).toEqual(new Date('2026-11-18T00:00:00Z'));
    expect(data[0].source).toBe('AUTO');
  });
  it('skips a currency the feed has no rate for', async () => {
    const { jobs, prisma } = setup({ url: 'https://rates.example/usd', currencies: ['USD', 'KES', 'XXX'] });
    await jobs.refreshRates(NOW, feed({ KES: 130 }));
    expect(prisma.fxRate.createMany.mock.calls[0][0].data.map((r: any) => `${r.base}-${r.quote}`).sort()).toEqual(['KES-USD', 'USD-KES']);
  });
  it('fails loudly when the feed errors, storing nothing', async () => {
    const { jobs, prisma } = setup({ url: 'https://rates.example/usd' });
    await expect(jobs.refreshRates(NOW, feed({}, false))).rejects.toThrow(/500/);
    expect(prisma.fxRate.createMany).not.toHaveBeenCalled();
  });

  it('stays quiet when the audit chain verifies', async () => {
    const { jobs, ops } = setup();
    expect(await jobs.verifyAuditChain()).toBeNull();
    expect(ops.raise).not.toHaveBeenCalled();
  });
  it('raises an exception when the chain is broken', async () => {
    const { jobs, ops } = setup({ broken: 'rec-9' });
    expect(await jobs.verifyAuditChain()).toBe('rec-9');
    expect(ops.raise).toHaveBeenCalledWith('AUDIT_CHAIN_BROKEN', 'rec-9', expect.stringContaining('rec-9'));
  });
  it('has nothing to verify on an empty log', async () => {
    const { jobs, audit } = setup({ first: null });
    expect(await jobs.verifyAuditChain()).toBeNull();
    expect(audit.verify).not.toHaveBeenCalled();
  });
});
