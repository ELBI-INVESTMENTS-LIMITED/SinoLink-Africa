import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { OutboxService } from '../events/outbox.service';
import { canTransition, OrderStatus } from '../orders/order-state';
import { transitionOrder } from '../orders/order-transition';
import { EscrowService } from '../payments/escrow.service';
import { PaymentsService } from '../payments/payments.service';
import { PrismaService } from '../prisma/prisma.module';

export type DisputeOutcome = 'RELEASE' | 'REFUND';

@Injectable()
export class DisputesService {
  constructor(
    private prisma: PrismaService,
    private escrow: EscrowService,
    private payments: PaymentsService,
    private audit: AuditService,
    private outbox: OutboxService,
  ) {}

  // FR-DSP: either party can open a dispute on a paid, live order. The order moves to DISPUTED and its escrow is
  // frozen in the same transaction, so no release path can run while it is open.
  async open(userId: string, orderId: string, reason: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || (order.buyerId !== userId && order.providerId !== userId)) throw new AppError('NOT_FOUND', 'Order not found.', 404);
    if (!canTransition(order.status as OrderStatus, 'DISPUTE')) throw new AppError('ORDER_INVALID_STATE', 'A dispute cannot be opened on this order now.', 409);
    return this.prisma.$transaction(async (tx) => {
      await transitionOrder(tx, order, 'DISPUTE', userId, { escrowFrozen: true }, reason);
      const d = await tx.dispute.create({ data: { orderId, openedBy: userId, reason, priorStatus: order.status } });
      await this.audit.record({ actorId: userId, action: 'DISPUTE_OPENED', entityType: 'Dispute', entityId: d.id, after: { orderId, reason } }, tx);
      await this.outbox.enqueue('dispute.opened', { disputeId: d.id, orderId, buyerId: order.buyerId, providerId: order.providerId }, tx);
      return d;
    });
  }

  async list(status: 'OPEN' | 'RESOLVED' | undefined, limit: number, cursor?: string) {
    const after = decodeCursor(cursor);
    const rows = await this.prisma.dispute.findMany({
      where: status ? { status } : {},
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    return toPage(rows, limit);
  }

  async get(id: string) {
    const d = await this.prisma.dispute.findUnique({ where: { id }, include: { order: true } });
    if (!d) throw new AppError('NOT_FOUND', 'Dispute not found.', 404);
    const [messages, evidence, request] = await Promise.all([
      this.prisma.thread.findMany({ where: { requestId: d.order.requestId, buyerId: d.order.buyerId, providerId: d.order.providerId }, select: { id: true } }),
      this.prisma.orderEvidence.findMany({ where: { orderId: d.orderId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.sourcingRequest.findUnique({ where: { id: d.order.requestId }, select: { title: true } }),
    ]);
    const approval = await this.prisma.releaseRequest.findUnique({ where: { disputeId: id } });
    return { ...d, requestTitle: request?.title ?? null, threadIds: messages.map((m) => m.id), evidence: evidence.map((e) => ({ ...e, storageKey: undefined })), approval };
  }

  // Step one of dual control: a support agent proposes the outcome. Nothing moves yet.
  async decide(adminId: string, adminRole: string, disputeId: string, outcome: DisputeOutcome, note: string) {
    return this.prisma.$transaction(async (tx) => {
      const d = await tx.dispute.findUnique({ where: { id: disputeId } });
      if (!d) throw new AppError('NOT_FOUND', 'Dispute not found.', 404);
      if (d.status !== 'OPEN') throw new AppError('DISPUTE_CLOSED', 'This dispute is already resolved.', 409);
      if (await tx.releaseRequest.findUnique({ where: { disputeId } })) throw new AppError('DECISION_PENDING', 'A decision is already waiting for approval.', 409);
      await tx.dispute.update({ where: { id: disputeId }, data: { outcome, decidedBy: adminId, decisionNote: note } });
      const rr = await tx.releaseRequest.create({ data: { disputeId, orderId: d.orderId, outcome, requestedBy: adminId } });
      await this.audit.record({ actorId: adminId, actorRole: adminRole, action: 'DISPUTE_DECISION_PROPOSED', entityType: 'Dispute', entityId: disputeId, after: { outcome, note } }, tx);
      return rr;
    });
  }

  // Step two: a different finance approver executes it. The same person cannot propose and approve (BRL dual control).
  async approve(adminId: string, adminRole: string, releaseRequestId: string) {
    let payBack: { ref: string; amount: bigint } | null = null;
    const out = await this.prisma.$transaction(async (tx) => {
      const rr = await tx.releaseRequest.findUnique({ where: { id: releaseRequestId } });
      if (!rr) throw new AppError('NOT_FOUND', 'Request not found.', 404);
      if (rr.executedAt) throw new AppError('ALREADY_EXECUTED', 'This decision was already carried out.', 409);
      if (rr.requestedBy === adminId) throw new AppError('DUAL_CONTROL', 'A different administrator must approve this decision.', 403);
      // Claim before moving money so a double click or two approvers cannot execute twice.
      const claim = await tx.releaseRequest.updateMany({ where: { id: rr.id, executedAt: null }, data: { approvedBy: adminId, executedAt: new Date() } });
      if (claim.count !== 1) throw new AppError('ALREADY_EXECUTED', 'This decision was already carried out.', 409);

      const order = await tx.order.findUniqueOrThrow({ where: { id: rr.orderId } });
      // Lift the freeze first, in this transaction, so release or refund runs through the normal single path.
      await tx.order.update({ where: { id: order.id }, data: { escrowFrozen: false } });
      const unfrozen = { ...order, escrowFrozen: false };
      let status: OrderStatus;
      if (rr.outcome === 'RELEASE') {
        status = await transitionOrder(tx, order, 'RESOLVE_RELEASE', adminId, { completedAt: new Date() }, 'dispute resolved for provider');
        await this.escrow.release(tx, unfrozen, 'COMPLETED');
      } else {
        status = await transitionOrder(tx, order, 'RESOLVE_REFUND', adminId, {}, 'dispute resolved for buyer');
        const amount = await this.escrow.refund(tx, unfrozen);
        const pay = await tx.payment.findFirst({ where: { orderId: order.id, status: 'REFUNDED' }, orderBy: { updatedAt: 'desc' } });
        if (pay && amount > 0n) payBack = { ref: pay.gatewayRef, amount };
      }
      await tx.dispute.update({ where: { id: rr.disputeId }, data: { status: 'RESOLVED', resolvedAt: new Date() } });
      await this.audit.record({ actorId: adminId, actorRole: adminRole, action: 'DISPUTE_RESOLVED', entityType: 'Dispute', entityId: rr.disputeId, after: { outcome: rr.outcome, status } }, tx);
      await this.outbox.enqueue('dispute.resolved', { disputeId: rr.disputeId, orderId: order.id, buyerId: order.buyerId, providerId: order.providerId, outcome: rr.outcome }, tx);
      return { status, outcome: rr.outcome };
    });
    const pb = payBack as { ref: string; amount: bigint } | null;
    if (pb) await this.payments.payBack(pb.ref, pb.amount);
    return out;
  }
}
