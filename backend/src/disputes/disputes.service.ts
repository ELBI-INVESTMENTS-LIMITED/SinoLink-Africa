import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { OutboxService } from '../events/outbox.service';
import { canTransition, OrderStatus } from '../orders/order-state';
import { transitionOrder } from '../orders/order-transition';
import { EscrowService } from '../payments/escrow.service';
import { PaymentsService } from '../payments/payments.service';
import { PrismaService } from '../prisma/prisma.module';
import { intakeImage } from '../storage/image';
import { ScannerAdapter, StorageAdapter } from '../storage/storage.module';

export type DisputeOutcome = 'RELEASE' | 'REFUND';

// FR-DSP categories; the mobile app shows the same list.
export const DISPUTE_CATEGORIES = ['NOT_AS_DESCRIBED', 'WRONG_OR_MISSING', 'DAMAGED_IN_TRANSIT', 'LATE_OR_NO_DELIVERY', 'UNAUTHORISED_CHARGE', 'PROVIDER_UNRESPONSIVE', 'OTHER'] as const;
export type DisputeCategory = (typeof DISPUTE_CATEGORIES)[number];

const EVIDENCE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' };
const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
const MAX_RESPONSE_PHOTOS = 5;

@Injectable()
export class DisputesService {
  constructor(
    private prisma: PrismaService,
    private escrow: EscrowService,
    private payments: PaymentsService,
    private audit: AuditService,
    private outbox: OutboxService,
    private storage: StorageAdapter,
    private scanner: ScannerAdapter,
  ) {}

  // FR-DSP: either party can open a dispute on a paid, live order. The order moves to DISPUTED and its escrow is
  // frozen in the same transaction, so no release path can run while it is open.
  async open(userId: string, orderId: string, reason: string, category: DisputeCategory = 'OTHER') {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || (order.buyerId !== userId && order.providerId !== userId)) throw new AppError('NOT_FOUND', 'Order not found.', 404);
    if (!canTransition(order.status as OrderStatus, 'DISPUTE')) throw new AppError('ORDER_INVALID_STATE', 'A dispute cannot be opened on this order now.', 409);
    return this.prisma.$transaction(async (tx) => {
      await transitionOrder(tx, order, 'DISPUTE', userId, { escrowFrozen: true }, reason);
      const d = await tx.dispute.create({ data: { orderId, openedBy: userId, reason, category, priorStatus: order.status } });
      await this.audit.record({ actorId: userId, action: 'DISPUTE_OPENED', entityType: 'Dispute', entityId: d.id, after: { orderId, reason, category } }, tx);
      await this.outbox.enqueue('dispute.opened', { disputeId: d.id, orderId, buyerId: order.buyerId, providerId: order.providerId }, tx);
      return d;
    });
  }

  // The dispute on an order as either party sees it: what was raised, by whom, and every response so far.
  async forOrder(userId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || (order.buyerId !== userId && order.providerId !== userId)) throw new AppError('NOT_FOUND', 'Order not found.', 404);
    const d = await this.prisma.dispute.findFirst({ where: { orderId }, orderBy: { createdAt: 'desc' }, include: { responses: { orderBy: { createdAt: 'asc' } } } });
    if (!d) throw new AppError('NOT_FOUND', 'There is no dispute on this order.', 404);
    const side = (id: string) => (id === order.buyerId ? 'BUYER' : 'PROVIDER');
    return {
      id: d.id, orderId, status: d.status, category: d.category, reason: d.reason, openedBy: side(d.openedBy), createdAt: d.createdAt,
      resolvedAt: d.resolvedAt, outcome: d.status === 'RESOLVED' ? d.outcome : null, you: side(userId),
      responses: (await this.withPhotoUrls(d.responses)).map((r) => ({ id: r.id, from: side(r.authorId), body: r.body, photos: r.photos, createdAt: r.createdAt })),
    };
  }

  async evidenceUpload(userId: string, disputeId: string, contentType: string, sizeBytes: number) {
    await this.openDisputeFor(userId, disputeId);
    const ext = EVIDENCE_EXT[contentType];
    if (!ext) throw new AppError('VALIDATION_FAILED', 'Only JPG and PNG photos are accepted.', 400, [{ field: 'contentType', issue: 'unsupported' }]);
    if (sizeBytes < 1 || sizeBytes > MAX_EVIDENCE_BYTES) throw new AppError('VALIDATION_FAILED', 'Photos must be 5 MB or smaller.', 400, [{ field: 'sizeBytes', issue: 'too_large' }]);
    const key = `disputes/${disputeId}/${randomUUID()}.${ext}`;
    return { key, upload: await this.storage.presignUpload(key, contentType, MAX_EVIDENCE_BYTES) };
  }

  // Either party may add to an open dispute. A resolved one is a final record (FR-DSP-05).
  async respond(userId: string, disputeId: string, body: string, photoKeys: string[] = []) {
    const { dispute, order } = await this.openDisputeFor(userId, disputeId);
    if (photoKeys.length > MAX_RESPONSE_PHOTOS) throw new AppError('VALIDATION_FAILED', `Add at most ${MAX_RESPONSE_PHOTOS} photos.`, 400, [{ field: 'photoKeys', issue: 'too_many' }]);
    for (const key of photoKeys) {
      if (!key.startsWith(`disputes/${disputeId}/`)) throw new AppError('VALIDATION_FAILED', 'Unknown upload.', 400, [{ field: 'photoKeys', issue: 'invalid' }]);
      await intakeImage(this.storage, this.scanner, key, 1600);
    }
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.disputeResponse.create({ data: { disputeId, authorId: userId, body, storageKeys: photoKeys } });
      await this.audit.record({ actorId: userId, action: 'DISPUTE_RESPONSE_ADDED', entityType: 'Dispute', entityId: disputeId, after: { photos: photoKeys.length } }, tx);
      await this.outbox.enqueue('dispute.response', { disputeId, orderId: dispute.orderId, buyerId: order.buyerId, providerId: order.providerId, authorId: userId }, tx);
      return { id: r.id, createdAt: r.createdAt };
    });
  }

  private async openDisputeFor(userId: string, disputeId: string) {
    const dispute = await this.prisma.dispute.findUnique({ where: { id: disputeId }, include: { order: true } });
    const order = dispute?.order;
    if (!dispute || !order || (order.buyerId !== userId && order.providerId !== userId)) throw new AppError('NOT_FOUND', 'Dispute not found.', 404);
    if (dispute.status !== 'OPEN') throw new AppError('DISPUTE_CLOSED', 'This dispute is already resolved.', 409);
    return { dispute, order };
  }

  private withPhotoUrls<T extends { storageKeys: string[] }>(rows: T[]) {
    return Promise.all(rows.map(async ({ storageKeys, ...r }) => ({ ...r, photos: await Promise.all(storageKeys.map((k) => this.storage.presignDownload(k, 3600))) })));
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
    const d = await this.prisma.dispute.findUnique({ where: { id }, include: { order: true, responses: { orderBy: { createdAt: 'asc' } } } });
    if (!d) throw new AppError('NOT_FOUND', 'Dispute not found.', 404);
    const [messages, evidence, request] = await Promise.all([
      this.prisma.thread.findMany({ where: { requestId: d.order.requestId, buyerId: d.order.buyerId, providerId: d.order.providerId }, select: { id: true } }),
      this.prisma.orderEvidence.findMany({ where: { orderId: d.orderId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.sourcingRequest.findUnique({ where: { id: d.order.requestId }, select: { title: true } }),
    ]);
    const approval = await this.prisma.releaseRequest.findUnique({ where: { disputeId: id } });
    return { ...d, responses: await this.withPhotoUrls(d.responses), requestTitle: request?.title ?? null, threadIds: messages.map((m) => m.id), evidence: evidence.map((e) => ({ ...e, storageKey: undefined })), approval };
  }

  // FR-MSG-05: an administrator reads the buyer and provider conversation only from inside a dispute, and must say why.
  // Every read is written to the audit log with the reason. The thread is never changed.
  async threadMessages(adminId: string, adminRole: string, disputeId: string, reason: string, ctx: { ip?: string | null; correlationId?: string | null } = {}) {
    const d = await this.prisma.dispute.findUnique({ where: { id: disputeId }, include: { order: { select: { requestId: true, buyerId: true, providerId: true } } } });
    if (!d) throw new AppError('NOT_FOUND', 'Dispute not found.', 404);
    const threads = await this.prisma.thread.findMany({ where: { requestId: d.order.requestId, buyerId: d.order.buyerId, providerId: d.order.providerId }, select: { id: true } });
    const rows = await this.prisma.message.findMany({ where: { threadId: { in: threads.map((t) => t.id) } }, orderBy: { createdAt: 'asc' }, take: 500 });
    await this.audit.record({
      actorId: adminId, actorRole: adminRole, action: 'THREAD_VIEWED_BY_ADMIN', entityType: 'Dispute', entityId: disputeId,
      after: { reason: reason.trim(), messages: rows.length }, ip: ctx.ip ?? null, correlationId: ctx.correlationId ?? null,
    });
    return {
      items: await Promise.all(rows.map(async (m) => ({
        id: m.id, from: m.senderId === d.order.buyerId ? 'BUYER' : 'PROVIDER', body: m.body, flagged: m.flagged, createdAt: m.createdAt,
        attachmentUrls: await Promise.all((m.attachmentKeys.length ? m.attachmentKeys : m.attachmentKey ? [m.attachmentKey] : []).map((k) => this.storage.presignDownload(k, 900))),
      }))),
    };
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
