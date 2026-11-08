import { jest } from '@jest/globals';
import { RequestsService } from './requests.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(approvedBuyers: string[]) {
  const row = (id: string, buyerId: string) => ({ id: `rr-${id}`, requestId: id, request: { id, title: `Request ${id}`, buyerId } });
  const prisma: any = {
    requestRecipient: {
      findMany: jest.fn<Fn>().mockResolvedValue([row('r1', 'b1'), row('r2', 'b2')]),
      findUnique: jest.fn<Fn>().mockResolvedValue({ id: 'rr-r1', declinedAt: null, viewedAt: new Date() }),
    },
    sourcingRequest: { findUniqueOrThrow: jest.fn<Fn>().mockResolvedValue({ id: 'r1', buyerId: 'b1', images: [] }) },
    kycCase: { findMany: jest.fn<Fn>().mockResolvedValue(approvedBuyers.map((userId) => ({ userId }))) },
  };
  return { svc: new RequestsService(prisma, { presignDownload: jest.fn<Fn>() } as any, {} as any, {} as any, {} as any, {} as any), prisma };
}

describe('provider sees whether a buyer is verified (FR-KYC-09)', () => {
  it('marks requests from verified buyers in the inbox, without revealing who the buyer is', async () => {
    const { svc, prisma } = setup(['b1']);
    const page = await svc.inbox('p1', { limit: 20 });
    expect(page.items.map((i) => i.request.buyerVerified)).toEqual([true, false]);
    expect(JSON.stringify(page)).not.toContain('b1');
    expect(prisma.kycCase.findMany.mock.calls[0][0].where.status).toBe('APPROVED');
  });

  it('says so on the request detail too', async () => {
    const item = await setup(['b1']).svc.inboxItem('p1', 'r1');
    expect(item.buyerVerified).toBe(true);
    expect(JSON.stringify(item)).not.toContain('buyerId');
    expect((await setup([]).svc.inboxItem('p1', 'r1')).buyerVerified).toBe(false);
  });

  it('asks nothing of the database when the inbox is empty', async () => {
    const { svc, prisma } = setup([]);
    prisma.requestRecipient.findMany.mockResolvedValue([]);
    await svc.inbox('p1', { limit: 20 });
    expect(prisma.kycCase.findMany).not.toHaveBeenCalled();
  });
});
