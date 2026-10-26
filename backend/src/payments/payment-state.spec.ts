import { applyGatewayEvent } from './payment-state';

describe('gateway events', () => {
  it('captures once on success', () => {
    expect(applyGatewayEvent('INITIATED', 'payment.succeeded')).toEqual({ next: 'CAPTURED', capture: true });
  });
  it('a duplicate success does not capture again', () => {
    expect(applyGatewayEvent('CAPTURED', 'payment.succeeded')).toEqual({ next: 'CAPTURED', capture: false });
  });
  it('a late failure cannot undo a capture', () => {
    expect(applyGatewayEvent('CAPTURED', 'payment.failed')).toEqual({ next: 'CAPTURED', capture: false });
  });
  it('a success after a failure still captures (out of order or retried in the gateway)', () => {
    expect(applyGatewayEvent('INITIATED', 'payment.failed')).toEqual({ next: 'FAILED', capture: false });
    expect(applyGatewayEvent('FAILED', 'payment.succeeded')).toEqual({ next: 'CAPTURED', capture: true });
  });
  it('refunded payments are final', () => {
    for (const t of ['payment.succeeded', 'payment.failed'] as const)
      expect(applyGatewayEvent('REFUNDED', t)).toEqual({ next: 'REFUNDED', capture: false });
  });
  it('capture is true for exactly one of any replayed sequence', () => {
    let status: 'INITIATED' | 'CAPTURED' | 'FAILED' | 'REFUNDED' = 'INITIATED';
    let captures = 0;
    for (const t of ['payment.failed', 'payment.succeeded', 'payment.succeeded', 'payment.failed', 'payment.succeeded'] as const) {
      const o = applyGatewayEvent(status, t);
      status = o.next;
      if (o.capture) captures++;
    }
    expect(captures).toBe(1);
  });
});
