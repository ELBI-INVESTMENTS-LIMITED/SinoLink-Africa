import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decodeCursor, toPage } from '../common/pagination';
import { ConfigStore } from '../config/config-store.module';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { intakeImage } from '../storage/image';
import { ScannerAdapter, StorageAdapter } from '../storage/storage.module';
import { canEdit, isSafeLink, MAX_IMAGES, MAX_LINKS, nextStatus, RequestStatus } from './request-state';

export const MAX_REQUEST_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' };
export const DEFAULT_EXPIRY_DAYS = 14;

export interface RequestInput {
  title: string;
  description: string;
  categoryId?: string;
  quantity: number;
  targetBudgetMinor?: string;
  currency: string;
  destinationCountry: string;
  destinationCity?: string;
  requiredBy?: string; // YYYY-MM-DD
  // Business buyers only (FR-REQ-05).
  qualityRequirements?: string;
  targetUnitPriceMinor?: string;
  packagingRequirements?: string;
  tradeTerms?: string;
  links?: string[];
  listingId?: string; // FR-CAT-04
}

export const TRADE_TERMS = ['EXW', 'FCA', 'FOB', 'CIF', 'CIP', 'DAP', 'DDP'] as const;
const BULK_FIELDS = ['qualityRequirements', 'targetUnitPriceMinor', 'packagingRequirements', 'tradeTerms'] as const;

@Injectable()
export class RequestsService {
  constructor(
    private prisma: PrismaService,
    private storage: StorageAdapter,
    private scanner: ScannerAdapter,
    private audit: AuditService,
    private outbox: OutboxService,
    private config: ConfigStore,
  ) {}

  private async validate(input: RequestInput, role: string) {
    // The bulk fields exist for business buyers; an individual sending them is a client bug, not something to drop silently.
    if (role !== 'BUYER_BUSINESS') {
      const sent = BULK_FIELDS.filter((f) => input[f] !== undefined && input[f] !== null && input[f] !== '');
      if (sent.length) throw new AppError('VALIDATION_FAILED', 'These details are for business buyers only.', 400, sent.map((field) => ({ field, issue: 'not_allowed' })));
    }
    if (input.tradeTerms && !(TRADE_TERMS as readonly string[]).includes(input.tradeTerms))
      throw new AppError('VALIDATION_FAILED', 'Choose a supported trade term.', 400, [{ field: 'tradeTerms', issue: 'unsupported' }]);
    if (input.requiredBy) {
      const d = new Date(`${input.requiredBy}T00:00:00Z`);
      const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== input.requiredBy)
        throw new AppError('VALIDATION_FAILED', 'Enter the date as YYYY-MM-DD.', 400, [{ field: 'requiredBy', issue: 'invalid' }]);
      if (d < today) throw new AppError('VALIDATION_FAILED', 'The required-by date cannot be in the past.', 400, [{ field: 'requiredBy', issue: 'past' }]);
    }
    const links = input.links ?? [];
    if (links.length > MAX_LINKS) throw new AppError('VALIDATION_FAILED', `Add at most ${MAX_LINKS} links.`, 400, [{ field: 'links', issue: 'too_many' }]);
    const bad = links.findIndex((l) => !isSafeLink(l));
    if (bad >= 0) throw new AppError('VALIDATION_FAILED', 'Links must be web addresses starting with http or https.', 400, [{ field: `links[${bad}]`, issue: 'invalid' }]);
    const [cur, country] = await Promise.all([
      this.prisma.currency.findFirst({ where: { code: input.currency, active: true } }),
      this.prisma.country.findFirst({ where: { code: input.destinationCountry, active: true } }),
    ]);
    if (!cur) throw new AppError('VALIDATION_FAILED', 'Choose a supported currency.', 400, [{ field: 'currency', issue: 'unsupported' }]);
    if (!country) throw new AppError('VALIDATION_FAILED', 'Choose a supported destination country.', 400, [{ field: 'destinationCountry', issue: 'unsupported' }]);
    if (input.listingId && !(await this.prisma.listing.findFirst({ where: { id: input.listingId, status: 'PUBLISHED' }, select: { id: true } })))
      throw new AppError('VALIDATION_FAILED', 'That listing is not available.', 400, [{ field: 'listingId', issue: 'unknown' }]);
    if (input.categoryId && !(await this.prisma.category.findFirst({ where: { id: input.categoryId, active: true } })))
      throw new AppError('VALIDATION_FAILED', 'Choose a valid category.', 400, [{ field: 'categoryId', issue: 'unknown' }]);
  }

  private data(input: RequestInput) {
    const { links: _links, targetBudgetMinor, targetUnitPriceMinor, requiredBy, ...rest } = input;
    return {
      ...rest,
      targetBudgetMinor: targetBudgetMinor ? BigInt(targetBudgetMinor) : null,
      targetUnitPriceMinor: targetUnitPriceMinor ? BigInt(targetUnitPriceMinor) : null,
      requiredBy: requiredBy ? new Date(`${requiredBy}T00:00:00Z`) : null,
    };
  }

  async create(buyerId: string, role: string, input: RequestInput) {
    await this.validate(input, role);
    return this.prisma.sourcingRequest.create({
      data: { ...this.data(input), buyerId, links: { create: (input.links ?? []).map((url) => ({ url })) } },
      include: { links: true, images: true },
    });
  }

  async update(buyerId: string, role: string, id: string, input: RequestInput) {
    const r = await this.owned(buyerId, id);
    if (!canEdit(r.status as RequestStatus)) throw new AppError('REQUEST_LOCKED', 'Only drafts can be edited.', 409);
    await this.validate(input, role);
    return this.prisma.$transaction(async (tx) => {
      await tx.requestLink.deleteMany({ where: { requestId: id } });
      return tx.sourcingRequest.update({
        where: { id },
        data: { ...this.data(input), links: { create: (input.links ?? []).map((url) => ({ url })) } },
        include: { links: true, images: true },
      });
    });
  }

  async list(buyerId: string, limit: number, cursor?: string, status?: RequestStatus) {
    const after = decodeCursor(cursor);
    const rows = await this.prisma.sourcingRequest.findMany({
      where: { buyerId, ...(status ? { status } : {}) },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      include: { _count: { select: { quotations: true } } },
    });
    return toPage(rows, limit);
  }

  async get(buyerId: string, id: string) {
    await this.owned(buyerId, id);
    const r = await this.prisma.sourcingRequest.findUniqueOrThrow({ where: { id }, include: { links: true, images: true, _count: { select: { quotations: true } } } });
    const { images, ...rest } = r;
    return { ...rest, images: await Promise.all(images.map(async (i) => ({ id: i.id, url: await this.storage.presignDownload(i.storageKey, 3600) }))) };
  }

  async requestImageUpload(buyerId: string, id: string, contentType: string, sizeBytes: number) {
    const r = await this.owned(buyerId, id);
    if (!canEdit(r.status as RequestStatus)) throw new AppError('REQUEST_LOCKED', 'Only drafts can be edited.', 409);
    const ext = IMAGE_EXT[contentType];
    if (!ext) throw new AppError('VALIDATION_FAILED', 'Only JPG and PNG images are accepted.', 400, [{ field: 'contentType', issue: 'unsupported' }]);
    if (sizeBytes < 1 || sizeBytes > MAX_REQUEST_IMAGE_BYTES)
      throw new AppError('VALIDATION_FAILED', 'Images must be 5 MB or smaller.', 400, [{ field: 'sizeBytes', issue: 'too_large' }]);
    if ((await this.prisma.requestImage.count({ where: { requestId: id } })) >= MAX_IMAGES)
      throw new AppError('LIMIT_REACHED', `A request can have up to ${MAX_IMAGES} images.`, 409);
    const key = `requests/${id}/${randomUUID()}.${ext}`;
    return { key, upload: await this.storage.presignUpload(key, contentType, MAX_REQUEST_IMAGE_BYTES) };
  }

  async confirmImage(buyerId: string, id: string, key: string) {
    const r = await this.owned(buyerId, id);
    if (!canEdit(r.status as RequestStatus)) throw new AppError('REQUEST_LOCKED', 'Only drafts can be edited.', 409);
    if (!key.startsWith(`requests/${id}/`)) throw new AppError('VALIDATION_FAILED', 'Unknown upload.', 400, [{ field: 'key', issue: 'invalid' }]);
    if ((await this.prisma.requestImage.count({ where: { requestId: id } })) >= MAX_IMAGES)
      throw new AppError('LIMIT_REACHED', `A request can have up to ${MAX_IMAGES} images.`, 409);
    if (await this.prisma.requestImage.findFirst({ where: { requestId: id, storageKey: key } })) throw new AppError('CONFLICT', 'Image already added.', 409);
    await intakeImage(this.storage, this.scanner, key, 1600);
    const img = await this.prisma.requestImage.create({ data: { requestId: id, storageKey: key } });
    return { id: img.id, url: await this.storage.presignDownload(key, 3600) };
  }

  async removeImage(buyerId: string, id: string, imageId: string) {
    const r = await this.owned(buyerId, id);
    if (!canEdit(r.status as RequestStatus)) throw new AppError('REQUEST_LOCKED', 'Only drafts can be edited.', 409);
    await this.prisma.requestImage.deleteMany({ where: { id: imageId, requestId: id } });
  }

  async publish(buyerId: string, id: string) {
    const r = await this.owned(buyerId, id);
    const status = nextStatus(r.status as RequestStatus, 'PUBLISH');
    const missing: string[] = [];
    if (typeof r.title === 'string' && !r.title.trim()) missing.push('title');
    if (typeof r.description === 'string' && !r.description.trim()) missing.push('description');
    if (r.quantity !== undefined && (!Number.isInteger(r.quantity) || r.quantity < 1)) missing.push('quantity');
    if (r.currency !== undefined && !r.currency) missing.push('currency');
    if (r.destinationCountry !== undefined && !r.destinationCountry) missing.push('destinationCountry');
    if (missing.length) throw new AppError('VALIDATION_FAILED', 'Complete the request before publishing.', 400, missing.map((field) => ({ field, issue: 'required' })));
    const { days } = await this.config.get<{ days: number }>('request.expiry', { days: DEFAULT_EXPIRY_DAYS });
    const now = new Date();
    const expiresAt = new Date(now.getTime() + days * 86_400_000);
    return this.prisma.$transaction(async (tx) => {
      // The status guard in the WHERE makes a double tap publish exactly once.
      const res = await tx.sourcingRequest.updateMany({ where: { id, status: 'DRAFT' }, data: { status, publishedAt: now, expiresAt } });
      if (res.count !== 1) throw new AppError('REQUEST_LOCKED', 'This request was already published.', 409);
      await this.audit.record({ actorId: buyerId, action: 'REQUEST_PUBLISHED', entityType: 'SourcingRequest', entityId: id, after: { status } }, tx);
      await this.outbox.enqueue('request.published', { requestId: id, buyerId }, tx);
      return tx.sourcingRequest.findUniqueOrThrow({ where: { id } });
    });
  }

  async cancel(buyerId: string, id: string) {
    const r = await this.owned(buyerId, id);
    const status = nextStatus(r.status as RequestStatus, 'CANCEL');
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.sourcingRequest.updateMany({ where: { id, status: r.status }, data: { status } });
      if (res.count !== 1) throw new AppError('REQUEST_LOCKED', 'This request changed. Refresh and try again.', 409);
      await tx.quotation.updateMany({ where: { requestId: id, status: 'SUBMITTED' }, data: { status: 'REJECTED' } });
      await this.audit.record({ actorId: buyerId, action: 'REQUEST_CANCELLED', entityType: 'SourcingRequest', entityId: id, after: { status } }, tx);
      return tx.sourcingRequest.findUniqueOrThrow({ where: { id } });
    });
  }

  // A buyer may invite one specific provider to an open request (FR-REQ-06). An invited provider sees it whatever their
  // categories or availability, but still has to be approved and active like anyone else.
  async invite(buyerId: string, id: string, providerId: string) {
    const r = await this.owned(buyerId, id);
    if (r.status !== 'OPEN') throw new AppError('REQUEST_LOCKED', 'You can invite providers to a request that is open.', 409);
    const provider = await this.prisma.user.findFirst({ where: { id: providerId, status: 'ACTIVE', role: { in: ['AGENT', 'SUPPLIER'] } }, select: { id: true } });
    const approved = provider && (await this.prisma.kycCase.count({ where: { userId: providerId, status: 'APPROVED' } })) > 0;
    if (!provider || !approved) throw new AppError('NOT_FOUND', 'Provider not found.', 404);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.requestRecipient.findUnique({ where: { requestId_providerId: { requestId: id, providerId } } });
      if (existing && !existing.declinedAt) return { invited: false, alreadyAsked: true };
      if (existing) await tx.requestRecipient.update({ where: { id: existing.id }, data: { declinedAt: null } });
      else await tx.requestRecipient.create({ data: { requestId: id, providerId } });
      await this.audit.record({ actorId: buyerId, action: 'REQUEST_PROVIDER_INVITED', entityType: 'SourcingRequest', entityId: id, after: { providerId } }, tx);
      await this.outbox.enqueue('request.invited', { requestId: id, buyerId, providerId, title: r.title }, tx);
      return { invited: true, alreadyAsked: false };
    });
  }

  // Provider inbox (FR-REQ): only requests routed to this provider, newest first.
  async inbox(providerId: string, q: { limit?: number; cursor?: string; categoryId?: string; destinationCountry?: string; quantityMin?: number; quantityMax?: number; maxAgeDays?: number; unread?: boolean }) {
    const limit = q.limit ?? 20;
    const after = decodeCursor(q.cursor);
    const createdAfter = q.maxAgeDays === undefined ? undefined : new Date(Date.now() - q.maxAgeDays * 86_400_000);
    const rows = await this.prisma.requestRecipient.findMany({
      where: {
        providerId, declinedAt: null, ...(q.unread ? { viewedAt: null } : {}),
        request: {
          status: 'OPEN',
          ...(q.categoryId ? { categoryId: q.categoryId } : {}),
          ...(q.destinationCountry ? { destinationCountry: q.destinationCountry } : {}),
          ...(q.quantityMin !== undefined || q.quantityMax !== undefined ? { quantity: { ...(q.quantityMin !== undefined ? { gte: q.quantityMin } : {}), ...(q.quantityMax !== undefined ? { lte: q.quantityMax } : {}) } } : {}),
          ...(createdAfter ? { createdAt: { gte: createdAfter } } : {}),
        },
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      include: {
        request: {
          select: {
            id: true,
            title: true,
            categoryId: true,
            quantity: true,
            currency: true,
            destinationCountry: true,
            destinationCity: true,
            requiredBy: true,
            expiresAt: true,
            targetBudgetMinor: true,
            tradeTerms: true,
            buyerId: true,
          },
        },
      },
    });

    // Providers can see buyer verification status without seeing buyer identity.
    const verified = await this.verifiedBuyers(
      rows.map((r) => r.request.buyerId),
    );

    const page = toPage(rows, limit);

    return {
      ...page,
      items: page.items.map(({ request: { buyerId, ...request }, ...row }) => ({
        ...row,
        unread: row.viewedAt === null,
        request: {
          ...request,
          buyerVerified: verified.has(buyerId),
        },
      })),
    };
  }

    // Which buyers have an approved verification case (FR-KYC-09).
  private async verifiedBuyers(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();

    const cases = await this.prisma.kycCase.findMany({
      where: {
        userId: { in: [...new Set(ids)] },
        status: 'APPROVED',
      },
      select: { userId: true },
    });

    return new Set(cases.map((c) => c.userId));
  }

  async inboxItem(providerId: string, requestId: string) {
    const rec = await this.prisma.requestRecipient.findUnique({ where: { requestId_providerId: { requestId, providerId } } });
    if (!rec || rec.declinedAt) throw new AppError('NOT_FOUND', 'Request not found.', 404);
    if (!rec.viewedAt) await this.prisma.requestRecipient.update({ where: { id: rec.id }, data: { viewedAt: new Date() } });
    const r = await this.prisma.sourcingRequest.findUniqueOrThrow({
      where: { id: requestId },
      select: {
        id: true, title: true, description: true, categoryId: true, quantity: true, targetBudgetMinor: true, currency: true,
        destinationCountry: true, destinationCity: true, requiredBy: true, qualityRequirements: true, targetUnitPriceMinor: true,
        packagingRequirements: true, tradeTerms: true, status: true, expiresAt: true, links: true, images: true, buyerId: true,
      },
    });
    const { images, buyerId, ...rest } = r; // the buyer's identity stays private until an order exists
    const buyerVerified = (await this.verifiedBuyers([buyerId])).has(buyerId);
    return { ...rest, buyerVerified, images: await Promise.all(images.map(async (i) => ({ id: i.id, url: await this.storage.presignDownload(i.storageKey, 3600) }))) };
  }

  async decline(providerId: string, requestId: string) {
    const res = await this.prisma.requestRecipient.updateMany({ where: { requestId, providerId, declinedAt: null }, data: { declinedAt: new Date() } });
    if (res.count !== 1) throw new AppError('NOT_FOUND', 'Request not found.', 404);
  }

  // Expiry job (FR-REQ): open requests past their deadline close, along with their pending quotations.
  async expireDue(now = new Date()): Promise<number> {
    const due = await this.prisma.sourcingRequest.findMany({ where: { status: 'OPEN', expiresAt: { lte: now } }, select: { id: true, buyerId: true }, take: 200 });
    let n = 0;
    for (const r of due) {
      await this.prisma.$transaction(async (tx) => {
        const res = await tx.sourcingRequest.updateMany({ where: { id: r.id, status: 'OPEN' }, data: { status: 'EXPIRED' } });
        if (res.count !== 1) return; // accepted or cancelled in the meantime
        await tx.quotation.updateMany({ where: { requestId: r.id, status: 'SUBMITTED' }, data: { status: 'EXPIRED' } });
        await this.outbox.enqueue('request.expired', { requestId: r.id, buyerId: r.buyerId }, tx);
        n++;
      });
    }
    const expiredVersions = await this.prisma.quotationVersion?.findMany({
      where: { validUntil: { lte: now } },
      select: { quotationId: true },
    });
    if (expiredVersions?.length) {
      await this.prisma.quotation.updateMany({
        where: { id: { in: [...new Set(expiredVersions.map((v) => v.quotationId))] }, status: 'SUBMITTED' },
        data: { status: 'EXPIRED' },
      });
    }
    return n;
  }

  private async owned(buyerId: string, id: string) {
    const r = await this.prisma.sourcingRequest.findUnique({ where: { id } });
    if (!r || r.buyerId !== buyerId) throw new AppError('NOT_FOUND', 'Request not found.', 404);
    return r;
  }
}
