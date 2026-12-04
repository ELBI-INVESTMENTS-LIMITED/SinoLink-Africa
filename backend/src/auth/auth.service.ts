import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes, randomInt } from 'crypto';
import { currentVersions, DOCUMENTS } from '../legal/legal';
import * as argon2 from 'argon2';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.module';
import { RedisService } from '../redis/redis.module';
import { OtpSender } from '../notifications/notifications.module';
import { ForgotPasswordDto, LoginDto, RegisterDto, ResetPasswordDto, VerifyOtpDto } from './dto/auth.dto';
import { decryptSecret, encryptSecret, generateSecret, otpauthUri, verifyTotp } from './totp';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const isEmail = (v: string) => v.includes('@');

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
    private jwt: JwtService,
    private config: ConfigService,
    private sender: OtpSender,
    private audit: AuditService,
  ) {}

  private num(key: string, def: number) {
    return Number(this.config.get(key) ?? def);
  }

  async register(dto: RegisterDto, ip?: string | null) {
    const or = [
      ...(dto.email ? [{ email: dto.email }] : []),
      ...(dto.phone ? [{ phone: dto.phone }] : []),
    ];
    if (await this.prisma.user.findFirst({ where: { OR: or } })) throw new ConflictException('Account already exists');
    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
    // The account and the record of what it agreed to are created together, so there is never an account without one.
    const versions = currentVersions();
    const user = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { email: dto.email, phone: dto.phone, role: dto.role, passwordHash } });
      await tx.consentRecord.createMany({
        data: DOCUMENTS.map((document) => ({ userId: u.id, document, version: versions[document], ip: ip ?? null, device: dto.device ?? null })),
      });
      return u;
    });
    const contact = (dto.email ?? dto.phone)!;
    await this.issueOtp(user.id, contact, 'VERIFY');
    await this.startResendWindow(contact); // the first code counts toward the resend wait
    return { userId: user.id, status: user.status };
  }

  private async issueOtp(userId: string, destination: string, purpose: string) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.prisma.otpCode.create({
      data: {
        userId,
        purpose,
        codeHash: sha256(code),
        expiresAt: new Date(Date.now() + this.num('OTP_TTL_MINUTES', 10) * 60_000),
      },
    });
    await this.sender.send(isEmail(destination) ? 'email' : 'phone', destination, code, purpose as 'VERIFY' | 'PASSWORD_RESET');
  }

  private resendKey(identifier: string) {
    return `otp:resend:${identifier.toLowerCase()}`;
  }

  // One code per contact per window. Keyed on the contact, not the account, so asking about a contact with no account
  // behaves exactly like asking about one with an account.
  private async startResendWindow(identifier: string): Promise<boolean> {
    return (await this.redis.set(this.resendKey(identifier), '1', 'EX', this.num('OTP_RESEND_SECONDS', 60), 'NX')) === 'OK';
  }

  // An email is matched as typed first (accounts made before emails were lower-cased), then in lower case without stray spaces.
  private async findByIdentifier(identifier: string) {
    if (!isEmail(identifier.trim())) return this.prisma.user.findUnique({ where: { phone: identifier } });
    const exact = await this.prisma.user.findUnique({ where: { email: identifier } });
    if (exact) return exact;
    const tidy = identifier.trim().toLowerCase();
    return tidy === identifier ? null : this.prisma.user.findUnique({ where: { email: tidy } });
  }

  async verifyOtp(dto: VerifyOtpDto) {
    const user = await this.findByIdentifier(dto.identifier);
    const otp =
      user &&
      (await this.prisma.otpCode.findFirst({
        where: { userId: user.id, purpose: 'VERIFY', consumedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
      }));
    if (!user || !otp || otp.codeHash !== sha256(dto.code)) throw new BadRequestException('Invalid or expired code');
    await this.prisma.$transaction([
      this.prisma.otpCode.update({ where: { id: otp.id }, data: { consumedAt: new Date() } }),
      this.prisma.user.update({ where: { id: user.id }, data: { status: 'ACTIVE' } }),
    ]);
    return { status: 'ACTIVE' };
  }

  async login(dto: LoginDto) {
    const lockKey = `login:fail:${dto.identifier.toLowerCase()}`;
    const max = this.num('LOGIN_MAX_FAILURES', 5);
    if (Number((await this.redis.get(lockKey)) ?? 0) >= max)
      throw new HttpException('Too many attempts. Try again later.', HttpStatus.TOO_MANY_REQUESTS);

    const user = await this.findByIdentifier(dto.identifier);
    const ok = user ? await argon2.verify(user.passwordHash, dto.password) : false;
    if (!user || !ok) {
      const n = await this.redis.incr(lockKey);
      if (n === 1) await this.redis.expire(lockKey, this.num('LOGIN_LOCK_MINUTES', 15) * 60);
      throw new UnauthorizedException('Invalid credentials');
    }
    await this.redis.del(lockKey);
    if (user.status !== 'ACTIVE') throw new ForbiddenException(`Account ${user.status.toLowerCase().replace('_', ' ')}`);
    // FR-AUTH-07: administrators never get a session from the password alone.
    if (user.role.startsWith('ADMIN_')) {
      const enrolled = !!user.totpEnabledAt;
      return {
        [enrolled ? 'mfaRequired' : 'mfaSetupRequired']: true,
        mfaToken: await this.jwt.signAsync(
          { sub: user.id, purpose: enrolled ? 'mfa' : 'mfa-setup', device: dto.device },
          { expiresIn: '5m' },
        ),
      };
    }
    return this.createSession(user.id, user.role, dto.device);
  }

  private async mfaSubject(token: string, purpose: 'mfa' | 'mfa-setup') {
    let p: { sub?: string; purpose?: string; device?: string };
    try {
      p = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException();
    }
    if (p.purpose !== purpose || !p.sub) throw new UnauthorizedException();
    const user = await this.prisma.user.findUnique({ where: { id: p.sub } });
    if (!user || user.status !== 'ACTIVE' || !user.role.startsWith('ADMIN_')) throw new UnauthorizedException();
    return { user, device: p.device };
  }

  private get totpKey() {
    return this.config.get<string>('TOTP_ENC_KEY') ?? this.config.getOrThrow<string>('JWT_ACCESS_SECRET');
  }

  // Counts wrong codes per account and rejects replays of a code already used in its time step.
  private async checkTotp(userId: string, secret: string, code: string) {
    const failKey = `mfa:fail:${userId}`;
    if (Number((await this.redis.get(failKey)) ?? 0) >= this.num('LOGIN_MAX_FAILURES', 5))
      throw new HttpException('Too many attempts. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    const step = verifyTotp(secret, code);
    let replay = false;
    if (step !== null) {
      const usedKey = `mfa:used:${userId}:${step}`;
      replay = (await this.redis.incr(usedKey)) > 1;
      await this.redis.expire(usedKey, 120);
    }
    if (step === null || replay) {
      if ((await this.redis.incr(failKey)) === 1) await this.redis.expire(failKey, this.num('LOGIN_LOCK_MINUTES', 15) * 60);
      throw new UnauthorizedException('Invalid code');
    }
    await this.redis.del(failKey);
  }

  async mfaSetup(token: string) {
    const { user } = await this.mfaSubject(token, 'mfa-setup');
    if (user.totpEnabledAt) throw new BadRequestException('MFA is already enabled');
    const secret = generateSecret();
    await this.prisma.user.update({ where: { id: user.id }, data: { totpSecret: encryptSecret(secret, this.totpKey) } });
    return { secret, otpauthUri: otpauthUri(user.email ?? user.id, secret) };
  }

  async mfaEnable(token: string, code: string) {
    const { user, device } = await this.mfaSubject(token, 'mfa-setup');
    if (user.totpEnabledAt || !user.totpSecret) throw new BadRequestException('Start setup first');
    await this.checkTotp(user.id, decryptSecret(user.totpSecret, this.totpKey), code);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { totpEnabledAt: new Date() } });
      await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'MFA_ENABLED', entityType: 'User', entityId: user.id }, tx);
    });
    return this.createSession(user.id, user.role, device);
  }

  async mfaVerify(token: string, code: string) {
    const { user, device } = await this.mfaSubject(token, 'mfa');
    if (!user.totpSecret || !user.totpEnabledAt) throw new UnauthorizedException();
    await this.checkTotp(user.id, decryptSecret(user.totpSecret, this.totpKey), code);
    return this.createSession(user.id, user.role, device);
  }

  // FR-AUTH-04. Always answers the same way so the endpoint cannot be used to discover accounts.
  // Sends a fresh verification code to someone who has registered but not yet confirmed their contact (the earlier code
  // may have expired). Always answers in the same shape, so it cannot be used to find out who has an account.
  async resendVerification(dto: ForgotPasswordDto) {
    const wait = this.num('OTP_RESEND_SECONDS', 60);
    // FR-AUTH-02: at most OTP_RESEND_PER_HOUR resends an hour, on top of the short wait between two of them.
    const hourKey = `otp:resend:hour:${dto.identifier.toLowerCase()}`;
    if (Number((await this.redis.get(hourKey)) ?? 0) >= this.num('OTP_RESEND_PER_HOUR', 3)) {
      return { sent: false, retryAfterSeconds: Math.max(1, await this.redis.ttl(hourKey)) };
    }
    if (!(await this.startResendWindow(dto.identifier))) {
      return { sent: false, retryAfterSeconds: Math.max(1, await this.redis.ttl(this.resendKey(dto.identifier))) };
    }
    if ((await this.redis.incr(hourKey)) === 1) await this.redis.expire(hourKey, 3600);
    const user = await this.findByIdentifier(dto.identifier);
    if (user?.status === 'PENDING_VERIFICATION') await this.issueOtp(user.id, dto.identifier, 'VERIFY');
    return { sent: true, retryAfterSeconds: wait };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const user = await this.findByIdentifier(dto.identifier);
    if (user?.status === 'ACTIVE') await this.issueOtp(user.id, dto.identifier, 'PASSWORD_RESET');
    return { sent: true };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const failKey = `reset:fail:${dto.identifier.toLowerCase()}`;
    if (Number((await this.redis.get(failKey)) ?? 0) >= this.num('LOGIN_MAX_FAILURES', 5))
      throw new HttpException('Too many attempts. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    const user = await this.findByIdentifier(dto.identifier);
    const otp =
      user &&
      (await this.prisma.otpCode.findFirst({
        where: { userId: user.id, purpose: 'PASSWORD_RESET', consumedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
      }));
    if (!user || user.status !== 'ACTIVE' || !otp || otp.codeHash !== sha256(dto.code)) {
      if ((await this.redis.incr(failKey)) === 1) await this.redis.expire(failKey, this.num('LOGIN_LOCK_MINUTES', 15) * 60);
      throw new BadRequestException('Invalid or expired code');
    }
    const passwordHash = await argon2.hash(dto.newPassword, { type: argon2.argon2id });
    await this.prisma.$transaction(async (tx) => {
      await tx.otpCode.update({ where: { id: otp.id }, data: { consumedAt: new Date() } });
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      // Sign out everywhere: a reset implies the old credentials may be compromised.
      await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record({ actorId: user.id, actorRole: user.role, action: 'PASSWORD_RESET', entityType: 'User', entityId: user.id }, tx);
    });
    await this.redis.del(failKey);
    return { reset: true };
  }

  private async createSession(userId: string, role: string, device?: string) {
    const secret = randomBytes(32).toString('hex');
    const session = await this.prisma.session.create({
      data: {
        userId,
        device,
        refreshHash: sha256(secret),
        expiresAt: new Date(Date.now() + this.num('REFRESH_TOKEN_TTL_DAYS', 30) * 86_400_000),
      },
    });
    return {
      accessToken: await this.jwt.signAsync({ sub: userId, role, sid: session.id }),
      refreshToken: `${session.id}.${secret}`,
      role,
    };
  }

  // Rotating refresh tokens with reuse detection (FR-AUTH-03): a replayed token revokes the whole session.
  async refresh(refreshToken: string) {
    const [sid, secret] = refreshToken.split('.');
    const session = sid ? await this.prisma.session.findUnique({ where: { id: sid }, include: { user: true } }) : null;
    if (!session || !secret || session.revokedAt || session.expiresAt < new Date()) throw new UnauthorizedException();
    if (session.refreshHash !== sha256(secret)) {
      await this.prisma.session.update({ where: { id: sid }, data: { revokedAt: new Date() } });
      throw new UnauthorizedException();
    }
    if (session.user.status !== 'ACTIVE') throw new ForbiddenException();
    const newSecret = randomBytes(32).toString('hex');
    await this.prisma.session.update({ where: { id: sid }, data: { refreshHash: sha256(newSecret) } });
    return {
      accessToken: await this.jwt.signAsync({ sub: session.userId, role: session.user.role, sid }),
      refreshToken: `${sid}.${newSecret}`,
      role: session.user.role,
    };
  }

  async logout(sessionId: string) {
    await this.prisma.session.updateMany({ where: { id: sessionId }, data: { revokedAt: new Date() } });
  }

  // Profile for the console's top bar and account page. Never includes credentials or the MFA secret.
  async me(userId: string, sessionId: string) {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, email: true, phone: true, role: true, createdAt: true, totpEnabledAt: true },
    });
    return {
      id: u.id,
      email: u.email,
      phone: u.phone,
      role: u.role,
      createdAt: u.createdAt,
      mfaEnabled: !!u.totpEnabledAt,
      sessionId,
    };
  }

  listSessions(userId: string) {
    return this.prisma.session.findMany({
      where: { userId, revokedAt: null },
      select: { id: true, device: true, createdAt: true },
    });
  }

  async revokeSession(userId: string, sessionId: string) {
    await this.prisma.session.updateMany({ where: { id: sessionId, userId }, data: { revokedAt: new Date() } });
  }
}
