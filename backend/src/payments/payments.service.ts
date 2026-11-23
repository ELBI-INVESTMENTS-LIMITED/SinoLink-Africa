import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { OutboxService } from '../events/outbox.service';
import { transitionOrder } from '../orders/order-transition';
import { PrismaService } from '../prisma/prisma.module';
import { EscrowService } from './escrow.service';
import { GatewayEvent, PaymentGateway, StubPaymentGateway } from './gateway';
import { applyGatewayEvent, PaymentStatus } from './payment-state';

const PAYMENT_METHODS = ['MTN_MOMO', 'AIRTEL_MONEY', 'MPESA', 'CARD', 'BANK_TRANSFER'];

@Injectable()
export class PaymentsService {
  private readonly log = new Logger('Payments');

  constructor(
    private prisma: PrismaService,
    private gateway: PaymentGateway,
    private escrow: EscrowService,
    private audit: AuditService,
    private outbox: OutboxService,
    private config?: ConfigService,
  ) {}

  // The buyer pays the amount the accepted quotation fixed. The delivery address is snapshotted now and shown to
  // the provider only once payment is captured (BRL-14).
  // `method` and `phone` say how the buyer wants to pay (Mobile Money). They go to the gateway only: the number is a
  // personal detail, so it is not stored or logged here.
  async initiate(buyerId: string, orderId: string, addressId: string, how: { method?: string; phone?: string } = {}) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || order.buyerId !== buyerId) throw new AppError('NOT_FOUND', 'Order not found.', 404);
    if (order.status !== 'AWAITING_PAYMENT') throw new AppError('ORDER_INVALID_STATE', 'This order cannot be paid.', 409);
    const addr = await this.prisma.address.findUnique({ where: { id: addressId } });
    if (!addr || addr.userId !== buyerId) throw new AppError('VALIDATION_FAILED', 'Choose one of your saved addresses.', 400, [{ field: 'addressId', issue: 'unknown' }]);

    const { gatewayRef, checkoutUrl } = await this.gateway.initiate({ reference: order.id, amountMinor: order.buyerTotalMinor, currency: order.buyerCurrency });
    const { id: _id, userId: _u, createdAt: _c, ...snapshot } = addr;
    void _id; void _u; void _c;
    await this.prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id: orderId }, data: { shippingAddress: snapshot } });
      const method = how.method && PAYMENT_METHODS.includes(how.method) ? how.method : null;
      await tx.payment.create({ data: { orderId, gatewayRef, method, amountMinor: order.buyerTotalMinor, currency: order.buyerCurrency } });
    });
    // Demonstration mode (DEMO_PAYMENTS=true), only while the stub gateway stands in for a real provider: the payment is
    // confirmed at once through the same signed-webhook path a real gateway would use, so a demo shows the whole order
    // journey. No money moves. A real gateway never takes this branch.
    if (this.config?.get('DEMO_PAYMENTS') === 'true' && this.gateway instanceof StubPaymentGateway) {
      const body = Buffer.from(JSON.stringify({ id: `demo_${randomUUID()}`, type: 'payment.succeeded', gatewayRef, amountMinor: order.buyerTotalMinor.toString(), currency: order.buyerCurrency }));
      await this.handleWebhook(body, this.gateway.sign(body));
      return { checkoutUrl: null, demo: true, amountMinor: order.buyerTotalMinor, currency: order.buyerCurrency };
    }
    return { checkoutUrl, demo: false, amountMinor: order.buyerTotalMinor, currency: order.buyerCurrency };
  }

  // Signed, idempotent webhook handler (FR-PAY). Always answers 200 once the signature is good, so the gateway stops
  // retrying; anything odd is recorded for operations instead of rejected.
  async handleWebhook(raw: Buffer, signature: string | undefined) {
    return this.processEvent(this.gateway.parseWebhook(raw, signature));
  }

  // The same processing for a webhook and for the answer to an hourly status check; the event id keeps it single-shot.
  async processEvent(event: GatewayEvent) {
    let refund: { gatewayRef: string; amount: bigint } | null = null;

    const result = await this.prisma.$transaction(async (tx) => {
      try {
        await tx.webhookEvent.create({ data: { eventId: event.id, type: event.type } });
      } catch (e) {
        if ((e as Prisma.PrismaClientKnownRequestError).code === 'P2002') return 'duplicate' as const;
        throw e;
      }
      const payment = await tx.payment.findUnique({ where: { gatewayRef: event.gatewayRef } });
      if (!payment) {
        this.log.warn(`webhook ${event.id} for unknown payment ${event.gatewayRef}`);
        return 'unknown' as const;
      }
      if (event.amountMinor !== payment.amountMinor || event.currency !== payment.currency) {
        await this.outbox.enqueue('payment.mismatch', { paymentId: payment.id, eventId: event.id }, tx);
        this.log.error(`webhook ${event.id} amount or currency does not match payment ${payment.id}`);
        return 'mismatch' as const;
      }
      const outcome = applyGatewayEvent(payment.status as PaymentStatus, event.type);
      if (outcome.next !== payment.status) {
        const res = await tx.payment.updateMany({ where: { id: payment.id, status: payment.status }, data: { status: outcome.next } });
        if (res.count !== 1) throw new AppError('CONFLICT', 'Payment changed concurrently.', 409, [], true); // gateway retries
      }
      if (!outcome.capture) return 'ignored' as const;

      const order = await tx.order.findUniqueOrThrow({ where: { id: payment.orderId } });
      await this.escrow.capture(tx, order, payment.amountMinor);
      if (order.status !== 'AWAITING_PAYMENT') {
        // The order was cancelled or already paid by another attempt: the money is real, so it goes straight back.
        await this.escrow.refundStray(tx, order, payment.id, payment.amountMinor);
        await this.outbox.enqueue('payment.unexpected', { paymentId: payment.id, orderId: order.id }, tx);
        refund = { gatewayRef: payment.gatewayRef, amount: payment.amountMinor };
        return 'refunded' as const;
      }
      await transitionOrder(tx, order, 'PAYMENT_CONFIRMED', null, { paidAt: new Date() }, 'payment captured');
      await this.audit.record({ actorId: null, action: 'PAYMENT_CAPTURED', entityType: 'Order', entityId: order.id, after: { amountMinor: payment.amountMinor, currency: payment.currency } }, tx);
      await this.outbox.enqueue('payment.captured', { orderId: order.id, buyerId: order.buyerId, providerId: order.providerId }, tx);
      return 'captured' as const;
    });

    const rf = refund as { gatewayRef: string; amount: bigint } | null; // assigned inside the transaction callback
    if (rf) await this.payBack(rf.gatewayRef, rf.amount);
    return { result };
  }

  // Called after the transaction that booked a refund committed. The ledger is already correct; a gateway failure is
  // surfaced for operations to retry rather than rolling the books back.
  async payBack(gatewayRef: string, amount: bigint) {
    try {
      await this.gateway.refund(gatewayRef, amount);
    } catch (e) {
      this.log.error(`gateway refund of ${amount} on ${gatewayRef} failed: ${(e as Error).message}`);
      await this.outbox.enqueue('refund.gateway_failed', { gatewayRef, amountMinor: amount.toString() });
    }
  }
}
