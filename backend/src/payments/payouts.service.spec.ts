import { jest } from '@jest/globals';
import { EscrowService } from './escrow.service';
import { PayoutsService } from './payouts.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(o: { payout?: any; claim?: number } = {}) {
  const ledger: any[] = [];
  const prisma: any = {
    payout: {
      findUnique: jest.fn<Fn>().mockResolvedValue(o.payout === undefined ? { id: 'po1', orderId: 'o1', providerId: 'p1', amountMinor: 10_000n, currency: 'USD', status: 'PENDING' } : o.payout),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: o.claim ?? 1 }),
    },
    order: { findUniqueOrThrow: jest.fn<Fn>().mockResolvedValue({ id: 'o1', buyerCurrency: 'USD' }) },
    ledgerEntry: { createMany: jest.fn<Fn>().mockImplementation(async (a: any) => void ledger.push(...a.data)) },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  return { svc: new PayoutsService(prisma, new EscrowService({ get: jest.fn() } as any), audit, outbox), prisma, ledger, audit };
}

describe('PayoutsService.markPaid', () => {
  it('records the payment, clears the payable and audits it', async () => {
    const s = setup();
    expect(await s.svc.markPaid('fin1', 'ADMIN_FINANCE', 'po1', 'MPESA-QWE123')).toEqual({ id: 'po1', status: 'PAID' });
    expect(s.prisma.payout.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'po1', status: 'PENDING' }, data: { status: 'PAID', paidBy: 'fin1', reference: 'MPESA-QWE123' } });
    expect(s.ledger.map((l) => [l.account, l.side, l.amountMinor])).toEqual([['PROVIDER_PAYABLE', 'DEBIT', 10_000n], ['GATEWAY', 'CREDIT', 10_000n]]);
    expect(s.audit.record).toHaveBeenCalled();
  });
  it('pays only once, even on a double click', async () => {
    const s = setup({ claim: 0 });
    await expect(s.svc.markPaid('fin1', 'ADMIN_FINANCE', 'po1', 'ref-1')).rejects.toMatchObject({ code: 'ALREADY_PAID' });
    expect(s.ledger).toHaveLength(0);
  });
  it('404s for an unknown payout', async () => {
    await expect(setup({ payout: null }).svc.markPaid('fin1', 'ADMIN_FINANCE', 'nope', 'ref-1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
