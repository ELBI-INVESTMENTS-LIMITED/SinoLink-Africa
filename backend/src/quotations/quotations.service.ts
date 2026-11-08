import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { ConfigStore } from '../config/config-store.module';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { acceptsQuotations, nextStatus, RequestStatus } from '../requests/request-state';
import { displayRating } from '../reviews/reputation';
import { computeQuote, DEFAULT_FEE_RULE, FeeRule } from './quotation-calc';
import { ScannerAdapter, StorageAdapter } from '../storage/storage.module';

export const MAX_VALIDITY_DAYS = 30;
export const MAX_QUOTATION_ATTACHMENTS = 5;
export const MAX_QUOTATION_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ATTACHMENT_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };

export interface QuotationInput {
  currency: string;
  itemMinor: string;
  shippingMinor: string;
  otherMinor: string;
  sourcingFeeMinor?: string;
  sourcingFeeBps?: number;
  inspectionFeeMinor?: string;
  handlingMinor?: string;
  otherLines?: { label: string; amountMinor: string }[];
  leadTimeDays: number;
  validUntil: string;
  note?: string;
  attachmentKeys?: string[];
}

interface StoredFeeRule {
  bps: number;
  minMinor?: string | number;
  maxMinor?: string | number;
}

@Injectable()
export class QuotationsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private outbox: OutboxService,
    private config: ConfigStore,
    @Optional() private storage?: StorageAdapter,
    @Optional() private scanner?: ScannerAdapter,
  ) {}

  async attachmentUpload(providerId: string, requestId: string, contentType: string, sizeBytes: number) {
    const ext = ATTACHMENT_EXT[contentType];
    if (!ext) throw new AppError('VALIDATION_FAILED', 'Only JPG, PNG and PDF files can be attached.', 400, [{ field: 'contentType', issue: 'unsupported' }]);
    if (sizeBytes < 1 || sizeBytes > MAX_QUOTATION_ATTACHMENT_BYTES)
      throw new AppError('VALIDATION_FAILED', 'Attachments must be 10 MB or smaller.', 400, [{ field: 'sizeBytes', issue: 'too_large' }]);
    const rec = await this.prisma.requestRecipient.findUnique({ where: { requestId_providerId: { requestId, providerId } } });
    if (!rec || rec.declinedAt) throw new AppError('NOT_FOUND', 'Request not found.', 404);
    const req = await this.prisma.sourcingRequest.findUniqueOrThrow({ where: { id: requestId }, select: { status: true } });
    if (!acceptsQuotations(req.status as RequestStatus)) throw new AppError('REQUEST_CLOSED', 'This request is no longer taking quotations.', 409);
    if (!this.storage) throw new AppError('STORAGE_UNAVAILABLE', 'File uploads are not configured.', 503);
    const storageKey = `quotations/${requestId}/${providerId}/${randomUUID()}.${ext}`;
    const intent = await this.prisma.uploadIntent.create({
      data: { ownerId: providerId, scope: `quotation:${requestId}`, storageKey, contentType, sizeBytes, expiresAt: new Date(Date.now() + 15 * 60_000) },
      select: { id: true },
    });
    return { intentId: intent.id, key: storageKey, upload: await this.storage.presignUpload(storageKey, contentType, MAX_QUOTATION_ATTACHMENT_BYTES) };
  }

  // Fee rules live in the config store (`fee.quotation`), so finance changes them without a release.
  private async feeRule(): Promise<FeeRule> {
    const r = await this.config.get<StoredFeeRule | null>('fee.quotation', null);
    if (!r) return DEFAULT_FEE_RULE;
    return { bps: r.bps, minMinor: BigInt(r.minMinor ?? 0), maxMinor: r.maxMinor === undefined ? undefined : BigInt(r.maxMinor) };
  }

  private async totals(req: { currency: string }, input: QuotationInput) {
    const [cur, buyerCur] = await Promise.all([
      this.prisma.currency.findFirst({ where: { code: input.currency, active: true } }),
      this.prisma.currency.findFirst({ where: { code: req.currency } }),
    ]);
    if (!cur || !buyerCur) throw new AppError('VALIDATION_FAILED', 'Choose a supported currency.', 400, [{ field: 'currency', issue: 'unsupported' }]);
    let fxRate: string | null = null;
    if (input.currency !== req.currency) {
      const fx = await this.prisma.fxRate.findFirst({ where: { base: input.currency, quote: req.currency, asOf: { lte: new Date() } }, orderBy: { asOf: 'desc' } });
      if (!fx) throw new AppError('FX_UNAVAILABLE', 'We cannot convert that currency right now.', 422);
      fxRate = fx.rate.toFixed(10);
    }
    const lineAmounts = (input.otherLines ?? []).map((line) => BigInt(line.amountMinor));
    if (lineAmounts.length > 3 || (input.otherLines ?? []).some((line) => !line.label.trim() || line.label.length > 80))
      throw new AppError('VALIDATION_FAILED', 'Add up to three labelled other costs.', 400, [{ field: 'otherLines', issue: 'invalid' }]);
    const otherMinor = BigInt(input.otherMinor) + lineAmounts.reduce((sum, amount) => sum + amount, 0n);
    const fee = await this.feeRule();
    try {
      return {
        ...computeQuote({
          itemMinor: BigInt(input.itemMinor),
          shippingMinor: BigInt(input.shippingMinor),
          otherMinor,
          sourcingFeeMinor: BigInt(input.sourcingFeeMinor ?? '0'),
          sourcingFeeBps: input.sourcingFeeBps,
          inspectionFeeMinor: BigInt(input.inspectionFeeMinor ?? '0'),
          handlingMinor: BigInt(input.handlingMinor ?? '0'),
          fee,
          fx: fxRate ? { rate: fxRate, quoteExponent: cur.minorUnit, buyerExponent: buyerCur.minorUnit } : undefined,
        }),
        fee,
        fxRate,
        otherMinor,
        cur,
      };
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError('VALIDATION_FAILED', (e as Error).message, 400);
    }
  }

  private validateLeadTime(input: QuotationInput): void {
  if (
    !Number.isInteger(input.leadTimeDays) ||
    input.leadTimeDays < 0 ||
    input.leadTimeDays > 180
  ) {
    throw new AppError(
      'VALIDATION_FAILED',
      'Lead time must be between 0 and 180 days.',
      400,
      [{ field: 'leadTimeDays', issue: 'out_of_range' }],
    );
  }
}

  // FR-QUO: create the first version, or add a new one while the quotation is still open. Totals are always recomputed here.
  async submit(providerId: string, requestId: string, input: QuotationInput) {
    this.validateLeadTime(input);
    const rec = await this.prisma.requestRecipient.findUnique({ where: { requestId_providerId: { requestId, providerId } } });
    if (!rec || rec.declinedAt) throw new AppError('NOT_FOUND', 'Request not found.', 404);
    const req = await this.prisma.sourcingRequest.findUniqueOrThrow({ where: { id: requestId } });
    if (!acceptsQuotations(req.status as RequestStatus)) throw new AppError('REQUEST_CLOSED', 'This request is no longer taking quotations.', 409);
    const kyc = await this.prisma.kycCase?.findFirst({
      where: { userId: providerId, status: 'APPROVED', documents: { none: { expiryDate: { lte: new Date() } } } },
      select: { id: true },
    });
    if (this.prisma.kycCase && !kyc) throw new AppError('FORBIDDEN', 'Provider verification is required to submit a quotation.', 403);

    const validUntil = new Date(input.validUntil);
    const now = Date.now();
    if (!(validUntil.getTime() > now) || validUntil.getTime() > now + MAX_VALIDITY_DAYS * 86_400_000)
      throw new AppError('VALIDATION_FAILED', `The quotation must stay valid for up to ${MAX_VALIDITY_DAYS} days from now.`, 400, [{ field: 'validUntil', issue: 'out_of_range' }]);

    const { fee, fxRate, otherMinor, cur: _cur, ...computed } = await this.totals(req, input);
    const totals = computed;
    const attachmentKeys = [...new Set(input.attachmentKeys ?? [])];
    if (attachmentKeys.length > MAX_QUOTATION_ATTACHMENTS)
      throw new AppError('VALIDATION_FAILED', `Add up to ${MAX_QUOTATION_ATTACHMENTS} attachments.`, 400, [{ field: 'attachmentKeys', issue: 'too_many' }]);
    if (attachmentKeys.length && !this.storage) throw new AppError('STORAGE_UNAVAILABLE', 'File uploads are not configured.', 503);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.quotation.findUnique({ where: { requestId_providerId: { requestId, providerId } } });
      if (existing && existing.status !== 'SUBMITTED') throw new AppError('QUOTATION_LOCKED', 'This quotation can no longer be changed.', 409);
      const q = existing ?? (await tx.quotation.create({ data: { requestId, providerId, currentVersion: 0 } }));
      const version = q.currentVersion + 1;
      // The version check in the WHERE stops two concurrent revisions from claiming the same number.
      const bumped = await tx.quotation.updateMany({ where: { id: q.id, currentVersion: q.currentVersion }, data: { currentVersion: version } });
      if (bumped.count !== 1) throw new AppError('CONFLICT', 'The quotation changed. Refresh and try again.', 409);
      await tx.quotationVersion.create({
        data: {
          quotationId: q.id, version, currency: input.currency, itemMinor: BigInt(input.itemMinor), shippingMinor: BigInt(input.shippingMinor),
          otherMinor, sourcingFeeMinor: BigInt(input.sourcingFeeMinor ?? '0'), sourcingFeeBps: input.sourcingFeeBps ?? null,
          inspectionFeeMinor: BigInt(input.inspectionFeeMinor ?? '0'), handlingMinor: BigInt(input.handlingMinor ?? '0'),
          otherLines: input.otherLines ?? undefined, feeBps: fee.bps, feeMinor: totals.feeMinor, totalMinor: totals.totalMinor,
          buyerCurrency: req.currency, fxRate, buyerTotalMinor: totals.buyerTotalMinor ?? totals.totalMinor,
          leadTimeDays: input.leadTimeDays, validUntil, note: input.note ?? null,
        },
      });
      if (attachmentKeys.length) {
        const intents = await tx.uploadIntent.findMany({
          where: { ownerId: providerId, scope: `quotation:${requestId}`, storageKey: { in: attachmentKeys }, consumedAt: null, expiresAt: { gt: new Date() } },
        });
        if (intents.length !== attachmentKeys.length)
          throw new AppError('VALIDATION_FAILED', 'One or more quotation attachments are missing or expired.', 400, [{ field: 'attachmentKeys', issue: 'invalid' }]);
        for (const intent of intents) {
          const object = await this.storage!.head(intent.storageKey);
          if (!object || object.size < 1 || object.size > MAX_QUOTATION_ATTACHMENT_BYTES)
            throw new AppError('VALIDATION_FAILED', 'One or more quotation attachments are unavailable.', 400, [{ field: 'attachmentKeys', issue: 'unavailable' }]);
          if (object.contentType && object.contentType !== intent.contentType)
            throw new AppError('VALIDATION_FAILED', 'An attachment content type does not match its upload intent.', 400, [{ field: 'attachmentKeys', issue: 'content_type' }]);
          if ((await this.scanner!.scan(intent.storageKey)) !== 'CLEAN')
            throw new AppError('VALIDATION_FAILED', 'An attachment failed the security scan.', 400, [{ field: 'attachmentKeys', issue: 'infected' }]);
          await tx.quotationAttachment.create({
            data: { quotationId: q.id, version, storageKey: intent.storageKey, contentType: intent.contentType, sizeBytes: object.size, createdBy: providerId },
          });
          await tx.uploadIntent.update({ where: { id: intent.id }, data: { consumedAt: new Date() } });
        }
      }
      await this.outbox.enqueue('quotation.submitted', { quotationId: q.id, requestId, providerId, buyerId: req.buyerId, version }, tx);
      return { id: q.id, version, ...totals, buyerTotalMinor: totals.buyerTotalMinor ?? totals.totalMinor };
    });
  }

  async preview(providerId: string, requestId: string, input: QuotationInput) {

    const rec = await this.prisma.requestRecipient.findUnique({ where: { requestId_providerId: { requestId, providerId } } });
    if (!rec || rec.declinedAt) throw new AppError('NOT_FOUND', 'Request not found.', 404);
    const req = await this.prisma.sourcingRequest.findUniqueOrThrow({ where: { id: requestId }, select: { currency: true, status: true } });
    if (!acceptsQuotations(req.status as RequestStatus)) throw new AppError('REQUEST_CLOSED', 'This request is no longer taking quotations.', 409);
    const { fee: _fee, fxRate: _fxRate, otherMinor: _otherMinor, cur: _cur, ...totals } = await this.totals(req, input);
    return totals;
  }

  // Side-by-side comparison for the buyer, cheapest first in the buyer's currency.
  async compare(buyerId: string, requestId: string) {
    const req = await this.prisma.sourcingRequest.findUnique({ where: { id: requestId } });
    if (!req || req.buyerId !== buyerId) throw new AppError('NOT_FOUND', 'Request not found.', 404);
    const quotes = await this.prisma.quotation.findMany({ where: { requestId, status: { in: ['SUBMITTED', 'ACCEPTED'] } } });
    const versions = await this.prisma.quotationVersion.findMany({
      where: { OR: quotes.map((q) => ({ quotationId: q.id, version: q.currentVersion })) },
    });
    const profiles = await this.prisma.profile.findMany({ where: { userId: { in: quotes.map((q) => q.providerId) } }, select: { userId: true, displayName: true, countryCode: true } });
    // What the buyer last asked this provider to change, if the provider has not answered it with a new version yet.
    const asks = await this.prisma.quotationFeedback.findMany({ where: { quotationId: { in: quotes.map((q) => q.id) }, kind: 'CHANGES_REQUESTED' }, orderBy: { createdAt: 'desc' } });
    const reps = await this.prisma.reputation.findMany({ where: { userId: { in: quotes.map((q) => q.providerId) } } });
    const now = new Date();
    const items = quotes.flatMap((q) => {
      const v = versions.find((x) => x.quotationId === q.id && x.version === q.currentVersion);
      if (!v) return [];
      const p = profiles.find((x) => x.userId === q.providerId);
      return [{
        id: q.id, status: q.status, version: v.version, providerId: q.providerId, providerName: p?.displayName ?? null, providerCountry: p?.countryCode ?? null,
        providerRating: displayRating(reps.find((r) => r.userId === q.providerId)?.ratingCount ?? 0, reps.find((r) => r.userId === q.providerId)?.score ?? 0),
        currency: v.currency, itemMinor: v.itemMinor, shippingMinor: v.shippingMinor, otherMinor: v.otherMinor, feeMinor: v.feeMinor,
        totalMinor: v.totalMinor, buyerCurrency: v.buyerCurrency, buyerTotalMinor: v.buyerTotalMinor, fxRate: v.fxRate?.toFixed(10) ?? null,
        leadTimeDays: v.leadTimeDays, validUntil: v.validUntil, expired: v.validUntil <= now, note: v.note,
        changeRequest: (() => {
          const a = asks.find((x) => x.quotationId === q.id && x.version === q.currentVersion);
          return a ? { comment: a.comment, createdAt: a.createdAt } : null;
        })(),
      }];
    });
    return items.sort((a, b) => (a.buyerTotalMinor < b.buyerTotalMinor ? -1 : a.buyerTotalMinor > b.buyerTotalMinor ? 1 : 0));
  }

  async mine(providerId: string) {
    const rows = await this.prisma.quotation.findMany({
      where: { providerId },
      orderBy: { updatedAt: 'desc' },
      take: 100,
      include: {
        request: { select: { id: true, title: true, status: true } },
        versions: { orderBy: { version: 'desc' }, take: 1 },
        feedback: { orderBy: { createdAt: 'desc' }, take: 1 }, // the buyer's latest comment, if any
        attachments: { orderBy: { createdAt: 'desc' } },
      },
    });
    return Promise.all(rows.map(async (q) => ({
      ...q,
      attachments: await Promise.all(q.attachments.map(async (a) => ({
        id: a.id,
        version: a.version,
        contentType: a.contentType,
        sizeBytes: a.sizeBytes,
        createdAt: a.createdAt,
        url: this.storage ? await this.storage.presignDownload(a.storageKey, 3600) : null,
      }))),
    })));
  }

  async withdraw(providerId: string, quotationId: string) {
    const res = await this.prisma.quotation.updateMany({ where: { id: quotationId, providerId, status: 'SUBMITTED' }, data: { status: 'WITHDRAWN' } });
    if (res.count !== 1) throw new AppError('NOT_FOUND', 'Quotation not found or already closed.', 404);
  }

  // The checks every buyer decision on a quotation shares: it is theirs, still open, and the version they read is current.
  private async openQuotationFor(tx: Prisma.TransactionClient, buyerId: string, quotationId: string, version: number) {
    const q = await tx.quotation.findUnique({ where: { id: quotationId }, include: { request: true } });
    if (!q || q.request.buyerId !== buyerId) throw new AppError('NOT_FOUND', 'Quotation not found.', 404);
    if (q.status !== 'SUBMITTED') throw new AppError('QUOTATION_LOCKED', 'This quotation is no longer available.', 409);
    if (!acceptsQuotations(q.request.status as RequestStatus)) throw new AppError('REQUEST_CLOSED', 'This request is no longer open.', 409);
    if (q.currentVersion !== version) throw new AppError('QUOTATION_CHANGED', 'The provider updated this quotation. Review the new terms.', 409);
    return q;
  }

  // FR-QUO-05: the buyer turns a quotation down, and the provider is told why.
  async reject(buyerId: string, quotationId: string, version: number, comment: string) {
    return this.prisma.$transaction(async (tx) => {
      const q = await this.openQuotationFor(tx, buyerId, quotationId, version);
      // The status and version in the WHERE mean a provider revision or a concurrent accept cannot be overwritten.
      const res = await tx.quotation.updateMany({ where: { id: quotationId, status: 'SUBMITTED', currentVersion: version }, data: { status: 'REJECTED' } });
      if (res.count !== 1) throw new AppError('QUOTATION_LOCKED', 'This quotation is no longer available.', 409);
      await tx.quotationFeedback.create({ data: { quotationId, version, kind: 'REJECTION', comment: comment.trim() } });
      await this.audit.record({ actorId: buyerId, action: 'QUOTATION_REJECTED', entityType: 'Quotation', entityId: quotationId, after: { version } }, tx);
      await this.outbox.enqueue('quotation.rejected', { quotationId, requestId: q.requestId, providerId: q.providerId, buyerId }, tx);
      return { id: quotationId, status: 'REJECTED' as const };
    });
  }

  // FR-QUO-05: the buyer asks the provider to revise. The quotation stays open; a new version answers the request.
  async requestChanges(buyerId: string, quotationId: string, version: number, comment: string) {
    return this.prisma.$transaction(async (tx) => {
      const q = await this.openQuotationFor(tx, buyerId, quotationId, version);
      if (await tx.quotationFeedback.findFirst({ where: { quotationId, version, kind: 'CHANGES_REQUESTED' } }))
        throw new AppError('CHANGES_ALREADY_REQUESTED', 'You already asked for changes to this version. Wait for the provider to revise it.', 409);
      await tx.quotationFeedback.create({ data: { quotationId, version, kind: 'CHANGES_REQUESTED', comment: comment.trim() } });
      await this.audit.record({ actorId: buyerId, action: 'QUOTATION_CHANGES_REQUESTED', entityType: 'Quotation', entityId: quotationId, after: { version } }, tx);
      await this.outbox.enqueue('quotation.changes_requested', { quotationId, requestId: q.requestId, providerId: q.providerId, buyerId }, tx);
      return { id: quotationId, status: 'SUBMITTED' as const, version };
    });
  }

  // FR-QUO accept: marks the winner, rejects the rest, closes the request and creates the order in one transaction.
  // `version` is what the buyer was looking at; if the provider revised meanwhile, the accept is refused rather than silently repriced.
  async accept(buyerId: string, quotationId: string, version: number) {
    return this.prisma.$transaction(async (tx) => {
      const q = await tx.quotation.findUnique({ where: { id: quotationId }, include: { request: true } });
      if (!q || q.request.buyerId !== buyerId) throw new AppError('NOT_FOUND', 'Quotation not found.', 404);
      if (q.status !== 'SUBMITTED') throw new AppError('QUOTATION_LOCKED', 'This quotation is no longer available.', 409);
      if (q.currentVersion !== version) throw new AppError('QUOTATION_CHANGED', 'The provider updated this quotation. Review the new terms.', 409);
      const status = nextStatus(q.request.status as RequestStatus, 'ACCEPT');
      const v = await tx.quotationVersion.findUniqueOrThrow({ where: { quotationId_version: { quotationId, version } } });
      if (v.validUntil <= new Date()) throw new AppError('QUOTATION_EXPIRED', 'This quotation has expired.', 409);

      // Only one accept can move the request out of OPEN; a concurrent second accept matches zero rows.
      const claimed = await tx.sourcingRequest.updateMany({ where: { id: q.requestId, status: 'OPEN' }, data: { status } });
      if (claimed.count !== 1) throw new AppError('REQUEST_CLOSED', 'This request is no longer open.', 409);
      await tx.quotation.update({ where: { id: quotationId }, data: { status: 'ACCEPTED' } });
      await tx.quotation.updateMany({ where: { requestId: q.requestId, id: { not: quotationId }, status: 'SUBMITTED' }, data: { status: 'REJECTED' } });

      const order = await tx.order.create({
        data: {
          requestId: q.requestId, quotationId, quotationVersion: version, buyerId, providerId: q.providerId,
          currency: v.currency, totalMinor: v.totalMinor, feeMinor: v.feeMinor, buyerCurrency: v.buyerCurrency, buyerTotalMinor: v.buyerTotalMinor,
          history: { create: { toState: 'AWAITING_PAYMENT', actorId: buyerId } },
        },
      });
      await this.audit.record({ actorId: buyerId, action: 'QUOTATION_ACCEPTED', entityType: 'Order', entityId: order.id, after: { quotationId, version, totalMinor: v.totalMinor } }, tx);
      await this.outbox.enqueue('order.created', { orderId: order.id, buyerId, providerId: q.providerId }, tx as Prisma.TransactionClient);
      return order;
    });
  }


}
