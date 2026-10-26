import { actorMay, canTransition, dueForAutoComplete, isTerminal, nextOrderStatus, OrderAction, OrderStatus } from './order-state';

const ALL_ACTIONS: OrderAction[] = ['PAYMENT_CONFIRMED', 'SHIP', 'DELIVER', 'COMPLETE', 'CANCEL', 'DISPUTE', 'RESOLVE_RELEASE', 'RESOLVE_REFUND'];

describe('order state machine', () => {
  it('walks the happy path', () => {
    let s: OrderStatus = 'AWAITING_PAYMENT';
    for (const a of ['PAYMENT_CONFIRMED', 'SHIP', 'DELIVER', 'COMPLETE'] as const) s = nextOrderStatus(s, a);
    expect(s).toBe('COMPLETED');
  });
  it('cancels unpaid orders and refunds paid ones that have not shipped', () => {
    expect(nextOrderStatus('AWAITING_PAYMENT', 'CANCEL')).toBe('CANCELLED');
    expect(nextOrderStatus('PAID', 'CANCEL')).toBe('REFUNDED');
  });
  it('cannot cancel once shipped', () => {
    for (const s of ['SHIPPED', 'DELIVERED'] as const) expect(canTransition(s, 'CANCEL')).toBe(false);
  });
  it('lets a dispute be opened from any paid, live state and resolved either way', () => {
    for (const s of ['PAID', 'SHIPPED', 'DELIVERED'] as const) expect(nextOrderStatus(s, 'DISPUTE')).toBe('DISPUTED');
    expect(nextOrderStatus('DISPUTED', 'RESOLVE_RELEASE')).toBe('COMPLETED');
    expect(nextOrderStatus('DISPUTED', 'RESOLVE_REFUND')).toBe('REFUNDED');
    expect(canTransition('AWAITING_PAYMENT', 'DISPUTE')).toBe(false);
  });
  it('freezes the order while disputed: nobody can ship, deliver, complete or cancel it', () => {
    for (const a of ['SHIP', 'DELIVER', 'COMPLETE', 'CANCEL'] as const) expect(canTransition('DISPUTED', a)).toBe(false);
  });
  it('has no way out of terminal states', () => {
    for (const s of ['COMPLETED', 'CANCELLED', 'REFUNDED'] as const) {
      expect(isTerminal(s)).toBe(true);
      for (const a of ALL_ACTIONS) expect(() => nextOrderStatus(s, a)).toThrow();
    }
  });
  it('does not allow skipping steps', () => {
    expect(() => nextOrderStatus('PAID', 'DELIVER')).toThrow();
    expect(() => nextOrderStatus('SHIPPED', 'COMPLETE')).toThrow();
    expect(() => nextOrderStatus('AWAITING_PAYMENT', 'SHIP')).toThrow();
  });
});

describe('who may act', () => {
  it('only providers ship, either side may confirm delivery and only buyers complete', () => {
    expect(actorMay('PROVIDER', 'SHIP')).toBe(true);
    expect(actorMay('BUYER', 'SHIP')).toBe(false);
    expect(actorMay('BUYER', 'DELIVER')).toBe(true);
    expect(actorMay('PROVIDER', 'DELIVER')).toBe(true);
    expect(actorMay('PROVIDER', 'COMPLETE')).toBe(false);
  });
  it('system and admin actions are not available to participants', () => {
    for (const a of ['PAYMENT_CONFIRMED', 'RESOLVE_RELEASE', 'RESOLVE_REFUND'] as const) {
      expect(actorMay('BUYER', a)).toBe(false);
      expect(actorMay('PROVIDER', a)).toBe(false);
    }
  });
});

describe('auto-complete', () => {
  const t = new Date('2026-10-01T00:00:00Z');
  it('waits for the window', () => {
    expect(dueForAutoComplete(t, new Date('2026-10-07T23:59:59Z'))).toBe(false);
    expect(dueForAutoComplete(t, new Date('2026-10-08T00:00:00Z'))).toBe(true);
    expect(dueForAutoComplete(t, new Date('2026-10-04T00:00:00Z'), 3)).toBe(true);
  });
});
