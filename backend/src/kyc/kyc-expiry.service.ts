import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';

const INTERVAL_MS = 6 * 3_600_000; // the work is idempotent, so a few runs a day is the same as one
export const WARN_DAYS = 30;

const isBuyer = (role?: string | null) => role === 'BUYER_INDIVIDUAL' || role === 'BUYER_BUSINESS';

// KYC expiry check (FR-KYC-08, SRS 8.5): flag documents that expire within 30 days, and lapse the approval on the date.
@Injectable()
export class KycExpiryService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('KycExpiry');
  private timer?: NodeJS.Timeout;

  constructor(private prisma: PrismaService, private outbox: OutboxService, private audit: AuditService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.OUTBOX_RELAY === 'off') return;
    this.timer = setInterval(() => void this.run().catch((e) => this.log.error(e)), INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async run(now = new Date()) {
    const expired = await this.expireDue(now);
    const warned = await this.warnDue(now);
    return { expired, warned };
  }

  // Approved cases with a document past its date lose their approval; the person is told to send a new one.
  async expireDue(now = new Date()): Promise<number> {
    const cases = await this.prisma.kycCase.findMany({
      where: { status: 'APPROVED', documents: { some: { expiryDate: { lte: now } } } },
      include: { documents: { where: { expiryDate: { lte: now } }, select: { docType: true } } },
      take: 200,
    });
    let n = 0;
    for (const c of cases) {
      const done = await this.prisma.$transaction(async (tx) => {
        const res = await tx.kycCase.updateMany({ where: { id: c.id, status: 'APPROVED' }, data: { status: 'EXPIRED' } });
        if (res.count === 0) return false; // decided by someone else meanwhile
        const user = await tx.user.findUnique({ where: { id: c.userId }, select: { role: true } });
        await this.audit.record({ actorId: null, action: 'KYC_EXPIRED', entityType: 'KycCase', entityId: c.id, before: { status: 'APPROVED' }, after: { status: 'EXPIRED', docTypes: c.documents.map((d) => d.docType) } }, tx);
        await this.outbox.enqueue('kyc.expired', { caseId: c.id, userId: c.userId, buyer: isBuyer(user?.role) }, tx);
        return true;
      });
      if (done) n++;
    }
    return n;
  }

  // One notice per document, 30 days before it runs out.
  async warnDue(now = new Date()): Promise<number> {
    const horizon = new Date(now.getTime() + WARN_DAYS * 86_400_000);
    const docs = await this.prisma.kycDocument.findMany({
      where: { expiryWarnedAt: null, expiryDate: { gt: now, lte: horizon }, case: { status: 'APPROVED' } },
      include: { case: { select: { id: true, userId: true } } },
      take: 200,
    });
    let n = 0;
    for (const d of docs) {
      await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.findUnique({ where: { id: d.case.userId }, select: { role: true } });
        await tx.kycDocument.update({ where: { id: d.id }, data: { expiryWarnedAt: now } });
        await this.outbox.enqueue('kyc.expiring', { caseId: d.case.id, userId: d.case.userId, buyer: isBuyer(user?.role), docType: d.docType, expiryDate: d.expiryDate }, tx);
      });
      n++;
    }
    return n;
  }
}
