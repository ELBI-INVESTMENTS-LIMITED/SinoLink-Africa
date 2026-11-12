import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { OutboxService } from '../events/outbox.service';
import { OrdersService, TrackingInput } from '../orders/orders.service';
import { splitEscrow } from '../payments/ledger';
import { PrismaService } from '../prisma/prisma.module';
import { laneOf, partnerCovers } from './lanes';

export interface ShipmentRequestInput {
  originCountry: string;
  destinationCountry: string;
  mode?: string;
  packages?: number;
  weightKg?: number;
  volumeCbm?: number;
  readyDate?: string;
  notes?: string;
}

export interface ShipmentQuoteInput {
  amountMinor: string;
  currency: string;
  transitDays: number;
  note?: string;
}

// Shipment requests, partner quotes and assignment (FR-LOG-04). The provider asks for a carrier on a paid order; approved
// logistics partners on that lane quote; accepting one assigns it, and that partner then posts the shipment's updates.
@Injectable()
export class LogisticsService {
  constructor(private prisma: PrismaService, private orders: OrdersService, private audit: AuditService, private outbox: OutboxService) {}

  // ---- Provider side ----

  private async ownOrder(providerId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || order.providerId !== providerId) throw new AppError('NOT_FOUND', 'Order not found.', 404);
    return order;
  }

  async createRequest(providerId: string, orderId: string, input: ShipmentRequestInput) {
    const order = await this.ownOrder(providerId, orderId);
    if (order.status !== 'PAID') throw new AppError('ORDER_INVALID_STATE', 'Ask for a carrier once the order is paid and before it ships.', 409);
    if (await this.prisma.shipmentRequest.findFirst({ where: { orderId, status: { not: 'CANCELLED' } }, select: { id: true } }))
      throw new AppError('REQUEST_EXISTS', 'This order already has a shipment request.', 409);
    const origin = input.originCountry.toUpperCase();
    const destination = input.destinationCountry.toUpperCase();
    if (origin === destination) throw new AppError('VALIDATION_FAILED', 'Origin and destination must be different countries.', 400, [{ field: 'destinationCountry', issue: 'same_as_origin' }]);
    const known = await this.prisma.country.count({ where: { code: { in: [origin, destination] }, active: true } });
    if (known !== 2) throw new AppError('VALIDATION_FAILED', 'Choose supported countries.', 400, [{ field: 'originCountry', issue: 'unsupported' }]);
    const readyDate = input.readyDate ? new Date(input.readyDate) : null;
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.shipmentRequest.create({
        data: {
          orderId, createdBy: providerId, originCountry: origin, destinationCountry: destination, mode: input.mode ?? null, packages: input.packages ?? null,
          weightKg: input.weightKg ?? null, volumeCbm: input.volumeCbm ?? null, readyDate, notes: input.notes ?? null,
        },
      });
      await this.audit.record({ actorId: providerId, action: 'SHIPMENT_REQUESTED', entityType: 'ShipmentRequest', entityId: r.id, after: { orderId, lane: laneOf(origin, destination) } }, tx);
      return r;
    });
  }

  // The order's current request with the quotes received so far, for the provider to compare.
  async requestForOrder(providerId: string, orderId: string) {
    await this.ownOrder(providerId, orderId);
    const request = await this.prisma.shipmentRequest.findFirst({ where: { orderId, status: { not: 'CANCELLED' } }, orderBy: { createdAt: 'desc' }, include: { quotes: { orderBy: { createdAt: 'asc' } } } });
    if (!request) return { request: null };
    const profiles = await this.prisma.profile.findMany({ where: { userId: { in: request.quotes.map((q) => q.partnerId) } }, select: { userId: true, displayName: true, businessName: true } });
    const name = (id: string) => {
      const p = profiles.find((x) => x.userId === id);
      return p?.businessName || p?.displayName || null;
    };
    const { quotes, ...rest } = request;
    return { request: { ...rest, quotes: quotes.filter((q) => q.status !== 'WITHDRAWN').map((q) => ({ ...q, partnerName: name(q.partnerId) })) } };
  }

  async accept(providerId: string, requestId: string, quoteId: string) {
    const request = await this.prisma.shipmentRequest.findUnique({ where: { id: requestId }, include: { quotes: true } });
    if (!request || request.createdBy !== providerId) throw new AppError('NOT_FOUND', 'Shipment request not found.', 404);
    if (request.status !== 'OPEN') throw new AppError('REQUEST_CLOSED', 'This request is no longer open.', 409);
    const quote = request.quotes.find((q) => q.id === quoteId);
    if (!quote || quote.status !== 'SUBMITTED') throw new AppError('NOT_FOUND', 'Quote not found.', 404);
    // The freight is paid out of the order's escrow, so it must be in the order's currency and fit inside the provider's share.
    const order = await this.ownOrder(providerId, request.orderId);
    if (order.status !== 'PAID' || order.releasedMinor !== 0n) throw new AppError('ORDER_INVALID_STATE', 'A carrier can be chosen only while the order is paid and not yet shipped.', 409);
    if (quote.currency !== order.buyerCurrency) throw new AppError('CURRENCY_MISMATCH', `This order is paid in ${order.buyerCurrency}. Ask the partner to quote in ${order.buyerCurrency}.`, 409);
    if (quote.amountMinor > splitEscrow(order.buyerTotalMinor, order.totalMinor, order.feeMinor).providerMinor) throw new AppError('FREIGHT_TOO_HIGH', 'This freight is more than your share of the order.', 409);
    return this.prisma.$transaction(async (tx) => {
      // The status in the WHERE clause makes a double tap, or two devices, assign exactly once.
      const claimed = await tx.shipmentRequest.updateMany({ where: { id: requestId, status: 'OPEN' }, data: { status: 'ASSIGNED', assignedPartnerId: quote.partnerId, assignedQuoteId: quote.id } });
      if (claimed.count !== 1) throw new AppError('REQUEST_CLOSED', 'This request is no longer open.', 409);
      await tx.shipmentQuote.update({ where: { id: quote.id }, data: { status: 'ACCEPTED' } });
      // Reserve the freight on the order; the guard stops it landing after money has moved.
      const reserved = await tx.order.updateMany({ where: { id: order.id, status: 'PAID', releasedMinor: 0n, freightSettledMinor: 0n }, data: { freightMinor: quote.amountMinor, freightPartnerId: quote.partnerId } });
      if (reserved.count !== 1) throw new AppError('ORDER_CHANGED', 'This order just changed. Refresh and try again.', 409);
      await tx.shipmentQuote.updateMany({ where: { requestId, id: { not: quote.id }, status: 'SUBMITTED' }, data: { status: 'REJECTED' } });
      await this.audit.record({ actorId: providerId, action: 'SHIPMENT_PARTNER_ASSIGNED', entityType: 'ShipmentRequest', entityId: requestId, after: { quoteId, partnerId: quote.partnerId } }, tx);
      await this.outbox.enqueue('shipment.assigned', { recipientId: quote.partnerId, orderId: request.orderId }, tx);
      return { status: 'ASSIGNED', partnerId: quote.partnerId };
    });
  }

  async cancel(providerId: string, requestId: string) {
    const request = await this.prisma.shipmentRequest.findUnique({ where: { id: requestId } });
    if (!request || request.createdBy !== providerId) throw new AppError('NOT_FOUND', 'Shipment request not found.', 404);
    if (request.status === 'CANCELLED') return { status: 'CANCELLED' };
    const order = await this.prisma.order.findUnique({ where: { id: request.orderId }, select: { status: true } });
    if (order?.status !== 'PAID') throw new AppError('ORDER_INVALID_STATE', 'The goods have already shipped.', 409);
    await this.prisma.$transaction(async (tx) => {
      await tx.shipmentRequest.update({ where: { id: requestId }, data: { status: 'CANCELLED' } });
      await tx.shipmentQuote.updateMany({ where: { requestId, status: { in: ['SUBMITTED', 'ACCEPTED'] } }, data: { status: 'REJECTED' } });
      // Cancelling a carrier gives the reserved freight back to the provider's share.
      await tx.order.updateMany({ where: { id: request.orderId, freightSettledMinor: 0n }, data: { freightMinor: 0n, freightPartnerId: null } });
      await this.audit.record({ actorId: providerId, action: 'SHIPMENT_REQUEST_CANCELLED', entityType: 'ShipmentRequest', entityId: requestId }, tx);
    });
    return { status: 'CANCELLED' };
  }

  // ---- Logistics partner side ----

  // What this partner has earned from freight: each payout with its status and, once paid, the finance reference.
  async earnings(partnerId: string) {
    const rows = await this.prisma.payout.findMany({ where: { providerId: partnerId, kind: 'LOGISTICS' }, orderBy: { createdAt: 'desc' }, take: 100 });
    const pending: Record<string, bigint> = {};
    const paid: Record<string, bigint> = {};
    for (const r of rows) {
      const bucket = r.status === 'PAID' ? paid : pending;
      bucket[r.currency] = (bucket[r.currency] ?? 0n) + r.amountMinor;
    }
    return {
      pending, paid,
      items: rows.map((r) => ({ id: r.id, orderRef: r.orderId.slice(0, 8), amountMinor: r.amountMinor, currency: r.currency, status: r.status, paidAt: r.paidAt, reference: r.reference, createdAt: r.createdAt })),
    };
  }

  // Only an active, approved logistics partner may see requests or quote (FR-LOG-04).
  private async approvedPartner(partnerId: string) {
    const u = await this.prisma.user.findFirst({ where: { id: partnerId, status: 'ACTIVE', role: 'LOGISTICS' }, select: { id: true, profile: true } });
    if (!u) throw new AppError('FORBIDDEN', 'Only logistics partners can do this.', 403);
    if (!(await this.prisma.kycCase.findFirst({ where: { userId: partnerId, status: 'APPROVED' }, select: { id: true } })))
      throw new AppError('KYC_REQUIRED', 'Get verified before you quote on shipments.', 403);
    return { lanes: u.profile?.serviceLanes ?? [], modes: u.profile?.transportModes ?? [] };
  }

  private publicRequest(r: { id: string; originCountry: string; destinationCountry: string; mode: string | null; packages: number | null; weightKg: unknown; volumeCbm: unknown; readyDate: Date | null; notes: string | null; status: string; createdAt: Date }, mine?: { amountMinor: bigint; currency: string; transitDays: number; note: string | null; status: string } | null) {
    // No order id, buyer or address: a partner learns who and where only after the provider assigns them.
    return {
      id: r.id, originCountry: r.originCountry, destinationCountry: r.destinationCountry, mode: r.mode, packages: r.packages, weightKg: r.weightKg, volumeCbm: r.volumeCbm,
      readyDate: r.readyDate, notes: r.notes, status: r.status, createdAt: r.createdAt, myQuote: mine ?? null,
    };
  }

  async listOpen(partnerId: string) {
    const cover = await this.approvedPartner(partnerId);
    if (cover.lanes.length === 0) return { items: [] };
    const pairs = cover.lanes.map((l) => ({ originCountry: l.slice(0, 2), destinationCountry: l.slice(3, 5) }));
    const rows = await this.prisma.shipmentRequest.findMany({ where: { status: 'OPEN', OR: pairs }, orderBy: { createdAt: 'desc' }, take: 100 });
    const mine = await this.prisma.shipmentQuote.findMany({ where: { partnerId, requestId: { in: rows.map((r) => r.id) } } });
    return { items: rows.filter((r) => partnerCovers(cover, r)).map((r) => this.publicRequest(r, mine.find((q) => q.requestId === r.id))) };
  }

  async get(partnerId: string, id: string) {
    const cover = await this.approvedPartner(partnerId);
    const r = await this.prisma.shipmentRequest.findUnique({ where: { id } });
    const mine = r ? await this.prisma.shipmentQuote.findUnique({ where: { requestId_partnerId: { requestId: id, partnerId } } }) : null;
    // A request is visible while open on the partner's lane, or for good once they quoted on it or were assigned.
    if (!r || !((r.status === 'OPEN' && partnerCovers(cover, r)) || mine || r.assignedPartnerId === partnerId)) throw new AppError('NOT_FOUND', 'Shipment request not found.', 404);
    return this.publicRequest(r, mine);
  }

  async quote(partnerId: string, requestId: string, input: ShipmentQuoteInput) {
    const cover = await this.approvedPartner(partnerId);
    const r = await this.prisma.shipmentRequest.findUnique({ where: { id: requestId } });
    if (!r || r.status !== 'OPEN' || !partnerCovers(cover, r)) throw new AppError('NOT_FOUND', 'Shipment request not found.', 404);
    const amount = BigInt(input.amountMinor);
    if (amount <= 0n) throw new AppError('VALIDATION_FAILED', 'Enter the price for this shipment.', 400, [{ field: 'amountMinor', issue: 'required' }]);
    if (!(await this.prisma.currency.findFirst({ where: { code: input.currency, active: true }, select: { code: true } })))
      throw new AppError('VALIDATION_FAILED', 'Choose a supported currency.', 400, [{ field: 'currency', issue: 'unsupported' }]);
    const existing = await this.prisma.shipmentQuote.findUnique({ where: { requestId_partnerId: { requestId, partnerId } } });
    if (existing && !['SUBMITTED', 'WITHDRAWN'].includes(existing.status)) throw new AppError('QUOTE_CLOSED', 'This quote was already decided.', 409);
    const data = { amountMinor: amount, currency: input.currency, transitDays: input.transitDays, note: input.note ?? null, status: 'SUBMITTED' };
    return this.prisma.$transaction(async (tx) => {
      const q = existing
        ? await tx.shipmentQuote.update({ where: { id: existing.id }, data })
        : await tx.shipmentQuote.create({ data: { requestId, partnerId, ...data } });
      await this.audit.record({ actorId: partnerId, action: 'SHIPMENT_QUOTED', entityType: 'ShipmentRequest', entityId: requestId, after: { amountMinor: input.amountMinor, currency: input.currency, transitDays: input.transitDays } }, tx);
      await this.outbox.enqueue('shipment.quote', { recipientId: r.createdBy, orderId: r.orderId }, tx);
      return q;
    });
  }

  async withdraw(partnerId: string, requestId: string) {
    await this.approvedPartner(partnerId);
    const res = await this.prisma.shipmentQuote.updateMany({ where: { requestId, partnerId, status: 'SUBMITTED' }, data: { status: 'WITHDRAWN' } });
    if (res.count !== 1) throw new AppError('NOT_FOUND', 'No open quote to withdraw.', 404);
    return { status: 'WITHDRAWN' };
  }

  // Shipments assigned to this partner, with where the goods go, which the order's address shows only once paid (BRL-14).
  async jobs(partnerId: string) {
    const requests = await this.prisma.shipmentRequest.findMany({ where: { assignedPartnerId: partnerId, status: 'ASSIGNED' }, orderBy: { updatedAt: 'desc' }, take: 100 });
    return { items: await Promise.all(requests.map((r) => this.job(r))) };
  }

  async jobFor(partnerId: string, orderId: string) {
    const r = await this.prisma.shipmentRequest.findFirst({ where: { orderId, assignedPartnerId: partnerId, status: 'ASSIGNED' } });
    if (!r) throw new AppError('NOT_FOUND', 'Shipment not found.', 404);
    return this.job(r);
  }

  private async job(r: Parameters<LogisticsService['publicRequest']>[0] & { orderId: string }) {
    const [order, shipment] = await Promise.all([
      this.prisma.order.findUnique({ where: { id: r.orderId }, select: { status: true, shippingAddress: true } }),
      this.prisma.shipment.findUnique({ where: { orderId: r.orderId }, include: { events: { orderBy: { createdAt: 'asc' } } } }),
    ]);
    return {
      ...this.publicRequest(r), orderId: r.orderId, orderStatus: order?.status ?? null, deliverTo: order?.shippingAddress ?? null,
      shipment: shipment && { ...shipment, events: shipment.events.map(({ storageKey, ...e }) => e) },
    };
  }

  addTracking(partnerId: string, orderId: string, input: TrackingInput) {
    return this.orders.addTrackingByPartner(partnerId, orderId, input);
  }

  evidenceUpload(partnerId: string, orderId: string, contentType: string, sizeBytes: number) {
    return this.orders.evidenceUploadForPartner(partnerId, orderId, contentType, sizeBytes);
  }
}
