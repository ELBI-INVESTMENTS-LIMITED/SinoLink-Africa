import { Prisma } from '@prisma/client';
import { AppError } from '../common/app-error';
import { nextOrderStatus, OrderAction, OrderStatus } from './order-state';

// The only place an order's status changes. The status in the WHERE clause makes concurrent transitions safe:
// of two racing requests exactly one matches, the other gets a 409. Writes the append-only history row too.
export async function transitionOrder(
  tx: Prisma.TransactionClient,
  order: { id: string; status: string },
  action: OrderAction,
  actorId: string | null,
  extra: Prisma.OrderUpdateManyMutationInput = {},
  note?: string,
): Promise<OrderStatus> {
  let to: OrderStatus;
  try {
    to = nextOrderStatus(order.status as OrderStatus, action);
  } catch {
    throw new AppError('ORDER_INVALID_STATE', `This order is ${order.status.toLowerCase().replace(/_/g, ' ')} and cannot be changed that way.`, 409);
  }
  const res = await tx.order.updateMany({ where: { id: order.id, status: order.status as any }, data: { status: to, ...extra } });
  if (res.count !== 1) throw new AppError('ORDER_CHANGED', 'This order just changed. Refresh and try again.', 409);
  await tx.orderStatusEvent.create({ data: { orderId: order.id, fromState: order.status, toState: to, actorId, note: note ?? null } });
  return to;
}
