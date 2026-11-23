import { jest } from '@jest/globals';
import { MessagingService } from './messaging.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(o: { thread?: any; routed?: any; blocked?: boolean; liveOrders?: number; storage?: any } = {}) {
  const thread = o.thread === undefined ? { id: 't1', requestId: 'r1', buyerId: 'b1', providerId: 'p1' } : o.thread;
  const prisma: any = {
    sourcingRequest: { findUnique: jest.fn<Fn>().mockResolvedValue({ buyerId: 'b1' }) },
    requestRecipient: { findUnique: jest.fn<Fn>().mockResolvedValue(o.routed === undefined ? { declinedAt: null } : o.routed) },
    thread: { findUnique: jest.fn<Fn>().mockResolvedValue(thread), upsert: jest.fn<Fn>().mockResolvedValue(thread) },
    userBlock: {
      findFirst: jest.fn<Fn>().mockResolvedValue(o.blocked ? { blockerId: 'x' } : null),
      findUnique: jest.fn<Fn>().mockResolvedValue(null),
      upsert: jest.fn<Fn>().mockResolvedValue({}),
      deleteMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }),
    },
    order: { count: jest.fn<Fn>().mockResolvedValue(o.liveOrders ?? 0) },
    messageReport: { create: jest.fn<Fn>().mockResolvedValue({ id: 'rep1' }) },
    message: { findFirst: jest.fn<Fn>().mockResolvedValue({ body: 'pay me outside' }), create: jest.fn<Fn>().mockImplementation(async (a: any) => ({ id: 'm1', createdAt: new Date(), attachmentKey: null, ...a.data })) },
    threadRead: { upsert: jest.fn<Fn>().mockResolvedValue({}) },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const storage: any = { presignUpload: jest.fn<Fn>().mockResolvedValue({}), presignDownload: jest.fn<Fn>().mockResolvedValue('u'), head: jest.fn<Fn>().mockResolvedValue(null), ...o.storage };
  const scanner: any = { scan: jest.fn<Fn>().mockResolvedValue('CLEAN') };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  const gateway: any = { emitToUser: jest.fn() };
  return { svc: new MessagingService(prisma, storage, scanner, outbox, gateway), prisma, outbox, gateway };
}

describe('MessagingService.open', () => {
  it('lets a buyer open a thread with a routed provider', async () => {
    const { svc, prisma } = setup();
    await svc.open('b1', 'BUYER_INDIVIDUAL', 'r1', 'p1');
    expect(prisma.thread.upsert.mock.calls[0][0].create).toEqual({ requestId: 'r1', buyerId: 'b1', providerId: 'p1' });
  });
  it('lets a provider open one for themselves but only on a request routed to them', async () => {
    const { svc, prisma } = setup();
    await svc.open('p1', 'SUPPLIER', 'r1');
    expect(prisma.thread.upsert.mock.calls[0][0].create.providerId).toBe('p1');
    await expect(setup({ routed: null }).svc.open('p9', 'SUPPLIER', 'r1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('refuses a buyer who does not own the request', async () => {
    await expect(setup().svc.open('b2', 'BUYER_BUSINESS', 'r1', 'p1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('MessagingService.send', () => {
  it('stores the message, emits an event and pushes it to both participants', async () => {
    const { svc, outbox, gateway } = setup();
    const m = await svc.send('b1', 't1', '  hello ');
    expect(m).toMatchObject({ body: 'hello', mine: true });
    expect(outbox.enqueue).toHaveBeenCalledWith('message.sent', expect.objectContaining({ recipientId: 'p1' }), expect.anything());
    expect(gateway.emitToUser).toHaveBeenCalledTimes(2);
    expect(gateway.emitToUser.mock.calls.find((c: any[]) => c[0] === 'p1')[2].message.mine).toBe(false);
  });
  it('flags a message that shares contact details, tells only the sender, and still delivers it', async () => {
    const { svc, prisma, gateway } = setup();
    const m = await svc.send('b1', 't1', 'Call me on +256 772 123 456');
    expect(prisma.message.create.mock.calls[0][0].data.flagged).toBe(true);
    expect(m).toMatchObject({ flagged: true });
    expect(gateway.emitToUser.mock.calls.find((c: any[]) => c[0] === 'p1')[2].message.flagged).toBeUndefined();
  });
  it('does not flag an ordinary message', async () => {
    const { svc, prisma } = setup();
    const m = await svc.send('b1', 't1', 'Can you do 500 pieces at 12.50 each?');
    expect(prisma.message.create.mock.calls[0][0].data.flagged).toBe(false);
    expect((m as any).flagged).toBeUndefined();
  });
  it('rejects non-members, empty and oversized messages', async () => {
    await expect(setup().svc.send('x', 't1', 'hi')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup().svc.send('b1', 't1', '   ')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(setup().svc.send('b1', 't1', 'a'.repeat(2001))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('refuses attachment keys from another thread', async () => {
    await expect(setup().svc.send('b1', 't1', 'hi', ['messages/other/x.png'])).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('attachments (FR-MSG-02)', () => {
  const pdf = (bytes = '%PDF-1.7 hello') => ({ head: jest.fn<Fn>().mockResolvedValue(true), read: jest.fn<Fn>().mockResolvedValue(Buffer.from(bytes)) });

  it('accepts a PDF and says what kind of file it is', async () => {
    const { svc, prisma } = setup({ storage: pdf() });
    const m: any = await svc.send('b1', 't1', '', ['messages/t1/quote.pdf']);
    expect(prisma.message.create.mock.calls[0][0].data.attachmentKeys).toEqual(['messages/t1/quote.pdf']);
    expect(m.attachments).toEqual([{ url: 'u', kind: 'pdf' }]);
  });
  it('refuses a file that only claims to be a PDF', async () => {
    await expect(setup({ storage: pdf('MZ not a pdf') }).svc.send('b1', 't1', '', ['messages/t1/fake.pdf'])).rejects.toMatchObject({ code: 'UPLOAD_REJECTED' });
  });
  it('refuses more than five attachments in one message', async () => {
    const keys = Array.from({ length: 6 }, (_, i) => `messages/t1/${i}.pdf`);
    await expect(setup({ storage: pdf() }).svc.send('b1', 't1', 'many', keys)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('takes five', async () => {
    const keys = Array.from({ length: 5 }, (_, i) => `messages/t1/${i}.pdf`);
    const m: any = await setup({ storage: pdf() }).svc.send('b1', 't1', '', keys);
    expect(m.attachments).toHaveLength(5);
  });
  it('offers a PDF upload slot but not other types', async () => {
    const { svc } = setup();
    expect((await svc.attachmentUpload('b1', 't1', 'application/pdf', 1000)).key).toMatch(/^messages\/t1\/.+\.pdf$/);
    await expect(svc.attachmentUpload('b1', 't1', 'application/zip', 1000)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('blocking and reporting (FR-MSG-06)', () => {
  it('stops a new thread when either side has blocked the other', async () => {
    await expect(setup({ blocked: true }).svc.open('b1', 'BUYER_INDIVIDUAL', 'r1', 'p1')).rejects.toMatchObject({ code: 'MESSAGING_BLOCKED', status: 403 });
  });

  it('stops sending in an existing thread once blocked, and sends nothing', async () => {
    const { svc, prisma, outbox } = setup({ blocked: true });
    await expect(svc.send('b1', 't1', 'hello')).rejects.toMatchObject({ code: 'MESSAGING_BLOCKED' });
    expect(prisma.message.create).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('blocks the other person, whichever side the caller is on', async () => {
    const { svc, prisma } = setup();
    await svc.block('b1', 't1');
    expect(prisma.userBlock.upsert.mock.calls[0][0].create).toEqual({ blockerId: 'b1', blockedId: 'p1' });
    await svc.block('p1', 't1');
    expect(prisma.userBlock.upsert.mock.calls[1][0].create).toEqual({ blockerId: 'p1', blockedId: 'b1' });
  });

  it('will not block someone while an order with them is in progress', async () => {
    const { svc, prisma } = setup({ liveOrders: 1 });
    await expect(svc.block('b1', 't1')).rejects.toMatchObject({ code: 'BLOCK_NOT_ALLOWED' });
    expect(prisma.userBlock.upsert).not.toHaveBeenCalled();
    expect(prisma.order.count.mock.calls[0][0].where).toMatchObject({ buyerId: 'b1', providerId: 'p1' });
  });

  it('removes only the callers own block when unblocking', async () => {
    const { svc, prisma } = setup();
    await svc.unblock('b1', 't1');
    expect(prisma.userBlock.deleteMany).toHaveBeenCalledWith({ where: { blockerId: 'b1', blockedId: 'p1' } });
  });

  it('files a report with a copy of the reported message', async () => {
    const { svc, prisma } = setup();
    expect(await svc.report('b1', 't1', 'Asked me to pay outside the app', 'm1')).toEqual({ id: 'rep1' });
    expect(prisma.messageReport.create.mock.calls[0][0].data).toMatchObject({ threadId: 't1', reporterId: 'b1', reportedId: 'p1', messageBody: 'pay me outside' });
  });

  it('will not report a message the other person did not send', async () => {
    const { svc, prisma } = setup();
    prisma.message.findFirst.mockResolvedValue(null);
    await expect(svc.report('b1', 't1', 'Something wrong here', 'm9')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('keeps strangers out', async () => {
    await expect(setup().svc.report('stranger', 't1', 'Something wrong here')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('delivered and read ticks (FR-MSG-04)', () => {
  const msg = (o: any = {}) => ({ id: 'm1', threadId: 't1', senderId: 'b1', body: 'hi', attachmentKey: null, attachmentKeys: [], createdAt: new Date('2026-11-01T10:00:00Z'), deliveredAt: null, flagged: false, ...o });
  function withMessages(rows: any[], peerRead: Date | null) {
    const s = setup();
    s.prisma.message.findMany = jest.fn<Fn>().mockResolvedValue(rows);
    s.prisma.message.updateMany = jest.fn<Fn>().mockResolvedValue({ count: 0 });
    s.prisma.threadRead.findUnique = jest.fn<Fn>().mockResolvedValue(peerRead ? { lastReadAt: peerRead } : null);
    return s;
  }
  it('shows the sender Sent, Delivered or Read, and shows nothing on the other person\'s messages', async () => {
    const rows = [msg({ id: 'a' }), msg({ id: 'b', deliveredAt: new Date() }), msg({ id: 'c', senderId: 'p1' })];
    const r = await withMessages(rows, null).svc.messages('b1', 't1', 20);
    expect(r.items.map((m: any) => m.status)).toEqual(['SENT', 'DELIVERED', undefined]);
    const read = await withMessages([msg()], new Date('2026-11-01T10:05:00Z')).svc.messages('b1', 't1', 20);
    expect(read.items[0].status).toBe('READ');
  });
  it('opening the conversation marks the other side\'s messages delivered', async () => {
    const s = withMessages([], null);
    await s.svc.messages('b1', 't1', 20);
    expect(s.prisma.message.updateMany).toHaveBeenCalledWith({ where: { threadId: 't1', senderId: { not: 'b1' }, deliveredAt: null }, data: { deliveredAt: expect.any(Date) } });
  });
  it('reading tells the sender live', async () => {
    const s = setup();
    s.prisma.message.updateMany = jest.fn<Fn>().mockResolvedValue({ count: 1 });
    await s.svc.markRead('p1', 't1');
    expect(s.gateway.emitToUser).toHaveBeenCalledWith('b1', 'read', expect.objectContaining({ threadId: 't1' }));
  });
});
