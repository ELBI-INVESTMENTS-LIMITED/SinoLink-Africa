import { jest } from '@jest/globals';
import { AuthService } from './auth.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(user: any = { id: 'u1', status: 'PENDING_VERIFICATION' }) {
  const windows = new Set<string>();
  const counts = new Map<string, number>();
  const prisma: any = {
    user: { findUnique: jest.fn<Fn>().mockResolvedValue(user) },
    otpCode: { create: jest.fn<Fn>().mockResolvedValue({}) },
  };
  const redis: any = {
    // behaves like SET key value EX n NX: only the first call in a window succeeds
    set: jest.fn<Fn>().mockImplementation(async (key: string) => (windows.has(key) ? null : (windows.add(key), 'OK'))),
    ttl: jest.fn<Fn>().mockResolvedValue(42),
    get: jest.fn<Fn>().mockImplementation(async (key: string) => (counts.has(key) ? String(counts.get(key)) : null)),
    incr: jest.fn<Fn>().mockImplementation(async (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1).get(key)),
    expire: jest.fn<Fn>().mockResolvedValue(1),
  };
  const sender: any = { send: jest.fn<Fn>().mockResolvedValue(undefined) };
  const config: any = { get: () => undefined };
  const svc = new AuthService(prisma, redis, {} as any, config, sender, {} as any);
  return { svc, prisma, redis, sender, windows };
}

describe('resending the verification code', () => {
  it('sends a new code to an account that has not verified yet', async () => {
    const { svc, prisma, sender } = setup();
    expect(await svc.resendVerification({ identifier: '+254700000001' })).toEqual({ sent: true, retryAfterSeconds: 60 });
    expect(prisma.otpCode.create).toHaveBeenCalledTimes(1);
    expect(prisma.otpCode.create.mock.calls[0][0].data).toMatchObject({ userId: 'u1', purpose: 'VERIFY' });
    expect(sender.send).toHaveBeenCalledWith('phone', '+254700000001', expect.stringMatching(/^\d{6}$/), 'VERIFY');
  });

  it('uses the email channel for an email address', async () => {
    const { svc, sender } = setup();
    await svc.resendVerification({ identifier: 'amina@example.com' });
    expect(sender.send).toHaveBeenCalledWith('email', 'amina@example.com', expect.any(String), 'VERIFY');
  });

  it('allows one code per window and says how long to wait', async () => {
    const { svc, sender } = setup();
    await svc.resendVerification({ identifier: '+254700000001' });
    expect(await svc.resendVerification({ identifier: '+254700000001' })).toEqual({ sent: false, retryAfterSeconds: 42 });
    expect(sender.send).toHaveBeenCalledTimes(1);
  });

  it('treats upper and lower case email addresses as one contact', async () => {
    const { svc, sender } = setup();
    await svc.resendVerification({ identifier: 'Amina@Example.com' });
    expect((await svc.resendVerification({ identifier: 'amina@example.com' })).sent).toBe(false);
    expect(sender.send).toHaveBeenCalledTimes(1);
  });

  it('answers the same way for a contact with no account, and sends nothing', async () => {
    const { svc, prisma, sender } = setup(null);
    expect(await svc.resendVerification({ identifier: '+254799999999' })).toEqual({ sent: true, retryAfterSeconds: 60 });
    expect(prisma.otpCode.create).not.toHaveBeenCalled();
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('sends nothing to an account that is already verified', async () => {
    const { svc, sender } = setup({ id: 'u1', status: 'ACTIVE' });
    expect(await svc.resendVerification({ identifier: '+254700000001' })).toEqual({ sent: true, retryAfterSeconds: 60 });
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('allows three resends an hour, then says to wait', async () => {
    const { svc, sender, windows } = setup();
    for (let i = 0; i < 3; i++) {
      expect((await svc.resendVerification({ identifier: '+254700000001' })).sent).toBe(true);
      windows.clear(); // the short wait between two resends has passed
    }
    expect(await svc.resendVerification({ identifier: '+254700000001' })).toEqual({ sent: false, retryAfterSeconds: 42 });
    expect(sender.send).toHaveBeenCalledTimes(3);
  });
});
