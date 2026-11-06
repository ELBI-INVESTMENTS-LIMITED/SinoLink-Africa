import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { EscrowService } from './escrow.service';

@Injectable()
export class PayoutsService {
  constructor(private prisma: PrismaService, private escrow: EscrowService, private audit: AuditService, private outbox: OutboxService) {}

  async list(status: 'PENDING' | 'PAID' | undefined, limit: number, cursor?: string) {
    const after = decodeCursor(cursor);
    const rows = await this.prisma.payout.findMany({
      where: status ? { status } : {},
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = toPage(rows, limit);
    const profiles = await this.prisma.profile.findMany({ where: { userId: { in: page.items.map((p) => p.providerId) } }, select: { userId: true, displayName: true } });
    return { ...page, items: page.items.map((p) => ({ ...p, providerName: profiles.find((x) => x.userId === p.providerId)?.displayName ?? null })) };
  }

  // Finance records that the money was sent. The status guard in the WHERE makes this happen once even on a double click.
  async markPaid(adminId: string, adminRole: string, id: string, reference: string) {
    return this.prisma.$transaction(async (tx) => {
      const p = await tx.payout.findUnique({ where: { id } });
      if (!p) throw new AppError('NOT_FOUND', 'Payout not found.', 404);
      const claim = await tx.payout.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'PAID', paidAt: new Date(), paidBy: adminId, reference } });
      if (claim.count !== 1) throw new AppError('ALREADY_PAID', 'This payout was already paid.', 409);
      const order = await tx.order.findUniqueOrThrow({ where: { id: p.orderId } });
      await this.escrow.payout(tx, order, p.amountMinor, p.kind === 'LOGISTICS' ? 'LOGISTICS' : 'PROVIDER');
      await this.audit.record({ actorId: adminId, actorRole: adminRole, action: 'PAYOUT_PAID', entityType: 'Payout', entityId: id, after: { amountMinor: p.amountMinor, currency: p.currency, reference } }, tx);
      await this.outbox.enqueue('payout.paid', { payoutId: id, providerId: p.providerId }, tx);
      return { id, status: 'PAID' as const };
    });
  }
}
