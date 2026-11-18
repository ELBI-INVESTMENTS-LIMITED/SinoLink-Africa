import { describe, expect, it, jest } from '@jest/globals';
import * as argon2 from 'argon2';
import { PrivacyService } from './privacy.service';

type Fn = (...a: any[]) => Promise<any>;

async function setup(o: { live?: number; owed?: number; disputes?: number; user?: any } = {}) {
  const hash = await argon2.hash('correct horse', { type: argon2.argon2id });
  const prisma: any = {
    user: {
      findUnique: jest.fn<Fn>().mockResolvedValue(o.user === undefined ? { id: 'u1', role: 'BUYER_INDIVIDUAL', status: 'ACTIVE', passwordHash: hash, email: 'a@b.co', phone: null, createdAt: new Date() } : o.user),
      update: jest.fn<Fn>().mockResolvedValue({}),
    },
    order: { count: jest.fn<Fn>().mockResolvedValue(o.live ?? 0), findMany: jest.fn<Fn>().mockResolvedValue([]) },
    payout: { count: jest.fn<Fn>().mockResolvedValue(o.owed ?? 0) },
    dispute: { count: jest.fn<Fn>().mockResolvedValue(o.disputes ?? 0) },
    session: { updateMany: jest.fn<Fn>().mockResolvedValue({}) },
    profile: { findUnique: jest.fn<Fn>().mockResolvedValue({ displayName: 'Ann' }), updateMany: jest.fn<Fn>().mockResolvedValue({}) },
    address: { findMany: jest.fn<Fn>().mockResolvedValue([{ line1: '1 Rd' }]), deleteMany: jest.fn<Fn>().mockResolvedValue({}) },
    otpCode: { deleteMany: jest.fn<Fn>().mockResolvedValue({}) },
    sourcingRequest: { findMany: jest.fn<Fn>().mockResolvedValue([]), updateMany: jest.fn<Fn>().mockResolvedValue({}) },
    listing: { updateMany: jest.fn<Fn>().mockResolvedValue({}) },
    consentRecord: { findMany: jest.fn<Fn>().mockResolvedValue([]) },
    quotation: { findMany: jest.fn<Fn>().mockResolvedValue([]) },
    message: { findMany: jest.fn<Fn>().mockResolvedValue([{ threadId: 't', body: 'hi' }]) },
    review: { findMany: jest.fn<Fn>().mockResolvedValue([]) },
    notification: { findMany: jest.fn<Fn>().mockResolvedValue([]) },
    kycCase: { findMany: jest.fn<Fn>().mockResolvedValue([]) },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const audit: any = { record: jest.fn<Fn>() };
  return { svc: new PrivacyService(prisma, audit), prisma, audit };
}

describe('PrivacyService.export', () => {
  it('returns what is held about the person, without secrets, and audits the download', async () => {
    const { svc, prisma, audit } = await setup();
    // The database only returns the columns asked for, so the mock answers with exactly those.
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.co', phone: null, role: 'BUYER_INDIVIDUAL', status: 'ACTIVE', createdAt: new Date() });
    const out: any = await svc.export('u1');
    expect(out.profile).toEqual({ displayName: 'Ann' });
    expect(out.addresses).toHaveLength(1);
    expect(out.messages).toHaveLength(1);
    expect(JSON.stringify(out)).not.toMatch(/passwordHash|totpSecret/);
    expect(prisma.user.findUnique.mock.calls[0][0].select.passwordHash).toBeUndefined();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'DATA_EXPORTED', entityId: 'u1' }));
  });
});

describe('PrivacyService.deleteAccount', () => {
  it('refuses a wrong password and changes nothing', async () => {
    const { svc, prisma } = await setup();
    await expect(svc.deleteAccount('u1', 'wrong')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
  it('refuses while an order or dispute is in progress', async () => {
    for (const o of [{ live: 1 }, { disputes: 1 }]) {
      const { svc, prisma } = await setup(o);
      await expect(svc.deleteAccount('u1', 'correct horse')).rejects.toMatchObject({ code: 'ACCOUNT_HAS_ACTIVE_ORDERS' });
      expect(prisma.user.update).not.toHaveBeenCalled();
    }
  });
  it('refuses while earnings are waiting to be paid', async () => {
    const { svc } = await setup({ owed: 1 });
    await expect(svc.deleteAccount('u1', 'correct horse')).rejects.toMatchObject({ code: 'ACCOUNT_HAS_PENDING_PAYOUT' });
  });
  it('removes what identifies the person, ends sessions, withdraws their offers, and keeps the records', async () => {
    const { svc, prisma, audit } = await setup();
    expect(await svc.deleteAccount('u1', 'correct horse')).toEqual({ deleted: true });
    const data = prisma.user.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ email: null, phone: null, status: 'DEACTIVATED', totpSecret: null });
    expect(await argon2.verify(data.passwordHash, 'correct horse')).toBe(false);
    expect(prisma.session.updateMany.mock.calls[0][0].data.revokedAt).toBeInstanceOf(Date);
    expect(prisma.profile.updateMany.mock.calls[0][0].data).toMatchObject({ displayName: 'Deleted user', bio: null, taxId: null });
    expect(prisma.address.deleteMany).toHaveBeenCalled();
    expect(prisma.sourcingRequest.updateMany.mock.calls[0][0].data).toEqual({ status: 'CANCELLED' });
    expect(prisma.listing.updateMany.mock.calls[0][0].data).toEqual({ status: 'HIDDEN' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'ACCOUNT_DELETED' }), expect.anything());
  });
  it('cannot delete an account twice', async () => {
    const { svc } = await setup({ user: { id: 'u1', status: 'DEACTIVATED', role: 'BUYER_INDIVIDUAL', passwordHash: 'x' } });
    await expect(svc.deleteAccount('u1', 'whatever')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
