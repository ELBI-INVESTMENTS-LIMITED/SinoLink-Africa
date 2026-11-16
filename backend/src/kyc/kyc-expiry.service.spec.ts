import { jest } from '@jest/globals';
type Fn = (...a: any[]) => any;
import { KycExpiryService } from './kyc-expiry.service';

function setup(over: any = {}) {
  const tx: any = {
    kycCase: { updateMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }) },
    kycDocument: { update: jest.fn<Fn>().mockResolvedValue({}) },
    user: { findUnique: jest.fn<Fn>().mockResolvedValue({ role: 'SUPPLIER' }) },
  };
  const prisma: any = {
    kycCase: { findMany: jest.fn<Fn>().mockResolvedValue(over.cases ?? []) },
    kycDocument: { findMany: jest.fn<Fn>().mockResolvedValue(over.docs ?? []) },
    $transaction: jest.fn<Fn>((fn: any) => fn(tx)),
  };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  const audit: any = { record: jest.fn<Fn>() };
  return { svc: new KycExpiryService(prisma, outbox, audit), prisma, tx, outbox, audit };
}

describe('KycExpiryService', () => {
  it('lapses an approved case with an expired document and tells the person', async () => {
    const s = setup({ cases: [{ id: 'c1', userId: 'u1', documents: [{ docType: 'BUSINESS_LICENCE' }] }] });
    expect(await s.svc.expireDue()).toBe(1);
    expect(s.tx.kycCase.updateMany).toHaveBeenCalledWith({ where: { id: 'c1', status: 'APPROVED' }, data: { status: 'EXPIRED' } });
    expect(s.outbox.enqueue).toHaveBeenCalledWith('kyc.expired', { caseId: 'c1', userId: 'u1', buyer: false }, s.tx);
    expect(s.audit.record).toHaveBeenCalled();
  });
  it('skips a case that was decided in the meantime', async () => {
    const s = setup({ cases: [{ id: 'c1', userId: 'u1', documents: [] }] });
    s.tx.kycCase.updateMany.mockResolvedValue({ count: 0 });
    expect(await s.svc.expireDue()).toBe(0);
    expect(s.outbox.enqueue).not.toHaveBeenCalled();
  });
  it('warns once for a document expiring within 30 days and marks it', async () => {
    const s = setup({ docs: [{ id: 'd1', docType: 'ID', expiryDate: new Date(), case: { id: 'c1', userId: 'u1' } }] });
    expect(await s.svc.warnDue()).toBe(1);
    expect(s.prisma.kycDocument.findMany.mock.calls[0][0].where).toMatchObject({ expiryWarnedAt: null, case: { status: 'APPROVED' } });
    expect(s.tx.kycDocument.update).toHaveBeenCalled();
    expect(s.outbox.enqueue.mock.calls[0][0]).toBe('kyc.expiring');
  });
});
