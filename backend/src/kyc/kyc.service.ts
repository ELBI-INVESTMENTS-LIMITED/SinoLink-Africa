import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { ScannerAdapter, StorageAdapter } from '../storage/storage.module';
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
export class KycService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Kyc');
  private timer?: NodeJS.Timeout;
  constructor(
    private prisma: PrismaService,
    private storage: StorageAdapter,
    private scanner: ScannerAdapter,
    private audit: AuditService,
    private outbox: OutboxService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV !== 'test' && process.env.OUTBOX_RELAY !== 'off')
      this.timer = setInterval(() => void this.expireDue().catch((e) => this.log.error(e)), 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async role(userId: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true } });
    return u.role;
  }

  private async phoneVerified(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { phoneVerifiedAt: true },
    });
    return !!user?.phoneVerifiedAt;
  }

  // FR-KYC-01: the checklist is data, so admins change it without a release.
  async checklist(userId: string, country?: string) {
    const role = await this.role(userId);
    if (!country) {
      const profile = await this.prisma.profile?.findUnique({ where: { userId }, select: { countryCode: true } });
      country = profile?.countryCode;
    }
    return this.prisma.kycChecklistItem.findMany({
      where: { role, active: true, country: { in: country ? ['*', country] : ['*'] } },
      orderBy: { sortOrder: 'asc' },
      select: { docType: true, labelZh: true, required: true },
    });
  }

  async myCase(userId: string) {
    const [c, user] = await Promise.all([
      this.prisma.kycCase.findFirst({
        where: { userId },
        orderBy: { version: 'desc' },
        include: { documents: { select: { id: true, docType: true, scanStatus: true, expiryDate: true, uploadedAt: true } } },
      }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { phoneVerifiedAt: true } }),
    ]);
    return c
      ? { ...c, phoneVerified: !!user?.phoneVerifiedAt }
      : { status: 'NOT_STARTED' as KycStatus, documents: [], phoneVerified: !!user?.phoneVerifiedAt };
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

  if (!ext) {
    throw new AppError(
      'VALIDATION_FAILED',
      'Only JPG, PNG and PDF files are accepted.',
      400,
      [{ field: 'contentType', issue: 'unsupported' }],
    );
  }

  // Premises photos must be actual image files, not PDFs.
  if (
    req.docType === 'PREMISES_PHOTOS' &&
    !['image/jpeg', 'image/png'].includes(req.contentType)
  ) {
    throw new AppError(
      'VALIDATION_FAILED',
      'Premises photos must be JPG or PNG images.',
      400,
      [{ field: 'contentType', issue: 'image_required' }],
    );
  }

  if (req.docType === 'PHONE_VERIFICATION') {
    throw new AppError(
      'VALIDATION_FAILED',
      'Verify the account phone number instead of uploading a document.',
      400,
      [{ field: 'docType', issue: 'phone_verification_is_account_based' }],
    );
  }

  if (req.sizeBytes < 1 || req.sizeBytes > MAX_DOC_BYTES) {
    throw new AppError(
      'VALIDATION_FAILED',
      'Files must be 10 MB or smaller.',
      400,
      [{ field: 'sizeBytes', issue: 'too_large' }],
    );
  }

  const allowed = await this.checklist(userId);

  if (!allowed.some((i) => i.docType === req.docType)) {
    throw new AppError(
      'VALIDATION_FAILED',
      'That document type is not on your checklist.',
      400,
      [{ field: 'docType', issue: 'not_on_checklist' }],
    );
  }

  const kycCase = await this.editableCase(userId);
  const id = randomUUID();
  const storageKey = `kyc/${userId}/${kycCase.id}/${id}.${ext}`;

  const doc = await this.prisma.kycDocument.create({
    data: {
      id,
      caseId: kycCase.id,
      docType: req.docType,
      storageKey,
      checksum: '',
      expiryDate: req.expiryDate ? new Date(req.expiryDate) : null,
    },
    select: { id: true },
  });

  const upload = await this.storage.presignUpload(
    storageKey,
    req.contentType,
    MAX_DOC_BYTES,
  );

  return { documentId: doc.id, caseId: kycCase.id, upload };
}
  // FR-KYC-03: Submitted only once every required document is present and scanned clean.

  async submit(userId: string, payoutAccountHolderName?: string) {
    const kycCase = await this.editableCase(userId);
    const role = await this.role(userId);

    if (
      ['AGENT', 'SUPPLIER'].includes(role) &&
      (await this.prisma.providerCategory.count({
        where: { providerId: userId },
      })) === 0
    ) {
      throw new AppError(
        'KYC_INCOMPLETE',
        'Choose at least one sourcing category before verification.',
        422,
        [{ field: 'categoryIds', issue: 'missing' }],
      );
    }

    // Supplier business profile must be complete before KYC submission.
    if (role === 'SUPPLIER') {
      const profile = await this.prisma.profile.findUnique({
        where: { userId },
      });

      const missingProfileFields: string[] = [];

      const businessName = profile?.businessName;
      const licenceReference = profile?.licenceReference;
      const contactPerson = profile?.contactPerson;

      if (
        typeof businessName !== 'string' ||
        businessName.trim().length === 0
      ) {
        missingProfileFields.push('businessName');
      }

      if (
        typeof licenceReference !== 'string' ||
        licenceReference.trim().length === 0
      ) {
        missingProfileFields.push('licenceReference');
      }

      if (
        typeof contactPerson !== 'string' ||
        contactPerson.trim().length === 0
      ) {
        missingProfileFields.push('contactPerson');
      }

      if (missingProfileFields.length > 0) {
        throw new AppError(
          'KYC_INCOMPLETE',
          'Complete your supplier business profile before verification.',
          422,
          missingProfileFields.map((field) => ({
            field,
            issue: 'missing',
          })),
        );
      }
    }

    const [checklist, docs, phoneVerified] = await Promise.all([
      this.checklist(userId),
      this.prisma.kycDocument.findMany({
        where: { caseId: kycCase.id },
      }),
      this.phoneVerified(userId),
    ]);

    const present = new Set<string>();
    if (phoneVerified) present.add('PHONE_VERIFICATION');
    let premisesPhotoCount = 0;

    for (const d of docs) {
      const obj = await this.storage.head(d.storageKey);
      if (!obj) continue;

      const scan = await this.scanner.scan(d.storageKey);

      await this.prisma.kycDocument.update({
        where: { id: d.id },
        data: {
          scanStatus: scan,
          checksum: `size:${obj.size}`,
        },
      });

      if (scan === 'CLEAN') {
        present.add(d.docType);

        if (role === 'SUPPLIER' && d.docType === 'PREMISES_PHOTOS') {
          premisesPhotoCount++;
        }
      }
    }

    const missing = checklist
      .filter((i) => i.required && !present.has(i.docType))
      .map((i) => i.docType);

    if (role === 'SUPPLIER' && premisesPhotoCount < 3) {
      missing.push('PREMISES_PHOTOS_MINIMUM_3');
    }

    if (missing.length) {
      throw new AppError(
        'KYC_INCOMPLETE',
        'Required documents are missing or failed the scan. Suppliers must provide at least three clean premises photos.',
        422,
        missing.map((m) => ({ field: m, issue: 'missing' })),
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.kycCase.update({
        where: { id: kycCase.id },
        data: {
          status: 'SUBMITTED',
          submittedAt: new Date(),
          ...(payoutAccountHolderName
            ? { payoutAccountHolderName: payoutAccountHolderName.trim() }
            : {}),
        },
      });

      await this.audit.record(
        {
          actorId: userId,
          action: 'KYC_SUBMITTED',
          entityType: 'KycCase',
          entityId: kycCase.id,
          after: { status: 'SUBMITTED' },
        },
        tx,
      );

      await this.outbox.enqueue(
        'kyc.submitted',
        { caseId: kycCase.id, userId },
        tx,
      );

      return updated;
    });
  }


  // BRL-02 / FR-KYC-05 gate, used by the approval guard.
  async isApproved(userId: string) {
    const c = await this.prisma.kycCase.findFirst({
      where: { userId },
      orderBy: { version: 'desc' },
      select: { status: true, documents: { select: { expiryDate: true } } },
    });
    const now = new Date();
    return c?.status === 'APPROVED' && !c.documents.some((d) => d.expiryDate && d.expiryDate <= now);
  }

  async expireDue(now = new Date()): Promise<number> {
    const cases = await this.prisma.kycCase.findMany({
      where: { status: 'APPROVED', documents: { some: { expiryDate: { lte: now } } } },
      select: { id: true, userId: true },
      take: 200,
    });
    let count = 0;
    for (const c of cases) {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.kycCase.updateMany({ where: { id: c.id, status: 'APPROVED' }, data: { status: 'EXPIRED' } });
        if (updated.count !== 1) return;
        await this.audit.record({ actorId: null, action: 'KYC_EXPIRED', entityType: 'KycCase', entityId: c.id, after: { status: 'EXPIRED' } }, tx);
        await this.outbox.enqueue('kyc.expired', { caseId: c.id, userId: c.userId }, tx);
        count++;
      });
    }
    return count;
  }
}
