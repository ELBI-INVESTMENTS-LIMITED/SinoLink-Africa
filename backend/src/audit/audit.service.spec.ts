import { jest } from '@jest/globals';
import { GENESIS_HASH, verifyChain } from './hash-chain';
import { AuditService } from './audit.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(opts: { lastHash?: string; inbox?: any[] } = {}) {
  const inbox = [...(opts.inbox ?? [])];
  const written: any[] = [];
  const tx: any = {
    $executeRaw: jest.fn<Fn>().mockResolvedValue(1),
    auditInbox: {
      create: jest.fn<Fn>().mockImplementation(async (a: any) => ({ id: 'inbox-1', ...a })),
      findMany: jest.fn<Fn>().mockImplementation(async () => inbox),
      deleteMany: jest.fn<Fn>().mockResolvedValue({}),
    },
    auditLog: {
      findFirst: jest.fn<Fn>().mockResolvedValue(opts.lastHash ? { hash: opts.lastHash } : null),
      createMany: jest.fn<Fn>().mockImplementation(async (a: any) => void written.push(...a.data)),
    },
  };
  const prisma: any = { ...tx, $transaction: (fn: (t: unknown) => unknown) => fn(tx) };
  return { svc: new AuditService(prisma), tx, prisma, written };
}

const entry = (n: number, over: any = {}) => ({
  seq: BigInt(n), id: `e${n}`,
  payload: { ts: `2026-10-24T10:00:0${n}.000Z`, actorId: 'a', actorRole: 'ADMIN_SUPER', action: `ACTION_${n}`, entityType: 'X', entityId: String(n), before: null, after: { n }, ip: null, device: null, correlationId: null, ...over },
});

describe('AuditService.record', () => {
  it('writes to the inbox in the caller\'s transaction and never takes the chain lock', async () => {
    const s = setup();
    const other: any = { auditInbox: { create: jest.fn<Fn>().mockResolvedValue({ id: 'x1' }) }, $executeRaw: jest.fn<Fn>() };
    expect(await s.svc.record({ action: 'A', entityType: 'T' }, other)).toEqual({ id: 'x1' });
    expect(other.auditInbox.create).toHaveBeenCalledTimes(1);
    expect(other.$executeRaw).not.toHaveBeenCalled(); // this is what removed the global bottleneck
    expect(s.prisma.auditInbox.create).not.toHaveBeenCalled(); // used the caller's transaction, not its own
  });
  it('masks secrets and fixes the timestamp at the moment of the change', async () => {
    const s = setup();
    const before = Date.now();
    await s.svc.record({ action: 'A', entityType: 'T', after: { password: 'hunter2', amount: 5n, nested: { otpCode: '123456' } } });
    const payload = s.prisma.auditInbox.create.mock.calls[0][0].data.payload;
    expect(payload.after).toEqual({ password: '***', amount: '5', nested: { otpCode: '***' } });
    expect(Date.parse(payload.ts)).toBeGreaterThanOrEqual(before);
  });
});

describe('AuditService.flush', () => {
  it('chains waiting entries in order from the end of the existing chain and empties the inbox', async () => {
    const s = setup({ lastHash: 'previous-hash', inbox: [entry(1), entry(2), entry(3)] });
    expect(await s.svc.flush()).toBe(3);
    expect(s.written.map((r) => r.id)).toEqual(['e1', 'e2', 'e3']);
    expect(s.written[0].prevHash).toBe('previous-hash');
    expect(s.written[1].prevHash).toBe(s.written[0].hash);
    expect(s.written[2].prevHash).toBe(s.written[1].hash);
    expect(s.tx.auditInbox.deleteMany).toHaveBeenCalledWith({ where: { seq: { in: [1n, 2n, 3n] } } });
  });
  it('produces a chain that verifies', async () => {
    const s = setup({ inbox: [entry(1), entry(2)] });
    await s.svc.flush();
    expect(s.written[0].prevHash).toBe(GENESIS_HASH);
    expect(verifyChain(s.written.map((r) => ({ id: r.id, prevHash: r.prevHash, hash: r.hash, payload: r.payload })))).toBeNull();
  });
  it('detects tampering with a chained entry', async () => {
    const s = setup({ inbox: [entry(1), entry(2), entry(3)] });
    await s.svc.flush();
    const rows = s.written.map((r) => ({ id: r.id, prevHash: r.prevHash, hash: r.hash, payload: { ...r.payload } }));
    rows[1].payload = { ...rows[1].payload, action: 'EDITED' };
    expect(verifyChain(rows)).toBe('e2');
  });
  it('takes the chain lock so concurrent writers cannot fork the chain', async () => {
    const s = setup({ inbox: [entry(1)] });
    await s.svc.flush();
    expect(s.tx.$executeRaw).toHaveBeenCalledTimes(1);
  });
  it('does nothing when nothing is waiting', async () => {
    const s = setup();
    expect(await s.svc.flush()).toBe(0);
    expect(s.tx.auditLog.createMany).not.toHaveBeenCalled();
  });
  it('keeps the original timestamp, not the time it was chained', async () => {
    const s = setup({ inbox: [entry(1)] });
    await s.svc.flush();
    expect(s.written[0].ts.toISOString()).toBe('2026-10-24T10:00:01.000Z');
  });
});
