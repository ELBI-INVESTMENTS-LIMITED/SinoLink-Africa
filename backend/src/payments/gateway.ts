import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { AppError } from '../common/app-error';
import { GatewayEventType } from './payment-state';

export interface GatewayEvent { id: string; type: GatewayEventType; gatewayRef: string; amountMinor: bigint; currency: string; }
export abstract class PaymentGateway {
  abstract initiate(input: { reference: string; amountMinor: bigint; currency: string }): Promise<{ gatewayRef: string; checkoutUrl: string }>;
  abstract parseWebhook(raw: Buffer, signature: string | undefined): GatewayEvent;
  abstract refund(gatewayRef: string, amountMinor: bigint): Promise<{ refundRef: string }>;
}

function parseWebhook(raw: Buffer, signature: string | undefined, secret: string): GatewayEvent {
  const expected = Buffer.from(createHmac('sha256', secret).update(raw).digest('hex'));
  const given = Buffer.from(signature ?? '');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new AppError('INVALID_SIGNATURE', 'Webhook signature is not valid.', 401);
  let body: any;
  try { body = JSON.parse(raw.toString('utf8')); } catch { throw new AppError('VALIDATION_FAILED', 'Webhook body is not valid JSON.', 400); }
  if (!body?.id || !body?.gatewayRef || !['payment.succeeded', 'payment.failed'].includes(body.type) || !/^\d{1,18}$/.test(String(body.amountMinor)) || !body.currency)
    throw new AppError('VALIDATION_FAILED', 'Webhook body is malformed.', 400);
  return { id: String(body.id), type: body.type, gatewayRef: String(body.gatewayRef), amountMinor: BigInt(body.amountMinor), currency: String(body.currency) };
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
  parseWebhook(raw: Buffer, signature: string | undefined) { return parseWebhook(raw, signature, this.secret); }
  sign(raw: Buffer | string) { return createHmac('sha256', this.secret).update(raw).digest('hex'); }
  async refund(gatewayRef: string, amountMinor: bigint) {
    this.log.warn(`[DEV ONLY] stub gateway: no real refund of ${amountMinor} on ${gatewayRef}`);
    return { refundRef: `stub_refund_${randomUUID()}` };
  }
}

@Injectable()
export class HttpPaymentGateway extends PaymentGateway {
  private readonly log = new Logger('PaymentGateway');
  constructor(private config: ConfigService) { super(); }
  private get settings() {
    const baseUrl = this.config.get<string>('PAYMENT_GATEWAY_URL');
    const apiKey = this.config.get<string>('PAYMENT_GATEWAY_API_KEY');
    const secret = this.config.get<string>('PAYMENT_WEBHOOK_SECRET');
    if (!baseUrl || !apiKey || !secret) throw new Error('PAYMENT_GATEWAY_URL, PAYMENT_GATEWAY_API_KEY and PAYMENT_WEBHOOK_SECRET are required');
    return { baseUrl, apiKey, secret };
  }
  private async request(path: string, body: Record<string, unknown>) {
    const s = this.settings;
    const response = await fetch(new URL(path, s.baseUrl), { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.apiKey}` }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || typeof data !== 'object') { this.log.error(`payment provider ${path} failed with HTTP ${response.status}`); throw new AppError('PAYMENT_PROVIDER_FAILED', 'The payment provider could not complete the request.', 502); }
    return data as Record<string, unknown>;
  }
  async initiate(input: { reference: string; amountMinor: bigint; currency: string }) {
    const data = await this.request('/payments', { reference: input.reference, amountMinor: input.amountMinor.toString(), currency: input.currency });
    if (typeof data.gatewayRef !== 'string' || typeof data.checkoutUrl !== 'string') throw new AppError('PAYMENT_PROVIDER_FAILED', 'The payment provider returned an invalid checkout response.', 502);
    return { gatewayRef: data.gatewayRef, checkoutUrl: data.checkoutUrl };
  }
  parseWebhook(raw: Buffer, signature: string | undefined) { return parseWebhook(raw, signature, this.settings.secret); }
  async refund(gatewayRef: string, amountMinor: bigint) {
    const data = await this.request('/refunds', { gatewayRef, amountMinor: amountMinor.toString() });
    if (typeof data.refundRef !== 'string') throw new AppError('PAYMENT_PROVIDER_FAILED', 'The payment provider returned an invalid refund response.', 502);
    return { refundRef: data.refundRef };
  }
}
