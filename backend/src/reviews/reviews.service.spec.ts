import { jest } from '@jest/globals';
import { ReviewsService } from './reviews.service';

type Fn = (...a: any[]) => Promise<any>;

const order = (o: any = {}) => ({ id: 'o1', buyerId: 'b1', providerId: 'p1', status: 'COMPLETED', completedAt: new Date(Date.now() - 86_400_000), ...o });

function setup(o: { order?: any; reviews?: any[]; dupe?: boolean; rep?: any; provider?: boolean } = {}) {
  const prisma: any = {
    order: { findUnique: jest.fn<Fn>().mockResolvedValue(o.order === undefined ? order() : o.order), count: jest.fn<Fn>().mockResolvedValue(3) },
    review: {
      create: jest.fn<Fn>().mockImplementation(async (a: any) => {
        if (o.dupe) throw Object.assign(new Error('dup'), { code: 'P2002' });
        return { id: 'r1', createdAt: new Date(), ...a.data };
      }),
      findMany: jest.fn<Fn>().mockResolvedValue(o.reviews ?? []),
    },
    reputation: {
      findUniqueOrThrow: jest.fn<Fn>().mockResolvedValue(o.rep ?? { ratingCount: 1, ratingSum: 5 }),
      findUnique: jest.fn<Fn>().mockResolvedValue(o.rep ?? null),
      update: jest.fn<Fn>().mockResolvedValue({}),
      upsert: jest.fn<Fn>().mockResolvedValue({}),
    },
    user: { findFirst: jest.fn<Fn>().mockResolvedValue(o.provider === false ? null : { id: 'p1' }) },
    profile: { findMany: jest.fn<Fn>().mockResolvedValue([]) },
    $executeRaw: jest.fn<Fn>().mockResolvedValue(1),
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  const bus: any = { on: jest.fn() };
  return { svc: new ReviewsService(prisma, outbox, bus), prisma, outbox, bus };
}

describe('ReviewsService.create', () => {
  it('buyer reviews provider: stores the review, updates reputation, tells the provider', async () => {
    const s = setup();
    await s.svc.create('b1', 'o1', 5, '  Great  ');
    expect(s.prisma.review.create.mock.calls[0][0].data).toEqual({ orderId: 'o1', reviewerId: 'b1', revieweeId: 'p1', rating: 5, comment: 'Great' });
    expect(s.prisma.reputation.update.mock.calls[0][0]).toMatchObject({ where: { userId: 'p1' }, data: { score: expect.any(Number) } });
    expect(s.outbox.enqueue).toHaveBeenCalledWith('review.received', expect.objectContaining({ revieweeId: 'p1' }), expect.anything());
  });
  it('provider can review the buyer too', async () => {
    const s = setup();
    await s.svc.create('p1', 'o1', 4);
    expect(s.prisma.review.create.mock.calls[0][0].data.revieweeId).toBe('b1');
  });
  it('rejects ratings outside 1 to 5', async () => {
    for (const bad of [0, 6, 2.5]) await expect(setup().svc.create('b1', 'o1', bad)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('only participants, only completed orders, only inside the window', async () => {
    await expect(setup().svc.create('stranger', 'o1', 5)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ order: order({ status: 'SHIPPED' }) }).svc.create('b1', 'o1', 5)).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
    await expect(setup({ order: order({ completedAt: new Date(Date.now() - 31 * 86_400_000) }) }).svc.create('b1', 'o1', 5)).rejects.toMatchObject({ code: 'REVIEW_WINDOW_CLOSED' });
  });
  it('one review per person per order', async () => {
    await expect(setup({ dupe: true }).svc.create('b1', 'o1', 5)).rejects.toMatchObject({ code: 'ALREADY_REVIEWED' });
  });
  it('bumps the totals in SQL so concurrent reviews cannot lose a count', async () => {
    const s = setup();
    await s.svc.create('b1', 'o1', 3);
    expect(s.prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });
});

describe('ReviewsService.forOrder (blind reviews)', () => {
  const mine = { reviewerId: 'b1', rating: 5, comment: 'ok', createdAt: new Date() };
  const theirs = { reviewerId: 'p1', rating: 2, comment: 'late payment', createdAt: new Date() };
  it('hides the other side until you have submitted yours', async () => {
    const r = await setup({ reviews: [theirs] }).svc.forOrder('b1', 'o1');
    expect(r.mine).toBeNull();
    expect(r.theirs).toBeNull();
    expect(r.canReview).toBe(true);
  });
  it('shows both once you have reviewed', async () => {
    const r = await setup({ reviews: [mine, theirs] }).svc.forOrder('b1', 'o1');
    expect(r.theirs).toMatchObject({ rating: 2 });
    expect(r.canReview).toBe(false);
  });
  it('strangers see nothing', async () => {
    await expect(setup().svc.forOrder('x', 'o1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('ReviewsService.forProvider', () => {
  it('lists reviews for a provider', async () => {
    const r = await setup({ reviews: [{ id: 'r1', rating: 5, comment: 'x', createdAt: new Date(), reviewerId: 'b1' }] }).svc.forProvider('p1', 20);
    expect(r.items).toHaveLength(1);
  });
  it('does not expose reviews written about buyers or other non-providers', async () => {
    await expect(setup({ provider: false }).svc.forProvider('b1', 20)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('ReviewsService completed count', () => {
  it('recounts completed orders on the event, so a replay does not inflate it', async () => {
    const s = setup();
    s.svc.onModuleInit();
    const handler = s.bus.on.mock.calls.find((c: any[]) => c[0] === 'order.completed')[1];
    await handler({ id: 'e', type: 'order.completed', payload: { providerId: 'p1' } });
    await handler({ id: 'e', type: 'order.completed', payload: { providerId: 'p1' } });
    expect(s.prisma.reputation.upsert.mock.calls.map((c: any[]) => c[0].update.completed)).toEqual([3, 3]);
  });
});
