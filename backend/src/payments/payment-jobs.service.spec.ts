import { describe, expect, it, jest } from '@jest/globals';
import { PaymentJobs } from './payment-jobs.service';

type Fn = (...a: any[]) => Promise<any>;

const NOW = new Date('2026-11-18T10:00:00Z');
const pay = (o: any = {}) => ({ id: 'p1', gatewayRef: 'g1', amountMinor: 10_000n, currency: 'USD', status: 'INITIATED', createdAt: new Date('2026-11-18T09:00:00Z'), updatedAt: new Date('2026-11-17T12:00:00Z'), ...o });

function setup(o: { stale?: any[]; ours?: any[]; theirs?: any[] | null; status?: any; known?: any } = {}) {
  const prisma: any = {
    payment: {
      findMany: jest.fn<Fn>().mockImplementation(async (a: any) => (a.where.status === 'INITIATED' ? o.stale ?? [] : o.ours ?? [])),
      findUnique: jest.fn<Fn>().mockResolvedValue(o.known ?? null),
    },
  };
  const gateway: any = {
    status: jest.fn<Fn>().mockResolvedValue(o.status ?? { state: 'UNKNOWN' }),
    settlements: jest.fn<Fn>().mockResolvedValue(o.theirs === undefined ? [] : o.theirs),
  };
  const payments: any = { processEvent: jest.fn<Fn>().mockResolvedValue({ result: 'captured' }) };
  const raised = new Set<string>();
  const ops: any = { raise: jest.fn<Fn>().mockImplementation(async (k: string, r: string) => (raised.has(`${k}:${r}`) ? false : (raised.add(`${k}:${r}`), true))) };
  return { jobs: new PaymentJobs(prisma, gateway, payments, ops), prisma, gateway, payments, ops };
}

describe('PaymentJobs.checkPending (hourly status check)', () => {
  it('asks only about payments pending for more than 30 minutes', async () => {
    const { jobs, prisma } = setup();
    await jobs.checkPending(NOW);
    const where = prisma.payment.findMany.mock.calls[0][0].where;
    expect(where.status).toBe('INITIATED');
    expect(where.createdAt.lt).toEqual(new Date('2026-11-18T09:30:00Z'));
  });
  it('captures a payment the gateway says succeeded, through the webhook path, with the stored amount', async () => {
    const { jobs, payments } = setup({ stale: [pay()], status: { state: 'SUCCEEDED' } });
    expect(await jobs.checkPending(NOW)).toBe(1);
    expect(payments.processEvent).toHaveBeenCalledWith({ id: 'check_p1_succeeded', type: 'payment.succeeded', gatewayRef: 'g1', amountMinor: 10_000n, currency: 'USD' });
  });
  it('records a failed payment too', async () => {
    const { jobs, payments } = setup({ stale: [pay()], status: { state: 'FAILED' } });
    await jobs.checkPending(NOW);
    expect(payments.processEvent.mock.calls[0][0]).toMatchObject({ type: 'payment.failed' });
  });
  it('leaves a payment alone when the gateway does not know or is still waiting', async () => {
    for (const state of ['UNKNOWN', 'PENDING']) {
      const { jobs, payments } = setup({ stale: [pay()], status: { state } });
      expect(await jobs.checkPending(NOW)).toBe(0);
      expect(payments.processEvent).not.toHaveBeenCalled();
    }
  });
  it('carries on past one payment that errors', async () => {
    const { jobs, payments, gateway } = setup({ stale: [pay({ id: 'a', gatewayRef: 'ga' }), pay({ id: 'b', gatewayRef: 'gb' })] });
    gateway.status.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({ state: 'SUCCEEDED' });
    expect(await jobs.checkPending(NOW)).toBe(1);
    expect(payments.processEvent.mock.calls[0][0].gatewayRef).toBe('gb');
  });
});

describe('PaymentJobs.reconcile (daily)', () => {
  const day = new Date('2026-11-17T00:00:00Z');
  it('does nothing when the provider lists no settlements', async () => {
    const { jobs, ops } = setup({ theirs: null, ours: [pay({ status: 'CAPTURED' })] });
    expect(await jobs.reconcile(day)).toBe(-1);
    expect(ops.raise).not.toHaveBeenCalled();
  });
  it('raises nothing when both sides agree', async () => {
    const { jobs, ops } = setup({ theirs: [{ gatewayRef: 'g1', amountMinor: 10_000n, currency: 'USD' }], ours: [pay({ status: 'CAPTURED' })] });
    expect(await jobs.reconcile(day)).toBe(0);
    expect(ops.raise).not.toHaveBeenCalled();
  });
  it('flags a settlement the platform has no payment for', async () => {
    const { jobs, ops } = setup({ theirs: [{ gatewayRef: 'ghost', amountMinor: 500n, currency: 'USD' }] });
    expect(await jobs.reconcile(day)).toBe(1);
    expect(ops.raise).toHaveBeenCalledWith('PAYMENT_UNKNOWN_AT_PLATFORM', 'ghost', expect.stringContaining('no record'));
  });
  it('flags an amount or currency that differs', async () => {
    const { jobs, ops } = setup({ theirs: [{ gatewayRef: 'g1', amountMinor: 9_000n, currency: 'USD' }], ours: [pay({ status: 'CAPTURED' })] });
    await jobs.reconcile(day);
    expect(ops.raise).toHaveBeenCalledWith('PAYMENT_AMOUNT_MISMATCH', 'g1', expect.stringContaining('9000'));
  });
  it('flags a captured payment the gateway never settled', async () => {
    const { jobs, ops } = setup({ theirs: [], ours: [pay({ status: 'CAPTURED' })] });
    await jobs.reconcile(day);
    expect(ops.raise).toHaveBeenCalledWith('PAYMENT_MISSING_AT_GATEWAY', 'g1', expect.anything());
  });
  it('does not count one it already raised, so a rerun is quiet', async () => {
    const { jobs } = setup({ theirs: [], ours: [pay({ status: 'CAPTURED' })] });
    expect(await jobs.reconcile(day)).toBe(1);
    expect(await jobs.reconcile(day)).toBe(0);
  });
  it('reconcileYesterday runs once a day', async () => {
    const { jobs, gateway } = setup({ theirs: [] });
    await jobs.reconcileYesterday(NOW);
    await jobs.reconcileYesterday(new Date('2026-11-18T14:00:00Z'));
    expect(gateway.settlements).toHaveBeenCalledTimes(1);
    expect((gateway.settlements.mock.calls[0][0] as Date).toISOString().slice(0, 10)).toBe('2026-11-17');
  });
});
