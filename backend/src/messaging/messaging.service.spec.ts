import { jest } from '@jest/globals';
import { MessagingService } from './messaging.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(o: { thread?: any; routed?: any } = {}) {
  const thread = o.thread === undefined ? { id: 't1', requestId: 'r1', buyerId: 'b1', providerId: 'p1' } : o.thread;
  const prisma: any = {
    sourcingRequest: { findUnique: jest.fn<Fn>().mockResolvedValue({ buyerId: 'b1' }) },
    requestRecipient: { findUnique: jest.fn<Fn>().mockResolvedValue(o.routed === undefined ? { declinedAt: null } : o.routed) },
    thread: { findUnique: jest.fn<Fn>().mockResolvedValue(thread), upsert: jest.fn<Fn>().mockResolvedValue(thread) },
    message: { create: jest.fn<Fn>().mockImplementation(async (a: any) => ({ id: 'm1', createdAt: new Date(), attachmentKey: null, ...a.data })) },
    threadRead: { upsert: jest.fn<Fn>().mockResolvedValue({}) },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const storage: any = { presignUpload: jest.fn<Fn>().mockResolvedValue({}), presignDownload: jest.fn<Fn>().mockResolvedValue('u'), head: jest.fn<Fn>().mockResolvedValue(null) };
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
  it('rejects non-members, empty and oversized messages', async () => {
    await expect(setup().svc.send('x', 't1', 'hi')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setup().svc.send('b1', 't1', '   ')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(setup().svc.send('b1', 't1', 'a'.repeat(4001))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('refuses attachment keys from another thread', async () => {
    await expect(setup().svc.send('b1', 't1', 'hi', 'messages/other/x.png')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
