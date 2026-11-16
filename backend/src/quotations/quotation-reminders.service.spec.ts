import { jest } from '@jest/globals';
import { QuotationReminders } from './quotation-reminders.service';

type Fn = (...a: any[]) => any;

const row = (over: any = {}) => ({
  id: 'v1', quotationId: 'q1', version: 2, expiryWarnedAt: null,
  quotation: { requestId: 'r1', providerId: 'p1', currentVersion: 2, request: { id: 'r1', buyerId: 'b1' } },
  ...over,
});

function setup(rows: any[]) {
  const tx: any = { quotationVersion: { update: jest.fn<Fn>().mockResolvedValue({}) } };
  const prisma: any = { quotationVersion: { findMany: jest.fn<Fn>().mockResolvedValue(rows) }, $transaction: jest.fn<Fn>((fn: any) => fn(tx)) };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  return { svc: new QuotationReminders(prisma, outbox), prisma, tx, outbox };
}

describe('QuotationReminders', () => {
  it('reminds both sides once for the current version of an open quotation', async () => {
    const s = setup([row()]);
    expect(await s.svc.remind()).toBe(1);
    expect(s.prisma.quotationVersion.findMany.mock.calls[0][0].where).toMatchObject({ expiryWarnedAt: null, quotation: { status: 'SUBMITTED' } });
    expect(s.outbox.enqueue).toHaveBeenCalledWith('quotation.expiring', { quotationId: 'q1', requestId: 'r1', buyerId: 'b1', providerId: 'p1' }, s.tx);
  });
  it('ignores a version that a revision replaced', async () => {
    const s = setup([row({ version: 1 })]);
    expect(await s.svc.remind()).toBe(0);
    expect(s.outbox.enqueue).not.toHaveBeenCalled();
  });
  it('says once that a quotation has expired', async () => {
    const s = setup([row()]);
    expect(await s.svc.notifyExpired()).toBe(1);
    expect(s.outbox.enqueue.mock.calls[0][0]).toBe('quotation.expired');
  });
});
