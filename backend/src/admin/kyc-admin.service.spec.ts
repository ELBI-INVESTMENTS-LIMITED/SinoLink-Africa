import { jest } from '@jest/globals';
import { KycAdminService } from './kyc-admin.service';

type Fn = (...a: any[]) => Promise<any>;
const actor = { id: 'rev1', role: 'ADMIN_COMPLIANCE', ip: '1.2.3.4' };

function setup(o: { kase?: any; unclean?: number; role?: string; auto?: any } = {}) {
  const kase = o.kase === undefined ? { id: 'k1', userId: 'u1', status: 'SUBMITTED', reviewerId: null, version: 1 } : o.kase;
  const prisma: any = {
    kycCase: {
      findMany: jest.fn<Fn>().mockResolvedValue([{ id: 'k1', userId: 'u1', status: 'SUBMITTED', submittedAt: new Date(), version: 1, _count: { documents: 3 } }]),
      findUnique: jest.fn<Fn>().mockResolvedValue(kase && { ...kase, documents: [{ id: 'd1', docType: 'government_id', storageKey: 'kyc/secret.jpg', scanStatus: 'CLEAN' }] }),
      update: jest.fn<Fn>().mockImplementation(async (a: any) => ({ ...kase, ...a.data })),
    },
    user: {
      findMany: jest.fn<Fn>().mockResolvedValue([{ id: 'u1', email: 'a@x.com', phone: null, role: 'SUPPLIER' }]),
      findUnique: jest.fn<Fn>().mockResolvedValue({ id: 'u1', email: 'a@x.com', phone: null, role: o.role ?? 'SUPPLIER' }),
    },
    kycChecklistItem: { findMany: jest.fn<Fn>().mockResolvedValue([{ docType: 'government_id', required: true }]) },
    auditLog: { findFirst: jest.fn<Fn>().mockResolvedValue(o.auto ?? null) },
    kycDocument: {
      findFirst: jest.fn<Fn>().mockResolvedValue({ id: 'd1', docType: 'government_id', scanStatus: 'CLEAN', checksum: 'abc', storageKey: 'kyc/secret.jpg' }),
      count: jest.fn<Fn>().mockResolvedValue(o.unclean ?? 0),
    },
    $transaction: (fn: (t: unknown) => unknown) => fn(prisma),
  };
  const audit: any = { record: jest.fn<Fn>() };
  const outbox: any = { enqueue: jest.fn<Fn>() };
  const storage: any = { presignDownload: jest.fn<Fn>().mockResolvedValue('https://signed/doc') };
  return { svc: new KycAdminService(prisma, audit, outbox, storage), prisma, audit, outbox, storage };
}

describe('KycAdminService queue and case view', () => {
  it('lists waiting cases oldest first with the applicant and document count', async () => {
    const s = setup();
    const r = await s.svc.list({ limit: 20 } as any);
    expect(s.prisma.kycCase.findMany.mock.calls[0][0].where).toEqual({ status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } });
    expect(r.items[0]).toMatchObject({ id: 'k1', documentCount: 3, applicant: { role: 'SUPPLIER' } });
  });
  it('lists by a chosen status', async () => {
    const s = setup();
    await s.svc.list({ limit: 5, status: 'APPROVED' } as any);
    expect(s.prisma.kycCase.findMany.mock.calls[0][0].where).toEqual({ status: 'APPROVED' });
  });
  it('shows a case with its checklist and never the storage key', async () => {
    const r = await setup().svc.get('k1');
    expect(r.checklist).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain('kyc/secret.jpg');
  });
  it('shows the automatic check when one ran, and null when none did', async () => {
    expect((await setup().svc.get('k1')).autoCheck).toBeNull();
    const auto = { ts: new Date('2026-12-14'), payload: { after: { vendor: 'fake', outcome: 'PASS', reasons: ['ok'], decides: false } } };
    expect((await setup({ auto }).svc.get('k1')).autoCheck).toMatchObject({ vendor: 'fake', outcome: 'PASS', reasons: ['ok'], decided: false });
  });
  it('refuses an unknown case', async () => {
    await expect(setup({ kase: null }).svc.get('nope')).rejects.toMatchObject({ code: 'KYC_CASE_NOT_FOUND' });
  });
});

describe('KycAdminService documents (FR-KYC-07)', () => {
  it('audits the view before handing out a signed link, without the storage key', async () => {
    const s = setup();
    const r = await s.svc.viewDocument(actor, 'k1', 'd1');
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'KYC_DOCUMENT_VIEWED', entityId: 'd1', actorId: 'rev1' }));
    expect(r.url).toBe('https://signed/doc');
    expect(r).not.toHaveProperty('storageKey');
  });
  it('refuses a document that is not in that case', async () => {
    const s = setup();
    s.prisma.kycDocument.findFirst.mockResolvedValue(null);
    await expect(s.svc.viewDocument(actor, 'k1', 'other')).rejects.toMatchObject({ code: 'KYC_DOCUMENT_NOT_FOUND' });
    expect(s.audit.record).not.toHaveBeenCalled();
  });
});

describe('KycAdminService claim and decide', () => {
  it('claims a submitted case once', async () => {
    const s = setup();
    expect(await s.svc.claim(actor, 'k1')).toMatchObject({ status: 'UNDER_REVIEW', reviewerId: 'rev1' });
    await expect(setup({ kase: { id: 'k1', userId: 'u1', status: 'UNDER_REVIEW' } }).svc.claim(actor, 'k1')).rejects.toMatchObject({ code: 'KYC_INVALID_STATE' });
    await expect(setup({ kase: null }).svc.claim(actor, 'k1')).rejects.toMatchObject({ code: 'KYC_CASE_NOT_FOUND' });
  });
  it('approves a clean case and tells the provider', async () => {
    const s = setup();
    const r = await s.svc.decide(actor, 'k1', { decision: 'APPROVE', reason: 'Documents match' } as any);
    expect(r.status).toBe('APPROVED');
    expect(s.outbox.enqueue).toHaveBeenCalledWith('kyc.approved', expect.objectContaining({ userId: 'u1', buyer: false }), expect.anything());
    expect(s.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'KYC_APPROVE' }), expect.anything());
  });
  it('will not approve while a document has not passed the scan', async () => {
    await expect(setup({ unclean: 1 }).svc.decide(actor, 'k1', { decision: 'APPROVE', reason: 'ok' } as any)).rejects.toMatchObject({ code: 'KYC_DOCUMENTS_NOT_CLEAN' });
  });
  it('rejects and asks for more information, with buyer wording for buyers', async () => {
    const a = setup({ role: 'BUYER_BUSINESS' });
    await a.svc.decide(actor, 'k1', { decision: 'REJECT', reason: 'Blurry' } as any);
    expect(a.outbox.enqueue).toHaveBeenCalledWith('kyc.rejected', expect.objectContaining({ buyer: true }), expect.anything());
    const b = setup();
    await b.svc.decide(actor, 'k1', { decision: 'REQUEST_INFO', reason: 'Need licence' } as any);
    expect(b.outbox.enqueue).toHaveBeenCalledWith('kyc.info_requested', expect.anything(), expect.anything());
  });
  it('keeps one reviewer on a case, except a super administrator, and refuses decided cases', async () => {
    const taken = { id: 'k1', userId: 'u1', status: 'UNDER_REVIEW', reviewerId: 'someone-else' };
    await expect(setup({ kase: taken }).svc.decide(actor, 'k1', { decision: 'REJECT', reason: 'x' } as any)).rejects.toMatchObject({ code: 'KYC_CLAIMED' });
    await expect(setup({ kase: taken }).svc.decide({ ...actor, role: 'ADMIN_SUPER' }, 'k1', { decision: 'REJECT', reason: 'x' } as any)).resolves.toMatchObject({ status: 'REJECTED' });
    await expect(setup({ kase: { id: 'k1', userId: 'u1', status: 'APPROVED' } }).svc.decide(actor, 'k1', { decision: 'REJECT', reason: 'x' } as any)).rejects.toMatchObject({ code: 'KYC_INVALID_STATE' });
  });
});
