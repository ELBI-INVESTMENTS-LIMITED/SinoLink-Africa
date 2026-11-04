import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { ConfigStore } from '../config/config-store.module';
import { OutboxService } from '../events/outbox.service';
import { PrismaService } from '../prisma/prisma.module';
import { intakeImage } from '../storage/image';
import { ScannerAdapter, StorageAdapter } from '../storage/storage.module';
import {
  actorMayListing, AVAILABILITY, canEditListing, ListingAction, ListingActor, ListingStatus, MAX_LISTING_IMAGES, nextListingStatus, visibleToBuyers,
} from './listing-state';

export const MAX_LISTING_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' };
export const SEARCH_PAGE = 20;

export interface ListingInput {
  title: string;
  description: string;
  categoryId?: string;
  currency: string;
  minOrderQty: number;
  availability: string;
  specifications?: { name: string; value: string }[];
  priceTiers?: { minQty: number; unitPriceMinor: string }[];
}

export interface AdminActor {
  id: string;
  role: string;
  ip?: string | null;
  correlationId?: string | null;
}

type ListingRow = Prisma.ListingGetPayload<{ include: { images: true } }>;

// FR-CAT: optional supplier catalogue. Every route first checks the catalogue flag, so switching it off hides the whole feature.
@Injectable()
export class CatalogueService {
  constructor(
    private prisma: PrismaService,
    private storage: StorageAdapter,
    private scanner: ScannerAdapter,
    private audit: AuditService,
    private outbox: OutboxService,
    private config: ConfigStore,
  ) {}

  enabled() {
    return this.config.isEnabled('catalogue', false);
  }

  private async ensureEnabled() {
    if (!(await this.enabled())) throw new AppError('CATALOGUE_DISABLED', 'The catalogue is not available.', 404);
  }

  // ---------------------------------------------------------------- supplier (FR-CAT-01, FR-CAT-05)

  private async validate(input: ListingInput) {
    const bad = (field: string, issue: string, msg: string) => new AppError('VALIDATION_FAILED', msg, 400, [{ field, issue }]);
    if (!(AVAILABILITY as readonly string[]).includes(input.availability)) throw bad('availability', 'unsupported', 'Choose how available the product is.');
    if (!Number.isInteger(input.minOrderQty) || input.minOrderQty < 1) throw bad('minOrderQty', 'invalid', 'The minimum order quantity must be at least 1.');
    const specs = input.specifications ?? [];
    if (specs.length > 20) throw bad('specifications', 'too_many', 'Add at most 20 specifications.');
    if (specs.some((s) => !s.name?.trim() || !s.value?.trim())) throw bad('specifications', 'invalid', 'Every specification needs a name and a value.');
    const tiers = input.priceTiers ?? [];
    if (tiers.length > 5) throw bad('priceTiers', 'too_many', 'Add at most 5 price tiers.');
    tiers.forEach((t, i) => {
      if (!Number.isInteger(t.minQty) || t.minQty < 1 || !/^\d{1,15}$/.test(t.unitPriceMinor) || t.unitPriceMinor === '0')
        throw bad(`priceTiers[${i}]`, 'invalid', 'Each price tier needs a quantity and a price.');
      if (i > 0 && t.minQty <= tiers[i - 1].minQty) throw bad(`priceTiers[${i}]`, 'order', 'Price tiers must start at higher quantities one after another.');
    });
    const [cur, cat] = await Promise.all([
      this.prisma.currency.findFirst({ where: { code: input.currency, active: true } }),
      input.categoryId ? this.prisma.category.findFirst({ where: { id: input.categoryId, active: true } }) : Promise.resolve(true),
    ]);
    if (!cur) throw bad('currency', 'unsupported', 'Choose a supported currency.');
    if (!cat) throw bad('categoryId', 'unknown', 'Choose a valid category.');
  }

  private data(input: ListingInput) {
    return {
      title: input.title.trim(),
      description: input.description.trim(),
      categoryId: input.categoryId ?? null,
      currency: input.currency,
      minOrderQty: input.minOrderQty,
      availability: input.availability,
      specifications: (input.specifications ?? []).map((s) => ({ name: s.name.trim(), value: s.value.trim() })) as Prisma.InputJsonValue,
      priceTiers: (input.priceTiers ?? []) as Prisma.InputJsonValue,
    };
  }

  async create(supplierId: string, input: ListingInput) {
    await this.ensureEnabled();
    await this.validate(input);
    const l = await this.prisma.listing.create({ data: { supplierId, ...this.data(input) }, include: { images: true } });
    return this.view(l);
  }

  async update(supplierId: string, id: string, input: ListingInput) {
    await this.ensureEnabled();
    const l = await this.owned(supplierId, id);
    if (!canEditListing(l.status as ListingStatus)) throw new AppError('LISTING_LOCKED', 'Only a draft or hidden listing can be edited.', 409);
    await this.validate(input);
    const updated = await this.prisma.listing.update({ where: { id }, data: this.data(input), include: { images: true } });
    return this.view(updated);
  }

  async mine(supplierId: string) {
    await this.ensureEnabled();
    const rows = await this.prisma.listing.findMany({ where: { supplierId }, orderBy: { updatedAt: 'desc' }, take: 100, include: { images: { orderBy: { sortOrder: 'asc' }, take: 1 } } });
    return Promise.all(rows.map((l) => this.view(l)));
  }

  async getMine(supplierId: string, id: string) {
    await this.ensureEnabled();
    return this.view(await this.owned(supplierId, id));
  }

  // Draft or hidden -> Pending Review. A listing needs at least one photograph to be worth reviewing.
  async submit(supplierId: string, id: string) {
    await this.ensureEnabled();
    const l = await this.owned(supplierId, id);
    if (!l.images.length) throw new AppError('LISTING_INCOMPLETE', 'Add at least one photograph before sending the listing for review.', 422, [{ field: 'images', issue: 'missing' }]);
    return this.move(l, 'SUBMIT', 'SUPPLIER', supplierId);
  }

  async hide(supplierId: string, id: string) {
    await this.ensureEnabled();
    return this.move(await this.owned(supplierId, id), 'HIDE', 'SUPPLIER', supplierId);
  }

  // A rejected listing returns to Draft so the supplier can rework it.
  async revise(supplierId: string, id: string) {
    await this.ensureEnabled();
    return this.move(await this.owned(supplierId, id), 'REVISE', 'SUPPLIER', supplierId);
  }

  async imageUpload(supplierId: string, id: string, contentType: string, sizeBytes: number) {
    await this.ensureEnabled();
    const l = await this.owned(supplierId, id);
    if (!canEditListing(l.status as ListingStatus)) throw new AppError('LISTING_LOCKED', 'Only a draft or hidden listing can be edited.', 409);
    const ext = IMAGE_EXT[contentType];
    if (!ext) throw new AppError('VALIDATION_FAILED', 'Only JPG and PNG images are accepted.', 400, [{ field: 'contentType', issue: 'unsupported' }]);
    if (sizeBytes < 1 || sizeBytes > MAX_LISTING_IMAGE_BYTES) throw new AppError('VALIDATION_FAILED', 'Images must be 5 MB or smaller.', 400, [{ field: 'sizeBytes', issue: 'too_large' }]);
    if (l.images.length >= MAX_LISTING_IMAGES) throw new AppError('LIMIT_REACHED', `A listing can have up to ${MAX_LISTING_IMAGES} photographs.`, 409);
    const key = `listings/${id}/${randomUUID()}.${ext}`;
    return { key, upload: await this.storage.presignUpload(key, contentType, MAX_LISTING_IMAGE_BYTES) };
  }

  async confirmImage(supplierId: string, id: string, key: string) {
    await this.ensureEnabled();
    const l = await this.owned(supplierId, id);
    if (!canEditListing(l.status as ListingStatus)) throw new AppError('LISTING_LOCKED', 'Only a draft or hidden listing can be edited.', 409);
    if (!key.startsWith(`listings/${id}/`)) throw new AppError('VALIDATION_FAILED', 'Unknown upload.', 400, [{ field: 'key', issue: 'invalid' }]);
    if (l.images.length >= MAX_LISTING_IMAGES) throw new AppError('LIMIT_REACHED', `A listing can have up to ${MAX_LISTING_IMAGES} photographs.`, 409);
    if (l.images.some((i) => i.storageKey === key)) throw new AppError('CONFLICT', 'Photograph already added.', 409);
    await intakeImage(this.storage, this.scanner, key, 1600);
    const img = await this.prisma.listingImage.create({ data: { listingId: id, storageKey: key, sortOrder: l.images.length } });
    return { id: img.id, url: await this.storage.presignDownload(key, 3600) };
  }

  async removeImage(supplierId: string, id: string, imageId: string) {
    await this.ensureEnabled();
    const l = await this.owned(supplierId, id);
    if (!canEditListing(l.status as ListingStatus)) throw new AppError('LISTING_LOCKED', 'Only a draft or hidden listing can be edited.', 409);
    await this.prisma.listingImage.deleteMany({ where: { id: imageId, listingId: id } });
  }

  // ---------------------------------------------------------------- buyers (FR-CAT-03, FR-CAT-04)

  // Published listings only. Full-text finds whole words, trigrams forgive typos and partial words (FR-CAT-03).
  async search(q: string | undefined, categoryId: string | undefined, offset = 0, limit = SEARCH_PAGE) {
    await this.ensureEnabled();
    const text = q?.trim().slice(0, 100);
    const like = text ? `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : '';
    const rows = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT l."id" FROM "Listing" l
      WHERE l."status" = 'PUBLISHED'
      ${categoryId ? Prisma.sql`AND l."categoryId" IN (SELECT c."id" FROM "Category" c WHERE c."id" = ${categoryId} OR c."parentId" = ${categoryId})` : Prisma.empty}
      ${text ? Prisma.sql`AND (to_tsvector('simple', l."title" || ' ' || l."description") @@ plainto_tsquery('simple', ${text}) OR l."title" % ${text} OR l."title" ILIKE ${like})` : Prisma.empty}
      ORDER BY ${text ? Prisma.sql`ts_rank(to_tsvector('simple', l."title" || ' ' || l."description"), plainto_tsquery('simple', ${text})) DESC, similarity(l."title", ${text}) DESC,` : Prisma.empty} l."publishedAt" DESC, l."id"
      LIMIT ${limit + 1} OFFSET ${offset}`);
    const more = rows.length > limit;
    const ids = rows.slice(0, limit).map((r) => r.id);
    const found = await this.prisma.listing.findMany({ where: { id: { in: ids } }, include: { images: { orderBy: { sortOrder: 'asc' }, take: 1 } } });
    const order = new Map(ids.map((id, i) => [id, i]));
    const items = await this.cards(found.sort((a, b) => order.get(a.id)! - order.get(b.id)!));
    return { items, next_offset: more ? offset + limit : null };
  }

  async detail(id: string) {
    await this.ensureEnabled();
    const l = await this.prisma.listing.findUnique({ where: { id }, include: { images: { orderBy: { sortOrder: 'asc' } } } });
    // Anything not published is the same as not existing as far as a buyer can tell (FR-CAT-02).
    if (!l || !visibleToBuyers(l.status as ListingStatus)) throw new AppError('NOT_FOUND', 'Listing not found.', 404);
    const [card] = await this.cards([l]);
    return { ...card, description: l.description, specifications: l.specifications ?? [], priceTiers: l.priceTiers ?? [], images: await this.imageUrls(l.images) };
  }

  // ---------------------------------------------------------------- administrators (FR-CAT-02)

  async adminList(status: ListingStatus = 'PENDING_REVIEW') {
    const rows = await this.prisma.listing.findMany({ where: { status }, orderBy: { updatedAt: 'asc' }, take: 100, include: { images: { orderBy: { sortOrder: 'asc' }, take: 1 } } });
    const names = await this.supplierNames(rows.map((r) => r.supplierId));
    return Promise.all(rows.map(async (l) => ({ ...(await this.view(l)), supplier: names.get(l.supplierId) ?? 'Unknown' })));
  }

  async adminGet(id: string) {
    const l = await this.prisma.listing.findUnique({ where: { id }, include: { images: { orderBy: { sortOrder: 'asc' } } } });
    if (!l) throw new AppError('NOT_FOUND', 'Listing not found.', 404);
    const names = await this.supplierNames([l.supplierId]);
    return { ...(await this.view(l)), supplier: names.get(l.supplierId) ?? 'Unknown' };
  }

  // Approve, reject, hide or restore, always with a reason, always audited.
  async decide(actor: AdminActor, id: string, decision: 'APPROVE' | 'REJECT' | 'HIDE' | 'RESTORE', reason: string) {
    const l = await this.prisma.listing.findUnique({ where: { id }, include: { images: true } });
    if (!l) throw new AppError('NOT_FOUND', 'Listing not found.', 404);
    return this.move(l, decision, 'ADMIN', actor.id, { actor, reason: reason.trim() });
  }

  // ---------------------------------------------------------------- shared

  // One guarded transition: the status is re-checked in the update, so two people acting at once cannot both win.
  private async move(l: ListingRow, action: ListingAction, who: ListingActor, actorId: string, admin?: { actor: AdminActor; reason: string }) {
    if (!actorMayListing(who, action)) throw new AppError('FORBIDDEN', 'You cannot do that to this listing.', 403);
    let to: ListingStatus;
    try {
      to = nextListingStatus(l.status as ListingStatus, action);
    } catch {
      throw new AppError('LISTING_INVALID_STATE', `A listing that is ${l.status.toLowerCase().replace(/_/g, ' ')} cannot be changed that way.`, 409);
    }
    const decided = action === 'APPROVE' || action === 'REJECT' || (who === 'ADMIN' && (action === 'HIDE' || action === 'RESTORE'));
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.listing.updateMany({
        where: { id: l.id, status: l.status },
        data: {
          status: to,
          ...(to === 'PUBLISHED' ? { publishedAt: new Date() } : {}),
          ...(decided ? { decisionReason: admin?.reason ?? null, decidedBy: actorId, decidedAt: new Date() } : {}),
          ...(action === 'SUBMIT' || action === 'REVISE' ? { decisionReason: null } : {}),
        },
      });
      if (res.count !== 1) throw new AppError('LISTING_CHANGED', 'This listing just changed. Refresh and try again.', 409);
      await this.audit.record(
        {
          actorId, actorRole: admin?.actor.role ?? 'SUPPLIER', action: `LISTING_${action}`, entityType: 'Listing', entityId: l.id,
          before: { status: l.status }, after: { status: to, reason: admin?.reason }, ip: admin?.actor.ip, correlationId: admin?.actor.correlationId,
        },
        tx,
      );
      if (who === 'ADMIN') {
        const event = { APPROVE: 'listing.approved', REJECT: 'listing.rejected', HIDE: 'listing.hidden', RESTORE: 'listing.approved' }[action as 'APPROVE' | 'REJECT' | 'HIDE' | 'RESTORE'];
        await this.outbox.enqueue(event, { listingId: l.id, userId: l.supplierId, title: l.title, reason: admin?.reason }, tx);
      }
      const fresh = await tx.listing.findUniqueOrThrow({ where: { id: l.id }, include: { images: { orderBy: { sortOrder: 'asc' } } } });
      return this.view(fresh);
    });
  }

  private async owned(supplierId: string, id: string) {
    const l = await this.prisma.listing.findUnique({ where: { id }, include: { images: { orderBy: { sortOrder: 'asc' } } } });
    if (!l || l.supplierId !== supplierId) throw new AppError('NOT_FOUND', 'Listing not found.', 404);
    return l;
  }

  private async supplierNames(ids: string[]) {
    const profiles = await this.prisma.profile.findMany({ where: { userId: { in: [...new Set(ids)] } }, select: { userId: true, displayName: true, businessName: true } });
    return new Map(profiles.map((p) => [p.userId, p.businessName?.trim() || p.displayName]));
  }

  private async imageUrls(images: { id: string; storageKey: string }[]) {
    return Promise.all(images.map(async (i) => ({ id: i.id, url: await this.storage.presignDownload(i.storageKey, 3600) })));
  }

  // The supplier's own and the administrator's view of a listing.
  private async view(l: ListingRow) {
    return {
      id: l.id, title: l.title, description: l.description, categoryId: l.categoryId, currency: l.currency, minOrderQty: l.minOrderQty,
      availability: l.availability, specifications: l.specifications ?? [], priceTiers: l.priceTiers ?? [], status: l.status,
      decisionReason: l.decisionReason, createdAt: l.createdAt, updatedAt: l.updatedAt, images: await this.imageUrls(l.images),
    };
  }

  // Buyer-facing summary: a cover photo, the lowest tier price and who sells it.
  private async cards(rows: ListingRow[]) {
    const names = await this.supplierNames(rows.map((r) => r.supplierId));
    return Promise.all(
      rows.map(async (l) => {
        const tiers = (l.priceTiers as { minQty: number; unitPriceMinor: string }[] | null) ?? [];
        const lowest = tiers.map((t) => BigInt(t.unitPriceMinor)).reduce<bigint | null>((m, p) => (m === null || p < m ? p : m), null);
        const cover = l.images[0];
        return {
          id: l.id, title: l.title, categoryId: l.categoryId, currency: l.currency, minOrderQty: l.minOrderQty, availability: l.availability,
          priceFromMinor: lowest === null ? null : lowest.toString(), coverUrl: cover ? await this.storage.presignDownload(cover.storageKey, 3600) : null,
          supplierId: l.supplierId, supplierName: names.get(l.supplierId) ?? '',
        };
      }),
    );
  }
}
