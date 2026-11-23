import { jest } from '@jest/globals';
import { ReportScheduler } from './report-schedule.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(o: { items?: any[]; last?: Record<string, string>; admins?: any[] } = {}) {
  const prisma: any = {
    configSetting: { findUnique: jest.fn<Fn>().mockResolvedValue(o.last ? { value: o.last } : null), upsert: jest.fn<Fn>().mockResolvedValue({}) },
    user: { findMany: jest.fn<Fn>().mockResolvedValue(o.admins ?? [{ id: 'a1', email: 'fin@x.com', role: 'ADMIN_FINANCE' }, { id: 'a2', email: 'sup@x.com', role: 'ADMIN_SUPER' }]) },
  };
  const config: any = { get: jest.fn<Fn>().mockResolvedValue({ items: o.items ?? [{ reportId: 'orders', frequency: 'WEEKLY' }] }) };
  const result = {
    title: 'Orders', generatedAt: '2026-11-23T08:00:00.000Z', period: { from: '2026-10-24', to: '2026-11-23' },
    columns: [{ key: 'order', label: 'Order', type: 'text' }, { key: 'status', label: 'Status', type: 'text' }],
    rows: Array.from({ length: 30 }, (_, i) => ({ order: `SLA-${i}`, status: 'Paid' })),
  };
  const reports: any = { run: jest.fn<Fn>().mockResolvedValue(result) };
  const email: any = { send: jest.fn<Fn>().mockResolvedValue(undefined) };
  const audit: any = { record: jest.fn<Fn>() };
  return { svc: new ReportScheduler(prisma, config, reports, email, audit), prisma, reports, email, audit };
}

describe('scheduled report emails (FR-RPT-05)', () => {
  const now = new Date('2026-11-23T09:00:00Z');

  it('emails a due report to every active administrator allowed to run it, and remembers when', async () => {
    const s = setup();
    expect(await s.svc.tick(now)).toBe(2);
    expect(s.email.send).toHaveBeenCalledTimes(2);
    const mail = s.email.send.mock.calls[0][0];
    expect(mail.to).toBe('fin@x.com');
    expect(mail.subject).toBe('Orders (weekly report)');
    expect(mail.text).toContain('Showing 25 of 30 rows');
    expect(s.prisma.user.findMany.mock.calls[0][0].where.role.in).toContain('ADMIN_FINANCE');
    expect(s.prisma.configSetting.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { key: 'reports.lastSent' } }));
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'REPORT_EMAILED', entityId: 'orders' }));
  });

  it('does not send again before the period has passed', async () => {
    const s = setup({ last: { 'orders:WEEKLY': '2026-11-20T09:00:00.000Z' } });
    expect(await s.svc.tick(now)).toBe(0);
    expect(s.email.send).not.toHaveBeenCalled();
  });

  it('sends again once the period has passed', async () => {
    expect(await setup({ last: { 'orders:WEEKLY': '2026-11-15T09:00:00.000Z' } }).svc.tick(now)).toBe(2);
  });

  it('ignores unknown reports and frequencies, and does nothing with no schedule', async () => {
    expect(await setup({ items: [{ reportId: 'nope', frequency: 'DAILY' }, { reportId: 'orders', frequency: 'HOURLY' }] }).svc.tick(now)).toBe(0);
    expect(await setup({ items: [] }).svc.tick(now)).toBe(0);
  });

  it('sends nothing when no administrator may run the report', async () => {
    const s = setup({ admins: [] });
    expect(await s.svc.tick(now)).toBe(0);
    expect(s.reports.run).not.toHaveBeenCalled();
  });
});
