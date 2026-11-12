import { jest } from '@jest/globals';
import { EscrowService } from './escrow.service';

type Fn = (...a: any[]) => Promise<any>;

const order = (o: any = {}) => ({
  id: 'o1', providerId: 'p1', buyerCurrency: 'USD', buyerTotalMinor: 10_300n, totalMinor: 10_300n, feeMinor: 300n,
  releasedMinor: 0n, escrowFrozen: false, ...o,
});

function setup(cfg: any = { scheme: 'RS-1' }, claim = 1) {
  const ledger: any[] = [];
  const tx: any = {
    order: { updateMany: jest.fn<Fn>().mockResolvedValue({ count: claim }) },
    ledgerEntry: { createMany: jest.fn<Fn>().mockImplementation(async (a: any) => void ledger.push(...a.data)) },
    payout: { create: jest.fn<Fn>().mockResolvedValue({}) },
    payment: { updateMany: jest.fn<Fn>().mockResolvedValue({}), update: jest.fn<Fn>().mockResolvedValue({}) },
  };
  const svc = new EscrowService({ get: jest.fn<Fn>().mockResolvedValue(cfg) } as any);
  return { svc, tx, ledger };
}

const bal = (ledger: any[], account: string) => ledger.filter((l) => l.account === account).reduce((a, l) => a + (l.side === 'CREDIT' ? l.amountMinor : -l.amountMinor), 0n);

describe('EscrowService.release', () => {
  it('RS-1: nothing at shipment, everything at completion, split into provider and platform', async () => {
    const { svc, tx, ledger } = setup();
    expect(await svc.release(tx, order(), 'SHIPPED')).toBe(0n);
    expect(ledger).toHaveLength(0);
    expect(await svc.release(tx, order(), 'COMPLETED')).toBe(10_300n);
    expect(bal(ledger, 'PROVIDER_PAYABLE')).toBe(10_000n);
    expect(bal(ledger, 'PLATFORM_REVENUE')).toBe(300n);
    expect(tx.payout.create.mock.calls[0][0].data).toMatchObject({ providerId: 'p1', amountMinor: 10_000n });
  });
  it('RS-2: pays the upfront share at shipment and the remainder at completion, totals exact', async () => {
    const { svc, tx, ledger } = setup({ scheme: 'RS-2', upfrontBps: 3_000 });
    const first = await svc.release(tx, order(), 'SHIPPED');
    expect(first).toBe(3_090n);
    const second = await svc.release(tx, order({ releasedMinor: first }), 'COMPLETED');
    expect(first + second).toBe(10_300n);
    expect(bal(ledger, 'PROVIDER_PAYABLE') + bal(ledger, 'PLATFORM_REVENUE')).toBe(10_300n);
    expect(bal(ledger, 'PLATFORM_REVENUE')).toBe(300n);
  });
  it('is blocked while the escrow is frozen, under either scheme and either milestone', async () => {
    for (const cfg of [{ scheme: 'RS-1' }, { scheme: 'RS-2', upfrontBps: 3_000 }])
      for (const m of ['SHIPPED', 'COMPLETED'] as const) {
        const { svc, tx, ledger } = setup(cfg);
        await expect(svc.release(tx, order({ escrowFrozen: true }), m)).rejects.toMatchObject({ code: 'ESCROW_FROZEN' });
        expect(ledger).toHaveLength(0);
        expect(tx.payout.create).not.toHaveBeenCalled();
      }
  });
  it('loses cleanly when a concurrent release already took the slice', async () => {
    const { svc, tx, ledger } = setup({ scheme: 'RS-1' }, 0);
    await expect(svc.release(tx, order(), 'COMPLETED')).rejects.toMatchObject({ code: 'ORDER_CHANGED' });
    expect(ledger).toHaveLength(0);
  });
  it('the frozen flag is part of the claim, so a freeze that lands mid-release wins', async () => {
    const { svc, tx } = setup();
    await svc.release(tx, order(), 'COMPLETED');
    expect(tx.order.updateMany.mock.calls[0][0].where).toMatchObject({ escrowFrozen: false, releasedMinor: 0n });
  });
});

describe('EscrowService.refund', () => {
  it('returns only what is still in escrow and settles the order', async () => {
    const { svc, tx, ledger } = setup();
    expect(await svc.refund(tx, order({ releasedMinor: 3_090n }))).toBe(7_210n);
    expect(bal(ledger, 'GATEWAY')).toBe(7_210n);
    expect(bal(ledger, 'ESCROW')).toBe(-7_210n);
    expect(tx.order.updateMany.mock.calls[0][0].data).toEqual({ releasedMinor: 10_300n });
  });
  it('does nothing when nothing remains', async () => {
    const { svc, tx, ledger } = setup();
    expect(await svc.refund(tx, order({ releasedMinor: 10_300n }))).toBe(0n);
    expect(ledger).toHaveLength(0);
  });
});

describe('EscrowService.release with freight for a logistics partner', () => {
  const withFreight = (o: any = {}) => order({ freightMinor: 2_000n, freightSettledMinor: 0n, freightPartnerId: 'l1', ...o });
  it('pays the partner their freight from the provider share, as its own payout, and the books balance', async () => {
    const { svc, tx, ledger } = setup();
    await svc.release(tx, withFreight(), 'COMPLETED');
    expect(bal(ledger, 'LOGISTICS_PAYABLE')).toBe(2_000n);
    expect(bal(ledger, 'PROVIDER_PAYABLE')).toBe(8_000n);
    expect(bal(ledger, 'PLATFORM_REVENUE')).toBe(300n);
    expect(bal(ledger, 'ESCROW')).toBe(-10_300n);
    const payouts = tx.payout.create.mock.calls.map((c: any) => c[0].data);
    expect(payouts).toContainEqual(expect.objectContaining({ providerId: 'p1', amountMinor: 8_000n }));
    expect(payouts).toContainEqual(expect.objectContaining({ providerId: 'l1', kind: 'LOGISTICS', amountMinor: 2_000n }));
    expect(tx.order.updateMany.mock.calls[0][0].data).toMatchObject({ releasedMinor: 10_300n, freightSettledMinor: { increment: 2_000n } });
  });
  it('does not pay freight twice once it is settled', async () => {
    const { svc, tx, ledger } = setup();
    await svc.release(tx, withFreight({ freightSettledMinor: 2_000n }), 'COMPLETED');
    expect(bal(ledger, 'LOGISTICS_PAYABLE')).toBe(0n);
    expect(bal(ledger, 'PROVIDER_PAYABLE')).toBe(10_000n);
  });
  it('an order with no partner behaves as before', async () => {
    const { svc, tx, ledger } = setup();
    await svc.release(tx, order(), 'COMPLETED');
    expect(ledger.some((l) => l.account === 'LOGISTICS_PAYABLE')).toBe(false);
  });
});
