import { jest } from '@jest/globals';
import { KycAdminService } from './kyc-admin.service';

type Fn = (...args: any[]) => Promise<any>;

function setup(documents: any[]) {
  const prisma: any = {
    kycCase: {
      findUnique: jest.fn<Fn>().mockResolvedValue({
        id: 'case-1',
        userId: 'supplier-1',
        status: 'UNDER_REVIEW',
        reviewerId: 'admin-1',
      }),
      update: jest.fn<Fn>().mockResolvedValue({ id: 'case-1', status: 'APPROVED' }),
    },
    user: {
      findUnique: jest.fn<Fn>().mockResolvedValue({
        role: 'SUPPLIER',
        phoneVerifiedAt: null,
        profile: { countryCode: 'CN' },
      }),
    },
    kycChecklistItem: {
      findMany: jest.fn<Fn>().mockResolvedValue([
        { docType: 'BUSINESS_LICENSE', required: true },
        { docType: 'LEGAL_REPRESENTATIVE_ID', required: true },
        { docType: 'PREMISES_PHOTOS', required: true },
        { docType: 'COMPANY_BANK_ACCOUNT', required: true },
      ]),
    },
    kycDocument: {
      findMany: jest.fn<Fn>().mockResolvedValue(documents),
    },
    $transaction: (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  const storage: any = {};
  return { svc: new KycAdminService(prisma, audit, outbox, storage), prisma };
}

const actor = { id: 'admin-1', role: 'ADMIN_COMPLIANCE' as const };
const clean = (docType: string) => ({ docType, scanStatus: 'CLEAN', expiryDate: null });

describe('KycAdminService.decide', () => {
  it('does not approve a supplier when a required checklist document is missing', async () => {
    const { svc, prisma } = setup([
      clean('BUSINESS_LICENSE'),
      clean('LEGAL_REPRESENTATIVE_ID'),
      clean('PREMISES_PHOTOS'),
      clean('PREMISES_PHOTOS'),
      clean('PREMISES_PHOTOS'),
    ]);

    await expect(svc.decide(actor, 'case-1', { decision: 'APPROVE', reason: 'Reviewed' })).rejects.toMatchObject({
      code: 'KYC_INCOMPLETE',
    });
    expect(prisma.kycCase.update).not.toHaveBeenCalled();
  });

  it('approves a complete supplier case with current clean documents', async () => {
    const { svc, prisma } = setup([
      clean('BUSINESS_LICENSE'),
      clean('LEGAL_REPRESENTATIVE_ID'),
      clean('PREMISES_PHOTOS'),
      clean('PREMISES_PHOTOS'),
      clean('PREMISES_PHOTOS'),
      clean('COMPANY_BANK_ACCOUNT'),
    ]);

    await svc.decide(actor, 'case-1', { decision: 'APPROVE', reason: 'Reviewed' });
    expect(prisma.kycCase.update).toHaveBeenCalled();
  });

  it('continues to reject any non-clean document during approval', async () => {
    const { svc, prisma } = setup([
      clean('BUSINESS_LICENSE'),
      clean('LEGAL_REPRESENTATIVE_ID'),
      clean('PREMISES_PHOTOS'),
      clean('PREMISES_PHOTOS'),
      clean('PREMISES_PHOTOS'),
      clean('COMPANY_BANK_ACCOUNT'),
      { docType: 'EXTRA', scanStatus: 'INFECTED', expiryDate: null },
    ]);

    await expect(svc.decide(actor, 'case-1', { decision: 'APPROVE', reason: 'Reviewed' })).rejects.toMatchObject({
      code: 'KYC_DOCUMENTS_NOT_CLEAN',
    });
    expect(prisma.kycCase.update).not.toHaveBeenCalled();
  });
});
