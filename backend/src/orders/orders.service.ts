import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { ConfigStore } from '../config/config-store.module';
import { OutboxService } from '../events/outbox.service';
import { EscrowService } from '../payments/escrow.service';
import { PaymentsService } from '../payments/payments.service';
import { PrismaService } from '../prisma/prisma.module';
import { intakeImage } from '../storage/image';
import { displayRating } from '../reviews/reputation';
import { ScannerAdapter, StorageAdapter } from '../storage/storage.module';
import { buildReceipt, renderReceipt } from './receipt';
import { buyerSummary, providerSummary } from './order-summary';
import { actorMay, canTransition, DEFAULT_AUTO_COMPLETE_DAYS, DEFAULT_UNPAID_TIMEOUT_HOURS, dueForAutoComplete, FULFILMENT_STAGES, FulfilmentStage, nextOrderStatus, OrderAction, OrderActor, OrderStatus } from './order-state';
import { transitionOrder } from './order-transition';
import { canAdvance, ShipmentMode, TrackingStatus, validDates } from './shipment-state';

export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
const EVIDENCE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' };
const ADDRESS_VISIBLE = ['PAID', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'DISPUTED'];

// An update written with no signal is sent later, so it carries the time it happened. The server accepts that time only
// if it is not in the future and not older than this, so the timeline cannot be rewritten far into the past.
export const MAX_TRACKING_BACKDATE_DAYS = 7;

export interface TrackingInput {
  note: string;
  location?: string;
  status?: TrackingStatus;
  evidenceKey?: string;
  occurredAt?: string; // ISO time the step happened, when it is sent late
}

export interface ShipInput {
  carrier?: string;
  trackingNumber?: string;
  evidenceKey?: string;
  note?: string;
  mode?: ShipmentMode;
  packages?: number;
  weightKg?: number;
  volumeCbm?: number;
  etd?: string;
  eta?: string;
}

@Injectable()
export class OrdersService {
  private readonly codeSecret: string;

  constructor(
    private prisma: PrismaService,
    private storage: StorageAdapter,
    private scanner: ScannerAdapter,
    private escrow: EscrowService,
    private payments: PaymentsService,
    private audit: AuditService,
    private outbox: OutboxService,
    private config: ConfigStore,
    env: ConfigService,
  ) {
    this.codeSecret = env.get('DELIVERY_CODE_SECRET') ?? env.get('JWT_ACCESS_SECRET') ?? env.get('JWT_SECRET') ?? 'dev-only-delivery-secret';
  }

  // The delivery code is derived, not stored: the buyer can always read it back, and nothing sensitive sits in the database.
  deliveryCode(orderId: string): string {
    const n = createHmac('sha256', this.codeSecret).update(orderId).digest().readUInt32BE(0) % 1_000_000;
    return String(n).padStart(6, '0');
  }

  private actorOf(order: { buyerId: string; providerId: string }, userId: string): OrderActor {
    if (order.buyerId === userId) return 'BUYER';
    if (order.providerId === userId) return 'PROVIDER';
    throw new AppError('NOT_FOUND', 'Order not found.', 404);
  }

  private async load(userId: string, id: string) {
    const o = await this.prisma.order.findUnique({ where: { id } });
    if (!o) throw new AppError('NOT_FOUND', 'Order not found.', 404);
    return { order: o, actor: this.actorOf(o, userId) };
  }

  private require(actor: OrderActor, action: OrderAction) {
    if (!actorMay(actor, action)) throw new AppError('FORBIDDEN', 'You cannot do that on this order.', 403);
  }

  async list(userId: string, limit: number, cursor?: string) {
    const after = decodeCursor(cursor);
    const rows = await this.prisma.order.findMany({
      where: { OR: [{ buyerId: userId }, { providerId: userId }] },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      select: { id: true, reference: true, providerId: true, groupId: true, status: true, buyerCurrency: true, buyerTotalMinor: true, createdAt: true, requestId: true, buyerId: true },
    });
    const titles = await this.prisma.sourcingRequest.findMany({ where: { id: { in: rows.map((r) => r.requestId) } }, select: { id: true, title: true } });
    const page = toPage(rows, limit);
    return { ...page, items: page.items.map(({ buyerId, ...o }) => ({ ...o, role: buyerId === userId ? 'BUYER' : 'PROVIDER', title: titles.find((t) => t.id === o.requestId)?.title ?? null })) };
  }

  // Purchase history for buyers and earnings for providers, rolled up per currency (FR-HIS).
  async summary(userId: string, role: string) {
    if (role.startsWith('BUYER')) {
      const orders = await this.prisma.order.findMany({ where: { buyerId: userId }, select: { status: true, buyerCurrency: true, buyerTotalMinor: true } });
      return { role: 'BUYER', ...buyerSummary(orders) };
    }
    const [orders, payouts, rep] = await Promise.all([
      this.prisma.order.findMany({ where: { providerId: userId }, select: { status: true, buyerCurrency: true, buyerTotalMinor: true } }),
      this.prisma.payout.findMany({ where: { providerId: userId }, select: { status: true, currency: true, amountMinor: true } }),
      this.prisma.reputation.findUnique({ where: { userId } }),
    ]);
    return { role: 'PROVIDER', ...providerSummary(orders, payouts), rating: displayRating(rep?.ratingCount ?? 0, rep?.score ?? 0) };
  }

  // A PDF receipt for the buyer, or a sale statement for the provider, built from the amounts stored at acceptance.
  async receipt(userId: string, id: string) {
    const { order, actor } = await this.load(userId, id);
    if (!order.paidAt) throw new AppError('RECEIPT_UNAVAILABLE', 'A receipt is available once the order has been paid.', 409);
    const [version, request, profiles, payment, currencies] = await Promise.all([
      this.prisma.quotationVersion.findFirst({ where: { quotationId: order.quotationId, version: order.quotationVersion } }),
      this.prisma.sourcingRequest.findUnique({ where: { id: order.requestId }, select: { title: true, quantity: true } }),
      this.prisma.profile.findMany({ where: { userId: { in: [order.buyerId, order.providerId] } }, select: { userId: true, displayName: true } }),
      this.prisma.payment.findFirst({ where: { orderId: id, status: { in: ['CAPTURED', 'REFUNDED'] } }, orderBy: { createdAt: 'asc' } }),
      this.prisma.currency.findMany({ select: { code: true, minorUnit: true } }),
    ]);
    if (!version) throw new AppError('NOT_FOUND', 'Order not found.', 404);
    const model = buildReceipt(actor, {
      orderId: id, reference: order.reference, status: order.status, paidAt: order.paidAt, title: request?.title ?? 'Order', quantity: request?.quantity ?? null,
      buyerName: profiles.find((p) => p.userId === order.buyerId)?.displayName ?? null,
      providerName: profiles.find((p) => p.userId === order.providerId)?.displayName ?? null,
      // The payment reference belongs to the buyer's payment, so the provider's statement does not carry it.
      paymentRef: actor === 'BUYER' && payment ? payment.gatewayRef.slice(-12) : null,
      quote: {
        currency: version.currency, itemMinor: version.itemMinor, shippingMinor: version.shippingMinor, otherMinor: version.otherMinor,
        feeMinor: version.feeMinor, feeBps: version.feeBps, totalMinor: version.totalMinor, buyerCurrency: version.buyerCurrency,
        fxRate: version.fxRate ? version.fxRate.toFixed(10) : null, buyerTotalMinor: version.buyerTotalMinor,
      },
      exponents: Object.fromEntries(currencies.map((c) => [c.code, c.minorUnit])),
    });
    return { pdf: await renderReceipt(model), filename: `${model.number.toLowerCase()}.pdf` };
  }

  async get(userId: string, id: string) {
    const { order, actor } = await this.load(userId, id);
    const [history, evidence, request, shipment] = await Promise.all([
      this.prisma.orderStatusEvent.findMany({ where: { orderId: id }, orderBy: { createdAt: 'asc' } }),
      this.prisma.orderEvidence.findMany({ where: { orderId: id }, orderBy: { createdAt: 'asc' } }),
      this.prisma.sourcingRequest.findUnique({ where: { id: order.requestId }, select: { title: true } }),
      this.prisma.shipment.findUnique({ where: { orderId: id }, include: { events: { orderBy: { createdAt: 'asc' } } } }),
    ]);
    const { shippingAddress, escrowFrozen, ...rest } = order;
    return {
      ...rest,
      groupMates: await this.groupMates(order),
      role: actor,
      title: request?.title ?? null,
      escrowFrozen,
      // BRL-14: the provider sees where to send the goods only once the buyer has paid.
      shippingAddress: actor === 'BUYER' || ADDRESS_VISIBLE.includes(order.status) ? shippingAddress : null,
      history,
      // FR-LOG-03: the carrier, reference and every step so far, oldest first.
      shipment: shipment && {
        ...shipment,
        events: await Promise.all(shipment.events.map(async ({ storageKey, ...e }) => ({ ...e, photoUrl: storageKey ? await this.storage.presignDownload(storageKey, 3600) : null }))),
      },
      evidence: await Promise.all(evidence.map(async (e) => ({ ...e, storageKey: undefined, photoUrl: e.storageKey ? await this.storage.presignDownload(e.storageKey, 3600) : null }))),
    };
  }

  async pay(buyerId: string, id: string, addressId: string, how: { method?: string; phone?: string } = {}) {
    return this.payments.initiate(buyerId, id, addressId, how);
  }

  deliveryCodeFor(buyerId: string, id: string) {
    return this.load(buyerId, id).then(({ order, actor }) => {
      if (actor !== 'BUYER') throw new AppError('FORBIDDEN', 'Only the buyer has the delivery code.', 403);
      if (!['PAID', 'SHIPPED'].includes(order.status)) throw new AppError('ORDER_INVALID_STATE', 'No delivery code is needed right now.', 409);
      return { code: this.deliveryCode(id) };
    });
  }

  async evidenceUpload(providerId: string, id: string, contentType: string, sizeBytes: number) {
    const { order, actor } = await this.load(providerId, id);
    this.require(actor, 'SHIP');
    return this.issueEvidenceUpload(order, id, contentType, sizeBytes);
  }

  // The logistics partner assigned to an order's shipment may also add photos to it (FR-LOG-04).
  async evidenceUploadForPartner(partnerId: string, id: string, contentType: string, sizeBytes: number) {
    return this.issueEvidenceUpload(await this.assignedOrder(partnerId, id), id, contentType, sizeBytes);
  }

  // Only the partner the provider accepted gets to see or touch the order, and only through the shipment.
  private async assignedOrder(partnerId: string, id: string) {
    const job = await this.prisma.shipmentRequest.findFirst({ where: { orderId: id, assignedPartnerId: partnerId, status: 'ASSIGNED' }, select: { id: true } });
    const order = job ? await this.prisma.order.findUnique({ where: { id } }) : null;
    if (!order) throw new AppError('NOT_FOUND', 'Shipment not found.', 404);
    return order;
  }

  private async issueEvidenceUpload(order: { status: string }, id: string, contentType: string, sizeBytes: number) {
    if (!['PAID', 'SHIPPED'].includes(order.status)) throw new AppError('ORDER_INVALID_STATE', 'Evidence can only be added to a paid order.', 409);
    const ext = EVIDENCE_EXT[contentType];
    if (!ext) throw new AppError('VALIDATION_FAILED', 'Only JPG and PNG photos are accepted.', 400, [{ field: 'contentType', issue: 'unsupported' }]);
    if (sizeBytes < 1 || sizeBytes > MAX_EVIDENCE_BYTES) throw new AppError('VALIDATION_FAILED', 'Photos must be 5 MB or smaller.', 400, [{ field: 'sizeBytes', issue: 'too_large' }]);
    const key = `orders/${id}/${randomUUID()}.${ext}`;
    return { key, upload: await this.storage.presignUpload(key, contentType, MAX_EVIDENCE_BYTES) };
  }

  // FR-ORD-11: a buyer asks for several of their orders with one provider to be shipped together. They must be unpaid or
  // paid but not shipped, and not already in a group. When the provider ships one, the others ship with it.
  async group(buyerId: string, orderIds: string[]) {
    const ids = [...new Set(orderIds)];
    if (ids.length < 2 || ids.length > 10) throw new AppError('VALIDATION_FAILED', 'Choose between 2 and 10 orders to ship together.', 400, [{ field: 'orderIds', issue: 'count' }]);
    const orders = await this.prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, buyerId: true, providerId: true, status: true, groupId: true } });
    if (orders.length !== ids.length || orders.some((o) => o.buyerId !== buyerId)) throw new AppError('NOT_FOUND', 'Order not found.', 404);
    if (new Set(orders.map((o) => o.providerId)).size !== 1) throw new AppError('GROUP_MIXED_PROVIDERS', 'Orders can only be shipped together if they are with the same provider.', 409);
    if (orders.some((o) => !['AWAITING_PAYMENT', 'PAID'].includes(o.status))) throw new AppError('ORDER_INVALID_STATE', 'Only orders that have not shipped can be grouped.', 409);
    if (orders.some((o) => o.groupId)) throw new AppError('ALREADY_GROUPED', 'One of these orders is already in a group.', 409);
    const groupId = randomUUID();
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.order.updateMany({ where: { id: { in: ids }, buyerId, groupId: null, status: { in: ['AWAITING_PAYMENT', 'PAID'] } }, data: { groupId } });
      if (done.count !== ids.length) throw new AppError('ORDER_CHANGED', 'An order just changed. Refresh and try again.', 409);
      await this.audit.record({ actorId: buyerId, action: 'ORDERS_GROUPED', entityType: 'Order', entityId: ids[0], after: { groupId, orderIds: ids } }, tx);
    });
    return { groupId, orderIds: ids };
  }

  async ungroup(buyerId: string, id: string) {
    const { order, actor } = await this.load(buyerId, id);
    if (actor !== 'BUYER') throw new AppError('FORBIDDEN', 'Only the buyer can change this.', 403);
    if (!order.groupId) return { ok: true };
    if (!['AWAITING_PAYMENT', 'PAID'].includes(order.status)) throw new AppError('ORDER_INVALID_STATE', 'This order has already shipped.', 409);
    const left = await this.prisma.order.count({ where: { groupId: order.groupId, id: { not: id } } });
    // A group of one is no group: dissolve it.
    await this.prisma.order.updateMany({ where: left <= 1 ? { groupId: order.groupId } : { id }, data: { groupId: null } });
    return { ok: true };
  }

  // The other orders in this order's group, as either party sees them.
  private async groupMates(order: { id: string; groupId: string | null }) {
    if (!order.groupId) return [];
    const mates = await this.prisma.order.findMany({ where: { groupId: order.groupId, id: { not: order.id } }, select: { id: true, reference: true, status: true } });
    return mates;
  }

  // FR-ORD evidence rule: shipping needs proof, either a tracking number or a photo of the parcel.
  async ship(providerId: string, id: string, input: ShipInput) {
    const result = await this.shipOne(providerId, id, input);
    // FR-ORD-11: the rest of the group goes out with it, on the same tracking and evidence. One that cannot ship (it is
    // still unpaid, or in dispute) is left for later; it does not hold the others back.
    const order = await this.prisma.order.findUnique({ where: { id }, select: { groupId: true } });
    if (order?.groupId) {
      const mates = await this.prisma.order.findMany({ where: { groupId: order.groupId, id: { not: id }, status: 'PAID', providerId }, select: { id: true } });
      for (const m of mates) {
        try {
          await this.shipOne(providerId, m.id, { ...input, note: input.note ?? 'Shipped together with another order' });
        } catch (e) {
          if (!(e instanceof AppError)) throw e;
        }
      }
    }
    return result;
  }

  private async shipOne(providerId: string, id: string, input: ShipInput) {
    const { order, actor } = await this.load(providerId, id);
    this.require(actor, 'SHIP');
    if (!input.trackingNumber && !input.evidenceKey)
      throw new AppError('EVIDENCE_REQUIRED', 'Add a tracking number or a photo of the parcel.', 422, [{ field: 'trackingNumber', issue: 'required' }]);
    const etd = input.etd ? new Date(input.etd) : null;
    const eta = input.eta ? new Date(input.eta) : null;
    if (!validDates(etd, eta)) throw new AppError('VALIDATION_FAILED', 'The arrival date cannot be before the departure date.', 400, [{ field: 'eta', issue: 'before_etd' }]);
    if (input.evidenceKey) await this.checkedUpload(id, input.evidenceKey);
    return this.prisma.$transaction(async (tx) => {
      const status = await transitionOrder(tx, order, 'SHIP', providerId, {}, input.note);
      await tx.orderEvidence.create({
        data: { orderId: id, kind: 'SHIPMENT', carrier: input.carrier ?? null, trackingNumber: input.trackingNumber ?? null, storageKey: input.evidenceKey ?? null, note: input.note ?? null, createdBy: providerId },
      });
      // FR-LOG-01: the structured record, with the first entry of its timeline. If the provider assigned a logistics
      // partner (FR-LOG-04) the shipment remembers who.
      const assigned = await tx.shipmentRequest.findFirst({ where: { orderId: id, status: 'ASSIGNED' }, select: { assignedPartnerId: true } });
      await tx.shipment.create({
        data: {
          orderId: id, logisticsPartnerId: assigned?.assignedPartnerId ?? null, carrier: input.carrier ?? null, mode: input.mode ?? null, trackingRef: input.trackingNumber ?? null, packages: input.packages ?? null,
          weightKg: input.weightKg ?? null, volumeCbm: input.volumeCbm ?? null, etd, eta, createdBy: providerId,
          events: { create: { status: 'SHIPPED', note: input.note ?? null, storageKey: input.evidenceKey ?? null, createdBy: providerId } },
        },
      });
      // RS-2 pays its upfront share here; under RS-1 this releases nothing.
      const released = await this.escrow.release(tx, order, 'SHIPPED');
      await this.audit.record({ actorId: providerId, action: 'ORDER_SHIPPED', entityType: 'Order', entityId: id, after: { status, released } }, tx);
      await this.outbox.enqueue('order.shipped', { orderId: id, buyerId: order.buyerId, providerId }, tx);
      return { status };
    });
  }

  // FR-ORD-02, FR-ORD-05: while a paid order waits to ship, the provider records that the goods were bought and then
  // inspected, each with a note or a photo as evidence. These are steps inside the paid stage: they show on the order's
  // timeline and tell the buyer, but do not move money, so the order can still be shipped, cancelled or disputed as before.
  async markStage(providerId: string, id: string, stage: FulfilmentStage, input: { note?: string; evidenceKey?: string }) {
    const { order, actor } = await this.load(providerId, id);
    if (actor !== 'PROVIDER') throw new AppError('FORBIDDEN', 'Only the provider can update these steps.', 403);
    if (order.status !== 'PAID' || order.escrowFrozen) throw new AppError('ORDER_INVALID_STATE', 'This step can only be recorded on a paid order that has not shipped.', 409);
    const note = input.note?.trim() || undefined;
    if (!note && !input.evidenceKey) throw new AppError('EVIDENCE_REQUIRED', 'Add a note or a photo.', 422, [{ field: 'note', issue: 'required' }]);
    const done = (await this.prisma.orderStatusEvent.findMany({ where: { orderId: id, toState: { in: [...FULFILMENT_STAGES] } }, select: { toState: true } })).map((e) => e.toState);
    if (done.includes(stage)) throw new AppError('STAGE_ALREADY_RECORDED', 'This step is already recorded.', 409);
    if (stage === 'INSPECTION' && !done.includes('PURCHASED')) throw new AppError('STAGE_OUT_OF_ORDER', 'Record that the goods were purchased first.', 409);
    if (input.evidenceKey) await this.checkedUpload(id, input.evidenceKey);
    return this.prisma.$transaction(async (tx) => {
      await tx.orderStatusEvent.create({ data: { orderId: id, fromState: stage === 'INSPECTION' ? 'PURCHASED' : 'PAID', toState: stage, actorId: providerId, note: note ?? null } });
      await tx.orderEvidence.create({ data: { orderId: id, kind: stage, storageKey: input.evidenceKey ?? null, note: note ?? null, createdBy: providerId } });
      await this.audit.record({ actorId: providerId, action: stage === 'PURCHASED' ? 'ORDER_PURCHASED' : 'ORDER_INSPECTED', entityType: 'Order', entityId: id, after: { stage } }, tx);
      await this.outbox.enqueue(stage === 'PURCHASED' ? 'order.purchased' : 'order.inspected', { orderId: id, buyerId: order.buyerId, providerId }, tx);
      return { stage };
    });
  }

  private async checkedUpload(orderId: string, key: string) {
    if (!key.startsWith(`orders/${orderId}/`)) throw new AppError('VALIDATION_FAILED', 'Unknown upload.', 400, [{ field: 'evidenceKey', issue: 'invalid' }]);
    await intakeImage(this.storage, this.scanner, key, 1600);
  }

  // Manual tracking updates while the parcel is in transit (FR-LOG-02): each one is an entry on the shipment's timeline
  // and moves the shipment's status forward, never back.
  async addTracking(providerId: string, id: string, input: TrackingInput) {
    const { order, actor } = await this.load(providerId, id);
    this.require(actor, 'SHIP');
    return this.recordTracking(order, providerId, input);
  }

  // The same update, posted by the logistics partner the provider assigned (FR-LOG-02, FR-LOG-04).
  async addTrackingByPartner(partnerId: string, id: string, input: TrackingInput) {
    return this.recordTracking(await this.assignedOrder(partnerId, id), partnerId, input);
  }

  private async recordTracking(order: { id: string; status: string; buyerId: string }, userId: string, input: TrackingInput) {
    const id = order.id;
    if (order.status !== 'SHIPPED') throw new AppError('ORDER_INVALID_STATE', 'Tracking updates apply to shipped orders.', 409);
    const status = input.status ?? 'IN_TRANSIT';
    const happenedAt = this.trackingTime(input.occurredAt);
    if (input.evidenceKey) await this.checkedUpload(id, input.evidenceKey);
    await this.prisma.$transaction(async (tx) => {
      // Orders shipped before shipment records existed get theirs the first time they are updated.
      const shipment = (await tx.shipment.findUnique({ where: { orderId: id } })) ?? (await tx.shipment.create({ data: { orderId: id, createdBy: userId } }));
      if (!canAdvance(shipment.status, status)) throw new AppError('SHIPMENT_STATUS_BACKWARDS', 'A shipment cannot go back to an earlier step.', 409);
      await tx.shipmentEvent.create({ data: { shipmentId: shipment.id, status, note: input.note, locationText: input.location ?? null, storageKey: input.evidenceKey ?? null, createdBy: userId, ...(happenedAt ? { createdAt: happenedAt } : {}) } });
      await tx.shipment.update({ where: { id: shipment.id }, data: { status } });
      await this.outbox.enqueue('order.tracking', { orderId: id, buyerId: order.buyerId }, tx);
    });
  }

  // The time a late tracking step really happened: none given means "now"; one in the future or too old is refused.
  private trackingTime(occurredAt?: string): Date | null {
    if (!occurredAt) return null;
    const t = new Date(occurredAt).getTime();
    const now = Date.now();
    if (Number.isNaN(t) || t > now + 5 * 60_000 || t < now - MAX_TRACKING_BACKDATE_DAYS * 86_400_000)
      throw new AppError('VALIDATION_FAILED', `The time of a tracking step must be in the last ${MAX_TRACKING_BACKDATE_DAYS} days and not in the future.`, 400, [{ field: 'occurredAt', issue: 'out_of_range' }]);
    return new Date(t);
  }

  // Either side can confirm delivery; a provider must present the buyer's code, which proves the goods reached them.
  async deliver(userId: string, id: string, code?: string) {
    const { order, actor } = await this.load(userId, id);
    this.require(actor, 'DELIVER');
    if (actor === 'PROVIDER') {
      const expected = Buffer.from(this.deliveryCode(id));
      const given = Buffer.from((code ?? '').trim());
      if (given.length !== expected.length || !timingSafeEqual(given, expected))
        throw new AppError('DELIVERY_CODE_INVALID', 'That delivery code is not correct.', 422);
    }
    return this.prisma.$transaction(async (tx) => {
      const status = await transitionOrder(tx, order, 'DELIVER', userId, { deliveredAt: new Date() }, actor === 'PROVIDER' ? 'confirmed with delivery code' : 'confirmed by buyer');
      const shipment = await tx.shipment.findUnique({ where: { orderId: order.id } });
      if (shipment) {
        await tx.shipmentEvent.create({ data: { shipmentId: shipment.id, status: 'DELIVERED', note: actor === 'PROVIDER' ? 'Confirmed with the delivery code' : 'Confirmed by the buyer', createdBy: userId } });
        await tx.shipment.update({ where: { id: shipment.id }, data: { status: 'DELIVERED' } });
      }
      await this.outbox.enqueue('order.delivered', { orderId: id, buyerId: order.buyerId, providerId: order.providerId }, tx);
      return { status };
    });
  }

  async complete(userId: string, id: string) {
    const { order, actor } = await this.load(userId, id);
    this.require(actor, 'COMPLETE');
    return this.completeOrder(order, userId);
  }

  private async completeOrder(order: Awaited<ReturnType<OrdersService['load']>>['order'], actorId: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const status = await transitionOrder(tx, order, 'COMPLETE', actorId, { completedAt: new Date() }, actorId ? undefined : 'auto-completed');
      const released = await this.escrow.release(tx, order, 'COMPLETED');
      await this.audit.record({ actorId, action: 'ORDER_COMPLETED', entityType: 'Order', entityId: order.id, after: { status, released } }, tx);
      await this.outbox.enqueue('order.completed', { orderId: order.id, buyerId: order.buyerId, providerId: order.providerId }, tx);
      return { status };
    });
  }

  // What cancelling would do, shown before the buyer confirms (FR-ORD-09). Mirrors cancel(): the outcome comes from the
  // same state table and the refund is whatever is still held in escrow.
  async cancelPreview(userId: string, id: string) {
    const { order, actor } = await this.load(userId, id);
    this.require(actor, 'CANCEL');
    if (!canTransition(order.status as OrderStatus, 'CANCEL')) throw new AppError('ORDER_INVALID_STATE', 'This order can no longer be cancelled.', 409);
    const outcome = nextOrderStatus(order.status as OrderStatus, 'CANCEL');
    const refundMinor = outcome === 'REFUNDED' ? order.buyerTotalMinor - order.releasedMinor : 0n;
    return { outcome, refundMinor, currency: order.buyerCurrency };
  }

  // An unpaid order is simply cancelled. A paid one that has not shipped is refunded in full to the buyer.
  async cancel(userId: string, id: string, reason?: string) {
    const { order, actor } = await this.load(userId, id);
    this.require(actor, 'CANCEL');
    let payBack: { ref: string; amount: bigint } | null = null;
    const out = await this.prisma.$transaction(async (tx) => {
      const status = await transitionOrder(tx, order, 'CANCEL', userId, {}, reason);
      if (status === 'REFUNDED') {
        const amount = await this.escrow.refund(tx, order);
        const pay = await tx.payment.findFirst({ where: { orderId: id, status: 'REFUNDED' }, orderBy: { updatedAt: 'desc' } });
        if (pay && amount > 0n) payBack = { ref: pay.gatewayRef, amount };
      }
      await this.audit.record({ actorId: userId, action: 'ORDER_CANCELLED', entityType: 'Order', entityId: id, after: { status, reason } }, tx);
      await this.outbox.enqueue('order.cancelled', { orderId: id, buyerId: order.buyerId, providerId: order.providerId, status }, tx);
      return { status };
    });
    const pb = payBack as { ref: string; amount: bigint } | null;
    if (pb) await this.payments.payBack(pb.ref, pb.amount);
    return out;
  }

  // Unpaid-order timeout (SRS 8.5): an order the buyer never paid is cancelled after the configured hours. Nothing is held
  // in escrow for it, so no money moves; both sides are told through the usual cancellation event.
  async cancelUnpaidDue(now = new Date()): Promise<number> {
    const { hours } = await this.config.get<{ hours: number }>('order.unpaidTimeoutHours', { hours: DEFAULT_UNPAID_TIMEOUT_HOURS });
    const cutoff = new Date(now.getTime() - hours * 3_600_000);
    const due = await this.prisma.order.findMany({ where: { status: 'AWAITING_PAYMENT', createdAt: { lte: cutoff } }, take: 100 });
    let n = 0;
    for (const o of due) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const status = await transitionOrder(tx, o, 'CANCEL', null, {}, 'unpaid after ' + hours + ' hours');
          await this.audit.record({ actorId: null, action: 'ORDER_CANCELLED', entityType: 'Order', entityId: o.id, after: { status, reason: 'unpaid timeout' } }, tx);
          await this.outbox.enqueue('order.cancelled', { orderId: o.id, buyerId: o.buyerId, providerId: o.providerId, status }, tx);
        });
        n++;
      } catch (e) {
        if (!(e instanceof AppError)) throw e; // paid or cancelled in the meantime: leave it
      }
    }
    return n;
  }

  // Auto-complete job (FR-ORD): delivered orders the buyer never confirmed complete after the window.
  async autoCompleteDue(now = new Date()): Promise<number> {
    const { days } = await this.config.get<{ days: number }>('order.autoCompleteDays', { days: DEFAULT_AUTO_COMPLETE_DAYS });
    const cutoff = new Date(now.getTime() - days * 86_400_000);
    const due = await this.prisma.order.findMany({ where: { status: 'DELIVERED', escrowFrozen: false, deliveredAt: { lte: cutoff } }, take: 100 });
    let n = 0;
    for (const o of due) {
      if (!o.deliveredAt || !dueForAutoComplete(o.deliveredAt, now, days)) continue;
      try {
        await this.completeOrder(o, null);
        n++;
      } catch (e) {
        if (!(e instanceof AppError)) throw e; // lost a race with the buyer or a dispute: skip it
      }
    }
    return n;
  }
}
