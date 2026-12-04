import { jest } from '@jest/globals';
import * as argon2 from 'argon2';
import { createHash } from 'crypto';
import { AuthService } from './auth.service';

type Fn = (...a: any[]) => Promise<any>;
const sha = (v: string) => createHash('sha256').update(v).digest('hex');

let hash: string;
beforeAll(async () => {
  hash = await argon2.hash('correct horse battery', { type: argon2.argon2id });
});

function setup(o: { user?: any; otp?: any; session?: any; config?: Record<string, string> } = {}) {
  const counts = new Map<string, number>();
  const user = o.user === undefined ? { id: 'u1', role: 'SUPPLIER', status: 'ACTIVE', passwordHash: hash, email: 'a@x.com', totpEnabledAt: null } : o.user;
  const tx: any = {
    user: { create: jest.fn<Fn>().mockResolvedValue({ id: 'new1', status: 'PENDING_VERIFICATION' }), update: jest.fn<Fn>().mockResolvedValue({}) },
    consentRecord: { createMany: jest.fn<Fn>().mockResolvedValue({}) },
    otpCode: { update: jest.fn<Fn>().mockResolvedValue({}) },
    session: { updateMany: jest.fn<Fn>().mockResolvedValue({}) },
  };
  const prisma: any = {
    user: { findFirst: jest.fn<Fn>().mockResolvedValue(null), findUnique: jest.fn<Fn>().mockResolvedValue(user), findUniqueOrThrow: jest.fn<Fn>().mockResolvedValue({ ...user, createdAt: new Date() }), update: jest.fn<Fn>().mockResolvedValue({}) },
    otpCode: { create: jest.fn<Fn>().mockResolvedValue({}), findFirst: jest.fn<Fn>().mockResolvedValue(o.otp ?? null), update: jest.fn<Fn>().mockResolvedValue({}) },
    session: {
      create: jest.fn<Fn>().mockResolvedValue({ id: 'sess1' }),
      findUnique: jest.fn<Fn>().mockResolvedValue(o.session ?? null),
      update: jest.fn<Fn>().mockResolvedValue({}),
      updateMany: jest.fn<Fn>().mockResolvedValue({}),
      findMany: jest.fn<Fn>().mockResolvedValue([{ id: 'sess1' }]),
    },
    $transaction: jest.fn<Fn>().mockImplementation(async (arg: any) => (typeof arg === 'function' ? arg(tx) : Promise.all(arg))),
  };
  const redis: any = {
    get: jest.fn<Fn>().mockImplementation(async (k: string) => (counts.has(k) ? String(counts.get(k)) : null)),
    incr: jest.fn<Fn>().mockImplementation(async (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1).get(k)),
    expire: jest.fn<Fn>().mockResolvedValue(1),
    del: jest.fn<Fn>().mockImplementation(async (k: string) => void counts.delete(k)),
    set: jest.fn<Fn>().mockResolvedValue('OK'),
    ttl: jest.fn<Fn>().mockResolvedValue(30),
  };
  const jwt: any = { signAsync: jest.fn<Fn>().mockImplementation(async (p: any) => `jwt.${p.sub}.${p.purpose ?? 'access'}`), verifyAsync: jest.fn<Fn>() };
  const sender: any = { send: jest.fn<Fn>().mockResolvedValue(undefined) };
  const audit: any = { record: jest.fn<Fn>() };
  const config: any = { get: (k: string) => o.config?.[k], getOrThrow: () => 'a-test-secret-of-some-length-xxxxxxxx' };
  return { svc: new AuthService(prisma, redis, jwt, config, sender, audit), prisma, redis, jwt, sender, audit, tx, counts };
}

describe('registration and verification', () => {
  it('creates the account with its consent records and sends a code', async () => {
    const s = setup();
    const r = await s.svc.register({ email: 'new@x.com', password: 'a-long-password', role: 'AGENT', acceptTerms: true } as any, '10.0.0.1');
    expect(r).toEqual({ userId: 'new1', status: 'PENDING_VERIFICATION' });
    expect(s.tx.consentRecord.createMany.mock.calls[0][0].data[0]).toMatchObject({ userId: 'new1', ip: '10.0.0.1' });
    expect(s.tx.user.create.mock.calls[0][0].data.passwordHash).toMatch(/^\$argon2id/);
    expect(s.sender.send).toHaveBeenCalledWith('email', 'new@x.com', expect.stringMatching(/^\d{6}$/), 'VERIFY');
  });
  it('refuses a contact that already has an account', async () => {
    const s = setup();
    s.prisma.user.findFirst.mockResolvedValue({ id: 'x' });
    await expect(s.svc.register({ email: 'a@x.com', password: 'a-long-password', role: 'AGENT', acceptTerms: true } as any)).rejects.toThrow('Account already exists');
  });
  it('activates the account with the right code, and only that code', async () => {
    const s = setup({ user: { id: 'u1', status: 'PENDING_VERIFICATION' }, otp: { id: 'o1', codeHash: sha('123456') } });
    expect(await s.svc.verifyOtp({ identifier: 'a@x.com', code: '123456' })).toEqual({ status: 'ACTIVE' });
    await expect(s.svc.verifyOtp({ identifier: 'a@x.com', code: '000000' })).rejects.toThrow('Invalid or expired code');
    await expect(setup({ user: null }).svc.verifyOtp({ identifier: 'nobody@x.com', code: '123456' })).rejects.toThrow('Invalid or expired code');
  });
});

describe('signing in (FR-AUTH-03, FR-AUTH-06)', () => {
  it('gives a session for the right password', async () => {
    const s = setup();
    const r: any = await s.svc.login({ identifier: 'a@x.com', password: 'correct horse battery', device: 'S10' });
    expect(r).toMatchObject({ role: 'SUPPLIER', accessToken: 'jwt.u1.access' });
    expect(r.refreshToken).toMatch(/^sess1\.[0-9a-f]{64}$/);
    expect(s.prisma.session.create.mock.calls[0][0].data.refreshHash).toBe(sha(r.refreshToken.split('.')[1]));
  });
  it('finds an account whose email differs only in capitals or stray spaces', async () => {
    const s = setup();
    s.prisma.user.findUnique.mockImplementation(async (a: any) => (a.where.email === 'a@x.com' ? { id: 'u1', role: 'SUPPLIER', status: 'ACTIVE', passwordHash: hash, email: 'a@x.com', totpEnabledAt: null } : null));
    const r: any = await s.svc.login({ identifier: ' A@X.com ', password: 'correct horse battery', device: 'S10' });
    expect(r.accessToken).toBeDefined();
  });

  it('answers a wrong password and an unknown account the same way, and counts the failures', async () => {
    const s = setup();
    await expect(s.svc.login({ identifier: 'a@x.com', password: 'wrong' })).rejects.toThrow('Invalid credentials');
    const n = setup({ user: null });
    await expect(n.svc.login({ identifier: 'nobody@x.com', password: 'whatever' })).rejects.toThrow('Invalid credentials');
    expect(s.counts.get('login:fail:a@x.com')).toBe(1);
    expect(s.redis.expire).toHaveBeenCalledWith('login:fail:a@x.com', 15 * 60);
  });
  it('locks after repeated failures, even for the right password', async () => {
    const s = setup();
    s.counts.set('login:fail:a@x.com', 5);
    await expect(s.svc.login({ identifier: 'A@x.com', password: 'correct horse battery' })).rejects.toMatchObject({ status: 429 });
  });
  it('refuses an account that is not active', async () => {
    const s = setup({ user: { id: 'u1', role: 'AGENT', status: 'SUSPENDED', passwordHash: hash } });
    await expect(s.svc.login({ identifier: 'a@x.com', password: 'correct horse battery' })).rejects.toMatchObject({ status: 403 });
  });
  it('never gives an administrator a session from the password alone', async () => {
    const enrolled: any = await setup({ user: { id: 'adm', role: 'ADMIN_SUPER', status: 'ACTIVE', passwordHash: hash, totpEnabledAt: new Date() } }).svc.login({ identifier: 'a@x.com', password: 'correct horse battery' });
    expect(enrolled).toEqual({ mfaRequired: true, mfaToken: 'jwt.adm.mfa' });
    const fresh: any = await setup({ user: { id: 'adm', role: 'ADMIN_SUPER', status: 'ACTIVE', passwordHash: hash, totpEnabledAt: null } }).svc.login({ identifier: 'a@x.com', password: 'correct horse battery' });
    expect(fresh).toEqual({ mfaSetupRequired: true, mfaToken: 'jwt.adm.mfa-setup' });
  });
});

describe('refresh tokens (FR-AUTH-03)', () => {
  const live = (secret: string, extra: any = {}) => ({ id: 'sess1', userId: 'u1', refreshHash: sha(secret), revokedAt: null, expiresAt: new Date(Date.now() + 86_400_000), user: { role: 'SUPPLIER', status: 'ACTIVE' }, ...extra });
  it('rotates the secret and answers with a new pair', async () => {
    const s = setup({ session: live('abc') });
    const r = await s.svc.refresh('sess1.abc');
    expect(r.refreshToken).toMatch(/^sess1\.[0-9a-f]{64}$/);
    expect(r.refreshToken).not.toBe('sess1.abc');
    expect(s.prisma.session.update.mock.calls[0][0].data.refreshHash).toBe(sha(r.refreshToken.split('.')[1]));
  });
  it('treats a replayed old secret as theft and revokes the session', async () => {
    const s = setup({ session: live('current') });
    await expect(s.svc.refresh('sess1.old-secret')).rejects.toMatchObject({ status: 401 });
    expect(s.prisma.session.update).toHaveBeenCalledWith({ where: { id: 'sess1' }, data: { revokedAt: expect.any(Date) } });
  });
  it('refuses unknown, revoked and expired sessions, and suspended users', async () => {
    await expect(setup().svc.refresh('nope.abc')).rejects.toMatchObject({ status: 401 });
    await expect(setup().svc.refresh('')).rejects.toMatchObject({ status: 401 });
    await expect(setup({ session: live('abc', { revokedAt: new Date() }) }).svc.refresh('sess1.abc')).rejects.toMatchObject({ status: 401 });
    await expect(setup({ session: live('abc', { expiresAt: new Date(Date.now() - 1000) }) }).svc.refresh('sess1.abc')).rejects.toMatchObject({ status: 401 });
    await expect(setup({ session: live('abc', { user: { role: 'AGENT', status: 'SUSPENDED' } }) }).svc.refresh('sess1.abc')).rejects.toMatchObject({ status: 403 });
  });
});

describe('password reset (FR-AUTH-04)', () => {
  it('sends a code only to an active account, but answers the same either way', async () => {
    const a = setup();
    expect(await a.svc.forgotPassword({ identifier: 'a@x.com' })).toEqual({ sent: true });
    expect(a.sender.send).toHaveBeenCalledWith('email', 'a@x.com', expect.any(String), 'PASSWORD_RESET');
    const b = setup({ user: null });
    expect(await b.svc.forgotPassword({ identifier: 'ghost@x.com' })).toEqual({ sent: true });
    expect(b.sender.send).not.toHaveBeenCalled();
  });
  it('sets the new password, uses the code up, and signs the person out everywhere', async () => {
    const s = setup({ otp: { id: 'o1', codeHash: sha('654321') } });
    expect(await s.svc.resetPassword({ identifier: 'a@x.com', code: '654321', newPassword: 'a brand new password' })).toEqual({ reset: true });
    expect(s.tx.user.update.mock.calls[0][0].data.passwordHash).toMatch(/^\$argon2id/);
    expect(s.tx.session.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', revokedAt: null }, data: { revokedAt: expect.any(Date) } });
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'PASSWORD_RESET' }), s.tx);
  });
  it('refuses a wrong code, counts it, and locks after repeated tries', async () => {
    const s = setup({ otp: { id: 'o1', codeHash: sha('654321') } });
    await expect(s.svc.resetPassword({ identifier: 'a@x.com', code: '111111', newPassword: 'a brand new password' })).rejects.toThrow('Invalid or expired code');
    expect(s.counts.get('reset:fail:a@x.com')).toBe(1);
    s.counts.set('reset:fail:a@x.com', 5);
    await expect(s.svc.resetPassword({ identifier: 'a@x.com', code: '654321', newPassword: 'a brand new password' })).rejects.toMatchObject({ status: 429 });
  });
});

describe('sessions and profile', () => {
  it('ends one session, lists the live ones, and shows the profile without secrets', async () => {
    const s = setup();
    await s.svc.logout('sess1');
    expect(s.prisma.session.updateMany).toHaveBeenCalledWith({ where: { id: 'sess1' }, data: { revokedAt: expect.any(Date) } });
    await s.svc.revokeSession('u1', 'sess2');
    expect(s.prisma.session.updateMany).toHaveBeenLastCalledWith({ where: { id: 'sess2', userId: 'u1' }, data: { revokedAt: expect.any(Date) } });
    expect(await s.svc.listSessions('u1')).toEqual([{ id: 'sess1' }]);
    const me = await s.svc.me('u1', 'sess1');
    expect(me).toMatchObject({ id: 'u1', role: 'SUPPLIER', mfaEnabled: false, sessionId: 'sess1' });
    expect(me).not.toHaveProperty('passwordHash');
  });
});

describe('administrator two-step sign-in (FR-AUTH-07)', () => {
  it('refuses a token that is not an MFA token, or whose user is not an administrator', async () => {
    const s = setup();
    s.jwt.verifyAsync.mockRejectedValue(new Error('bad'));
    await expect(s.svc.mfaVerify('garbage', '123456')).rejects.toMatchObject({ status: 401 });
    s.jwt.verifyAsync.mockResolvedValue({ sub: 'u1', purpose: 'access' });
    await expect(s.svc.mfaVerify('t', '123456')).rejects.toMatchObject({ status: 401 });
    s.jwt.verifyAsync.mockResolvedValue({ sub: 'u1', purpose: 'mfa' });
    await expect(s.svc.mfaVerify('t', '123456')).rejects.toMatchObject({ status: 401 });
  });
  it('starts set-up for an administrator who has no authenticator yet, once', async () => {
    const adm = { id: 'adm', role: 'ADMIN_SUPER', status: 'ACTIVE', email: 'admin@x.com', totpEnabledAt: null, totpSecret: null };
    const s = setup({ user: adm });
    s.jwt.verifyAsync.mockResolvedValue({ sub: 'adm', purpose: 'mfa-setup' });
    const r = await s.svc.mfaSetup('t');
    expect(r.secret).toMatch(/^[A-Z2-7]+$/);
    expect(r.otpauthUri).toContain('otpauth://');
    expect(s.prisma.user.update.mock.calls[0][0].data.totpSecret).not.toContain(r.secret);
    const done = setup({ user: { ...adm, totpEnabledAt: new Date() } });
    done.jwt.verifyAsync.mockResolvedValue({ sub: 'adm', purpose: 'mfa-setup' });
    await expect(done.svc.mfaSetup('t')).rejects.toThrow('MFA is already enabled');
    await expect(s.svc.mfaEnable('t', '123456')).rejects.toThrow('Start setup first');
  });
});
