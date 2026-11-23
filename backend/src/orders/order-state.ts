// Pure order lifecycle (FR-ORD). No framework imports so it can be tested exhaustively.
export type OrderStatus = 'AWAITING_PAYMENT' | 'PAID' | 'SHIPPED' | 'DELIVERED' | 'COMPLETED' | 'DISPUTED' | 'CANCELLED' | 'REFUNDED';
export type OrderAction =
  | 'PAYMENT_CONFIRMED' | 'SHIP' | 'DELIVER' | 'COMPLETE' | 'CANCEL' | 'DISPUTE' | 'RESOLVE_RELEASE' | 'RESOLVE_REFUND';

const T: Record<OrderStatus, Partial<Record<OrderAction, OrderStatus>>> = {
  AWAITING_PAYMENT: { PAYMENT_CONFIRMED: 'PAID', CANCEL: 'CANCELLED' },
  // A paid order cancelled before shipping is refunded in full.
  PAID: { SHIP: 'SHIPPED', CANCEL: 'REFUNDED', DISPUTE: 'DISPUTED' },
  SHIPPED: { DELIVER: 'DELIVERED', DISPUTE: 'DISPUTED' },
  DELIVERED: { COMPLETE: 'COMPLETED', DISPUTE: 'DISPUTED' },
  DISPUTED: { RESOLVE_RELEASE: 'COMPLETED', RESOLVE_REFUND: 'REFUNDED' },
  COMPLETED: {},
  CANCELLED: {},
  REFUNDED: {},
};

export function nextOrderStatus(current: OrderStatus, action: OrderAction): OrderStatus {
  const next = T[current][action];
  if (!next) throw new Error(`Cannot ${action} an order in status ${current}`);
  return next;
}

export const canTransition = (s: OrderStatus, a: OrderAction) => T[s][a] !== undefined;
export const isTerminal = (s: OrderStatus) => Object.keys(T[s]).length === 0;

// Who may trigger which action. System and admin actions are enforced by their own endpoints.
export type OrderActor = 'BUYER' | 'PROVIDER';
const ALLOWED: Partial<Record<OrderAction, OrderActor[]>> = {
  SHIP: ['PROVIDER'],
  // A provider may only mark delivery by presenting the buyer's delivery code; the service enforces that.
  DELIVER: ['BUYER', 'PROVIDER'],
  COMPLETE: ['BUYER'],
  CANCEL: ['BUYER', 'PROVIDER'],
  DISPUTE: ['BUYER', 'PROVIDER'],
};
export const actorMay = (actor: OrderActor, action: OrderAction) => ALLOWED[action]?.includes(actor) ?? false;

// Steps inside the paid stage, before the order ships (FR-ORD-02). They do not change the order's status.
export const FULFILMENT_STAGES = ['PURCHASED', 'INSPECTION'] as const;
export type FulfilmentStage = (typeof FULFILMENT_STAGES)[number];

export const DEFAULT_AUTO_COMPLETE_DAYS = 7;
export const DEFAULT_UNPAID_TIMEOUT_HOURS = 72;

// A delivered order the buyer has not confirmed completes by itself after the window (FR-ORD auto-complete).
export function dueForAutoComplete(deliveredAt: Date, now: Date, days = DEFAULT_AUTO_COMPLETE_DAYS): boolean {
  return now.getTime() - deliveredAt.getTime() >= days * 86_400_000;
}
