import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AppError } from '../common/app-error';
import { PrismaService } from '../prisma/prisma.module';
import sharp from 'sharp';
import { ScannerAdapter, StorageAdapter } from '../storage/storage.module';

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
export const MAX_ADDRESSES = 10;
const AVATAR_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' };
const PROVIDER_ROLES = ['AGENT', 'SUPPLIER', 'LOGISTICS'];

export interface ProfileInput {
  displayName: string;
  businessName?: string;
  countryCode: string;
  city?: string;
  bio?: string;
  languages?: string[];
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
  constructor(private prisma: PrismaService, private storage: StorageAdapter, private scanner: ScannerAdapter) {}

  async me(userId: string) {
    const p = await this.prisma.profile.findUnique({ where: { userId } });
    return p ? this.withAvatar(p) : null;
  }

  async upsert(userId: string, input: ProfileInput) {
    const country = await this.prisma.country.findFirst({ where: { code: input.countryCode, active: true } });
    if (!country) throw new AppError('VALIDATION_FAILED', 'Choose a supported country.', 400, [{ field: 'countryCode', issue: 'unsupported' }]);
    const data = { ...input, languages: input.languages ?? [] };
    return this.withAvatar(await this.prisma.profile.upsert({ where: { userId }, create: { userId, ...data }, update: data }));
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
    if (!(await this.storage.head(key))) throw new AppError('UPLOAD_MISSING', 'The image was not uploaded.', 409);
    await this.requireProfile(userId);
    if ((await this.scanner.scan(key)) !== 'CLEAN') throw new AppError('UPLOAD_REJECTED', 'That image was rejected.', 422);
    // Re-encoding drops EXIF (including GPS) and anything that is not really pixels; a file sharp cannot decode is refused.
    let clean: Buffer;
    try {
      clean = await sharp(await this.storage.read(key)).rotate().resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).toFormat(key.endsWith('.png') ? 'png' : 'jpeg').toBuffer();
    } catch {
      throw new AppError('UPLOAD_REJECTED', 'That file is not a valid image.', 422);
    }
    await this.storage.write(key, clean, key.endsWith('.png') ? 'image/png' : 'image/jpeg');
    return this.withAvatar(await this.prisma.profile.update({ where: { userId }, data: { avatarKey: key } }));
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
    const approved = u?.profile && (await this.prisma.kycCase.findFirst({ where: { userId: id, status: 'APPROVED' }, select: { id: true } }));
    if (!u?.profile || !approved) throw new AppError('NOT_FOUND', 'Provider not found.', 404);
    const p = await this.withAvatar(u.profile);
    return {
      id: u.id, role: u.role, displayName: p.displayName, businessName: p.businessName, countryCode: p.countryCode,
      city: p.city, bio: p.bio, languages: p.languages, availability: p.availability, avatarUrl: p.avatarUrl,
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
