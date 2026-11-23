import { jest } from '@jest/globals';
import { ReviewsService } from './reviews.service';

type Fn = (...a: any[]) => Promise<any>;

const order = (o: any = {}) => ({ id: 'o1', buyerId: 'b1', providerId: 'p1', status: 'COMPLETED', completedAt: new Date(Date.now() - 86_400_000), ...o });

function setup(o: { order?: any; reviews?: any[]; dupe?: boolean; rep?: any; provider?: boolean; partner?: string | null } = {}) {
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
    shipment: { findUnique: jest.fn<Fn>().mockResolvedValue(o.partner ? { logisticsPartnerId: o.partner } : null) },
    user: { findFirst: jest.fn<Fn>().mockResolvedValue(o.provider === false ? null : { id: 'p1' }) },
    profile: { findMany: jest.fn<Fn>().mockResolvedValue([]) },
    $executeRaw: jest.fn<Fn>().mockResolvedValue(1),
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  const bus: any = { on: jest.fn() };
  const audit: any = { record: jest.fn<Fn>() };
  return { svc: new ReviewsService(prisma, outbox, bus, audit), prisma, outbox, bus, audit };
}

describe('ReviewsService.hide (FR-REV-04)', () => {
  it('removes the review, takes its stars out of the score and writes the reason to the audit log', async () => {
    const s = setup({ rep: { ratingCount: 3, ratingSum: 9 } });
    s.prisma.review.updateMany = jest.fn<Fn>().mockResolvedValue({ count: 1 });
    s.prisma.review.findUniqueOrThrow = jest.fn<Fn>().mockResolvedValue({ id: 'r1', rating: 1, revieweeId: 'p1' });
    expect(await s.svc.hide('adm', 'ADMIN_SUPPORT', 'r1', ' Abusive language ')).toEqual({ id: 'r1', removed: true });
    expect(s.prisma.review.updateMany).toHaveBeenCalledWith({ where: { id: 'r1', hiddenAt: null }, data: expect.objectContaining({ hiddenReason: 'Abusive language', hiddenBy: 'adm' }) });
    expect(s.prisma.$executeRaw).toHaveBeenCalled();
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'REVIEW_REMOVED', entityId: 'r1' }), expect.anything());
  });
  it('refuses a review that is already removed or does not exist', async () => {
    const s = setup();
    s.prisma.review.updateMany = jest.fn<Fn>().mockResolvedValue({ count: 0 });
    await expect(s.svc.hide('adm', 'ADMIN_SUPPORT', 'nope', 'Spam and ads')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('public reviews leave out removed ones', async () => {
    const s = setup();
    await s.svc.forProvider('p1', 20);
    expect(s.prisma.review.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ hiddenAt: null }) }));
  });
});

describe('ReviewsService.reply (FR-REV-06)', () => {
  it('lets the reviewed provider answer once, and tells the reviewer', async () => {
    const s = setup();
    s.prisma.review.findUnique = jest.fn<Fn>().mockResolvedValue({ id: 'r1', orderId: 'o1', reviewerId: 'b1', revieweeId: 'p1', hiddenAt: null });
    s.prisma.review.updateMany = jest.fn<Fn>().mockResolvedValue({ count: 1 });
    expect(await s.svc.reply('p1', 'r1', '  Thank you  ')).toEqual({ id: 'r1', reply: 'Thank you' });
    expect(s.prisma.review.updateMany).toHaveBeenCalledWith({ where: { id: 'r1', reply: null }, data: expect.objectContaining({ reply: 'Thank you' }) });
    expect(s.outbox.enqueue).toHaveBeenCalledWith('review.replied', expect.objectContaining({ reviewerId: 'b1' }));
  });
  it('refuses a second reply, a stranger, a removed review and an empty reply', async () => {
    const s = setup();
    s.prisma.review.findUnique = jest.fn<Fn>().mockResolvedValue({ id: 'r1', reviewerId: 'b1', revieweeId: 'p1', hiddenAt: null });
    s.prisma.review.updateMany = jest.fn<Fn>().mockResolvedValue({ count: 0 });
    await expect(s.svc.reply('p1', 'r1', 'Again')).rejects.toMatchObject({ code: 'ALREADY_REPLIED' });
    await expect(s.svc.reply('p2', 'r1', 'Mine?')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    s.prisma.review.findUnique = jest.fn<Fn>().mockResolvedValue({ id: 'r1', revieweeId: 'p1', hiddenAt: new Date() });
    await expect(s.svc.reply('p1', 'r1', 'Late')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.svc.reply('p1', 'r1', ' ')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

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

describe('rating the logistics partner (FR-LOG-07)', () => {
  it('a buyer rates the carrier together with the provider; it is stored as its own kind and counts for the carrier', async () => {
    const s = setup({ partner: 'l1' });
    const r: any = await s.svc.create('b1', 'o1', 5, undefined, 4);
    const kinds = s.prisma.review.create.mock.calls.map((c: any) => c[0].data);
    expect(kinds[0]).toMatchObject({ revieweeId: 'p1', rating: 5 });
    expect(kinds[1]).toMatchObject({ revieweeId: 'l1', rating: 4, kind: 'LOGISTICS' });
    expect(s.prisma.reputation.update.mock.calls.map((c: any) => c[0].where.userId)).toEqual(['p1', 'l1']);
    expect(r.logisticsRating).toBe(4);
  });
  it('is refused when no logistics partner was used', async () => {
    await expect(setup().svc.create('b1', 'o1', 5, undefined, 4)).rejects.toMatchObject({ code: 'LOGISTICS_NOT_USED' });
  });
  it('only the buyer can rate the carrier', async () => {
    await expect(setup({ partner: 'l1' }).svc.create('p1', 'o1', 5, undefined, 4)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('rejects a carrier rating outside 1 to 5', async () => {
    await expect(setup({ partner: 'l1' }).svc.create('b1', 'o1', 5, undefined, 9)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('a buyer who already reviewed the provider can rate the carrier alone, once', async () => {
    const s = setup({ partner: 'l1' });
    await expect(s.svc.createLogistics('b1', 'o1', 3)).resolves.toEqual({ rating: 3 });
    expect(s.prisma.review.create.mock.calls[0][0].data).toMatchObject({ revieweeId: 'l1', kind: 'LOGISTICS' });
    await expect(setup({ partner: 'l1', dupe: true }).svc.createLogistics('b1', 'o1', 3)).rejects.toMatchObject({ code: 'ALREADY_REVIEWED' });
  });
  it('forOrder offers the carrier rating to the buyer only while it is still open, and keeps carrier reviews out of the party view', async () => {
    const carrier = { reviewerId: 'b1', revieweeId: 'l1', rating: 4, kind: 'LOGISTICS', comment: null, createdAt: new Date() };
    const open: any = await setup({ partner: 'l1' }).svc.forOrder('b1', 'o1');
    expect(open.logistics).toEqual({ used: true, mine: null, canRate: true });
    const done: any = await setup({ partner: 'l1', reviews: [carrier] }).svc.forOrder('b1', 'o1');
    expect(done.logistics).toEqual({ used: true, mine: { rating: 4 }, canRate: false });
    expect(done.mine).toBeNull();
    expect((await setup({ partner: 'l1' }).svc.forOrder('p1', 'o1') as any).logistics.used).toBe(false);
  });
});
