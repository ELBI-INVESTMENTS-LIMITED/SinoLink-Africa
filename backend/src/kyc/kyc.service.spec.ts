import { jest } from '@jest/globals';
import { KycService } from './kyc.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(opts: { latest?: any; checklist?: any[]; docs?: any[]; head?: any; scan?: string } = {}) {
  const prisma: any = {
    user: { findUniqueOrThrow: jest.fn<Fn>().mockResolvedValue({ role: 'SUPPLIER' }) },
    kycChecklistItem: { findMany: jest.fn<Fn>().mockResolvedValue(opts.checklist ?? [{ docType: 'ID', required: true }]) },
    kycCase: {
      findFirst: jest.fn<Fn>().mockResolvedValue(opts.latest ?? null),
      create: jest.fn<Fn>().mockResolvedValue({ id: 'c1', version: 1, status: 'NOT_STARTED' }),
      update: jest.fn<Fn>().mockResolvedValue({ id: 'c1', status: 'SUBMITTED' }),
    },
    kycDocument: {
      create: jest.fn<Fn>().mockResolvedValue({ id: 'd1' }),
      findMany: jest.fn<Fn>().mockResolvedValue(opts.docs ?? []),
      update: jest.fn<Fn>().mockResolvedValue({}),
    },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const storage: any = {
    presignUpload: jest.fn<Fn>().mockResolvedValue({ url: 'u', fields: {} }),
    head: jest.fn<Fn>().mockResolvedValue(opts.head === undefined ? { size: 10 } : opts.head),
  };
  const scanner: any = { scan: jest.fn<Fn>().mockResolvedValue(opts.scan ?? 'CLEAN') };
  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  return { svc: new KycService(prisma, storage, scanner, audit, outbox), prisma, storage, outbox };
}

const ok = { docType: 'ID', contentType: 'image/png', sizeBytes: 1000 };

describe('KycService.requestUpload', () => {
  it('rejects unsupported types, oversize files and off-checklist documents', async () => {
    const { svc } = setup();
    await expect(svc.requestUpload('u', { ...ok, contentType: 'image/gif' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(svc.requestUpload('u', { ...ok, sizeBytes: 11 * 1024 * 1024 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(svc.requestUpload('u', { ...ok, docType: 'OTHER' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('refuses edits while the case is under review or approved', async () => {
    for (const status of ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED']) {
      const { svc } = setup({ latest: { id: 'c1', version: 1, status } });
      await expect(svc.requestUpload('u', ok)).rejects.toMatchObject({ code: 'KYC_INVALID_STATE' });
    }
  });

  it('opens a new case version after a rejection and keys the object under the user and case', async () => {
    const { svc, prisma, storage } = setup({ latest: { id: 'old', version: 1, status: 'REJECTED' } });
    const r = await svc.requestUpload('u', ok);
    expect(prisma.kycCase.create).toHaveBeenCalledWith({ data: { userId: 'u', version: 2 } });
    expect(storage.presignUpload.mock.calls[0][0]).toMatch(/^kyc\/u\/c1\/.+\.png$/);
    expect(r.documentId).toBe('d1');
  });
});

describe('KycService.submit', () => {
  const draft = { id: 'c1', version: 1, status: 'NOT_STARTED' };
  const doc = { id: 'd1', docType: 'ID', storageKey: 'k' };

  it('refuses when a required document never finished uploading', async () => {
    const { svc } = setup({ latest: draft, docs: [doc], head: null });
    await expect(svc.submit('u')).rejects.toMatchObject({ code: 'KYC_INCOMPLETE' });
  });

  it('refuses when a document fails the scan', async () => {
    const { svc } = setup({ latest: draft, docs: [doc], scan: 'INFECTED' });
    await expect(svc.submit('u')).rejects.toMatchObject({ code: 'KYC_INCOMPLETE' });
  });

  it('submits a complete case and emits kyc.submitted', async () => {
    const { svc, outbox } = setup({ latest: draft, docs: [doc] });
    await svc.submit('u');
    expect(outbox.enqueue).toHaveBeenCalledWith('kyc.submitted', { caseId: 'c1', userId: 'u' }, expect.anything());
  });
});
