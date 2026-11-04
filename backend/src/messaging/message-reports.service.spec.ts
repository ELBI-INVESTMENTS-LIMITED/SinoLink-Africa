import { jest } from '@jest/globals';
import { MessageReportsService } from './message-reports.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(claim = 1) {
  const prisma: any = {
    messageReport: {
      findMany: jest.fn<Fn>().mockResolvedValue([{ id: 'r1', threadId: 't1', reporterId: 'b1', reportedId: 'p1', reason: 'Wants payment outside', messageBody: 'pay me outside', status: 'OPEN', createdAt: new Date(), reviewedAt: null, reviewNote: null }]),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: claim }),
    },
    user: { findMany: jest.fn<Fn>().mockResolvedValue([{ id: 'b1', email: 'b@x.com', phone: null, role: 'BUYER_INDIVIDUAL', profile: { displayName: 'Amina' } }, { id: 'p1', email: null, phone: '+8613', role: 'SUPPLIER', profile: null }]) },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const audit: any = { record: jest.fn<Fn>().mockResolvedValue({ id: 'a' }) };
  return { svc: new MessageReportsService(prisma, audit), prisma, audit };
}

describe('message reports queue (FR-MSG-06)', () => {
  it('lists open reports with who reported whom and the copied message', async () => {
    const [r] = await setup().svc.list();
    expect(r).toMatchObject({ id: 'r1', messageBody: 'pay me outside', reporter: { name: 'Amina', role: 'BUYER_INDIVIDUAL' }, reported: { name: '+8613', role: 'SUPPLIER' } });
  });

  it('reviews a report once, under the administrator name, and audits it', async () => {
    const { svc, audit } = setup();
    expect(await svc.review({ id: 'adm', role: 'ADMIN_SUPPORT' }, 'r1', 'Warned the supplier')).toEqual({ id: 'r1', status: 'REVIEWED' });
    expect(audit.record.mock.calls[0][0]).toMatchObject({ actorId: 'adm', action: 'MESSAGE_REPORT_REVIEWED', entityId: 'r1' });
  });

  it('refuses a report that is missing or already reviewed', async () => {
    await expect(setup(0).svc.review({ id: 'adm', role: 'ADMIN_SUPPORT' }, 'r1', 'Second look')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
