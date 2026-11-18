import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { AppError } from '../common/app-error';
import { GatewayEventType } from './payment-state';

export interface GatewayEvent {
  id: string;
  type: GatewayEventType;
  gatewayRef: string;
  amountMinor: bigint;
  currency: string;
}

// Payment gateway adapter (FR-EXT-02). The real provider is chosen later (OI-03); until then the stub below stands in.
export abstract class PaymentGateway {
  abstract initiate(input: { reference: string; amountMinor: bigint; currency: string }): Promise<{ gatewayRef: string; checkoutUrl: string }>;
  // Verifies the signature over the exact bytes received and returns the event, or throws a 401 AppError.
  abstract parseWebhook(raw: Buffer, signature: string | undefined): GatewayEvent;
  abstract refund(gatewayRef: string, amountMinor: bigint): Promise<{ refundRef: string }>;
  // Asks the gateway what became of a payment whose webhook never arrived (the hourly status check).
  abstract status(gatewayRef: string): Promise<{ state: 'SUCCEEDED' | 'FAILED' | 'PENDING' | 'UNKNOWN'; amountMinor?: bigint; currency?: string }>;
  // The gateway's own record of what it settled on a day (UTC), or null when the provider offers none.
  abstract settlements(day: Date): Promise<{ gatewayRef: string; amountMinor: bigint; currency: string }[] | null>;
}

@Injectable()
export class StubPaymentGateway extends PaymentGateway {
  private readonly log = new Logger('PaymentGateway');
  private readonly secret: string;

  constructor(config: ConfigService) {
    super();
    const secret = config.get<string>('PAYMENT_WEBHOOK_SECRET');
    if (!secret && process.env.NODE_ENV === 'production') throw new Error('PAYMENT_WEBHOOK_SECRET must be set in production');
    this.secret = secret ?? 'dev-only-webhook-secret';
  }

  async initiate(input: { reference: string; amountMinor: bigint; currency: string }) {
    this.log.warn(`[DEV ONLY] stub gateway: no real charge for ${input.reference}`);
    const gatewayRef = `stub_${randomUUID()}`;
    return { gatewayRef, checkoutUrl: `https://stub-gateway.invalid/pay/${gatewayRef}` };
  }

  sign(raw: Buffer | string): string {
    return createHmac('sha256', this.secret).update(raw).digest('hex');
  }

  parseWebhook(raw: Buffer, signature: string | undefined): GatewayEvent {
    const expected = Buffer.from(this.sign(raw));
    const given = Buffer.from(signature ?? '');
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      throw new AppError('INVALID_SIGNATURE', 'Webhook signature is not valid.', 401);
    let body: any;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new AppError('VALIDATION_FAILED', 'Webhook body is not valid JSON.', 400);
    }
    if (!body?.id || !body?.gatewayRef || !['payment.succeeded', 'payment.failed'].includes(body.type) || !/^\d{1,18}$/.test(String(body.amountMinor)) || !body.currency)
      throw new AppError('VALIDATION_FAILED', 'Webhook body is malformed.', 400);
    return { id: String(body.id), type: body.type, gatewayRef: String(body.gatewayRef), amountMinor: BigInt(body.amountMinor), currency: String(body.currency) };
  }

  // The stub holds no payments of its own, so it can neither confirm nor list anything.
  async status() {
    return { state: 'UNKNOWN' as const };
  }

  async settlements() {
    return null;
  }

  async refund(gatewayRef: string, amountMinor: bigint) {
    this.log.warn(`[DEV ONLY] stub gateway: no real refund of ${amountMinor} on ${gatewayRef}`);
    return { refundRef: `stub_refund_${randomUUID()}` };
  }
}
