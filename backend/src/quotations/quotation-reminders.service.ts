import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';

const INTERVAL_MS = 5 * 60_000; // SRS 8.5: quotation expiry runs every 5 minutes
export const REMINDER_HOURS = 24;

// Quotation expiry reminders (SRS 8.5): the buyer and the provider are told once, 24 hours before a quotation stops
// being valid, and once when it has expired. Only the quotation's current version counts, and only while it is open.
@Injectable()
export class QuotationReminders implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('QuotationReminders');
  private timer?: NodeJS.Timeout;

  constructor(private prisma: PrismaService, private outbox: OutboxService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.OUTBOX_RELAY === 'off') return;
    this.timer = setInterval(() => void this.run().catch((e) => this.log.error(e)), INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async run(now = new Date()) {
    return { expiring: await this.remind(now), expired: await this.notifyExpired(now) };
  }

  async remind(now = new Date()): Promise<number> {
    const horizon = new Date(now.getTime() + REMINDER_HOURS * 3_600_000);
    const rows = await this.prisma.quotationVersion.findMany({
      where: { expiryWarnedAt: null, validUntil: { gt: now, lte: horizon }, quotation: { status: 'SUBMITTED', request: { status: 'OPEN' } } },
      include: { quotation: { include: { request: { select: { id: true, buyerId: true } } } } },
      take: 200,
    });
    let n = 0;
    for (const v of rows) {
      if (v.version !== v.quotation.currentVersion) continue; // an older version, replaced by a revision
      await this.prisma.$transaction(async (tx) => {
        await tx.quotationVersion.update({ where: { id: v.id }, data: { expiryWarnedAt: now } });
        await this.outbox.enqueue('quotation.expiring', { quotationId: v.quotationId, requestId: v.quotation.requestId, buyerId: v.quotation.request.buyerId, providerId: v.quotation.providerId }, tx);
      });
      n++;
    }
    return n;
  }

  async notifyExpired(now = new Date()): Promise<number> {
    const rows = await this.prisma.quotationVersion.findMany({
      where: { expiredNotifiedAt: null, validUntil: { lte: now }, quotation: { status: 'SUBMITTED', request: { status: 'OPEN' } } },
      include: { quotation: { include: { request: { select: { id: true, buyerId: true } } } } },
      take: 200,
    });
    let n = 0;
    for (const v of rows) {
      if (v.version !== v.quotation.currentVersion) continue;
      await this.prisma.$transaction(async (tx) => {
        await tx.quotationVersion.update({ where: { id: v.id }, data: { expiredNotifiedAt: now, expiryWarnedAt: v.expiryWarnedAt ?? now } });
        await this.outbox.enqueue('quotation.expired', { quotationId: v.quotationId, requestId: v.quotation.requestId, buyerId: v.quotation.request.buyerId, providerId: v.quotation.providerId }, tx);
      });
      n++;
    }
    return n;
  }
}
