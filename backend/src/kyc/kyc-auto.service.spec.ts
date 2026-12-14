import { jest } from '@jest/globals';
import { FakeIdentityVerifier } from './fake-identity-verifier';
import { KycAutoService } from './kyc-auto.service';

type Fn = (...a: any[]) => Promise<any>;
const cfg = (v: Record<string, string>): any => ({ get: (k: string) => v[k] });

function setup(env: Record<string, string>, opts: { status?: string; expiry?: Date | null; vendor?: boolean } = {}) {
  const prisma: any = {
    kycCase: {
      findUnique: jest.fn<Fn>().mockResolvedValue({
        id: 'case-1234567', userId: 'u1', status: opts.status ?? 'SUBMITTED',
        documents: [{ docType: 'ID', storageKey: 'k', expiryDate: opts.expiry ?? null }],
      }),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }),
    },
    user: { findUnique: jest.fn<Fn>().mockResolvedValue({ role: 'BUYER_INDIVIDUAL' }) },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  const config = cfg(env);
  const verifier = opts.vendor === false ? null : new FakeIdentityVerifier(config);
  return { svc: new KycAutoService(prisma, audit, outbox, config, verifier), prisma, audit, outbox };
}

describe('KycAutoService', () => {
  it('does nothing when KYC_AUTO is off, even with a vendor', async () => {
    const { svc, audit } = setup({ KYC_AUTO: 'off', KYC_FAKE_OUTCOME: 'pass' });
    expect(await svc.run('case-1234567')).toBeNull();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('does nothing when there is no vendor', async () => {
    const { svc } = setup({ KYC_AUTO: 'on' }, { vendor: false });
    expect(svc.enabled).toBe(false);
    expect(await svc.run('case-1234567')).toBeNull();
  });

  it('records the result but leaves the decision to staff by default', async () => {
    const { svc, audit, prisma, outbox } = setup({ KYC_AUTO: 'on', KYC_FAKE_OUTCOME: 'pass' });
    expect((await svc.run('case-1234567'))?.outcome).toBe('PASS');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'KYC_AUTO_CHECK', actorRole: 'SYSTEM' }));
    expect(prisma.kycCase.updateMany).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('approves a clear pass when KYC_AUTO_DECIDE is true', async () => {
    const { svc, prisma, outbox, audit } = setup({ KYC_AUTO: 'on', KYC_AUTO_DECIDE: 'true', KYC_FAKE_OUTCOME: 'pass' });
    await svc.run('case-1234567');
    expect(prisma.kycCase.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'case-1234567', status: 'SUBMITTED' }, data: expect.objectContaining({ status: 'APPROVED' }) }));
    expect(outbox.enqueue).toHaveBeenCalledWith('kyc.approved', { caseId: 'case-1234567', userId: 'u1', buyer: true }, prisma);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'KYC_APPROVE', actorRole: 'SYSTEM' }), prisma);
  });

  it('rejects a clear fail, including an expired document, with a reason', async () => {
    const { svc, prisma, outbox } = setup({ KYC_AUTO: 'on', KYC_AUTO_DECIDE: 'true' }, { expiry: new Date('2020-01-01') });
    const r = await svc.run('case-1234567');
    expect(r).toMatchObject({ outcome: 'FAIL', reasons: ['ID has expired'] });
    expect(prisma.kycCase.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'REJECTED', decisionReason: expect.stringContaining('ID has expired') }) }));
    expect(outbox.enqueue).toHaveBeenCalledWith('kyc.rejected', expect.anything(), prisma);
  });

  it('always sends an unsure result to staff', async () => {
    const { svc, prisma } = setup({ KYC_AUTO: 'on', KYC_AUTO_DECIDE: 'true', KYC_FAKE_OUTCOME: 'review' });
    expect((await svc.run('case-1234567'))?.outcome).toBe('REVIEW');
    expect(prisma.kycCase.updateMany).not.toHaveBeenCalled();
  });

  it('does not overwrite a case staff already decided', async () => {
    const { svc, prisma, outbox } = setup({ KYC_AUTO: 'on', KYC_AUTO_DECIDE: 'true', KYC_FAKE_OUTCOME: 'pass' });
    prisma.kycCase.updateMany.mockResolvedValue({ count: 0 });
    await svc.run('case-1234567');
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('skips a case that is no longer waiting', async () => {
    const { svc, audit } = setup({ KYC_AUTO: 'on', KYC_FAKE_OUTCOME: 'pass' }, { status: 'APPROVED' });
    expect(await svc.run('case-1234567')).toBeNull();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('swallows a vendor error so the submission still succeeds', async () => {
    const { svc, prisma } = setup({ KYC_AUTO: 'on' });
    prisma.kycCase.findUnique.mockRejectedValue(new Error('vendor down'));
    await expect(svc.run('case-1234567')).resolves.toBeNull();
  });
});
