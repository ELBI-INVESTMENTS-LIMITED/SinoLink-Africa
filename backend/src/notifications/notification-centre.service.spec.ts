import { jest } from '@jest/globals';
import { DeliveryWorker } from './delivery-worker.service';
import { NotificationCentre } from './notification-centre.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(o: { user?: any; prefs?: any[]; tokens?: any[]; dupe?: boolean } = {}) {
  const prisma: any = {
    user: { findUnique: jest.fn<Fn>().mockResolvedValue(o.user === undefined ? { id: 'u1', email: 'a@b.co', phone: '+254700000000', status: 'ACTIVE', profile: { locale: 'en' } } : o.user) },
    notificationPreference: {
      findMany: jest.fn<Fn>().mockResolvedValue(o.prefs ?? []),
      upsert: jest.fn<Fn>().mockResolvedValue({}),
    },
    deviceToken: { findMany: jest.fn<Fn>().mockResolvedValue(o.tokens ?? [{ token: 'tok-1' }]), upsert: jest.fn<Fn>().mockResolvedValue({}), deleteMany: jest.fn<Fn>().mockResolvedValue({}) },
    notification: {
      create: jest.fn<Fn>().mockImplementation(async () => {
        if (o.dupe) throw Object.assign(new Error('dup'), { code: 'P2002' });
        return {};
      }),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn<Fn>().mockResolvedValue(null),
    },
  };
  const bus: any = { on: jest.fn() };
  return { svc: new NotificationCentre(prisma, bus, { get: jest.fn<(...a: any[]) => Promise<any>>().mockImplementation(async (_k: string, d: any) => d) } as any), prisma, bus };
}

const ev = (type: string, payload: any, id = 'e1') => ({ id, type, payload });

describe('NotificationCentre.handle', () => {
  it('creates an in-app notification with the defaults for that category', async () => {
    const s = setup();
    expect(await s.svc.handle(ev('order.shipped', { orderId: 'o1', buyerId: 'u1', providerId: 'p1' }))).toBe(1);
    const data = s.prisma.notification.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ userId: 'u1', category: 'ORDERS', title: 'Your order has shipped', dedupeKey: 'e1:u1' });
    expect(data.deliveries.create.map((d: any) => d.channel).sort()).toEqual(['EMAIL', 'PUSH']);
  });
  it('writes in Chinese for a user who chose it', async () => {
    const s = setup({ user: { id: 'u1', email: null, phone: null, status: 'ACTIVE', profile: { locale: 'zh' } } });
    await s.svc.handle(ev('payment.captured', { providerId: 'u1' }));
    expect(s.prisma.notification.create.mock.calls[0][0].data.title).toBe('订单已付款');
  });
  it('respects preferences and skips channels with no destination', async () => {
    const s = setup({ prefs: [{ category: 'ORDERS', channel: 'EMAIL', enabled: false }, { category: 'ORDERS', channel: 'SMS', enabled: true }], user: { id: 'u1', email: 'a@b.co', phone: null, status: 'ACTIVE', profile: null } });
    await s.svc.handle(ev('order.shipped', { buyerId: 'u1' }));
    const channels = s.prisma.notification.create.mock.calls[0][0].data.deliveries.create.map((d: any) => d.channel);
    expect(channels).toEqual(['PUSH']); // email off by choice, SMS on but no phone number
  });
  it('a chat message gets push only by default', async () => {
    const s = setup();
    await s.svc.handle(ev('message.sent', { recipientId: 'u1', senderId: 's' }));
    expect(s.prisma.notification.create.mock.calls[0][0].data.deliveries.create.map((d: any) => d.channel)).toEqual(['PUSH']);
  });
  it('sends a push to every device the user signed in on', async () => {
    const s = setup({ tokens: [{ token: 'a' }, { token: 'b' }] });
    await s.svc.handle(ev('quotation.submitted', { buyerId: 'u1' }));
    expect(s.prisma.notification.create.mock.calls[0][0].data.deliveries.create).toHaveLength(2);
  });
  it('a redelivered event is swallowed instead of notifying twice', async () => {
    const s = setup({ dupe: true });
    expect(await s.svc.handle(ev('order.shipped', { buyerId: 'u1' }))).toBe(0);
  });
  it('skips unknown, deactivated or missing users and unrelated events', async () => {
    expect(await setup({ user: null }).svc.handle(ev('order.shipped', { buyerId: 'u1' }))).toBe(0);
    expect(await setup({ user: { id: 'u1', status: 'DEACTIVATED', profile: null } }).svc.handle(ev('order.shipped', { buyerId: 'u1' }))).toBe(0);
    expect(await setup().svc.handle(ev('config.changed', { key: 'k' }))).toBe(0);
  });
  it('notifies both sides of an order with their own wording', async () => {
    const s = setup();
    expect(await s.svc.handle(ev('dispute.opened', { buyerId: 'u1', providerId: 'p1' }))).toBe(2);
  });
  it('registers a handler for every event it knows', () => {
    const s = setup();
    s.svc.onModuleInit();
    expect(s.bus.on.mock.calls.map((c: any[]) => c[0])).toEqual(expect.arrayContaining(['order.shipped', 'payment.captured', 'kyc.approved', 'review.received']));
  });
});

describe('NotificationCentre preferences and reading', () => {
  it('lists every category with defaults filled in', async () => {
    const prefs = await setup().svc.preferences('u1');
    expect(prefs).toHaveLength(5);
    expect(prefs.find((p) => p.category === 'MESSAGES')!.channels).toEqual({ EMAIL: false, SMS: false, PUSH: true });
  });
  it('will not let the last account-notice channel be switched off', async () => {
    const s = setup({ prefs: [{ category: 'ACCOUNT', channel: 'EMAIL', enabled: false }] });
    await expect(s.svc.setPreference('u1', 'ACCOUNT', 'PUSH', false)).rejects.toMatchObject({ code: 'PREFERENCE_REQUIRED' });
    await expect(setup().svc.setPreference('u1', 'ACCOUNT', 'PUSH', false)).resolves.toBeDefined(); // email still on by default
  });
  it('other categories can be fully silenced', async () => {
    await expect(setup().svc.setPreference('u1', 'MESSAGES', 'PUSH', false)).resolves.toBeDefined();
  });
  it('marks only the owner\'s notifications read and 404s for others\'', async () => {
    const s = setup();
    await s.svc.markRead('u1', 'n1');
    expect(s.prisma.notification.updateMany.mock.calls[0][0].where).toMatchObject({ id: 'n1', userId: 'u1' });
    s.prisma.notification.updateMany.mockResolvedValue({ count: 0 });
    await expect(s.svc.markRead('u1', 'n2')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('moves a device token to the user who signed in last', async () => {
    const s = setup();
    await s.svc.registerDevice('u2', 'token-xyz', 'android');
    expect(s.prisma.deviceToken.upsert.mock.calls[0][0]).toMatchObject({ where: { token: 'token-xyz' }, update: { userId: 'u2' } });
  });
});

describe('DeliveryWorker', () => {
  function worker(rows: any[], fail: Record<string, string> = {}) {
    const updates: any[] = [];
    const state = { inTransaction: false, sentWhileInTransaction: false };
    const tx: any = {
      $queryRaw: jest.fn<Fn>().mockResolvedValue(rows.map((r) => ({ id: r.id }))),
      notificationDelivery: {
        updateMany: jest.fn<Fn>().mockResolvedValue({}),
        findMany: jest.fn<Fn>().mockResolvedValue(rows),
      },
    };
    const prisma: any = {
      $transaction: async (fn: (t: unknown) => unknown) => {
        state.inTransaction = true;
        try {
          return await fn(tx);
        } finally {
          state.inTransaction = false;
        }
      },
      notificationDelivery: { update: jest.fn<Fn>().mockImplementation(async (a: any) => void updates.push(a)) },
    };
    const mk = (name: string) => ({
      send: jest.fn<Fn>().mockImplementation(async () => {
        if (state.inTransaction) state.sentWhileInTransaction = true;
        if (fail[name]) throw new Error(fail[name]);
      }),
    });
    const email = mk('EMAIL'), sms = mk('SMS'), push = mk('PUSH');
    return { w: new DeliveryWorker(prisma, email as any, sms as any, push as any), updates, email, sms, push, tx, state };
  }
  const row = (id: string, channel: string, attempts = 0) => ({ id, channel, destination: 'dest', attempts, notification: { title: 'T', body: 'B', type: 'order.shipped', data: {} } });

  it('sends each channel through its own adapter and marks it sent', async () => {
    const t = worker([row('1', 'EMAIL'), row('2', 'SMS'), row('3', 'PUSH')]);
    expect(await t.w.drain()).toBe(3);
    expect(t.email.send).toHaveBeenCalledTimes(1);
    expect(t.sms.send).toHaveBeenCalledTimes(1);
    expect(t.push.send).toHaveBeenCalledTimes(1);
    expect(t.updates.every((u) => u.data.status === 'SENT')).toBe(true);
  });
  it('never holds a database transaction open while talking to a provider', async () => {
    const t = worker([row('1', 'EMAIL'), row('2', 'SMS')]);
    await t.w.drain();
    expect(t.state.sentWhileInTransaction).toBe(false);
  });
  it('leases the rows it takes so another instance cannot send them too', async () => {
    const now = new Date('2026-10-24T10:00:00Z');
    const t = worker([row('1', 'PUSH')]);
    await t.w.drain(now);
    const lease = t.tx.notificationDelivery.updateMany.mock.calls[0][0];
    expect(lease.where).toEqual({ id: { in: ['1'] } });
    expect(lease.data.nextAttemptAt.getTime()).toBeGreaterThan(now.getTime() + 60_000);
  });
  it('does nothing when nothing is due', async () => {
    const t = worker([]);
    expect(await t.w.drain()).toBe(0);
    expect(t.tx.notificationDelivery.updateMany).not.toHaveBeenCalled();
  });
  it('escapes user-visible text in HTML email', async () => {
    const r = row('1', 'EMAIL');
    r.notification.title = '<b>x</b>';
    const t = worker([r]);
    await t.w.drain();
    expect(t.email.send.mock.calls[0][0].html).not.toContain('<b>x</b>');
  });
  it('a failure schedules a retry and does not stop the other channels', async () => {
    const t = worker([row('1', 'EMAIL'), row('2', 'PUSH')], { EMAIL: 'smtp down' });
    expect(await t.w.drain()).toBe(1);
    const failed = t.updates.find((u) => u.where.id === '1').data;
    expect(failed).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'smtp down' });
    expect(failed.nextAttemptAt).toBeInstanceOf(Date);
    expect(t.updates.find((u) => u.where.id === '2').data.status).toBe('SENT');
  });
  it('gives up after the last attempt', async () => {
    const t = worker([row('1', 'SMS', 4)], { SMS: 'gateway rejected' });
    await t.w.drain();
    expect(t.updates[0].data).toMatchObject({ status: 'FAILED', attempts: 5 });
    expect(t.updates[0].data.nextAttemptAt).toBeUndefined();
  });
});
