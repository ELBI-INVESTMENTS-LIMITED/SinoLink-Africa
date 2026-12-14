import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { ScannerAdapter, StorageAdapter } from '../storage/storage.module';
import { KycAutoService } from './kyc-auto.service';
import { canSubmit, KycStatus } from './kyc-state';

export const MAX_DOC_BYTES = 10 * 1024 * 1024; // FR-KYC-02
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };

export interface UploadRequest {
  docType: string;
  contentType: string;
  sizeBytes: number;
  expiryDate?: string;
}

@Injectable()
export class KycService {
  constructor(
    private prisma: PrismaService,
    private storage: StorageAdapter,
    private scanner: ScannerAdapter,
    private audit: AuditService,
    private outbox: OutboxService,
    private auto?: KycAutoService,
  ) {}

  private async role(userId: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true } });
    return u.role;
  }

  // FR-KYC-01: the checklist is data, so admins change it without a release.
  async checklist(userId: string, country?: string) {
    const role = await this.role(userId);
    return this.prisma.kycChecklistItem.findMany({
      where: { role, active: true, country: { in: country ? ['*', country] : ['*'] } },
      orderBy: { sortOrder: 'asc' },
      select: { docType: true, required: true },
    });
  }

  async myCase(userId: string) {
    const c = await this.prisma.kycCase.findFirst({
      where: { userId },
      orderBy: { version: 'desc' },
      include: { documents: { select: { id: true, docType: true, scanStatus: true, expiryDate: true, uploadedAt: true } } },
    });
    return c ?? { status: 'NOT_STARTED' as KycStatus, documents: [] };
  }

  // Returns the case the provider is allowed to add documents to, creating the next version when needed.
  private async editableCase(userId: string) {
    const latest = await this.prisma.kycCase.findFirst({ where: { userId }, orderBy: { version: 'desc' } });
    if (latest && canSubmit(latest.status as KycStatus)) return latest;
    if (latest && !['REJECTED', 'EXPIRED'].includes(latest.status))
      throw new AppError('KYC_INVALID_STATE', `Your verification is ${latest.status.toLowerCase().replace(/_/g, ' ')} and cannot be edited.`, 409);
    return this.prisma.kycCase.create({ data: { userId, version: (latest?.version ?? 0) + 1 } });
  }

  async requestUpload(userId: string, req: UploadRequest) {
    const ext = EXT[req.contentType];
    if (!ext) throw new AppError('VALIDATION_FAILED', 'Only JPG, PNG and PDF files are accepted.', 400, [{ field: 'contentType', issue: 'unsupported' }]);
    if (req.sizeBytes < 1 || req.sizeBytes > MAX_DOC_BYTES)
      throw new AppError('VALIDATION_FAILED', 'Files must be 10 MB or smaller.', 400, [{ field: 'sizeBytes', issue: 'too_large' }]);
    const allowed = await this.checklist(userId);
    if (!allowed.some((i) => i.docType === req.docType))
      throw new AppError('VALIDATION_FAILED', 'That document type is not on your checklist.', 400, [{ field: 'docType', issue: 'not_on_checklist' }]);

    const kycCase = await this.editableCase(userId);
    const id = randomUUID();
    const storageKey = `kyc/${userId}/${kycCase.id}/${id}.${ext}`;
    const doc = await this.prisma.kycDocument.create({
      data: {
        id, caseId: kycCase.id, docType: req.docType, storageKey, checksum: '',
        expiryDate: req.expiryDate ? new Date(req.expiryDate) : null,
      },
      select: { id: true },
    });
    const upload = await this.storage.presignUpload(storageKey, req.contentType, MAX_DOC_BYTES);
    return { documentId: doc.id, caseId: kycCase.id, upload };
  }

  // FR-KYC-03: Submitted only once every required document is present and scanned clean.
  async submit(userId: string) {
    const kycCase = await this.editableCase(userId);
    const [checklist, docs] = await Promise.all([
      this.checklist(userId),
      this.prisma.kycDocument.findMany({ where: { caseId: kycCase.id } }),
    ]);

    const present = new Set<string>();
    for (const d of docs) {
      const obj = await this.storage.head(d.storageKey);
      if (!obj) continue; // upload never completed
      const scan = await this.scanner.scan(d.storageKey);
      await this.prisma.kycDocument.update({ where: { id: d.id }, data: { scanStatus: scan, checksum: `size:${obj.size}` } });
      if (scan === 'CLEAN') present.add(d.docType);
    }
    const missing = checklist.filter((i) => i.required && !present.has(i.docType)).map((i) => i.docType);
    if (missing.length) throw new AppError('KYC_INCOMPLETE', 'Required documents are missing or failed the scan.', 422, missing.map((m) => ({ field: m, issue: 'missing' })));

    const submitted = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.kycCase.update({ where: { id: kycCase.id }, data: { status: 'SUBMITTED', submittedAt: new Date() } });
      await this.audit.record({ actorId: userId, action: 'KYC_SUBMITTED', entityType: 'KycCase', entityId: kycCase.id, after: { status: 'SUBMITTED' } }, tx);
      await this.outbox.enqueue('kyc.submitted', { caseId: kycCase.id, userId }, tx);
      return updated;
    });
    // FR-KYC-06: the optional automatic check runs once the case is saved and never blocks the submission.
    if (!this.auto?.enabled) return submitted;
    await this.auto.run(kycCase.id);
    return (await this.prisma.kycCase.findUnique({ where: { id: kycCase.id } })) ?? submitted;
  }

  // BRL-02 / FR-KYC-05 gate, used by the approval guard.
  async isApproved(userId: string) {
    const c = await this.prisma.kycCase.findFirst({ where: { userId }, orderBy: { version: 'desc' }, select: { status: true } });
    return c?.status === 'APPROVED';
  }
}
