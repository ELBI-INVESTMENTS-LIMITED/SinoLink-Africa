// Pure rules for gateway events against a payment (FR-PAY). Gateways retry and reorder webhooks, so every
// combination has a defined outcome and a duplicate or late event can never capture money twice.
export type PaymentStatus = 'INITIATED' | 'CAPTURED' | 'FAILED' | 'REFUNDED';
export type GatewayEventType = 'payment.succeeded' | 'payment.failed';

export interface PaymentOutcome {
  next: PaymentStatus;
  capture: boolean; // true only on the one transition that moves money into escrow
}

export function applyGatewayEvent(current: PaymentStatus, type: GatewayEventType): PaymentOutcome {
  switch (current) {
    case 'INITIATED':
      return type === 'payment.succeeded' ? { next: 'CAPTURED', capture: true } : { next: 'FAILED', capture: false };
    // A success that arrives after a failure is real money (the buyer retried inside the gateway), so it still captures.
    case 'FAILED':
      return type === 'payment.succeeded' ? { next: 'CAPTURED', capture: true } : { next: 'FAILED', capture: false };
    // Once captured or refunded, nothing else changes the payment: a late failure must not undo a capture.
    case 'CAPTURED':
    case 'REFUNDED':
      return { next: current, capture: false };
  }
}
