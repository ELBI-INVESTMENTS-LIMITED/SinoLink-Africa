import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { PrismaService } from '../prisma/prisma.module';

const FINISHED_ORDERS = ['COMPLETED', 'CANCELLED', 'REFUNDED'] as const;
const EXPORT_ROWS = 2000;

// Personal-data rights (NFR-CMPL-01, NFR-CMPL-03): a person can download what the platform holds about them, and can ask
// to be erased. Erasing removes what identifies them. Orders, payments, the ledger, messages tied to an order and the audit
// trail are transaction records the platform must keep (SRS 7.2), so they stay, but no longer point to a named person.
@Injectable()
export class PrivacyService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  async export(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, phone: true, role: true, status: true, createdAt: true },
    });
    if (!user) throw new AppError('NOT_FOUND', 'Account not found.', 404);
    const [profile, addresses, consents, requests, quotations, orders, messages, reviews, notifications, kyc] = await Promise.all([
      this.prisma.profile.findUnique({ where: { userId }, select: { displayName: true, businessName: true, taxId: true, countryCode: true, city: true, bio: true, languages: true, locale: true, preferredCurrency: true, availability: true, serviceLanes: true, transportModes: true, contactPerson: true, transitTimes: true, categoryIds: true, destinationCountries: true } }),
      this.prisma.address.findMany({ where: { userId }, select: { label: true, recipient: true, phone: true, line1: true, line2: true, city: true, region: true, postalCode: true, countryCode: true, isDefault: true } }),
      this.prisma.consentRecord.findMany({ where: { userId }, select: { document: true, version: true, acceptedAt: true } }),
      this.prisma.sourcingRequest.findMany({ where: { buyerId: userId }, take: EXPORT_ROWS, orderBy: { createdAt: 'desc' }, select: { id: true, title: true, description: true, quantity: true, currency: true, destinationCountry: true, destinationCity: true, status: true, createdAt: true } }),
      this.prisma.quotation.findMany({ where: { providerId: userId }, take: EXPORT_ROWS, orderBy: { createdAt: 'desc' }, select: { id: true, requestId: true, status: true, currentVersion: true, createdAt: true } }),
      this.prisma.order.findMany({ where: { OR: [{ buyerId: userId }, { providerId: userId }, { freightPartnerId: userId }] }, take: EXPORT_ROWS, orderBy: { createdAt: 'desc' }, select: { id: true, status: true, buyerCurrency: true, buyerTotalMinor: true, createdAt: true } }),
      this.prisma.message.findMany({ where: { senderId: userId }, take: EXPORT_ROWS, orderBy: { createdAt: 'desc' }, select: { threadId: true, body: true, createdAt: true } }),
      this.prisma.review.findMany({ where: { reviewerId: userId }, take: EXPORT_ROWS, select: { orderId: true, rating: true, comment: true, createdAt: true } }),
      this.prisma.notification.findMany({ where: { userId }, take: EXPORT_ROWS, orderBy: { createdAt: 'desc' }, select: { type: true, createdAt: true } }),
      this.prisma.kycCase.findMany({ where: { userId }, select: { status: true, createdAt: true } }),
    ]);
    await this.audit.record({ actorId: userId, actorRole: user.role, action: 'DATA_EXPORTED', entityType: 'User', entityId: userId });
    return {
      generatedAt: new Date().toISOString(),
      account: user, profile, addresses, consents, requests, quotations, orders, messages, reviews, notifications, verification: kyc,
      note: 'Orders, payments and the audit trail are kept as records the platform must retain. Verification documents are not included here; ask support for a copy.',
    };
  }

  // Erases the person. Refused while money or goods are still in motion for them, so nobody is left unpaid or unserved.
  async deleteAccount(userId: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, status: true, passwordHash: true } });
    if (!user || user.status === 'DEACTIVATED') throw new AppError('NOT_FOUND', 'Account not found.', 404);
    if (!(await argon2.verify(user.passwordHash, password))) throw new AppError('INVALID_CREDENTIALS', 'That password is not right.', 403);

    const [live, owed, disputes] = await Promise.all([
      this.prisma.order.count({ where: { OR: [{ buyerId: userId }, { providerId: userId }, { freightPartnerId: userId }], status: { notIn: [...FINISHED_ORDERS] } } }),
      this.prisma.payout.count({ where: { providerId: userId, status: 'PENDING' } }),
      this.prisma.dispute.count({ where: { status: { in: ['OPEN', 'UNDER_REVIEW', 'AWAITING_INFO'] }, order: { OR: [{ buyerId: userId }, { providerId: userId }] } } }),
    ]);
    if (live > 0 || disputes > 0) throw new AppError('ACCOUNT_HAS_ACTIVE_ORDERS', 'You still have an order or dispute in progress. Finish it first, then delete your account.', 409);
    if (owed > 0) throw new AppError('ACCOUNT_HAS_PENDING_PAYOUT', 'You still have earnings waiting to be paid. Wait until they are paid, then delete your account.', 409);

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      // A password nobody knows, and no contact details, so the account cannot be signed into or recovered.
      await tx.user.update({ where: { id: userId }, data: { email: null, phone: null, status: 'DEACTIVATED', passwordHash: await argon2.hash(randomBytes(32).toString('hex'), { type: argon2.argon2id }), totpSecret: null, totpEnabledAt: null } });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
      await tx.profile.updateMany({
        where: { userId },
        data: { displayName: 'Deleted user', businessName: null, taxId: null, city: null, bio: null, avatarKey: null, languages: [], contactPerson: null, transitTimes: null },
      });
      await tx.address.deleteMany({ where: { userId } });
      await tx.otpCode.deleteMany({ where: { userId } });
      // Nothing of theirs stays on offer.
      await tx.sourcingRequest.updateMany({ where: { buyerId: userId, status: { in: ['DRAFT', 'OPEN'] } }, data: { status: 'CANCELLED' } });
      await tx.listing.updateMany({ where: { supplierId: userId, status: { in: ['DRAFT', 'PENDING_REVIEW', 'PUBLISHED'] } }, data: { status: 'HIDDEN' } });
      await this.audit.record({ actorId: userId, actorRole: user.role, action: 'ACCOUNT_DELETED', entityType: 'User', entityId: userId }, tx);
    });
    return { deleted: true };
  }
}
