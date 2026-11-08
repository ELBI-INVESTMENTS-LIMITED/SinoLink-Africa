import { jest } from '@jest/globals';
import { KycService } from './kyc.service';

type Fn = (...a: any[]) => Promise<any>;

function setup(opts: { latest?: any; checklist?: any[]; docs?: any[]; head?: any; scan?: string } = {}) {
  const prisma: any = {
    user: {
      findUniqueOrThrow: jest.fn<Fn>().mockResolvedValue({ role: 'SUPPLIER' }),
      findUnique: jest.fn<Fn>().mockResolvedValue({ phoneVerifiedAt: null }),
    },
    profile: {
      findUnique: jest.fn<Fn>().mockResolvedValue({
        businessName: 'Test Supplier Ltd',
        licenceReference: 'LIC-12345',
        contactPerson: 'Test Contact',
      }),
    },
    providerCategory: {
      count: jest.fn<Fn>().mockResolvedValue(1),
    },
    kycChecklistItem: {
      findMany: jest.fn<Fn>().mockResolvedValue(
        opts.checklist ?? [{ docType: 'ID', required: true }],
      ),
    },
    kycCase: {
      findFirst: jest.fn<Fn>().mockResolvedValue(opts.latest ?? null),
      findMany: jest.fn<Fn>().mockResolvedValue([]),
      create: jest.fn<Fn>().mockResolvedValue({ id: 'c1', version: 1, status: 'NOT_STARTED' }),
      update: jest.fn<Fn>().mockResolvedValue({ id: 'c1', status: 'SUBMITTED' }),
      updateMany: jest.fn<Fn>().mockResolvedValue({ count: 1 }),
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

  const scanner: any = {
    scan: jest.fn<Fn>().mockResolvedValue(opts.scan ?? 'CLEAN'),
  };

  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };

  return {
    svc: new KycService(prisma, storage, scanner, audit, outbox),
    prisma,
    storage,
    audit,
    outbox,
  };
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

  it('rejects PDF uploads for supplier premises photos', async () => {
  const { svc } = setup();

  await expect(
    svc.requestUpload('u', {
      ...ok,
      docType: 'PREMISES_PHOTOS',
      contentType: 'application/pdf',
    }),
  ).rejects.toMatchObject({
    code: 'VALIDATION_FAILED',
  });
});

});

describe('KycService.submit', () => {
  const draft = { id: 'c1', version: 1, status: 'NOT_STARTED' };
  const docs = [
  { id: 'd1', docType: 'ID', storageKey: 'id-key' },
  { id: 'd2', docType: 'PREMISES_PHOTOS', storageKey: 'photo-1' },
  { id: 'd3', docType: 'PREMISES_PHOTOS', storageKey: 'photo-2' },
  { id: 'd4', docType: 'PREMISES_PHOTOS', storageKey: 'photo-3' },
];

  it('refuses when a required document never finished uploading', async () => {
    const { svc } = setup({ latest: draft, docs: docs, head: null });
    await expect(svc.submit('u')).rejects.toMatchObject({ code: 'KYC_INCOMPLETE' });
  });

  it('refuses when a document fails the scan', async () => {
    const { svc } = setup({ latest: draft, docs: docs, scan: 'INFECTED' });
    await expect(svc.submit('u')).rejects.toMatchObject({ code: 'KYC_INCOMPLETE' });
  });

  it('submits a complete case and emits kyc.submitted', async () => {
    const { svc, outbox } = setup({ latest: draft, docs });
    await svc.submit('u');
    expect(outbox.enqueue).toHaveBeenCalledWith('kyc.submitted', { caseId: 'c1', userId: 'u' }, expect.anything());
  });

  it('satisfies a phone-verification checklist item from verified account phone', async () => {
    const s = setup({
      latest: draft,
      docs,
      checklist: [
        { docType: 'ID', required: true },
        { docType: 'PHONE_VERIFICATION', required: true },
      ],
    });
    s.prisma.user.findUnique.mockResolvedValue({ phoneVerifiedAt: new Date() });

    await expect(s.svc.submit('u')).resolves.toBeDefined();
  });

  it('expires approved cases when a document has expired and emits an event', async () => {
    const { svc, prisma, audit, outbox } = setup();
    prisma.kycCase.findMany.mockResolvedValue([{ id: 'c1', userId: 'u1' }]);
    expect(await svc.expireDue(new Date('2026-01-02T00:00:00Z'))).toBe(1);
    expect(prisma.kycCase.updateMany).toHaveBeenCalledWith({ where: { id: 'c1', status: 'APPROVED' }, data: { status: 'EXPIRED' } });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'KYC_EXPIRED' }), prisma);
    expect(outbox.enqueue).toHaveBeenCalledWith('kyc.expired', { caseId: 'c1', userId: 'u1' }, prisma);
  });
});
