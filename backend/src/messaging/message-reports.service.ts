import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { PrismaService } from '../prisma/prisma.module';

// Administrator side of FR-MSG-06: the queue of reports people have made about a conversation.
@Injectable()
export class MessageReportsService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  async list(status: 'OPEN' | 'REVIEWED' = 'OPEN') {
    const rows = await this.prisma.messageReport.findMany({ where: { status }, orderBy: { createdAt: 'desc' }, take: 100 });
    const ids = [...new Set(rows.flatMap((r) => [r.reporterId, r.reportedId]))];
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, phone: true, role: true, profile: { select: { displayName: true } } } });
    const byId = new Map(users.map((u) => [u.id, u]));
    const who = (id: string) => {
      const u = byId.get(id);
      return { id, role: u?.role ?? null, name: u?.profile?.displayName ?? u?.email ?? u?.phone ?? 'Unknown' };
    };
    return rows.map((r) => ({
      id: r.id, threadId: r.threadId, reason: r.reason, messageBody: r.messageBody, status: r.status,
      createdAt: r.createdAt, reviewedAt: r.reviewedAt, reviewNote: r.reviewNote,
      reporter: who(r.reporterId), reported: who(r.reportedId),
    }));
  }

  // Marks a report reviewed with a note. Acting on the account (suspending it) is a separate, audited step on the user.
  async review(actor: { id: string; role: string; ip?: string | null; correlationId?: string | null }, id: string, note: string) {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.messageReport.updateMany({
        where: { id, status: 'OPEN' },
        data: { status: 'REVIEWED', reviewedBy: actor.id, reviewedAt: new Date(), reviewNote: note.trim() },
      });
      if (claimed.count !== 1) throw new AppError('NOT_FOUND', 'This report was not found or has already been reviewed.', 404);
      await this.audit.record(
        { actorId: actor.id, actorRole: actor.role, action: 'MESSAGE_REPORT_REVIEWED', entityType: 'MessageReport', entityId: id, after: { note }, ip: actor.ip, correlationId: actor.correlationId },
        tx,
      );
      return { id, status: 'REVIEWED' };
    });
  }
}
