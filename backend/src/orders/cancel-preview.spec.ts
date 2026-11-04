import { jest } from '@jest/globals';
import { OrdersService } from './orders.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(order: any) {
  const prisma: any = { order: { findUnique: jest.fn<Fn>().mockResolvedValue(order) } };
  const env: any = { get: () => undefined };
  return new OrdersService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, env);
}
const base = { id: 'o1', buyerId: 'b1', providerId: 'p1', buyerCurrency: 'KES', buyerTotalMinor: 500_000n, releasedMinor: 0n };

describe('cancel preview (FR-ORD-09)', () => {
  it('says an unpaid order is just cancelled, with nothing to refund', async () => {
    expect(await setup({ ...base, status: 'AWAITING_PAYMENT' }).cancelPreview('b1', 'o1')).toEqual({ outcome: 'CANCELLED', refundMinor: 0n, currency: 'KES' });
  });

  it('shows the full refund for a paid order that has not shipped', async () => {
    expect(await setup({ ...base, status: 'PAID' }).cancelPreview('b1', 'o1')).toEqual({ outcome: 'REFUNDED', refundMinor: 500_000n, currency: 'KES' });
  });

  it('subtracts anything already released from the refund', async () => {
    const p = await setup({ ...base, status: 'PAID', releasedMinor: 120_000n }).cancelPreview('b1', 'o1');
    expect(p.refundMinor).toBe(380_000n);
  });

  it('refuses once the order has shipped', async () => {
    await expect(setup({ ...base, status: 'SHIPPED' }).cancelPreview('b1', 'o1')).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
  });

  it('hides the order from anyone who is not a party to it', async () => {
    await expect(setup({ ...base, status: 'PAID' }).cancelPreview('stranger', 'o1')).rejects.toMatchObject({ status: 404 });
  });
});
