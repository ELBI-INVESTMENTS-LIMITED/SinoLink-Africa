import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { OutboxService } from '../events/outbox.service';
import { ConfigStore } from '../config/config-store.module';
import { PrismaService } from '../prisma/prisma.module';
import { EscrowService } from './escrow.service';

// Payouts at or above this amount (in the currency's minor units) need a second finance administrator (BRL-06).
// Editable under Configuration as "payout.dualApproval", for example { "USD": 500000, "default": 2000000 }.
// A currency with no figure and no "default" is paid on one approval.
export const DEFAULT_DUAL_APPROVAL: Record<string, number> = { USD: 500_000, CNY: 3_500_000 };

@Injectable()
export class PayoutsService {
  constructor(private prisma: PrismaService, private escrow: EscrowService, private audit: AuditService, private outbox: OutboxService, private config: ConfigStore) {}

  private async thresholds() {
    return this.config.get<Record<string, number>>('payout.dualApproval', DEFAULT_DUAL_APPROVAL);
  }

  private static needsSecond(t: Record<string, number>, currency: string, amount: bigint) {
    const limit = t[currency] ?? t.default;
    return typeof limit === 'number' && limit >= 0 && amount >= BigInt(Math.trunc(limit));
  }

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
    const t = await this.thresholds();
    return {
      ...page,
      items: page.items.map((p) => ({ ...p, providerName: profiles.find((x) => x.userId === p.providerId)?.displayName ?? null, needsApproval: PayoutsService.needsSecond(t, p.currency, p.amountMinor) })),
    };
  }

  // A second finance administrator signs off a large payout before it can be paid. Whoever marks it paid must be someone else.
  async approve(adminId: string, adminRole: string, id: string) {
    const t = await this.thresholds();
    return this.prisma.$transaction(async (tx) => {
      const p = await tx.payout.findUnique({ where: { id } });
      if (!p) throw new AppError('NOT_FOUND', 'Payout not found.', 404);
      if (p.status !== 'PENDING') throw new AppError('ALREADY_PAID', 'This payout was already paid.', 409);
      if (!PayoutsService.needsSecond(t, p.currency, p.amountMinor)) throw new AppError('APPROVAL_NOT_NEEDED', 'This payout is below the amount that needs a second approver.', 409);
      const claim = await tx.payout.updateMany({ where: { id, status: 'PENDING', approvedBy: null }, data: { approvedBy: adminId, approvedAt: new Date() } });
      if (claim.count !== 1) throw new AppError('ALREADY_APPROVED', 'This payout was already approved.', 409);
      await this.audit.record({ actorId: adminId, actorRole: adminRole, action: 'PAYOUT_APPROVED', entityType: 'Payout', entityId: id, after: { amountMinor: p.amountMinor, currency: p.currency } }, tx);
      return { id, approved: true as const };
    });
  }

  // Finance records that the money was sent. The status guard in the WHERE makes this happen once even on a double click.
  async markPaid(adminId: string, adminRole: string, id: string, reference: string) {
    const t = await this.thresholds();
    return this.prisma.$transaction(async (tx) => {
      const p = await tx.payout.findUnique({ where: { id } });
      if (!p) throw new AppError('NOT_FOUND', 'Payout not found.', 404);
      if (p.status === 'PENDING' && PayoutsService.needsSecond(t, p.currency, p.amountMinor)) {
        if (!p.approvedBy) throw new AppError('APPROVAL_REQUIRED', 'A second finance administrator must approve this payout first.', 409);
        if (p.approvedBy === adminId) throw new AppError('DUAL_CONTROL', 'A different administrator must pay out what you approved.', 403);
      }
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
