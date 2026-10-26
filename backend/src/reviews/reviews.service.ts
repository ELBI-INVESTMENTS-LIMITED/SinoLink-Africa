import { Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { DomainEvent, EventBus } from '../events/event-bus';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { displayRating, isValidRating, scoreX100, withinReviewWindow } from './reputation';

@Injectable()
export class ReviewsService implements OnModuleInit {
  constructor(private prisma: PrismaService, private outbox: OutboxService, private bus: EventBus) {}

  onModuleInit() {
    // Recounting (not incrementing) makes this safe when the relay delivers an event twice.
    this.bus.on('order.completed', async (e: DomainEvent) => {
      const providerId = (e.payload as { providerId?: string }).providerId;
      if (providerId) await this.refreshCompleted(providerId);
    });
  }

  async refreshCompleted(providerId: string) {
    const completed = await this.prisma.order.count({ where: { providerId, status: 'COMPLETED' } });
    await this.prisma.reputation.upsert({ where: { userId: providerId }, create: { userId: providerId, completed, score: scoreX100(0, 0) }, update: { completed } });
  }

  // Either side of a completed order can review the other, once, within the window (FR-REV).
  async create(userId: string, orderId: string, rating: number, comment?: string) {
    if (!isValidRating(rating)) throw new AppError('VALIDATION_FAILED', 'Choose 1 to 5 stars.', 400, [{ field: 'rating', issue: 'out_of_range' }]);
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || (order.buyerId !== userId && order.providerId !== userId)) throw new AppError('NOT_FOUND', 'Order not found.', 404);
    if (order.status !== 'COMPLETED' || !order.completedAt) throw new AppError('ORDER_INVALID_STATE', 'You can review an order once it is completed.', 409);
    if (!withinReviewWindow(order.completedAt, new Date())) throw new AppError('REVIEW_WINDOW_CLOSED', 'The time to review this order has passed.', 409);
    const revieweeId = order.buyerId === userId ? order.providerId : order.buyerId;
    const text = comment?.trim() || null;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const review = await tx.review.create({ data: { orderId, reviewerId: userId, revieweeId, rating, comment: text } });
        // Totals are bumped atomically in SQL so two simultaneous reviews cannot overwrite each other's count.
        await tx.$executeRaw`
          INSERT INTO "Reputation" ("userId", "ratingCount", "ratingSum", "score", "completed", "updatedAt")
          VALUES (${revieweeId}, 1, ${rating}, 0, 0, now())
          ON CONFLICT ("userId") DO UPDATE SET "ratingCount" = "Reputation"."ratingCount" + 1, "ratingSum" = "Reputation"."ratingSum" + ${rating}, "updatedAt" = now()`;
        const rep = await tx.reputation.findUniqueOrThrow({ where: { userId: revieweeId } });
        await tx.reputation.update({ where: { userId: revieweeId }, data: { score: scoreX100(rep.ratingCount, rep.ratingSum) } });
        await this.outbox.enqueue('review.received', { reviewId: review.id, orderId, revieweeId }, tx);
        return { id: review.id, rating, comment: text, createdAt: review.createdAt };
      });
    } catch (e) {
      if ((e as Prisma.PrismaClientKnownRequestError).code === 'P2002') throw new AppError('ALREADY_REVIEWED', 'You already reviewed this order.', 409);
      throw e;
    }
  }

  // Blind until both have written: you see the other side's review only after submitting your own, so nobody
  // rates defensively to match what they were given.
  async forOrder(userId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || (order.buyerId !== userId && order.providerId !== userId)) throw new AppError('NOT_FOUND', 'Order not found.', 404);
    const reviews = await this.prisma.review.findMany({ where: { orderId } });
    const mine = reviews.find((r) => r.reviewerId === userId) ?? null;
    const theirs = mine ? reviews.find((r) => r.reviewerId !== userId) ?? null : null;
    const pick = (r: typeof mine) => (r ? { rating: r.rating, comment: r.comment, createdAt: r.createdAt } : null);
    const canReview = order.status === 'COMPLETED' && !mine && !!order.completedAt && withinReviewWindow(order.completedAt, new Date());
    return { mine: pick(mine), theirs: pick(theirs), canReview };
  }

  async forProvider(providerId: string, limit: number, cursor?: string) {
    // Reviews are public for providers only; what a provider wrote about a buyer stays between the parties.
    const who = await this.prisma.user.findFirst({ where: { id: providerId, status: 'ACTIVE', role: { in: ['AGENT', 'SUPPLIER', 'LOGISTICS'] } }, select: { id: true } });
    if (!who) throw new AppError('NOT_FOUND', 'Provider not found.', 404);
    const after = decodeCursor(cursor);
    const rows = await this.prisma.review.findMany({
      where: { revieweeId: providerId, reviewerId: { not: providerId } },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = toPage(rows, limit);
    const names = await this.prisma.profile.findMany({ where: { userId: { in: page.items.map((r) => r.reviewerId) } }, select: { userId: true, displayName: true } });
    const rep = await this.prisma.reputation.findUnique({ where: { userId: providerId } });
    return {
      ...page,
      summary: displayRating(rep?.ratingCount ?? 0, rep?.score ?? 0),
      items: page.items.map((r) => ({ id: r.id, rating: r.rating, comment: r.comment, createdAt: r.createdAt, reviewer: names.find((n) => n.userId === r.reviewerId)?.displayName ?? null })),
    };
  }
}
