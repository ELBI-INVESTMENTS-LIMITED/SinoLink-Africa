import { jest } from '@jest/globals';
import { EscrowService } from '../payments/escrow.service';
import { DisputesService } from './disputes.service';

type Fn = (...a: any[]) => Promise<any>;

const order = (o: any = {}) => ({
  id: 'o1', requestId: 'r1', buyerId: 'b1', providerId: 'p1', status: 'SHIPPED', buyerCurrency: 'USD', buyerTotalMinor: 10_300n,
  totalMinor: 10_300n, feeMinor: 300n, releasedMinor: 0n, escrowFrozen: false, ...o,
});

function setup(o: { order?: any; dispute?: any; rr?: any; claim?: number } = {}) {
  const ledger: any[] = [];
  const state = { order: o.order ?? order() };
  const prisma: any = {
    order: {
      findUnique: jest.fn<Fn>().mockImplementation(async () => state.order),
      findUniqueOrThrow: jest.fn<Fn>().mockImplementation(async () => state.order),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }),
      update: jest.fn<Fn>().mockResolvedValue({}),
    },
    orderStatusEvent: { create: jest.fn<Fn>().mockResolvedValue({}) },
    dispute: {
      create: jest.fn<Fn>().mockResolvedValue({ id: 'd1' }),
      findUnique: jest.fn<Fn>().mockResolvedValue(o.dispute === undefined ? { id: 'd1', orderId: 'o1', status: 'OPEN' } : o.dispute),
      update: jest.fn<Fn>().mockResolvedValue({}),
    },
    releaseRequest: {
      findUnique: jest.fn<Fn>().mockResolvedValue(o.rr ?? null),
      create: jest.fn<Fn>().mockResolvedValue({ id: 'rr1' }),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: o.claim ?? 1 }),
    },
    ledgerEntry: { createMany: jest.fn<Fn>().mockImplementation(async (a: any) => void ledger.push(...a.data)) },
    payout: { create: jest.fn<Fn>().mockResolvedValue({}) },
    payment: { updateMany: jest.fn<Fn>().mockResolvedValue({}), findFirst: jest.fn<Fn>().mockResolvedValue({ gatewayRef: 'g1' }) },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const escrow = new EscrowService({ get: jest.fn<Fn>().mockResolvedValue({ scheme: 'RS-1' }) } as any);
  const payments: any = { payBack: jest.fn<Fn>() };
  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  return { svc: new DisputesService(prisma, escrow, payments, audit, outbox), prisma, ledger, payments };
}

describe('DisputesService.open', () => {
  it('moves the order to DISPUTED and freezes escrow in the same step', async () => {
    const s = setup();
    await s.svc.open('b1', 'o1', 'Parcel never arrived');
    const data = s.prisma.order.updateMany.mock.calls[0][0].data;
    expect(data).toMatchObject({ status: 'DISPUTED', escrowFrozen: true });
    expect(s.prisma.dispute.create.mock.calls[0][0].data).toMatchObject({ priorStatus: 'SHIPPED', openedBy: 'b1' });
  });
  it('lets the provider open one too, but not strangers or unpaid orders', async () => {
    await expect(setup().svc.open('p1', 'o1', 'Buyer unreachable at delivery')).resolves.toBeDefined();
    await expect(setup().svc.open('x', 'o1', 'not my order here')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ order: order({ status: 'AWAITING_PAYMENT' }) }).svc.open('b1', 'o1', 'nothing paid yet')).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
  });
  it('cannot be opened twice', async () => {
    await expect(setup({ order: order({ status: 'DISPUTED', escrowFrozen: true }) }).svc.open('b1', 'o1', 'second attempt here')).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });
  });
});

describe('DisputesService dual control', () => {
  const disputed = order({ status: 'DISPUTED', escrowFrozen: true });
  const rr = (by = 'support1') => ({ id: 'rr1', disputeId: 'd1', orderId: 'o1', outcome: 'RELEASE', requestedBy: by, executedAt: null });

  it('proposing a decision moves no money', async () => {
    const s = setup({ order: disputed });
    await s.svc.decide('support1', 'ADMIN_SUPPORT', 'd1', 'RELEASE', 'Tracking shows delivery');
    expect(s.ledger).toHaveLength(0);
    expect(s.prisma.releaseRequest.create).toHaveBeenCalled();
  });
  it('rejects a second proposal and decisions on closed disputes', async () => {
    await expect(setup({ rr: rr() }).svc.decide('support1', 'ADMIN_SUPPORT', 'd1', 'REFUND', 'second opinion here')).rejects.toMatchObject({ code: 'DECISION_PENDING' });
    await expect(setup({ dispute: { id: 'd1', orderId: 'o1', status: 'RESOLVED' } }).svc.decide('s', 'ADMIN_SUPPORT', 'd1', 'REFUND', 'already finished')).rejects.toMatchObject({ code: 'DISPUTE_CLOSED' });
  });
  it('the proposer cannot approve their own decision', async () => {
    const s = setup({ order: disputed, rr: rr('same-admin') });
    await expect(s.svc.approve('same-admin', 'ADMIN_SUPER', 'rr1')).rejects.toMatchObject({ code: 'DUAL_CONTROL' });
    expect(s.ledger).toHaveLength(0);
  });
  it('a different approver releases the funds and resolves the dispute', async () => {
    const s = setup({ order: disputed, rr: rr() });
    expect(await s.svc.approve('finance1', 'ADMIN_FINANCE', 'rr1')).toEqual({ status: 'COMPLETED', outcome: 'RELEASE' });
    expect(s.ledger.find((l) => l.account === 'PROVIDER_PAYABLE').amountMinor).toBe(10_000n);
    expect(s.prisma.dispute.update).toHaveBeenCalledWith({ where: { id: 'd1' }, data: expect.objectContaining({ status: 'RESOLVED' }) });
  });
  it('a refund outcome returns the escrow to the buyer through the gateway', async () => {
    const s = setup({ order: disputed, rr: { ...rr(), outcome: 'REFUND' } });
    expect(await s.svc.approve('finance1', 'ADMIN_FINANCE', 'rr1')).toEqual({ status: 'REFUNDED', outcome: 'REFUND' });
    expect(s.payments.payBack).toHaveBeenCalledWith('g1', 10_300n);
  });
  it('a refund only returns what is left after an RS-2 upfront release', async () => {
    const s = setup({ order: order({ status: 'DISPUTED', escrowFrozen: true, releasedMinor: 3_090n }), rr: { ...rr(), outcome: 'REFUND' } });
    await s.svc.approve('finance1', 'ADMIN_FINANCE', 'rr1');
    expect(s.payments.payBack).toHaveBeenCalledWith('g1', 7_210n);
  });
  it('executes at most once', async () => {
    await expect(setup({ order: disputed, rr: { ...rr(), executedAt: new Date() } }).svc.approve('finance1', 'ADMIN_FINANCE', 'rr1')).rejects.toMatchObject({ code: 'ALREADY_EXECUTED' });
    const s = setup({ order: disputed, rr: rr(), claim: 0 });
    await expect(s.svc.approve('finance1', 'ADMIN_FINANCE', 'rr1')).rejects.toMatchObject({ code: 'ALREADY_EXECUTED' });
    expect(s.ledger).toHaveLength(0);
  });
});
