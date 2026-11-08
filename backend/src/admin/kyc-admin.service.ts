import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { OutboxService } from '../events/outbox.service';
import { applyDecision, canClaim, canDecide, KycStatus } from '../kyc/kyc-state';
import { PrismaService } from '../prisma/prisma.module';
import { StorageAdapter } from '../storage/storage.module';
import { Actor } from './admin.service';
import { KycDecisionDto, KycListQuery } from './kyc.dto';

const WAITING: KycStatus[] = ['SUBMITTED', 'UNDER_REVIEW'];

@Injectable()
export class KycAdminService {
  constructor(private prisma: PrismaService, private audit: AuditService, private outbox: OutboxService, private storage: StorageAdapter) {}

  // Oldest first so the queue works first-in, first-out.
  async list(q: KycListQuery) {
    const limit = q.limit ?? 20;
    const after = decodeCursor(q.cursor);
    const rows = await this.prisma.kycCase.findMany({
      where: { status: q.status ? (q.status as KycStatus) : { in: WAITING } },
      orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      include: { _count: { select: { documents: true } } },
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.userId) } },
      select: { id: true, email: true, phone: true, role: true },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    const page = toPage(rows, limit);
    return {
      next_cursor: page.next_cursor,
      items: page.items.map((c) => ({
        id: c.id, status: c.status, submittedAt: c.submittedAt, version: c.version,
        documentCount: c._count.documents, applicant: byId.get(c.userId) ?? null,
      })),
    };
  }

  async get(id: string) {
    const c = await this.prisma.kycCase.findUnique({ where: { id }, include: { documents: true } });
    if (!c) throw new AppError('KYC_CASE_NOT_FOUND', 'KYC case not found.', 404);
    const applicant = await this.prisma.user.findUnique({
      where: { id: c.userId },
      select: { id: true, email: true, phone: true, role: true },
    });
    const profile = applicant
  ? await this.prisma.profile.findUnique({
      where: { userId: c.userId },
      select: { countryCode: true },
    })
  : null;

const checklist = applicant
  ? await this.prisma.kycChecklistItem.findMany({
      where: {
        role: applicant.role,
        active: true,
        country: {
          in: profile?.countryCode
            ? ['*', profile.countryCode]
            : ['*'],
        },
      },
      orderBy: { sortOrder: 'asc' },
    })
  : [];
    // storageKey never leaves the server; documents are fetched through viewDocument.
    const documents = c.documents.map(({ storageKey: _k, ...d }) => d);
    return { ...c, documents, applicant, checklist };
  }

  // FR-KYC-07: every document view is audited before a five-minute signed URL is issued.
  async viewDocument(actor: Actor, caseId: string, docId: string) {
    const doc = await this.prisma.kycDocument.findFirst({
      where: { id: docId, caseId },
      select: { id: true, docType: true, scanStatus: true, checksum: true, storageKey: true },
    });
    if (!doc) throw new AppError('KYC_DOCUMENT_NOT_FOUND', 'Document not found.', 404);
    await this.audit.record({
      actorId: actor.id, actorRole: actor.role, action: 'KYC_DOCUMENT_VIEWED', entityType: 'KycDocument', entityId: docId,
      after: { caseId, docType: doc.docType }, ip: actor.ip, correlationId: actor.correlationId,
    });
    const { storageKey, ...meta } = doc;
    return { ...meta, url: await this.storage.presignDownload(storageKey) };
  }

  // Moves SUBMITTED to UNDER_REVIEW so two reviewers do not work the same case.
  claim(actor: Actor, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const c = await this.mustFind(tx, id);
      if (!canClaim(c.status)) throw new AppError('KYC_INVALID_STATE', `A case in status ${c.status} cannot be claimed.`, 409);
      const updated = await tx.kycCase.update({ where: { id }, data: { status: 'UNDER_REVIEW', reviewerId: actor.id } });
      await this.audit.record({
        actorId: actor.id, actorRole: actor.role, action: 'KYC_CASE_CLAIMED', entityType: 'KycCase', entityId: id,
        before: { status: c.status }, after: { status: updated.status }, ip: actor.ip, correlationId: actor.correlationId,
      }, tx);
      return updated;
    });
  }

  decide(actor: Actor, id: string, dto: KycDecisionDto) {
    return this.prisma.$transaction(async (tx) => {
      const c = await this.mustFind(tx, id);
      if (!canDecide(c.status)) throw new AppError('KYC_INVALID_STATE', `A case in status ${c.status} cannot be decided.`, 409);
      if (c.status === 'UNDER_REVIEW' && c.reviewerId && c.reviewerId !== actor.id && actor.role !== 'ADMIN_SUPER')
        throw new AppError('KYC_CLAIMED', 'This case is being reviewed by someone else.', 409);
      if (dto.decision === 'APPROVE') {
        const applicant = await tx.user.findUnique({
          where: { id: c.userId },
          select: { role: true, phoneVerifiedAt: true, profile: { select: { countryCode: true } } },
        });
        const checklist = applicant
          ? await tx.kycChecklistItem.findMany({
              where: {
                role: applicant.role,
                active: true,
                country: { in: applicant.profile?.countryCode ? ['*', applicant.profile.countryCode] : ['*'] },
              },
              select: { docType: true, required: true },
            })
          : [];
        const documents = await tx.kycDocument.findMany({
          where: { caseId: id },
          select: { docType: true, scanStatus: true, expiryDate: true },
        });
        if (documents.some((document) => document.scanStatus !== 'CLEAN'))
          throw new AppError('KYC_DOCUMENTS_NOT_CLEAN', 'All documents must pass the malware scan before approval.', 409);
        const now = new Date();
        const cleanCurrent = documents.filter((d) => d.scanStatus === 'CLEAN' && (!d.expiryDate || d.expiryDate > now));
        const present = new Set(cleanCurrent.map((d) => d.docType));
        if (applicant?.phoneVerifiedAt) present.add('PHONE_VERIFICATION');
        const missing = checklist.filter((item) => item.required && !present.has(item.docType)).map((item) => item.docType);
        if (applicant?.role === 'SUPPLIER' && cleanCurrent.filter((d) => d.docType === 'PREMISES_PHOTOS').length < 3)
          missing.push('PREMISES_PHOTOS_MINIMUM_3');
        if (missing.length)
          throw new AppError('KYC_INCOMPLETE', 'All required documents must be clean, current and present before approval.', 409, missing.map((docType) => ({ field: docType, issue: 'missing' })));
      }
      const status = applyDecision(c.status, dto.decision);
      const applicant = await tx.user.findUnique({ where: { id: c.userId }, select: { role: true } });
      const buyer = applicant?.role === 'BUYER_INDIVIDUAL' || applicant?.role === 'BUYER_BUSINESS'; // buyers get buyer wording
      const updated = await tx.kycCase.update({
        where: { id },
        data: { status, reviewerId: actor.id, decisionReason: dto.reason, decidedAt: new Date() },
      });
      await this.audit.record({
        actorId: actor.id, actorRole: actor.role, action: `KYC_${dto.decision}`, entityType: 'KycCase', entityId: id,
        before: { status: c.status }, after: { status, reason: dto.reason }, ip: actor.ip, correlationId: actor.correlationId,
      }, tx);
      if (status === 'APPROVED' || status === 'REJECTED') {
        await this.outbox.enqueue(status === 'APPROVED' ? 'kyc.approved' : 'kyc.rejected', { caseId: id, userId: c.userId, buyer }, tx);
      }
      if (status === 'MORE_INFO_REQUESTED') await this.outbox.enqueue('kyc.info_requested', { caseId: id, userId: c.userId, buyer }, tx);
      return updated;
    });
  }

  private async mustFind(tx: Prisma.TransactionClient, id: string) {
    const c = await tx.kycCase.findUnique({ where: { id } });
    if (!c) throw new AppError('KYC_CASE_NOT_FOUND', 'KYC case not found.', 404);
    return c;
  }
}
