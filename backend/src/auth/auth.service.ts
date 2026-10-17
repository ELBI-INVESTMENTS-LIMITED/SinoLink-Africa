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
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.module';
import { RedisService } from '../redis/redis.module';
import { OtpSender } from '../notifications/notifications.module';
import { LoginDto, RegisterDto, VerifyOtpDto } from './dto/auth.dto';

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
  ) {}

  private num(key: string, def: number) {
    return Number(this.config.get(key) ?? def);
  }

  async register(dto: RegisterDto) {
    const or = [
      ...(dto.email ? [{ email: dto.email }] : []),
      ...(dto.phone ? [{ phone: dto.phone }] : []),
    ];
    if (await this.prisma.user.findFirst({ where: { OR: or } })) throw new ConflictException('Account already exists');
    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        phone: dto.phone,
        role: dto.role,
        passwordHash: await argon2.hash(dto.password, { type: argon2.argon2id }),
      },
    });
    await this.issueOtp(user.id, (dto.email ?? dto.phone)!, 'VERIFY');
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
    await this.sender.send(isEmail(destination) ? 'email' : 'phone', destination, code);
  }

  private findByIdentifier(identifier: string) {
    return this.prisma.user.findUnique({ where: isEmail(identifier) ? { email: identifier } : { phone: identifier } });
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
    return this.createSession(user.id, user.role, dto.device);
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
