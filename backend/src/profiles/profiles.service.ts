import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { PrismaService } from '../prisma/prisma.module';
import { displayRating } from '../reviews/reputation';
import { cleanLanes } from '../logistics/lanes';
import { intakeImage } from '../storage/image';
import { ScannerAdapter, StorageAdapter } from '../storage/storage.module';

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
export const MAX_ADDRESSES = 10;
const AVATAR_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' };
const PROVIDER_ROLES = ['AGENT', 'SUPPLIER', 'LOGISTICS'];
export const BUYER_TYPES = ['BUYER_INDIVIDUAL', 'BUYER_BUSINESS'] as const;
export type BuyerType = (typeof BUYER_TYPES)[number];

export interface ProfileInput {
  displayName: string;
  businessName?: string;
  taxId?: string;
  licenceReference?: string;
  deliveryCountries?: string[];
  countryCode: string;
  city?: string;
  bio?: string;
  languages?: string[];
  locale?: 'en' | 'zh';
  // Logistics partners only (FR-PRF-05).
  serviceLanes?: string[];
  transportModes?: string[];
  contactPerson?: string;
  transitTimes?: string;
}

export interface AddressInput {
  label: string;
  recipient: string;
  phone?: string;
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postalCode?: string;
  countryCode: string;
  isDefault?: boolean;
}

@Injectable()
export class ProfilesService {
  constructor(private prisma: PrismaService, private storage: StorageAdapter, private scanner: ScannerAdapter, private audit: AuditService) {}

  async me(userId: string) {
    const p = await this.prisma.profile.findUnique({ where: { userId }, include: { categories: { include: { category: { select: { id: true, nameEn: true, nameZh: true } } } } } });
    return p ? this.withAvatar(p) : null;
  }

  async setCategories(userId: string, role: string, categoryIds: string[]) {
    if (!['AGENT', 'SUPPLIER'].includes(role)) throw new AppError('FORBIDDEN', 'Only sourcing providers can choose categories.', 403);
    const ids = [...new Set(categoryIds)];
    const count = await this.prisma.category.count({ where: { id: { in: ids }, active: true } });
    if (count !== ids.length) throw new AppError('VALIDATION_FAILED', 'Choose only active categories.', 400, [{ field: 'categoryIds', issue: 'unsupported' }]);
    await this.prisma.$transaction(async (tx) => {
      await tx.providerCategory.deleteMany({ where: { providerId: userId } });
      if (ids.length) await tx.providerCategory.createMany({ data: ids.map((categoryId) => ({ providerId: userId, categoryId })) });
    });
    return this.me(userId);
  }

  async upsert(userId: string, role: string, input: ProfileInput) {
    // Chinese is offered to provider roles only (NFR-USA-01).
    if (input.locale === 'zh' && !PROVIDER_ROLES.includes(role))
      throw new AppError('VALIDATION_FAILED', 'Chinese is available to providers only.', 400, [{ field: 'locale', issue: 'unsupported' }]);
    // A business buyer is identified by its business (FR-PRF-02); the tax number is optional, and only a business has one.
    if (role === 'BUYER_BUSINESS' && !input.businessName?.trim())
      throw new AppError('VALIDATION_FAILED', 'Enter the name of your business.', 400, [{ field: 'businessName', issue: 'required' }]);
    if (input.taxId && role !== 'BUYER_BUSINESS')
      throw new AppError('VALIDATION_FAILED', 'A tax number is for business buyers only.', 400, [{ field: 'taxId', issue: 'not_allowed' }]);
    const country = await this.prisma.country.findFirst({ where: { code: input.countryCode, active: true } });

    if (input.licenceReference && role !== 'SUPPLIER') {
  throw new AppError(
    'VALIDATION_FAILED',
    'A licence reference is for suppliers only.',
    400,
    [{ field: 'licenceReference', issue: 'not_allowed' }],
  );
}
         if (input.deliveryCountries !== undefined && role !== 'SUPPLIER')
      throw new AppError(
        'VALIDATION_FAILED',
        'Delivery countries are for suppliers only.',
        400,
        [{ field: 'deliveryCountries', issue: 'not_allowed' }],
      );

    const deliveryCountries =
      input.deliveryCountries === undefined
        ? undefined
        : [...new Set(input.deliveryCountries.map((code) => code.trim().toUpperCase()))];

    if (deliveryCountries !== undefined) {
      if (deliveryCountries.some((code) => !/^[A-Z]{2}$/.test(code)))
        throw new AppError(
          'VALIDATION_FAILED',
          'Use two-letter country codes for delivery countries.',
          400,
          [{ field: 'deliveryCountries', issue: 'invalid' }],
        );

      if (deliveryCountries.length) {
        const known = await this.prisma.country.count({
          where: { code: { in: deliveryCountries }, active: true },
        });

        if (known !== deliveryCountries.length)
          throw new AppError(
            'VALIDATION_FAILED',
            'Every delivery country must be supported.',
            400,
            [{ field: 'deliveryCountries', issue: 'unsupported' }],
          );
      }
    }



    if (!country) throw new AppError('VALIDATION_FAILED', 'Choose a supported country.', 400, [{ field: 'countryCode', issue: 'unsupported' }]);
    const { locale, serviceLanes, deliveryCountries: _deliveryCountries, ...rest } = input;
    // const hasLaneFields = serviceLanes !== undefined || input.transportModes !== undefined || input.contactPerson !== undefined || input.transitTimes !== undefined;
    // if (hasLaneFields && role !== 'LOGISTICS')
    //   throw new AppError('VALIDATION_FAILED', 'Service lanes are for logistics partners only.', 400, [{ field: 'serviceLanes', issue: 'not_allowed' }]);

        const hasLogisticsFields =
      serviceLanes !== undefined ||
      input.transportModes !== undefined ||
      input.transitTimes !== undefined;

    if (hasLogisticsFields && role !== 'LOGISTICS')
      throw new AppError('VALIDATION_FAILED', 'Service lanes, transport modes and transit times are for logistics partners only.', 400, [
        { field: 'serviceLanes', issue: 'not_allowed' },
      ]);

    if (input.contactPerson !== undefined && !['SUPPLIER', 'LOGISTICS'].includes(role))
      throw new AppError('VALIDATION_FAILED', 'Contact person is available to suppliers and logistics partners only.', 400, [
        { field: 'contactPerson', issue: 'not_allowed' },
      ]);


    const lanes = serviceLanes === undefined ? undefined : cleanLanes(serviceLanes);
    if (serviceLanes && lanes && lanes.length !== new Set(serviceLanes.map((l) => l.trim().toUpperCase())).size)
      throw new AppError('VALIDATION_FAILED', 'A lane is two country codes, like CN-KE.', 400, [{ field: 'serviceLanes', issue: 'invalid' }]);
    if (lanes?.length) {
      const codes = [...new Set(lanes.flatMap((l) => l.split('-')))];
      const known = await this.prisma.country.count({ where: { code: { in: codes }, active: true } });
      if (known !== codes.length) throw new AppError('VALIDATION_FAILED', 'Every lane must use supported countries.', 400, [{ field: 'serviceLanes', issue: 'unsupported' }]);
    }
    const data = {
      ...rest,
      languages: input.languages ?? [],
      ...(locale ? { locale } : {}),
      ...(lanes ? { serviceLanes: lanes } : {}),
      ...(deliveryCountries !== undefined ? { deliveryCountries } : {}),
    };
    return this.withAvatar(await this.prisma.profile.upsert({ where: { userId }, create: { userId, ...data }, update: data }));
  }

  // FR-PRF-02: a buyer may switch between individual and business until a first order exists; after that only an
  // administrator can. The type is the user's role, and the guard reads the role from the database on every request,
  // so the change takes effect immediately without ending any session.
  async setBuyerType(userId: string, type: BuyerType, opts: { businessName?: string; admin?: { id: string; role: string; ip?: string | null; correlationId?: string | null } } = {}) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } });
    if (!user || !(BUYER_TYPES as readonly string[]).includes(user.role)) throw new AppError('NOT_FOUND', 'Buyer not found.', 404);
    if (user.role === type) return { type };
    if (!opts.admin && (await this.prisma.order.count({ where: { buyerId: userId } })) > 0)
      throw new AppError('BUYER_TYPE_LOCKED', 'You have already placed an order, so only support can change your account type.', 409);
    const profile = await this.prisma.profile.findUnique({ where: { userId } });
    const businessName = opts.businessName?.trim() || profile?.businessName || undefined;
    if (type === 'BUYER_BUSINESS' && !businessName)
      throw new AppError('VALIDATION_FAILED', 'Enter the name of your business.', 400, [{ field: 'businessName', issue: 'required' }]);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { role: type } });
      if (profile) {
        await tx.profile.update({
          where: { userId },
          data: type === 'BUYER_BUSINESS' ? { businessName } : { businessName: null, taxId: null },
        });
      }
      // Bulk-order details belong to business buyers; drafts must not carry them into an individual account.
      if (type === 'BUYER_INDIVIDUAL')
        await tx.sourcingRequest.updateMany({
          where: { buyerId: userId, status: 'DRAFT' },
          data: { qualityRequirements: null, targetUnitPriceMinor: null, packagingRequirements: null, tradeTerms: null },
        });
      await this.audit.record(
        {
          actorId: opts.admin?.id ?? userId, actorRole: opts.admin?.role ?? user.role, action: 'BUYER_TYPE_CHANGED', entityType: 'User', entityId: userId,
          before: { type: user.role }, after: { type }, ip: opts.admin?.ip, correlationId: opts.admin?.correlationId,
        },
        tx,
      );
    });
    return { type };
  }

  // Providers only; buyers have nothing to switch.
  async setAvailability(userId: string, role: string, availability: 'AVAILABLE' | 'BUSY' | 'AWAY') {
    if (!PROVIDER_ROLES.includes(role)) throw new AppError('FORBIDDEN', 'Only providers have availability.', 403);
    await this.requireProfile(userId);
    return this.withAvatar(await this.prisma.profile.update({ where: { userId }, data: { availability } }));
  }

  async requestAvatarUpload(userId: string, contentType: string, sizeBytes: number) {
    const ext = AVATAR_EXT[contentType];
    if (!ext) throw new AppError('VALIDATION_FAILED', 'Only JPG and PNG images are accepted.', 400, [{ field: 'contentType', issue: 'unsupported' }]);
    if (sizeBytes < 1 || sizeBytes > MAX_AVATAR_BYTES)
      throw new AppError('VALIDATION_FAILED', 'Images must be 5 MB or smaller.', 400, [{ field: 'sizeBytes', issue: 'too_large' }]);
    const key = `avatars/${userId}/${randomUUID()}.${ext}`;
    return { key, upload: await this.storage.presignUpload(key, contentType, MAX_AVATAR_BYTES) };
  }

  // The key must be one we issued to this user and the object must exist, so a client cannot point at another user's file.
  async confirmAvatar(userId: string, key: string) {
    if (!key.startsWith(`avatars/${userId}/`)) throw new AppError('VALIDATION_FAILED', 'Unknown upload.', 400, [{ field: 'key', issue: 'invalid' }]);
    await this.requireProfile(userId);
    await intakeImage(this.storage, this.scanner, key);
    return this.withAvatar(await this.prisma.profile.update({ where: { userId }, data: { avatarKey: key } }));
  }

  currencies() {
    return this.prisma.currency.findMany({ where: { active: true }, orderBy: { code: 'asc' }, select: { code: true, name: true, minorUnit: true } });
  }

  // Product categories a request can be filed under (master data an administrator maintains).
  categories() {
    return this.prisma.category.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }], select: { id: true, nameEn: true, nameZh: true, parentId: true } });
  }

  countries() {
    return this.prisma.country.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { code: true, name: true, dialCode: true } });
  }

  // Public projection: only approved, active providers appear, and only non-sensitive fields.
  async publicProvider(id: string) {
    const u = await this.prisma.user.findFirst({
      where: { id, status: 'ACTIVE', role: { in: PROVIDER_ROLES as any } },
      select: { id: true, role: true, profile: true },
    });
    const approved = u?.profile && (await this.prisma.kycCase.findFirst({
      where: {
        userId: id,
        status: 'APPROVED',
        documents: { none: { expiryDate: { lte: new Date() } } },
      },
      select: { id: true },
    }));
    if (!u?.profile || !approved) throw new AppError('NOT_FOUND', 'Provider not found.', 404);
    const p = await this.withAvatar(u.profile);
    const categories = this.prisma.providerCategory
      ? await this.prisma.providerCategory.findMany({ where: { providerId: id }, include: { category: { select: { id: true, nameEn: true, nameZh: true } } } })
      : [];
    const rep = await this.prisma.reputation.findUnique({ where: { userId: id } });
    return {
      id: u.id, role: u.role, displayName: p.displayName, businessName: p.businessName, countryCode: p.countryCode,
      city: p.city, bio: p.bio, languages: p.languages, availability: p.availability, avatarUrl: p.avatarUrl,
      ...(u.role === 'LOGISTICS' ? { serviceLanes: p.serviceLanes, transportModes: p.transportModes, transitTimes: p.transitTimes } : {}),
      rating: displayRating(rep?.ratingCount ?? 0, rep?.score ?? 0), completedOrders: rep?.completed ?? 0,
      categories: categories.map((c) => c.category),
    };
  }

  listAddresses(userId: string) {
    return this.prisma.address.findMany({ where: { userId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] });
  }

  async addAddress(userId: string, input: AddressInput) {
    const count = await this.prisma.address.count({ where: { userId } });
    if (count >= MAX_ADDRESSES) throw new AppError('LIMIT_REACHED', `You can save up to ${MAX_ADDRESSES} addresses.`, 409);
    const makeDefault = !!input.isDefault || count === 0;
    return this.prisma.$transaction(async (tx) => {
      if (makeDefault) await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      return tx.address.create({ data: { ...input, userId, isDefault: makeDefault } });
    });
  }

  async updateAddress(userId: string, id: string, input: AddressInput) {
    await this.owned(userId, id);
    return this.prisma.$transaction(async (tx) => {
      if (input.isDefault) await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      return tx.address.update({ where: { id }, data: input });
    });
  }

  async deleteAddress(userId: string, id: string) {
    const a = await this.owned(userId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.address.delete({ where: { id } });
      // Keep one default so checkout always has something to pre-select.
      if (a.isDefault) {
        const next = await tx.address.findFirst({ where: { userId }, orderBy: { createdAt: 'asc' } });
        if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
      }
    });
  }

  private async requireProfile(userId: string) {
    const p = await this.prisma.profile.findUnique({ where: { userId } });
    if (!p) throw new AppError('PROFILE_REQUIRED', 'Complete your profile first.', 409);
    return p;
  }

  private async owned(userId: string, id: string) {
    const a = await this.prisma.address.findUnique({ where: { id } });
    if (!a || a.userId !== userId) throw new AppError('NOT_FOUND', 'Address not found.', 404);
    return a;
  }

  private async withAvatar<T extends { avatarKey: string | null }>(p: T) {
    const { avatarKey, ...rest } = p;
    return { ...rest, avatarUrl: avatarKey ? await this.storage.presignDownload(avatarKey, 3600) : null };
  }
}
