import { Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { DomainEvent, EventBus } from '../events/event-bus';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { displayRating, isValidRating, scoreX100, withinReviewWindow } from './reputation';

@Injectable()
export class ReviewsService implements OnModuleInit {
  constructor(private prisma: PrismaService, private outbox: OutboxService, private bus: EventBus, private audit: AuditService) {}

  onModuleInit() {
    // Recounting (not incrementing) makes this safe when the relay delivers an event twice.
    this.bus.on('order.completed', async (e: DomainEvent) => {
      const { providerId, orderId } = e.payload as { providerId?: string; orderId?: string };
      if (providerId) await this.refreshCompleted(providerId);
      // The carrier on that order has delivered one more job too.
      const partnerId = orderId ? await this.partnerOf(orderId) : null;
      if (partnerId) await this.refreshPartnerCompleted(partnerId);
    });
  }

  // The logistics partner assigned to an order's shipment, if there is one (FR-LOG-04).
  private async partnerOf(orderId: string): Promise<string | null> {
    const sh = await this.prisma.shipment.findUnique({ where: { orderId }, select: { logisticsPartnerId: true } });
    return sh?.logisticsPartnerId ?? null;
  }

  async refreshPartnerCompleted(partnerId: string) {
    const completed = await this.prisma.order.count({ where: { status: 'COMPLETED', shipment: { is: { logisticsPartnerId: partnerId } } } });
    await this.prisma.reputation.upsert({ where: { userId: partnerId }, create: { userId: partnerId, completed, score: scoreX100(0, 0) }, update: { completed } });
  }

  // Totals are bumped atomically in SQL so two simultaneous reviews cannot overwrite each other's count.
  private async applyRating(tx: Prisma.TransactionClient, revieweeId: string, rating: number) {
    await tx.$executeRaw`
      INSERT INTO "Reputation" ("userId", "ratingCount", "ratingSum", "score", "completed", "updatedAt")
      VALUES (${revieweeId}, 1, ${rating}, 0, 0, now())
      ON CONFLICT ("userId") DO UPDATE SET "ratingCount" = "Reputation"."ratingCount" + 1, "ratingSum" = "Reputation"."ratingSum" + ${rating}, "updatedAt" = now()`;
    const rep = await tx.reputation.findUniqueOrThrow({ where: { userId: revieweeId } });
    await tx.reputation.update({ where: { userId: revieweeId }, data: { score: scoreX100(rep.ratingCount, rep.ratingSum) } });
  }

  async refreshCompleted(providerId: string) {
    const completed = await this.prisma.order.count({ where: { providerId, status: 'COMPLETED' } });
    await this.prisma.reputation.upsert({ where: { userId: providerId }, create: { userId: providerId, completed, score: scoreX100(0, 0) }, update: { completed } });
  }

  // Either side of a completed order can review the other, once, within the window (FR-REV). A buyer may also rate the
  // logistics partner in the same form, when one was used (FR-LOG-07, DD-07).
  async create(userId: string, orderId: string, rating: number, comment?: string, logisticsRating?: number) {
    if (!isValidRating(rating)) throw new AppError('VALIDATION_FAILED', 'Choose 1 to 5 stars.', 400, [{ field: 'rating', issue: 'out_of_range' }]);
    if (logisticsRating !== undefined && !isValidRating(logisticsRating)) throw new AppError('VALIDATION_FAILED', 'Choose 1 to 5 stars.', 400, [{ field: 'logisticsRating', issue: 'out_of_range' }]);
    const order = await this.reviewable(userId, orderId);
    const revieweeId = order.buyerId === userId ? order.providerId : order.buyerId;
    const text = comment?.trim() || null;
    const partnerId = logisticsRating === undefined ? null : await this.logisticsPartnerFor(userId, order);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const review = await tx.review.create({ data: { orderId, reviewerId: userId, revieweeId, rating, comment: text } });
        await this.applyRating(tx, revieweeId, rating);
        await this.outbox.enqueue('review.received', { reviewId: review.id, orderId, revieweeId }, tx);
        if (partnerId && logisticsRating !== undefined) await this.rateCarrier(tx, orderId, userId, partnerId, logisticsRating);
        return { id: review.id, rating, comment: text, createdAt: review.createdAt, ...(logisticsRating !== undefined ? { logisticsRating } : {}) };
      });
    } catch (e) {
      if ((e as Prisma.PrismaClientKnownRequestError).code === 'P2002') throw new AppError('ALREADY_REVIEWED', 'You already reviewed this order.', 409);
      throw e;
    }
  }

  // Rating only the carrier, for a buyer who already reviewed the provider before the carrier was added to the form.
  async createLogistics(userId: string, orderId: string, rating: number) {
    if (!isValidRating(rating)) throw new AppError('VALIDATION_FAILED', 'Choose 1 to 5 stars.', 400, [{ field: 'rating', issue: 'out_of_range' }]);
    const order = await this.reviewable(userId, orderId);
    const partnerId = await this.logisticsPartnerFor(userId, order);
    try {
      await this.prisma.$transaction((tx) => this.rateCarrier(tx, orderId, userId, partnerId, rating));
    } catch (e) {
      if ((e as Prisma.PrismaClientKnownRequestError).code === 'P2002') throw new AppError('ALREADY_REVIEWED', 'You already rated the logistics partner for this order.', 409);
      throw e;
    }
    return { rating };
  }

  // A completed order the caller took part in, still inside the review window.
  private async reviewable(userId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || (order.buyerId !== userId && order.providerId !== userId)) throw new AppError('NOT_FOUND', 'Order not found.', 404);
    if (order.status !== 'COMPLETED' || !order.completedAt) throw new AppError('ORDER_INVALID_STATE', 'You can review an order once it is completed.', 409);
    if (!withinReviewWindow(order.completedAt, new Date())) throw new AppError('REVIEW_WINDOW_CLOSED', 'The time to review this order has passed.', 409);
    return order;
  }

  // Only the buyer rates the carrier, and only when a logistics partner was used on the order.
  private async logisticsPartnerFor(userId: string, order: { id: string; buyerId: string }): Promise<string> {
    if (order.buyerId !== userId) throw new AppError('FORBIDDEN', 'Only the buyer can rate the logistics partner.', 403);
    const partnerId = await this.partnerOf(order.id);
    if (!partnerId) throw new AppError('LOGISTICS_NOT_USED', 'No logistics partner was used on this order.', 409);
    return partnerId;
  }

  private async rateCarrier(tx: Prisma.TransactionClient, orderId: string, buyerId: string, partnerId: string, rating: number) {
    const review = await tx.review.create({ data: { orderId, reviewerId: buyerId, revieweeId: partnerId, rating, kind: 'LOGISTICS' } });
    await this.applyRating(tx, partnerId, rating);
    await this.outbox.enqueue('review.received', { reviewId: review.id, orderId, revieweeId: partnerId }, tx);
  }

  // Blind until both have written: you see the other side's review only after submitting your own, so nobody
  // rates defensively to match what they were given.
  async forOrder(userId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || (order.buyerId !== userId && order.providerId !== userId)) throw new AppError('NOT_FOUND', 'Order not found.', 404);
    const all = await this.prisma.review.findMany({ where: { orderId } });
    const reviews = all.filter((r) => (r.kind ?? 'PARTY') === 'PARTY');
    const mine = reviews.find((r) => r.reviewerId === userId) ?? null;
    const theirs = mine ? reviews.find((r) => r.reviewerId !== userId) ?? null : null;
    const pick = (r: typeof mine) => (r ? { id: r.id, rating: r.rating, comment: r.comment, reply: r.reply, createdAt: r.createdAt } : null);
    const canReview = order.status === 'COMPLETED' && !mine && !!order.completedAt && withinReviewWindow(order.completedAt, new Date());
    // The carrier rating (FR-LOG-07): offered to the buyer while the window is open, once, if a logistics partner was used.
    const open = order.status === 'COMPLETED' && !!order.completedAt && withinReviewWindow(order.completedAt, new Date());
    const myCarrier = all.find((r) => r.kind === 'LOGISTICS' && r.reviewerId === userId) ?? null;
    const usedCarrier = order.buyerId === userId ? !!(await this.partnerOf(orderId)) : false;
    const logistics = { used: usedCarrier, mine: myCarrier ? { rating: myCarrier.rating } : null, canRate: usedCarrier && open && !myCarrier };
    // The reviewed provider can answer the other side's review once, if it has not been removed.
    const canReply = !!theirs && !theirs.hiddenAt && !theirs.reply && theirs.revieweeId === userId && order.providerId === userId;
    return { mine: pick(mine), theirs: theirs?.hiddenAt ? null : pick(theirs), canReview, canReply, logistics };
  }

  // FR-REV-04: an administrator removes a review that breaks policy, and says why. The rating no longer counts toward the
  // person's score, and the review stays in the database for the record.
  async hide(adminId: string, adminRole: string, reviewId: string, reason: string) {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.review.updateMany({ where: { id: reviewId, hiddenAt: null }, data: { hiddenAt: new Date(), hiddenReason: reason.trim(), hiddenBy: adminId } });
      if (claimed.count !== 1) throw new AppError('NOT_FOUND', 'Review not found, or already removed.', 404);
      const r = await tx.review.findUniqueOrThrow({ where: { id: reviewId } });
      await tx.$executeRaw`UPDATE "Reputation" SET "ratingCount" = GREATEST("ratingCount" - 1, 0), "ratingSum" = GREATEST("ratingSum" - ${r.rating}, 0), "updatedAt" = now() WHERE "userId" = ${r.revieweeId}`;
      const rep = await tx.reputation.findUnique({ where: { userId: r.revieweeId } });
      if (rep) await tx.reputation.update({ where: { userId: r.revieweeId }, data: { score: scoreX100(rep.ratingCount, rep.ratingSum) } });
      await this.audit.record({ actorId: adminId, actorRole: adminRole, action: 'REVIEW_REMOVED', entityType: 'Review', entityId: reviewId, after: { reason: reason.trim(), rating: r.rating } }, tx);
      return { id: reviewId, removed: true };
    });
  }

  // FR-REV-06: the person who was reviewed may answer once, in public. The reply can be removed with the review.
  async reply(userId: string, reviewId: string, text: string) {
    const body = text.trim();
    if (body.length < 2 || body.length > 1000) throw new AppError('VALIDATION_FAILED', 'Write a reply of up to 1000 characters.', 400, [{ field: 'reply', issue: 'length' }]);
    const r = await this.prisma.review.findUnique({ where: { id: reviewId } });
    if (!r || r.revieweeId !== userId || r.hiddenAt) throw new AppError('NOT_FOUND', 'Review not found.', 404);
    const done = await this.prisma.review.updateMany({ where: { id: reviewId, reply: null }, data: { reply: body, repliedAt: new Date() } });
    if (done.count !== 1) throw new AppError('ALREADY_REPLIED', 'You have already replied to this review.', 409);
    await this.outbox.enqueue('review.replied', { reviewId, orderId: r.orderId, reviewerId: r.reviewerId, revieweeId: userId });
    return { id: reviewId, reply: body };
  }

  // For the admin list: recent reviews, newest first, with who wrote and received them.
  async adminList(limit: number, cursor?: string, hidden = false) {
    const after = decodeCursor(cursor);
    const rows = await this.prisma.review.findMany({
      where: { hiddenAt: hidden ? { not: null } : null },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = toPage(rows, limit);
    const ids = [...new Set(page.items.flatMap((r) => [r.reviewerId, r.revieweeId]))];
    const names = await this.prisma.profile.findMany({ where: { userId: { in: ids } }, select: { userId: true, displayName: true } });
    const name = (id: string) => names.find((n) => n.userId === id)?.displayName ?? id.slice(0, 8);
    return { ...page, items: page.items.map((r) => ({ id: r.id, orderId: r.orderId, rating: r.rating, comment: r.comment, kind: r.kind, reviewer: name(r.reviewerId), reviewee: name(r.revieweeId), createdAt: r.createdAt, hiddenAt: r.hiddenAt, hiddenReason: r.hiddenReason })) };
  }

  async forProvider(providerId: string, limit: number, cursor?: string) {
    // Reviews are public for providers only; what a provider wrote about a buyer stays between the parties.
    const who = await this.prisma.user.findFirst({ where: { id: providerId, status: 'ACTIVE', role: { in: ['AGENT', 'SUPPLIER', 'LOGISTICS'] } }, select: { id: true } });
    if (!who) throw new AppError('NOT_FOUND', 'Provider not found.', 404);
    const after = decodeCursor(cursor);
    const rows = await this.prisma.review.findMany({
      where: { revieweeId: providerId, reviewerId: { not: providerId }, hiddenAt: null },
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
      items: page.items.map((r) => ({ id: r.id, rating: r.rating, comment: r.comment, reply: r.reply, repliedAt: r.repliedAt, createdAt: r.createdAt, reviewer: names.find((n) => n.userId === r.reviewerId)?.displayName ?? null })),
    };
  }
}
