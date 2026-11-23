import { jest } from '@jest/globals';
import sharp from 'sharp';
import { EscrowService } from '../payments/escrow.service';
import { DisputesService } from './disputes.service';

type Fn = (...a: any[]) => Promise<any>;

const order = (o: any = {}) => ({
  id: 'o1', requestId: 'r1', buyerId: 'b1', providerId: 'p1', status: 'SHIPPED', buyerCurrency: 'USD', buyerTotalMinor: 10_300n,
  totalMinor: 10_300n, feeMinor: 300n, releasedMinor: 0n, escrowFrozen: false, ...o,
});

let tinyJpeg: Buffer;
beforeAll(async () => {
  tinyJpeg = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();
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
    disputeResponse: { create: jest.fn<Fn>().mockResolvedValue({ id: 'resp1', createdAt: new Date() }) },
    dispute: {
      create: jest.fn<Fn>().mockResolvedValue({ id: 'd1' }),
      findUnique: jest.fn<Fn>().mockImplementation(async () => (o.dispute === undefined ? { id: 'd1', orderId: 'o1', status: 'OPEN', order: state.order } : o.dispute)),
      findFirst: jest.fn<Fn>().mockResolvedValue(o.dispute === undefined ? { id: 'd1', orderId: 'o1', status: 'OPEN', category: 'DAMAGED_IN_TRANSIT', reason: 'Box arrived crushed', openedBy: 'b1', outcome: null, createdAt: new Date(), resolvedAt: null, responses: [{ id: 'r1', authorId: 'p1', body: 'We packed it well', storageKeys: ['disputes/d1/a.jpg'], createdAt: new Date() }] } : o.dispute),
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
  const storage: any = {
    presignUpload: jest.fn<Fn>().mockResolvedValue({ url: 'https://upload' }),
    presignDownload: jest.fn<Fn>().mockImplementation(async (k: string) => `https://dl/${k}`),
    head: jest.fn<Fn>().mockResolvedValue(true),
    read: jest.fn<Fn>().mockResolvedValue(tinyJpeg),
    write: jest.fn<Fn>().mockResolvedValue(undefined),
  };
  const scanner: any = { scan: jest.fn<Fn>().mockResolvedValue('CLEAN') };
  return { svc: new DisputesService(prisma, escrow, payments, audit, outbox, storage, scanner, { get: jest.fn<Fn>().mockImplementation(async (_k: string, d: any) => d) } as any), prisma, ledger, payments, outbox, storage, audit };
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

describe('DisputesService.open category', () => {
  it('stores the category the buyer picked, defaulting to OTHER', async () => {
    const a = setup();
    await a.svc.open('b1', 'o1', 'Box arrived crushed', 'DAMAGED_IN_TRANSIT');
    expect(a.prisma.dispute.create.mock.calls[0][0].data.category).toBe('DAMAGED_IN_TRANSIT');
    const b = setup();
    await b.svc.open('b1', 'o1', 'Something is wrong here');
    expect(b.prisma.dispute.create.mock.calls[0][0].data.category).toBe('OTHER');
  });
});

describe('DisputesService responses', () => {
  it('lets either party see the dispute with who said what, and photo links', async () => {
    const v = await setup().svc.forOrder('p1', 'o1');
    expect(v).toMatchObject({ you: 'PROVIDER', openedBy: 'BUYER', category: 'DAMAGED_IN_TRANSIT', outcome: null });
    expect(v.responses[0]).toMatchObject({ from: 'PROVIDER', photos: ['https://dl/disputes/d1/a.jpg'] });
  });
  it('hides the dispute from strangers', async () => {
    await expect(setup().svc.forOrder('x', 'o1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('records a response, audits it and queues a notification for the other side', async () => {
    const s = setup();
    await s.svc.respond('p1', 'd1', 'We shipped it in a sealed box', ['disputes/d1/a.jpg']);
    expect(s.prisma.disputeResponse.create.mock.calls[0][0].data).toMatchObject({ disputeId: 'd1', authorId: 'p1', storageKeys: ['disputes/d1/a.jpg'] });
    expect(s.outbox.enqueue).toHaveBeenCalledWith('dispute.response', expect.objectContaining({ authorId: 'p1', buyerId: 'b1', providerId: 'p1' }), expect.anything());
  });
  it('refuses strangers, resolved disputes and photos from another dispute', async () => {
    await expect(setup().svc.respond('x', 'd1', 'I am not a party here')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup({ dispute: { id: 'd1', orderId: 'o1', status: 'RESOLVED', order: order() } }).svc.respond('b1', 'd1', 'Too late to add this')).rejects.toMatchObject({ code: 'DISPUTE_CLOSED' });
    await expect(setup().svc.respond('b1', 'd1', 'Photo from elsewhere', ['disputes/other/a.jpg'])).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('limits a response to five photos and issues upload links only for open disputes and real image types', async () => {
    const keys = Array.from({ length: 6 }, (_, i) => `disputes/d1/${i}.jpg`);
    await expect(setup().svc.respond('b1', 'd1', 'Too many photos here', keys)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const up = await setup().svc.evidenceUpload('b1', 'd1', 'image/png', 1000);
    expect(up.key).toMatch(/^disputes\/d1\/.+\.png$/);
    await expect(setup().svc.evidenceUpload('b1', 'd1', 'application/pdf', 1000)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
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

describe('split, statuses and targets (FR-DSP-02, 04, 06)', () => {
  const disputed = order({ status: 'DISPUTED', escrowFrozen: true });
  const rr = (by = 'support1') => ({ id: 'rr1', disputeId: 'd1', orderId: 'o1', outcome: 'RELEASE', requestedBy: by, executedAt: null });
  it('a split needs a buyer share between 1 and 99', async () => {
    await expect(setup().svc.decide('s', 'ADMIN_SUPPORT', 'd1', 'SPLIT', 'meet in the middle')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(setup().svc.decide('s', 'ADMIN_SUPPORT', 'd1', 'SPLIT', 'meet in the middle', 100)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('proposing moves the dispute to Under review, records the first response and keeps the share', async () => {
    const s = setup({ order: disputed });
    await s.svc.decide('support1', 'ADMIN_SUPPORT', 'd1', 'SPLIT', 'meet in the middle', 40);
    expect(s.prisma.dispute.update).toHaveBeenCalledWith({ where: { id: 'd1' }, data: expect.objectContaining({ status: 'UNDER_REVIEW', outcome: 'SPLIT', buyerBps: 4000, firstResponseAt: expect.any(Date) }) });
    expect(s.prisma.releaseRequest.create).toHaveBeenCalledWith({ data: expect.objectContaining({ outcome: 'SPLIT', buyerBps: 4000 }) });
  });
  it('approving a 50/50 split pays the provider half (less its share of the fee) and returns half to the buyer', async () => {
    const s = setup({ order: disputed, rr: { ...rr(), outcome: 'SPLIT', buyerBps: 5000 } });
    expect(await s.svc.approve('finance1', 'ADMIN_FINANCE', 'rr1')).toEqual({ status: 'COMPLETED', outcome: 'SPLIT' });
    expect(s.ledger.find((l) => l.account === 'PROVIDER_PAYABLE').amountMinor).toBe(5_000n);
    expect(s.ledger.find((l) => l.account === 'PLATFORM_REVENUE').amountMinor).toBe(150n);
    expect(s.payments.payBack).toHaveBeenCalledWith('g1', 5_150n);
    const debits = s.ledger.filter((l) => l.side === 'DEBIT').reduce((a, l) => a + l.amountMinor, 0n);
    const credits = s.ledger.filter((l) => l.side === 'CREDIT').reduce((a, l) => a + l.amountMinor, 0n);
    expect(debits).toBe(credits);
    expect(debits).toBe(10_300n);
  });
  it('asking for information puts the dispute on hold, and an answer brings it back', async () => {
    const s = setup();
    s.prisma.dispute.findUnique.mockResolvedValue({ id: 'd1', orderId: 'o1', status: 'UNDER_REVIEW', firstResponseAt: null, order: { buyerId: 'b1', providerId: 'p1' } });
    await s.svc.requestInfo('support1', 'ADMIN_SUPPORT', 'd1', 'Please send the courier receipt');
    expect(s.prisma.dispute.update).toHaveBeenCalledWith({ where: { id: 'd1' }, data: expect.objectContaining({ status: 'AWAITING_INFO', infoRequest: 'Please send the courier receipt' }) });
    expect(s.outbox.enqueue).toHaveBeenCalledWith('dispute.info_requested', expect.anything(), expect.anything());
    const s2 = setup({ dispute: { id: 'd1', orderId: 'o1', status: 'AWAITING_INFO', order: order() } });
    await s2.svc.respond('b1', 'd1', 'Here it is');
    expect(s2.prisma.dispute.update).toHaveBeenCalledWith({ where: { id: 'd1' }, data: { status: 'UNDER_REVIEW', infoRequest: null } });
  });
  it('a resolved dispute cannot be given to the parties again, and only a resolved one can be closed', async () => {
    await expect(setup({ dispute: { id: 'd1', orderId: 'o1', status: 'CLOSED', order: order() } }).svc.respond('b1', 'd1', 'late')).rejects.toMatchObject({ code: 'DISPUTE_CLOSED' });
    const s = setup();
    s.prisma.dispute.updateMany = jest.fn<Fn>().mockResolvedValue({ count: 0 });
    await expect(s.svc.close('a', 'ADMIN_SUPPORT', 'd1')).rejects.toMatchObject({ code: 'DISPUTE_NOT_RESOLVED' });
  });
  it('flags a breach when nobody answered in time, and not when an admin did', async () => {
    const s = setup();
    const old = new Date(Date.now() - 30 * 3_600_000);
    s.prisma.dispute.findMany = jest.fn<Fn>().mockResolvedValue([
      { id: 'a', status: 'OPEN', createdAt: old, firstResponseAt: null, resolvedAt: null },
      { id: 'b', status: 'UNDER_REVIEW', createdAt: old, firstResponseAt: new Date(old.getTime() + 3_600_000), resolvedAt: null },
    ]);
    const page = await s.svc.list('OPEN', 20);
    expect(page.items.map((d: any) => d.firstResponseBreached)).toEqual([true, false]);
    expect(page.items.map((d: any) => d.resolutionBreached)).toEqual([false, false]);
  });
});

describe('DisputesService.threadMessages (FR-MSG-05)', () => {
  function withThread() {
    const s = setup();
    s.prisma.thread = { findMany: jest.fn<Fn>().mockResolvedValue([{ id: 't1' }]) };
    s.prisma.message = {
      findMany: jest.fn<Fn>().mockResolvedValue([
        { id: 'm1', senderId: 'b1', body: 'Where is my order?', flagged: false, attachmentKey: null, attachmentKeys: [], createdAt: new Date() },
        { id: 'm2', senderId: 'p1', body: 'Call me on 0772123456', flagged: true, attachmentKey: null, attachmentKeys: ['messages/t1/a.jpg', 'messages/t1/b.pdf'], createdAt: new Date() },
      ]),
    };
    return s;
  }
  it('returns the conversation labelled by side, with flags, and writes the reason to the audit log', async () => {
    const { svc, audit } = withThread();
    const res = await svc.threadMessages('adm1', 'ADMIN_SUPPORT', 'd1', ' Buyer says the provider asked to pay outside ');
    expect(res.items.map((m: any) => [m.from, m.flagged])).toEqual([['BUYER', false], ['PROVIDER', true]]);
    expect(res.items[1].attachmentUrls).toHaveLength(2);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({
      actorId: 'adm1', action: 'THREAD_VIEWED_BY_ADMIN', entityId: 'd1',
      after: { reason: 'Buyer says the provider asked to pay outside', messages: 2 },
    }));
  });
  it('refuses an unknown dispute without reading anything', async () => {
    const s = withThread();
    s.prisma.dispute.findUnique.mockResolvedValue(null);
    await expect(s.svc.threadMessages('adm1', 'ADMIN_SUPPORT', 'nope', 'checking a claim')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(s.prisma.message.findMany).not.toHaveBeenCalled();
  });
});
