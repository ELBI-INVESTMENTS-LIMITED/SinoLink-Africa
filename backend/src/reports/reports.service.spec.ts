import { jest } from '@jest/globals';
import { REPORTS } from './report-definitions';
import { ReportsService } from './reports.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(rows: any[] = []) {
  const prisma: any = {
    currency: { findMany: jest.fn<Fn>().mockResolvedValue([{ code: 'USD', minorUnit: 2 }, { code: 'JPY', minorUnit: 0 }]) },
    $queryRaw: jest.fn<Fn>().mockResolvedValue(rows),
  };
  const audit: any = { record: jest.fn<Fn>() };
  return { svc: new ReportsService(prisma, audit), prisma, audit };
}

const finance = { id: 'f1', role: 'ADMIN_FINANCE', ip: '1.2.3.4' };
const support = { id: 's1', role: 'ADMIN_SUPPORT' };

describe('access', () => {
  it('lists only the reports a role may run', () => {
    const s = setup().svc;
    expect(s.list('ADMIN_FINANCE').map((r) => r.id)).toEqual(expect.arrayContaining(['sales', 'revenue', 'payouts', 'reconciliation']));
    expect(s.list('ADMIN_FINANCE').map((r) => r.id)).not.toContain('kyc');
    expect(s.list('ADMIN_SUPPORT').map((r) => r.id)).toEqual(['orders', 'disputes']);
    expect(s.list('BUYER_INDIVIDUAL')).toEqual([]);
  });
  it('a forbidden report looks like a missing one', async () => {
    await expect(setup().svc.run(support, 'revenue')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup().svc.run(finance, 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('every report names at least one role and unique ids', () => {
    expect(new Set(REPORTS.map((r) => r.id)).size).toBe(REPORTS.length);
    for (const r of REPORTS) expect(r.roles.length).toBeGreaterThan(0);
  });
  it('revenue and payouts stay out of reach of support, analysts and compliance', () => {
    for (const id of ['revenue', 'payouts', 'reconciliation'])
      for (const role of ['ADMIN_SUPPORT', 'ADMIN_ANALYST', 'ADMIN_COMPLIANCE']) expect(REPORTS.find((r) => r.id === id)!.roles).not.toContain(role);
  });
});

describe('the audit trail export (FR-AUD-03)', () => {
  it('is for the super administrator and compliance only', () => {
    expect(REPORTS.find((r) => r.id === 'audit')!.roles.sort()).toEqual(['ADMIN_COMPLIANCE', 'ADMIN_SUPER']);
  });
});

describe('running a report', () => {
  it('formats money with each currency\'s own decimals', async () => {
    const s = setup([
      { day: new Date('2026-10-02'), currency: 'USD', orders: 3n, paid: 2n, gmv: '123456' },
      { day: new Date('2026-10-02'), currency: 'JPY', orders: 1n, paid: 1n, gmv: '1500' },
    ]);
    const r = await s.svc.run(finance, 'sales', '2026-10-01', '2026-10-24');
    expect(r.rows).toEqual([
      { day: '2026-10-02', currency: 'USD', orders: 3, paid: 2, gmv: '1234.56' },
      { day: '2026-10-02', currency: 'JPY', orders: 1, paid: 1, gmv: '1500' },
    ]);
    expect(r.period).toEqual({ from: '2026-10-01', to: '2026-10-24' });
  });
  it('rejects bad periods before querying', async () => {
    const s = setup();
    await expect(s.svc.run(finance, 'sales', '2026-13-01', '2026-10-24')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(s.prisma.$queryRaw).not.toHaveBeenCalled();
  });
  it('cuts reports at the row cap and says so', async () => {
    const rows = Array.from({ length: 50_001 }, () => ({ day: new Date('2026-10-02'), currency: 'USD', orders: 1n, paid: 1n, gmv: '1' }));
    const r = await setup(rows).svc.run(finance, 'sales');
    expect(r.rows).toHaveLength(50_000);
    expect(r.truncated).toBe(true);
    expect(r.note).toMatch(/first 50000/);
  });
  it('reconciliation reports a clean ledger in words', async () => {
    const r = await setup([]).svc.run(finance, 'reconciliation');
    expect(r.rows).toEqual([]);
    expect(r.note).toMatch(/All checks passed/);
    expect(r.period).toBeNull();
  });
});

describe('exporting', () => {
  const rows = [{ day: new Date('2026-10-02'), currency: 'USD', orders: 1n, paid: 1n, gmv: '100' }];
  it('records every download in the audit trail', async () => {
    const s = setup(rows);
    await s.svc.export(finance, 'sales', 'csv', '2026-10-01', '2026-10-24');
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ actorId: 'f1', action: 'REPORT_EXPORTED', entityId: 'sales', after: { format: 'csv', period: { from: '2026-10-01', to: '2026-10-24' }, rows: 1 } }));
  });
  it('names the file after the report and period and sets the right type', async () => {
    const csv = await setup(rows).svc.export(finance, 'sales', 'csv', '2026-10-01', '2026-10-24');
    expect(csv).toMatchObject({ filename: 'sales-2026-10-01_2026-10-24.csv', contentType: 'text/csv; charset=utf-8' });
    const pdf = await setup(rows).svc.export(finance, 'sales', 'pdf', '2026-10-01', '2026-10-24');
    expect(Buffer.isBuffer(pdf.body) && pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    const xlsx = await setup(rows).svc.export(finance, 'sales', 'xlsx', '2026-10-01', '2026-10-24');
    expect(xlsx.filename.endsWith('.xlsx')).toBe(true);
  });
  it('does not export, or audit, a report the role cannot run', async () => {
    const s = setup(rows);
    await expect(s.svc.export(support, 'revenue', 'csv')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(s.audit.record).not.toHaveBeenCalled();
  });
});
